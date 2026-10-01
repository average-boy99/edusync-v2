/**
 * api/v1/papers/fraud-scan.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Vercel Cron Job — Layer 4 Suspicious Pattern Detection
 *
 * Route:    GET /api/v1/papers/fraud-scan
 * Schedule: Every hour (configured in vercel.json)
 *
 * Scans `downloadLogs` for three suspicious patterns:
 *
 *  Pattern A — Download spike on a single paper
 *    A paper receives 10+ counted downloads within 1 hour from IPs sharing
 *    the same first 3 octets (i.e. same /24 subnet — same building/dorm/VPN).
 *    Signal: bot farm or coordinated attack.
 *
 *  Pattern B — New-account download cluster
 *    An uploader's papers receive ≥80% of their downloads in the last 24 hours
 *    from accounts created within the same 24-hour window.
 *    Signal: the uploader created fake student accounts to self-download.
 *
 *  Pattern C — Download spike vs. rolling average
 *    A paper's hourly download rate is ≥5× its 7-day rolling average.
 *    Signal: sudden scripted burst, possibly timing attack before payout.
 *
 * On detection:
 *  - Writes a document to `suspectedFraud/{uid or paperId}` with the reason
 *    and evidence.
 *  - Sets `payoutFrozen: true` on the uploader's `users/{uid}` doc.
 *  - Does NOT delete any downloads or ban any accounts (admin reviews first).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 */

import type { IncomingMessage, ServerResponse } from 'http';

// ─── Environment ──────────────────────────────────────────────────────────────

const PROJECT_ID = process.env.VITE_FIREBASE_PROJECT_ID ?? '';
const API_KEY    = process.env.VITE_FIREBASE_API_KEY ?? '';
const FS_BASE    = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`;

// Cron secret header — set CRON_SECRET in Vercel env vars and add it to the
// cron job config so only Vercel's scheduler can trigger this endpoint.
const CRON_SECRET = process.env.CRON_SECRET ?? '';

// ─── Firestore REST helpers (shared with download.ts pattern) ─────────────────

async function fsQuery(
  collectionId: string,
  filters: Array<{ field: string; op: string; value: any }>,
  limit = 200,
): Promise<any[]> {
  const url = `${FS_BASE}:runQuery?key=${API_KEY}`;

  const fieldFilters = filters.map(f => ({
    fieldFilter: {
      field: { fieldPath: f.field },
      op: f.op,
      value: f.value,
    },
  }));

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId }],
        where: fieldFilters.length === 1
          ? fieldFilters[0]
          : { compositeFilter: { op: 'AND', filters: fieldFilters } },
        limit,
      },
    }),
  });

  if (!res.ok) return [];
  const data = await res.json();
  return Array.isArray(data) ? data.filter((d: any) => d.document) : [];
}

async function fsGet(path: string): Promise<any | null> {
  const res = await fetch(`${FS_BASE}/${path}?key=${API_KEY}`);
  if (!res.ok) return null;
  return res.json();
}

async function fsPatch(path: string, fields: Record<string, any>): Promise<void> {
  await fetch(`${FS_BASE}/${path}?key=${API_KEY}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: toFields(fields) }),
  });
}

function fsVal(doc: any, field: string): any {
  const f = doc?.fields?.[field];
  if (!f) return undefined;
  if ('stringValue'  in f) return f.stringValue;
  if ('integerValue' in f) return Number(f.integerValue);
  if ('booleanValue' in f) return f.booleanValue;
  if ('timestampValue' in f) return f.timestampValue;
  return undefined;
}

function toValue(v: any): any {
  if (typeof v === 'boolean')           return { booleanValue: v };
  if (typeof v === 'number')            return { integerValue: String(v) };
  if (typeof v === 'string')            return { stringValue: v };
  if (v instanceof Date)               return { timestampValue: v.toISOString() };
  if (typeof v === 'object' && v)      return { mapValue: { fields: toFields(v) } };
  return { nullValue: null };
}

function toFields(obj: Record<string, any>): Record<string, any> {
  return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, toValue(v)]));
}

// ─── Flag helper ──────────────────────────────────────────────────────────────

async function flagUploader(uploaderUid: string, fraudId: string, evidence: object): Promise<void> {
  // Write fraud signal
  await fsPatch(`suspectedFraud/${fraudId}`, {
    uploaderUid,
    detectedAt: new Date().toISOString(),
    ...evidence,
  });

  // Freeze the uploader's payout
  await fsPatch(`users/${uploaderUid}`, {
    payoutFrozen:       true,
    payoutFrozenAt:     new Date().toISOString(),
    payoutFrozenReason: (evidence as any).pattern ?? 'fraud_scan',
  });

  console.log(`[FraudScan] ⚠ Flagged uploader ${uploaderUid} — fraud signal: ${fraudId}`);
}

// ─── Pattern detectors ────────────────────────────────────────────────────────

/**
 * Pattern A: 10+ counted downloads on the same paper within 1 hour
 * from the same /24 subnet (first 3 IP octets match).
 */
async function detectPatternA(oneHourAgo: string): Promise<number> {
  // Fetch all counted logs in the last hour
  const logs = await fsQuery('downloadLogs',
    [
      { field: 'counted',      op: 'EQUAL',              value: { booleanValue: true } },
      { field: 'downloadedAt', op: 'GREATER_THAN_OR_EQUAL', value: { timestampValue: oneHourAgo } },
    ],
    500,
  );

  // Group by paperId + ipFirstOctets
  const groups = new Map<string, { uploaderUid?: string; count: number }>();
  for (const entry of logs) {
    const doc = entry.document;
    const paperId    = fsVal(doc, 'paperId');
    const ipOctets   = fsVal(doc, 'ipFirstOctets') ?? '';
    const key = `${paperId}::${ipOctets}`;
    const existing = groups.get(key) ?? { count: 0 };
    groups.set(key, { ...existing, count: existing.count + 1 });
  }

  let flags = 0;
  for (const [key, { count }] of groups) {
    if (count >= 10) {
      const [paperId] = key.split('::');
      // Get paper's uploader
      const paperDoc = await fsGet(`questionPapers/${paperId}`);
      const uploaderUid = fsVal(paperDoc, 'uploadedBy') ?? 'unknown';
      await flagUploader(uploaderUid, `patternA_${paperId}_${Date.now()}`, {
        pattern:     'A_subnet_spike',
        paperId,
        subnetHits:  count,
        windowHours: 1,
      });
      flags++;
    }
  }
  return flags;
}

/**
 * Pattern B: ≥80% of an uploader's downloads in last 24h come from
 * accounts created in the same 24-hour window (new-account cluster).
 */
async function detectPatternB(oneDayAgo: string): Promise<number> {
  // Fetch recent counted downloads
  const logs = await fsQuery('downloadLogs',
    [
      { field: 'counted',      op: 'EQUAL',              value: { booleanValue: true } },
      { field: 'downloadedAt', op: 'GREATER_THAN_OR_EQUAL', value: { timestampValue: oneDayAgo } },
    ],
    500,
  );

  // Group downloads by paperId
  const byPaper = new Map<string, string[]>(); // paperId → [downloadedBy UIDs]
  for (const entry of logs) {
    const doc     = entry.document;
    const paperId = fsVal(doc, 'paperId');
    const uid     = fsVal(doc, 'downloadedBy');
    if (!paperId || !uid) continue;
    const arr = byPaper.get(paperId) ?? [];
    arr.push(uid);
    byPaper.set(paperId, arr);
  }

  let flags = 0;
  const oneDayAgoMs = new Date(oneDayAgo).getTime();

  for (const [paperId, downloaderUids] of byPaper) {
    if (downloaderUids.length < 10) continue; // not enough volume to care

    // Check what fraction of downloader accounts were created in last 24h
    let newAccountCount = 0;
    // Sample up to 20 UIDs to avoid too many Firestore reads per scan
    const sample = downloaderUids.slice(0, 20);
    for (const uid of sample) {
      const userDoc = await fsGet(`users/${uid}`);
      // Firebase stores createdAt as ISO or epoch ms; users/{uid} doesn't have createdAt by default
      // We stored it indirectly — skip if not available, don't block on this
      const createdAt = fsVal(userDoc, 'createdAt');
      if (createdAt && new Date(createdAt).getTime() > oneDayAgoMs) {
        newAccountCount++;
      }
    }

    const newAccountFraction = newAccountCount / sample.length;
    if (newAccountFraction >= 0.8) {
      const paperDoc = await fsGet(`questionPapers/${paperId}`);
      const uploaderUid = fsVal(paperDoc, 'uploadedBy') ?? 'unknown';
      await flagUploader(uploaderUid, `patternB_${paperId}_${Date.now()}`, {
        pattern:             'B_new_account_cluster',
        paperId,
        totalDownloads:      downloaderUids.length,
        newAccountFraction:  Math.round(newAccountFraction * 100),
        windowHours:         24,
      });
      flags++;
    }
  }
  return flags;
}

/**
 * Pattern C: Current hour download rate ≥5× the 7-day rolling average.
 */
async function detectPatternC(oneHourAgo: string, sevenDaysAgo: string): Promise<number> {
  const [hourLogs, weekLogs] = await Promise.all([
    fsQuery('downloadLogs',
      [
        { field: 'counted',      op: 'EQUAL',              value: { booleanValue: true } },
        { field: 'downloadedAt', op: 'GREATER_THAN_OR_EQUAL', value: { timestampValue: oneHourAgo } },
      ],
      500,
    ),
    fsQuery('downloadLogs',
      [
        { field: 'counted',      op: 'EQUAL',              value: { booleanValue: true } },
        { field: 'downloadedAt', op: 'GREATER_THAN_OR_EQUAL', value: { timestampValue: sevenDaysAgo } },
      ],
      1000,
    ),
  ]);

  // Count hourly downloads per paper
  const hourCount  = new Map<string, number>();
  const weekCount  = new Map<string, number>();

  for (const e of hourLogs) {
    const p = fsVal(e.document, 'paperId');
    if (p) hourCount.set(p, (hourCount.get(p) ?? 0) + 1);
  }
  for (const e of weekLogs) {
    const p = fsVal(e.document, 'paperId');
    if (p) weekCount.set(p, (weekCount.get(p) ?? 0) + 1);
  }

  let flags = 0;
  for (const [paperId, hourDownloads] of hourCount) {
    if (hourDownloads < 10) continue; // noise threshold
    const weekTotal    = weekCount.get(paperId) ?? 0;
    const weeklyAvgHr  = weekTotal / (7 * 24); // avg downloads per hour over 7 days
    if (weeklyAvgHr > 0 && hourDownloads >= weeklyAvgHr * 5) {
      const paperDoc = await fsGet(`questionPapers/${paperId}`);
      const uploaderUid = fsVal(paperDoc, 'uploadedBy') ?? 'unknown';
      await flagUploader(uploaderUid, `patternC_${paperId}_${Date.now()}`, {
        pattern:         'C_download_spike',
        paperId,
        hourDownloads,
        weeklyAvgHourly: Math.round(weeklyAvgHr * 100) / 100,
        spikeMultiple:   Math.round((hourDownloads / weeklyAvgHr) * 10) / 10,
      });
      flags++;
    }
  }
  return flags;
}

// ─────────────────────────────────────────────────────────────────────────────
// Handler
// ─────────────────────────────────────────────────────────────────────────────

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  // Only GET (Vercel cron always sends GET)
  if (req.method !== 'GET') {
    res.statusCode = 405;
    res.end('Method Not Allowed');
    return;
  }

  // Validate cron secret if configured
  if (CRON_SECRET) {
    const authHeader = req.headers['authorization'] ?? '';
    if (authHeader !== `Bearer ${CRON_SECRET}`) {
      res.statusCode = 401;
      res.end('Unauthorized');
      return;
    }
  }

  const now          = Date.now();
  const oneHourAgo   = new Date(now - 60 * 60 * 1000).toISOString();
  const oneDayAgo    = new Date(now - 24 * 60 * 60 * 1000).toISOString();
  const sevenDaysAgo = new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString();

  console.log('[FraudScan] Starting hourly fraud scan…');

  const [flagsA, flagsB, flagsC] = await Promise.allSettled([
    detectPatternA(oneHourAgo),
    detectPatternB(oneDayAgo),
    detectPatternC(oneHourAgo, sevenDaysAgo),
  ]).then(results => results.map(r => r.status === 'fulfilled' ? r.value : 0));

  const totalFlags = (flagsA as number) + (flagsB as number) + (flagsC as number);
  console.log(`[FraudScan] Done. Pattern A: ${flagsA}, B: ${flagsB}, C: ${flagsC}. Total flags: ${totalFlags}`);

  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({
    scannedAt: new Date().toISOString(),
    flags: { patternA: flagsA, patternB: flagsB, patternC: flagsC, total: totalFlags },
  }));
}
