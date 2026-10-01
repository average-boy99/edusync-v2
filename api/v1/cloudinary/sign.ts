/**
 * api/v1/cloudinary/sign.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Vercel Serverless Function — Multi-Account Cloudinary Signed Upload Generator
 *
 * Route: POST /api/v1/cloudinary/sign
 *
 * ── Multi-Account Strategy ────────────────────────────────────────────────────
 *
 *  Supports up to N Cloudinary accounts loaded from env vars:
 *
 *    Account 1 (primary):
 *      CLOUDINARY_CLOUD_NAME_1   = dx87erwop
 *      CLOUDINARY_API_KEY_1      = your_api_key_1
 *      CLOUDINARY_API_SECRET_1   = your_api_secret_1
 *
 *    Account 2 (secondary):
 *      CLOUDINARY_CLOUD_NAME_2   = your_second_cloud_name
 *      CLOUDINARY_API_KEY_2      = your_api_key_2
 *      CLOUDINARY_API_SECRET_2   = your_api_secret_2
 *
 *    (Add CLOUDINARY_CLOUD_NAME_3 etc. for more accounts in the future.)
 *
 *  Selection strategy: Round-Robin
 *    Each call to this endpoint picks the NEXT account in sequence.
 *    This distributes uploads evenly across all accounts, giving you the
 *    full 25 GB quota of each account before either one fills up.
 *
 *    State is maintained in a module-level counter. Because Vercel serverless
 *    functions can have multiple warm instances running simultaneously, round-
 *    robin isn't perfectly strict — but it's a close approximation with zero
 *    external dependencies. For a strict round-robin you would use a shared
 *    KV store (e.g. Vercel KV / Upstash Redis), which you can add later.
 *
 *  Response:
 *    The response now includes `cloudName` alongside `signature` and `apiKey`
 *    so the client knows which Cloudinary account to upload to.
 *    The client must update the upload URL from:
 *      https://api.cloudinary.com/v1_1/${VITE_CLOUDINARY_CLOUD_NAME}/${type}/upload
 *    to:
 *      https://api.cloudinary.com/v1_1/${cloudName}/${type}/upload
 *    using the cloudName returned by this endpoint.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 */

import type { IncomingMessage, ServerResponse } from 'http';
import crypto from 'crypto';

// ─── Allowed upload folders (security whitelist) ──────────────────────────────

const ALLOWED_FOLDERS = [
  'questionPapers',
  'profilePhotos',
  'ikgptu attendance system/assignments',
  'ikgptu attendance system/submissions',
];

// ─── Load all configured Cloudinary accounts ─────────────────────────────────

interface CloudinaryAccount {
  index:     number;
  cloudName: string;
  apiKey:    string;
  apiSecret: string;
}

function loadAccounts(): CloudinaryAccount[] {
  const accounts: CloudinaryAccount[] = [];

  // Load numbered accounts: CLOUDINARY_CLOUD_NAME_1, CLOUDINARY_CLOUD_NAME_2, …
  for (let i = 1; i <= 10; i++) {
    const cloudName = process.env[`CLOUDINARY_CLOUD_NAME_${i}`];
    const apiKey    = process.env[`CLOUDINARY_API_KEY_${i}`];
    const apiSecret = process.env[`CLOUDINARY_API_SECRET_${i}`];

    // Stop scanning once we hit a gap
    if (!cloudName || !apiKey || !apiSecret) break;

    accounts.push({ index: i, cloudName, apiKey, apiSecret });
  }

  // Fallback: support legacy single-account env vars
  // (CLOUDINARY_CLOUD_NAME / CLOUDINARY_API_KEY / CLOUDINARY_API_SECRET)
  if (accounts.length === 0) {
    const cloudName = process.env.CLOUDINARY_CLOUD_NAME
      ?? process.env.VITE_CLOUDINARY_CLOUD_NAME;
    const apiKey    = process.env.CLOUDINARY_API_KEY;
    const apiSecret = process.env.CLOUDINARY_API_SECRET;
    if (cloudName && apiKey && apiSecret) {
      accounts.push({ index: 0, cloudName, apiKey, apiSecret });
    }
  }

  return accounts;
}

// ─── Round-robin counter ──────────────────────────────────────────────────────
// This is module-level state — it persists across requests within the same
// warm serverless instance but resets when the instance cold-starts.
// Good enough for even distribution without external dependencies.

let roundRobinIndex = 0;

function pickAccount(accounts: CloudinaryAccount[]): CloudinaryAccount {
  const account = accounts[roundRobinIndex % accounts.length];
  roundRobinIndex = (roundRobinIndex + 1) % accounts.length;
  return account;
}

// ─── Parse request body ───────────────────────────────────────────────────────

async function parseBody(req: IncomingMessage): Promise<any> {
  try {
    let raw = '';
    await new Promise<void>((resolve, reject) => {
      req.on('data', (chunk: Buffer) => { raw += chunk; });
      req.on('end', () => { try { resolve(); } catch (e) { reject(e); } });
      req.on('error', reject);
    });
    return raw ? JSON.parse(raw) : (req as any).body ?? {};
  } catch {
    const b = (req as any).body;
    return typeof b === 'string' ? JSON.parse(b) : (b ?? {});
  }
}

// ─── JSON response helper ─────────────────────────────────────────────────────

function json(res: ServerResponse, status: number, body: object) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(body));
}

// ─────────────────────────────────────────────────────────────────────────────
// Handler
// ─────────────────────────────────────────────────────────────────────────────

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return json(res, 405, { error: 'Method Not Allowed' });
  }

  // ── Parse request body ────────────────────────────────────────────────────
  const body = await parseBody(req);
  const paramsToSign = body?.paramsToSign;

  if (!paramsToSign || typeof paramsToSign !== 'object') {
    return json(res, 400, { error: 'Missing required object: paramsToSign' });
  }

  // ── Security: restrict upload folders ────────────────────────────────────
  const folder = paramsToSign.folder;
  if (!folder || !ALLOWED_FOLDERS.includes(folder)) {
    return json(res, 400, {
      error: `Unauthorized folder: '${folder || ''}'. Allowed: ${ALLOWED_FOLDERS.join(', ')}`,
    });
  }

  // ── Load accounts + pick one ──────────────────────────────────────────────
  const accounts = loadAccounts();

  if (accounts.length === 0) {
    return json(res, 500, {
      error: 'No Cloudinary accounts configured. ' +
        'Set CLOUDINARY_CLOUD_NAME_1, CLOUDINARY_API_KEY_1, CLOUDINARY_API_SECRET_1 in env.',
    });
  }

  const account = pickAccount(accounts);

  console.log(
    `[CloudinarySign] Routing upload to account ${account.index} (${account.cloudName}). ` +
    `${accounts.length} account(s) available, next index: ${roundRobinIndex}.`
  );

  // ── Generate signature ────────────────────────────────────────────────────
  try {
    // Cloudinary signature algorithm:
    //  1. Sort params alphabetically (exclude file, api_key, resource_type, signature)
    //  2. Join as key1=val1&key2=val2
    //  3. Append API Secret directly (no &)
    //  4. SHA-1 hex digest
    const sortedParams = Object.keys(paramsToSign)
      .sort()
      .map(key => `${key}=${paramsToSign[key]}`)
      .join('&');

    const signature = crypto
      .createHash('sha1')
      .update(sortedParams + account.apiSecret)
      .digest('hex');

    return json(res, 200, {
      signature,
      apiKey:    account.apiKey,
      cloudName: account.cloudName,   // ← NEW: client must use this in the upload URL
      timestamp: paramsToSign.timestamp,
      accountIndex: account.index,    // helpful for debugging
    });
  } catch (err: any) {
    console.error('[CloudinarySign] Signature error:', err);
    return json(res, 500, { error: err.message || 'Signature generation failed' });
  }
}
