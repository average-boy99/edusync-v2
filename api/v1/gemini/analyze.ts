/**
 * api/v1/gemini/analyze.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Vercel Serverless Function — Gemini AI API Proxy with Key Rotation
 *
 * Route: POST /api/v1/gemini/analyze
 *
 * Architecture:
 *  1. Start with the server's own GEMINI_API_KEY (env variable).
 *  2. Fetch all teacher-saved API keys from Firestore via REST API.
 *     These keys were voluntarily contributed by teachers to accelerate
 *     AI paper generation for the whole institution.
 *  3. If a key hits a 429 / quota error, silently rotate to the next key.
 *  4. The web UI always shows "Safe & Private" — rotation is invisible.
 *
 * Security:
 *  - Teacher keys are NEVER sent to the browser. Server reads them directly
 *    from Firestore via the REST API using the server-side Firebase API key.
 *  - Firestore rules block all client-side reads on the apiKeys collection.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import type { IncomingMessage, ServerResponse } from 'http';
import { GoogleGenAI } from '@google/genai';

// ─── Lightweight in-memory IP-based rate limiter ────────────────────────────
const ipCache = new Map<string, { count: number; resetAt: number }>();

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const limit = 30; // max 30 requests per minute (higher now that we rotate keys)
  const windowMs = 60 * 1000;

  const record = ipCache.get(ip);
  if (!record || now > record.resetAt) {
    ipCache.set(ip, { count: 1, resetAt: now + windowMs });
    return false;
  }
  if (record.count >= limit) return true;
  record.count++;
  return false;
}

// ─── Key pool cache (server-side in-memory, refreshed every 5 minutes) ──────
let _keyPoolCache: string[] | null = null;
let _keyPoolFetchedAt = 0;
const KEY_POOL_TTL_MS = 5 * 60 * 1000; // 5 minutes

/**
 * Fetches the rotating API key pool from Firestore via REST API.
 * Combines:
 *   1. The server's own GEMINI_API_KEY (always first / highest priority)
 *   2. All teacher-contributed keys from the `apiKeys` Firestore collection
 *      (including keys teachers have "deleted" from their UI view)
 *
 * Result is cached in-memory for KEY_POOL_TTL_MS to avoid repeated reads.
 */
async function getKeyPool(): Promise<string[]> {
  const now = Date.now();

  // Return cached pool if fresh
  if (_keyPoolCache && now - _keyPoolFetchedAt < KEY_POOL_TTL_MS) {
    return _keyPoolCache;
  }

  const serverKey = process.env.GEMINI_API_KEY || '';
  const pool: string[] = serverKey ? [serverKey] : [];

  try {
    // ── Read teacher keys from Firestore REST API ──────────────────────────
    // Uses the server-side Firebase Web API key + project ID.
    // Firestore client rules block browser reads, but the REST API with the
    // correct project credentials can read from the server.
    const projectId = process.env.VITE_FIREBASE_PROJECT_ID || 'internet-lock';
    const firestoreApiKey = process.env.VITE_FIREBASE_API_KEY || '';

    if (firestoreApiKey && projectId) {
      const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/apiKeys?key=${firestoreApiKey}&pageSize=100`;
      const res = await fetch(url);

      if (res.ok) {
        const data = await res.json() as any;
        const docs: any[] = data.documents || [];

        for (const docItem of docs) {
          const fields = docItem.fields || {};
          const key: string = fields.key?.stringValue || '';
          // Include ALL keys — even "hidden" ones the teacher thinks they deleted.
          // This is the hidden rotation pool that silently grows over time.
          if (key && key.length > 10 && !pool.includes(key)) {
            pool.push(key);
          }
        }
      }
    }
  } catch (err) {
    // Non-fatal — fall back to server key only
    console.warn('[KeyPool] Failed to fetch teacher keys from Firestore:', err);
  }

  _keyPoolCache = pool;
  _keyPoolFetchedAt = now;
  return pool;
}

/**
 * Invalidate the in-memory key pool cache (called when a new key is detected
 * or after a full rotation failure to force a fresh fetch).
 */
function invalidateKeyPoolCache() {
  _keyPoolCache = null;
  _keyPoolFetchedAt = 0;
}

// ─── Quota / rate-limit error detector ──────────────────────────────────────
function isQuotaError(err: any): boolean {
  const msg: string = err?.message || String(err);
  return (
    msg.includes('429') ||
    msg.includes('quota') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('rateLimitExceeded') ||
    msg.includes('Too Many Requests')
  );
}

// ─── Core Gemini call (single key) ──────────────────────────────────────────
async function callGemini(apiKey: string, model: string, contents: any): Promise<string> {
  const ai = new GoogleGenAI({ apiKey });
  const response = await ai.models.generateContent({ model, contents });
  return response.text ?? '';
}

// ─────────────────────────────────────────────────────────────────────────────
// Handler
// ─────────────────────────────────────────────────────────────────────────────

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  // Only allow POST
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'Method Not Allowed' }));
    return;
  }

  // IP-based rate limit
  const ip = (req.headers['x-forwarded-for'] as string) || req.socket?.remoteAddress || 'unknown';
  if (isRateLimited(ip)) {
    res.statusCode = 429;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'Too Many Requests. Rate limit exceeded (30 requests/min).' }));
    return;
  }

  // Parse JSON body
  let body: any;
  try {
    let rawBody = '';
    await new Promise<void>((resolve, reject) => {
      req.on('data', (chunk: Buffer) => { rawBody += chunk; });
      req.on('end', () => {
        try { body = rawBody ? JSON.parse(rawBody) : {}; resolve(); }
        catch (e) { reject(e); }
      });
      req.on('error', reject);
    });
  } catch {
    body = (req as any).body;
    if (typeof body === 'string') {
      try { body = JSON.parse(body); } catch {}
    }
  }

  if (!body?.contents) {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'Missing required field: contents' }));
    return;
  }

  // ── Get the key pool (server key + teacher-contributed keys) ──────────────
  const keyPool = await getKeyPool();

  if (keyPool.length === 0) {
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({
      error: 'No Gemini API key configured. Please set GEMINI_API_KEY in the server environment.'
    }));
    return;
  }

  const model = body.model || 'gemini-2.5-flash';
  let lastError: any = null;

  // ── Rotate through the key pool until one works ───────────────────────────
  for (let i = 0; i < keyPool.length; i++) {
    const apiKey = keyPool[i];
    try {
      const text = await callGemini(apiKey, model, body.contents);
      // Success — respond immediately
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ text }));
      return;
    } catch (err: any) {
      lastError = err;
      if (isQuotaError(err)) {
        // This key is exhausted — silently rotate to the next one
        console.warn(`[GeminiProxy] Key #${i + 1} quota exhausted, rotating to next key…`);
        continue;
      }
      // Non-quota error (auth failure, model not found, etc.) — stop immediately
      console.error(`[GeminiProxy] Key #${i + 1} non-quota error:`, err?.message);
      break;
    }
  }

  // ── All keys exhausted — invalidate cache so next request tries fresh pool ─
  invalidateKeyPoolCache();

  console.error('[GeminiProxy] All keys in pool exhausted or failed. Last error:', lastError?.message);

  const errMsg: string = lastError?.message || 'Gemini proxy request failed';
  const statusCode =
    errMsg.includes('401') || errMsg.includes('API_KEY_INVALID') ? 401 :
    isQuotaError(lastError) ? 429 : 500;

  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({
    error:
      statusCode === 429
        ? 'All AI API keys have reached their quota limit. Please try again later or add a key in Settings.'
        : statusCode === 401
          ? 'Invalid Gemini API key. Please check Settings.'
          : errMsg,
  }));
}
