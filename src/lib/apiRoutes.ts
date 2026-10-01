/**
 * apiRoutes.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Central registry of all API endpoints consumed by IKGPTU Attendance System.
 *
 * Why this exists:
 *  IKGPTU Attendance System is a client-side SPA that calls three categories of APIs:
 *
 *   1. Internal (Vercel Serverless Functions) — versioned under /api/v1/
 *   2. Firebase SDK calls  — no HTTP URL; versioned by SDK package version
 *   3. External APIs       — Cloudinary, Gemini; third-party versioning
 *
 *  Keeping all URLs in one place means:
 *   - Upgrading to /api/v2/ is a one-line change per endpoint
 *   - No hardcoded strings scattered across components
 *   - Easy to spot when a third-party URL changes
 *
 * Usage:
 *   import { API } from '../lib/apiRoutes';
 *   fetch(API.internal.health)
 *   fetch(API.external.cloudinaryUpload(cloudName))
 * ─────────────────────────────────────────────────────────────────────────────
 */

/** Current API version prefix for all internal Vercel serverless functions. */
export const API_VERSION = 'v1' as const;

/** Base prefix for all internal API routes. Change here to upgrade globally. */
export const API_BASE = `/api/${API_VERSION}` as const;

/**
 * All API endpoint definitions, grouped by origin.
 *
 * ── Internal ──────────────────────────────────────────────────────────────────
 * These are Vercel Serverless Functions living in api/v1/*.ts.
 * They run server-side, so sensitive keys (Gemini, etc.) can be kept there
 * instead of in the browser bundle.
 *
 * ── External ──────────────────────────────────────────────────────────────────
 * Third-party APIs. Versioning is controlled by the vendor; we track the
 * exact URL version here so bumps are visible in code review.
 */
export const API = {
  /**
   * Internal: Vercel Serverless Functions at /api/v1/...
   *
   * These are the correct home for future features that need server-side keys:
   *   - Gemini AI proxy (hides VITE_GEMINI_API_KEY from browser)
   *   - Firebase Admin SDK calls
   *   - Webhook receivers
   */
  internal: {
    /** GET /api/v1/health — liveness probe */
    health: `${API_BASE}/health`,

    /** POST /api/v1/gemini/analyze — Gemini Vision/text proxy with key rotation */
    geminiAnalyze: `${API_BASE}/gemini/analyze`,

    /** POST /api/v1/cloudinary/sign — Cloudinary signature generator */
    cloudinarySign: `${API_BASE}/cloudinary/sign`,

    /**
     * POST /api/v1/papers/download
     * Anti-fraud download gate. Call before opening any paper.
     * Returns { allowed, counted, reason, newCredits, milestoneEarned }.
     */
    paperDownload: `${API_BASE}/papers/download`,

    /**
     * GET /api/v1/papers/fraud-scan
     * Hourly cron job — Layer 4 suspicious pattern detection.
     * Normally triggered automatically by Vercel's cron scheduler.
     */
    fraudScan: `${API_BASE}/papers/fraud-scan`,
  },

  /**
   * External: Third-party APIs.
   * Cloudinary and Gemini are currently called directly from the browser.
   * Track their versioned URLs here for easy future migration to server proxy.
   */
  external: {
    /**
     * Cloudinary auto-upload endpoint.
     * Current vendor version: v1_1 (unchanged since 2020 — stable).
     * @param cloudName - Your Cloudinary cloud name from VITE_CLOUDINARY_CLOUD_NAME
     */
    cloudinaryUpload: (cloudName: string) =>
      `https://api.cloudinary.com/v1_1/${cloudName}/auto/upload`,

    /**
     * Gemini API — called via @google/genai SDK (model: gemini-2.0-flash).
     * The SDK handles versioning internally; track the model name here.
     */
    geminiModel: 'gemini-2.5-flash' as const,
  },
} as const;

/**
 * Type helper — extract the type of any API path for use in typed fetch wrappers.
 * @example
 *   function typedFetch(url: InternalApiPath, ...) {}
 */
export type InternalApiPath = typeof API.internal[keyof typeof API.internal];
