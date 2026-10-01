/**
 * api/v1/health.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Vercel Serverless Function — Health Check Endpoint
 *
 * Route: GET /api/v1/health
 *
 * This is the canonical "is the server alive?" endpoint.
 * It's also the proof-of-concept that the /api/v1/ versioning namespace
 * is wired up correctly in vercel.json and is NOT swallowed by the SPA rewrite.
 *
 * Why it exists:
 *  - Validates that the Vercel function routing is working
 *  - Provides a stable endpoint for uptime monitors (UptimeRobot, Betterstack, etc.)
 *  - Establishes the /api/v1/ prefix convention for all future backend functions
 *    (e.g., a Gemini proxy would live at /api/v1/ai/map-headers)
 *
 * Future endpoints follow the same pattern:
 *   api/v1/ai/map-headers.ts   → POST /api/v1/ai/map-headers
 *   api/v1/auth/validate.ts    → GET  /api/v1/auth/validate
 * ─────────────────────────────────────────────────────────────────────────────
 */

import type { IncomingMessage, ServerResponse } from 'http';

export default function handler(req: IncomingMessage, res: ServerResponse) {
  // Only allow GET
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'Method Not Allowed' }));
    return;
  }

  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({
    status: 'ok',
    version: 'v1',
    service: 'ikgptu attendance system-api',
    timestamp: new Date().toISOString(),
  }));
}
