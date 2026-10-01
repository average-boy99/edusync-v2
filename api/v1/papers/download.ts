/**
 * api/v1/papers/download.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Vercel Serverless Function — Anti-Fraud Download Gate
 *
 * Route: POST /api/v1/papers/download
 *
 * This function is the authoritative download counter. It runs ALL fraud
 * checks before recording a download as "counted". The client must call this
 * endpoint before opening any paper; the response tells the client whether
 * the download was counted and why.
 *
 * ── 5 Layers of Protection ───────────────────────────────────────────────────
 *
 *  Layer 1 — Device fingerprint dedup
 *    One paper = max 1 counted download per unique device fingerprint.
 *    Bots running multiple accounts on the same machine are fingerprinted
 *    identically and only counted once.
 *
 *  Layer 2 — Rate limits
 *    • Max 3 paper downloads counted per user per hour
 *    • Max 10 downloads counted per IP per day
 *    • Flag any session with 20+ downloads for review
 *
 *  Layer 3 — Verified accounts only
 *    Downloads are only counted when the downloader:
 *    • Has a complete profile (isProfileComplete = true)
 *    • Has a valid IKGPTU roll number (7digits/Course/Branch/Year)
 *    • Has an account older than 120 hours (5 days)
 *    Unverified users can still VIEW papers — their downloads just aren't counted
 *    for earnings purposes (the file URL is always returned).
 *
 *  Layer 4 — Download credit gate
 *    Users start with 15 base downloads / 30 days.
 *    Above that, they need credits earned from uploading papers.
 *    If credits = 0 and base quota exhausted → download is BLOCKED entirely.
 *
 *  Layer 5 — Payout freeze check
 *    If the uploader's account is flagged (payoutFrozen = true), earnings
 *    from this download are not awarded (paper still viewable).
 *
 * ── Request / Response ────────────────────────────────────────────────────────
 *
 *  POST body:
 *    {
 *      paperId:      string,   // Firestore questionPapers document ID
 *      idToken:      string,   // Firebase Auth ID token
 *      deviceFp:     string,   // 32-char device fingerprint from deviceFingerprint.ts
 *      sessionCount: number,   // how many papers downloaded in current browser session
 *    }
 *
 *  Success 200:
 *    {
 *      allowed:        boolean,  // false = blocked (no credits), true = viewable
 *      counted:        boolean,  // false = viewable but not counted toward earnings
 *      reason?:        string,   // human-readable reason if !counted or !allowed
 *      newCredits?:    number,   // user's updated credit balance (if credits changed)
 *      milestoneEarned?: number, // ₹ earned for the uploader if milestone crossed (0 normally)
 *    }
 *
 * ─────────────────────────────────────────────────────────────────────────────
 */

import type { IncomingMessage, ServerResponse } from 'http';

// ─── Environment helpers ──────────────────────────────────────────────────────

function env(key: string): string {
  return process.env[key] ?? '';
}

const PROJECT_ID  = env('VITE_FIREBASE_PROJECT_ID');
const API_KEY     = env('VITE_FIREBASE_API_KEY');
const FS_BASE     = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`;

// ─── IKGPTU roll number regex ─────────────────────────────────────────────────
// Format: 1715163/BTech/CSE/2019
const ROLL_REGEX = /^\d{7}\/[A-Za-z.]+\/[A-Za-z]+\/\d{4}$/;

// ─── Credit economy constants (mirrors downloadCredits.ts) ───────────────────
const BASE_DOWNLOAD_QUOTA = 15;
const BASE_WINDOW_MS      = 30 * 24 * 60 * 60 * 1000;  // 30 days
const MIN_ACCOUNT_AGE_MS  = 120 * 60 * 60 * 1000;       // 120 hours
const PAYOUT_THRESHOLD    = 500;

const EARNINGS_MILESTONES = [
  { downloads: 25,   earn: 5  },
  { downloads: 100,  earn: 15 },
  { downloads: 250,  earn: 25 },
  { downloads: 500,  earn: 35 },
  { downloads: 1000, earn: 50 },
];

// ─── Firestore REST helpers ──────────────────────────────────────────────────

/** Read a single Firestore document (no auth required for public collections). */
async function fsGet(path: string, idToken?: string): Promise<any | null> {
  const url = `${FS_BASE}/${path}?key=${API_KEY}`;
  const headers: Record<string, string> = {};
  if (idToken) headers['Authorization'] = `Bearer ${idToken}`;
  const res = await fetch(url, { headers });
  if (!res.ok) return null;
  return res.json();
}

/** Run a Firestore structured query. Returns array of matching docs. */
async function fsQuery(
  collectionId: string,
  filters: Array<{ field: string; op: string; value: any }>,
  idToken?: string,
  limit = 50,
): Promise<any[]> {
  const url = `${FS_BASE}:runQuery?key=${API_KEY}`;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (idToken) headers['Authorization'] = `Bearer ${idToken}`;

  const fieldFilters = filters.map(f => ({
    fieldFilter: {
      field: { fieldPath: f.field },
      op: f.op,
      value: f.value,
    },
  }));

  const body = JSON.stringify({
    structuredQuery: {
      from: [{ collectionId }],
      where: fieldFilters.length === 1
        ? fieldFilters[0]
        : { compositeFilter: { op: 'AND', filters: fieldFilters } },
      limit,
    },
  });

  const res = await fetch(url, { method: 'POST', headers, body });
  if (!res.ok) return [];
  const data = await res.json();
  return Array.isArray(data) ? data.filter((d: any) => d.document) : [];
}

/**
 * Write a document to Firestore (create or merge).
 * Uses patch with updateMask to do a merge.
 */
async function fsSet(
  path: string,
  fields: Record<string, any>,
  idToken: string,
): Promise<boolean> {
  const url = `${FS_BASE}/${path}?key=${API_KEY}`;
  const firestoreFields = toFirestoreFields(fields);
  const res = await fetch(url, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${idToken}`,
    },
    body: JSON.stringify({ fields: firestoreFields }),
  });
  return res.ok;
}

/** Add a document to a collection (auto-ID). */
async function fsAdd(
  collectionPath: string,
  fields: Record<string, any>,
  idToken: string,
): Promise<string | null> {
  const url = `${FS_BASE}/${collectionPath}?key=${API_KEY}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${idToken}`,
    },
    body: JSON.stringify({ fields: toFirestoreFields(fields) }),
  });
  if (!res.ok) return null;
  const data = await res.json();
  // Extract document ID from name field: "projects/.../documents/col/ID"
  const name: string = data.name ?? '';
  return name.split('/').pop() ?? null;
}

/**
 * Increment a numeric field using Firestore commit + fieldTransform.
 * This is atomic and doesn't require a read-modify-write cycle.
 */
async function fsIncrement(
  documentPath: string,
  field: string,
  amount: number,
  idToken: string,
): Promise<boolean> {
  const url = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents:commit?key=${API_KEY}`;
  const body = JSON.stringify({
    writes: [{
      transform: {
        document: `projects/${PROJECT_ID}/databases/(default)/documents/${documentPath}`,
        fieldTransforms: [{
          fieldPath: field,
          increment: { integerValue: String(amount) },
        }],
      },
    }],
  });
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${idToken}`,
    },
    body,
  });
  return res.ok;
}

// ─── Firestore value converters ───────────────────────────────────────────────

function toFirestoreValue(val: any): any {
  if (val === null || val === undefined)  return { nullValue: null };
  if (typeof val === 'boolean')           return { booleanValue: val };
  if (typeof val === 'number')            return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  if (typeof val === 'string')            return { stringValue: val };
  if (val instanceof Date)               return { timestampValue: val.toISOString() };
  if (Array.isArray(val))                return { arrayValue: { values: val.map(toFirestoreValue) } };
  if (typeof val === 'object')           return { mapValue: { fields: toFirestoreFields(val) } };
  return { stringValue: String(val) };
}

function toFirestoreFields(obj: Record<string, any>): Record<string, any> {
  return Object.fromEntries(
    Object.entries(obj).map(([k, v]) => [k, toFirestoreValue(v)])
  );
}

/** Extract a Firestore field value from a REST document. */
function fsVal(doc: any, field: string): any {
  const f = doc?.fields?.[field];
  if (!f) return undefined;
  if ('stringValue'  in f) return f.stringValue;
  if ('integerValue' in f) return Number(f.integerValue);
  if ('doubleValue'  in f) return f.doubleValue;
  if ('booleanValue' in f) return f.booleanValue;
  if ('timestampValue' in f) return f.timestampValue;
  if ('nullValue'    in f) return null;
  return undefined;
}

// ─── Firebase Auth: Verify ID token ──────────────────────────────────────────

interface AuthInfo {
  uid: string;
  createdAt: string; // ms timestamp string
  email: string;
}

async function verifyIdToken(idToken: string): Promise<AuthInfo | null> {
  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${API_KEY}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      },
    );
    if (!res.ok) return null;
    const data = await res.json();
    const user = data?.users?.[0];
    if (!user) return null;
    return {
      uid:       user.localId,
      createdAt: user.createdAt,  // milliseconds since epoch as string
      email:     user.email ?? '',
    };
  } catch {
    return null;
  }
}

// ─── Rate limit helpers (in-memory per serverless invocation) ─────────────────

// NOTE: Vercel serverless functions are stateless — each invocation is fresh.
// Persistent rate limiting is enforced via Firestore downloadLogs queries.
// The in-memory ipCache below only guards within a single cold-start instance.
const ipCache = new Map<string, { count: number; resetAt: number }>();

function isIpRateLimited(ip: string): boolean {
  const now = Date.now();
  const record = ipCache.get(ip);
  if (!record || now > record.resetAt) {
    ipCache.set(ip, { count: 1, resetAt: now + 60_000 });
    return false;
  }
  if (record.count >= 20) return true; // 20 req/min per IP
  record.count++;
  return false;
}

// ─── Parse raw request body ───────────────────────────────────────────────────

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

function jsonResponse(res: ServerResponse, status: number, body: object) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(body));
}

// ─────────────────────────────────────────────────────────────────────────────
// Main handler
// ─────────────────────────────────────────────────────────────────────────────

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method !== 'POST') {
    return jsonResponse(res, 405, { error: 'Method Not Allowed' });
  }

  // ── IP-level guard (cold-start memcache) ────────────────────────────────────
  const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim()
    || req.socket?.remoteAddress
    || 'unknown';

  if (isIpRateLimited(ip)) {
    return jsonResponse(res, 429, {
      error: 'Too many requests from this IP. Please slow down.',
    });
  }

  // ── Parse request ──────────────────────────────────────────────────────────
  const body = await parseBody(req);
  const { paperId, idToken, deviceFp, sessionCount = 0 } = body as {
    paperId: string;
    idToken: string;
    deviceFp: string;
    sessionCount?: number;
  };

  if (!paperId || !idToken || !deviceFp) {
    return jsonResponse(res, 400, { error: 'Missing required fields: paperId, idToken, deviceFp' });
  }

  // ── Verify Firebase ID token ───────────────────────────────────────────────
  const authInfo = await verifyIdToken(idToken);
  if (!authInfo) {
    return jsonResponse(res, 401, { error: 'Invalid or expired authentication token.' });
  }
  const { uid, createdAt } = authInfo;

  // ── Fetch paper from Firestore ─────────────────────────────────────────────
  const paperDoc = await fsGet(`questionPapers/${paperId}`);
  if (!paperDoc) {
    return jsonResponse(res, 404, { error: 'Paper not found.' });
  }

  const uploaderUid: string = fsVal(paperDoc, 'uploadedBy') ?? '';
  const fileUrl: string     = fsVal(paperDoc, 'fileUrl') ?? '';
  const prevDownloads       = Number(fsVal(paperDoc, 'downloadCount') ?? 0);

  // ── Fetch user profile from Firestore ─────────────────────────────────────
  const userDoc = await fsGet(`users/${uid}`, idToken);

  // ── Layer 3 — Account age check ────────────────────────────────────────────
  const accountAgeMs = Date.now() - Number(createdAt);
  const accountTooNew = accountAgeMs < MIN_ACCOUNT_AGE_MS;

  // ── Layer 3 — Profile completeness check ───────────────────────────────────
  const isProfileComplete  = fsVal(userDoc, 'isProfileComplete') === true;
  const studentId: string  = fsVal(userDoc, 'studentId') ?? '';
  const hasValidRollNumber = ROLL_REGEX.test(studentId);
  const isVerified = isProfileComplete && hasValidRollNumber && !accountTooNew;

  // ── Layer 4 — Download credit gate ────────────────────────────────────────
  const downloadCredits: number   = Number(fsVal(userDoc, 'downloadCredits') ?? 0);
  const baseUsed: number          = Number(fsVal(userDoc, 'baseDownloadsUsed') ?? 0);
  const baseResetAt: number       = Number(new Date(fsVal(userDoc, 'baseDownloadsResetAt') ?? 0).getTime());
  const now = Date.now();

  // Reset base quota if the 30-day window has passed
  const effectiveBaseUsed = (baseResetAt > 0 && now > baseResetAt) ? 0 : baseUsed;
  const hasBaseQuota      = effectiveBaseUsed < BASE_DOWNLOAD_QUOTA;
  const hasCredits        = downloadCredits > 0;
  const canDownload       = hasBaseQuota || hasCredits;

  if (!canDownload) {
    // Hard block — no credits at all
    return jsonResponse(res, 403, {
      allowed:  false,
      counted:  false,
      reason:   'no_credits',
      message:  'You have used all your free downloads for this month. Upload a question paper to earn more download credits.',
    });
  }

  // ── Layer 2 — Firestore-backed rate limits ─────────────────────────────────
  const oneHourAgo = new Date(now - 60 * 60 * 1000).toISOString();
  const oneDayAgo  = new Date(now - 24 * 60 * 60 * 1000).toISOString();

  const [userHourDocs, ipDayDocs] = await Promise.all([
    // Downloads by this user in the last hour
    fsQuery('downloadLogs',
      [
        { field: 'downloadedBy', op: 'EQUAL',              value: { stringValue: uid } },
        { field: 'counted',      op: 'EQUAL',              value: { booleanValue: true } },
        { field: 'downloadedAt', op: 'GREATER_THAN_OR_EQUAL', value: { timestampValue: oneHourAgo } },
      ],
      idToken,
      10,
    ),
    // Downloads from this IP in the last 24 hours
    fsQuery('downloadLogs',
      [
        { field: 'ipFirstOctets', op: 'EQUAL',               value: { stringValue: ip.split('.').slice(0, 3).join('.') } },
        { field: 'counted',       op: 'EQUAL',               value: { booleanValue: true } },
        { field: 'downloadedAt',  op: 'GREATER_THAN_OR_EQUAL', value: { timestampValue: oneDayAgo } },
      ],
      idToken,
      15,
    ),
  ]);

  const userHourCount = userHourDocs.length;
  const ipDayCount    = ipDayDocs.length;

  if (userHourCount >= 3) {
    // Soft block — rate limited, not counted, but still allowed to view
    await logDownload({ uid, paperId, deviceFp, ip, counted: false, reason: 'rate_limited_user_hour', idToken });
    return jsonResponse(res, 200, {
      allowed: true,
      counted: false,
      reason:  'rate_limited',
      message: 'You\'ve downloaded 3 papers this hour. Wait a bit before more downloads are counted.',
    });
  }

  if (ipDayCount >= 10) {
    await logDownload({ uid, paperId, deviceFp, ip, counted: false, reason: 'rate_limited_ip_day', idToken });
    return jsonResponse(res, 200, {
      allowed: true,
      counted: false,
      reason:  'rate_limited',
      message: 'Too many downloads from this network today.',
    });
  }

  if (sessionCount >= 20) {
    // Flag for review but don't block — suspicious sessions
    await logDownload({ uid, paperId, deviceFp, ip, counted: false, reason: 'suspicious_session_volume', idToken });
    // Also write a fraud signal
    await fsSet(`suspectedFraud/${uid}_session`, {
      uid,
      reason:     'high_session_volume',
      sessionCount,
      detectedAt: new Date().toISOString(),
    }, idToken);
    return jsonResponse(res, 200, {
      allowed: true,
      counted: false,
      reason:  'flagged',
      message: 'High download volume detected. This download was not counted.',
    });
  }

  // ── Layer 1 — Device fingerprint dedup ────────────────────────────────────
  const deviceDupDocs = await fsQuery('downloadLogs',
    [
      { field: 'paperId',           op: 'EQUAL', value: { stringValue: paperId } },
      { field: 'deviceFingerprint', op: 'EQUAL', value: { stringValue: deviceFp } },
      { field: 'counted',           op: 'EQUAL', value: { booleanValue: true } },
    ],
    idToken,
    1,
  );

  if (deviceDupDocs.length > 0) {
    // Same device already counted this paper — don't count again
    await logDownload({ uid, paperId, deviceFp, ip, counted: false, reason: 'device_duplicate', idToken });
    return jsonResponse(res, 200, {
      allowed: true,
      counted: false,
      reason:  'already_counted',
      message: 'This paper was already counted from your device.',
    });
  }

  // ── Counting decision ──────────────────────────────────────────────────────
  // Unverified users can view but their downloads don't earn money.
  const counted = isVerified;
  let notCountedReason = '';
  if (!isVerified) {
    if (accountTooNew) notCountedReason = 'account_too_new';
    else if (!isProfileComplete) notCountedReason = 'incomplete_profile';
    else if (!hasValidRollNumber) notCountedReason = 'invalid_roll_number';
  }

  // ── Write download log ─────────────────────────────────────────────────────
  await logDownload({ uid, paperId, deviceFp, ip, counted, reason: notCountedReason, idToken });

  // ── Update user download credits + base quota ──────────────────────────────
  let newCredits = downloadCredits;
  let newBaseUsed = effectiveBaseUsed;

  if (counted) {
    if (hasBaseQuota) {
      // Use base quota
      newBaseUsed = effectiveBaseUsed + 1;
      const newResetAt = (baseResetAt === 0 || now > baseResetAt)
        ? new Date(now + BASE_WINDOW_MS).toISOString()
        : new Date(baseResetAt).toISOString();
      await fsSet(`users/${uid}`, {
        baseDownloadsUsed:   newBaseUsed,
        baseDownloadsResetAt: newResetAt,
      }, idToken);
    } else {
      // Deduct a download credit
      newCredits = Math.max(0, downloadCredits - 1);
      await fsSet(`users/${uid}`, { downloadCredits: newCredits }, idToken);
    }
  }

  // ── Increment paper download count + check milestones ─────────────────────
  let milestoneEarned = 0;

  if (counted) {
    // Atomic increment on questionPapers downloadCount
    await fsIncrement(`questionPapers/${paperId}`, 'downloadCount', 1, idToken);

    const newDownloads = prevDownloads + 1;

    // Check if a new earnings milestone was crossed
    for (const m of EARNINGS_MILESTONES) {
      if (prevDownloads < m.downloads && newDownloads >= m.downloads) {
        milestoneEarned += m.earn;
      }
    }

    // Award earnings to uploader if milestone crossed and not frozen
    if (milestoneEarned > 0 && uploaderUid && uploaderUid !== uid) {
      const uploaderDoc = await fsGet(`users/${uploaderUid}`);
      const payoutFrozen = fsVal(uploaderDoc, 'payoutFrozen') === true;

      if (!payoutFrozen) {
        // Increment uploader's pending payout
        await fsIncrement(`users/${uploaderUid}`, 'pendingPayout', milestoneEarned, idToken);
        await fsIncrement(`users/${uploaderUid}`, 'totalEarned', milestoneEarned, idToken);

        // Check if payout threshold reached
        const currentPayout = Number(fsVal(uploaderDoc, 'pendingPayout') ?? 0) + milestoneEarned;
        if (currentPayout >= PAYOUT_THRESHOLD) {
          await fsSet(`users/${uploaderUid}`, { payoutPending: true }, idToken);
        }
      }
    }
  }

  return jsonResponse(res, 200, {
    allowed:       true,
    counted,
    reason:        notCountedReason || undefined,
    newCredits,
    milestoneEarned,
    message: counted
      ? 'Download counted successfully.'
      : `Download not counted: ${notCountedReason || 'unverified account'}.`,
  });
}

// ─── Log download helper ──────────────────────────────────────────────────────

async function logDownload(params: {
  uid: string;
  paperId: string;
  deviceFp: string;
  ip: string;
  counted: boolean;
  reason: string;
  idToken: string;
}): Promise<void> {
  const { uid, paperId, deviceFp, ip, counted, reason, idToken } = params;
  const ipFirstOctets = ip.split('.').slice(0, 3).join('.');

  await fsAdd('downloadLogs', {
    downloadedBy:     uid,
    paperId,
    deviceFingerprint: deviceFp,
    ipFirstOctets,
    downloadedAt:     new Date().toISOString(),
    counted,
    reason:           reason || null,
  }, idToken).catch(() => {
    // Non-fatal — log failure shouldn't block the download
    console.warn('[DownloadGate] Failed to write downloadLog');
  });
}
