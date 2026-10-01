/**
 * rateLimiter.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Client-side sliding-window rate limiter backed by localStorage.
 *
 * Purpose: Prevent accidental/malicious billing abuse of external AI APIs
 * (Gemini, Cloudinary) that use keys exposed in the client JS bundle.
 *
 * Design:
 *  - Each "action" tracks an array of UTC timestamps in localStorage.
 *  - On each call attempt, timestamps older than `windowMs` are pruned.
 *  - If the remaining count >= maxCalls, the call is BLOCKED and the caller
 *    receives a typed RateLimitError with how long to wait.
 *  - Persists across tab refreshes; resets naturally as the window slides.
 *
 * Limitations:
 *  - A determined user can clear localStorage to bypass this.
 *  - This is a defence-in-depth measure; the gold-standard fix is a
 *    server-side proxy that never exposes the API key to the browser.
 * ─────────────────────────────────────────────────────────────────────────────
 */

// ─── Config ───────────────────────────────────────────────────────────────────

export interface RateLimitConfig {
  /** Human-readable label for this action (used in error messages) */
  label: string;
  /** Maximum number of calls allowed within the window */
  maxCalls: number;
  /** Rolling window duration in milliseconds */
  windowMs: number;
  /** localStorage key used to persist timestamps */
  storageKey: string;
}

/**
 * Central registry of all rate-limited actions.
 * Tune these values here — they are the single source of truth.
 */
export const RATE_LIMITS = {
  /** Gemini AI column-mapping calls (expensive, billed per token) */
  gemini: {
    label: 'AI analysis',
    maxCalls: 5,
    windowMs: 60_000,      // 5 calls per 60 seconds
    storageKey: 'rl_gemini',
  } satisfies RateLimitConfig,

  /** Cloudinary file uploads (assignment submissions, question papers) */
  cloudinary: {
    label: 'file upload',
    maxCalls: 10,
    windowMs: 60_000,      // 10 uploads per 60 seconds
    storageKey: 'rl_cloudinary',
  } satisfies RateLimitConfig,

  /**
   * Question paper downloads — client-side pre-check only.
   * The server (api/v1/papers/download.ts) is the authoritative rate limiter;
   * this gives instant UX feedback without a network round-trip.
   * Limit: 3 counted downloads per hour (mirrors the server-side rule).
   */
  download: {
    label: 'paper download',
    maxCalls: 3,
    windowMs: 60 * 60_000,  // 3 per hour
    storageKey: 'rl_download',
  } satisfies RateLimitConfig,
} as const;

// ─── Custom error class ───────────────────────────────────────────────────────

/**
 * Thrown when a rate limit is exceeded.
 * Callers should check `err.name === 'RateLimitError'` to distinguish this
 * from generic network / API errors.
 */
export class RateLimitError extends Error {
  /** Milliseconds until the oldest request in the window expires */
  readonly resetInMs: number;
  /** Canonical name — use for isinstance-style checks */
  override readonly name = 'RateLimitError';

  constructor(message: string, resetInMs: number) {
    super(message);
    this.resetInMs = resetInMs;
  }
}

// ─── Result type ──────────────────────────────────────────────────────────────

export interface RateLimitResult {
  /** Whether the call is permitted */
  allowed: boolean;
  /** How many more calls are allowed in the current window */
  remaining: number;
  /** Milliseconds until at least one slot opens (0 if allowed) */
  resetInMs: number;
}

// ─── Core implementation ──────────────────────────────────────────────────────

/**
 * Check if an action is within its rate limit.
 *
 * Call this BEFORE making the actual API request.
 * If `allowed` is false, the caller should throw or display an error.
 *
 * This function does NOT throw — it returns a result object so the caller
 * has full control over UX (toast, error state, redirect, etc.).
 *
 * @example
 * const check = checkRateLimit(RATE_LIMITS.gemini);
 * if (!check.allowed) {
 *   throw new RateLimitError(`Too many requests. Wait ${Math.ceil(check.resetInMs / 1000)}s.`, check.resetInMs);
 * }
 */
export function checkRateLimit(config: RateLimitConfig): RateLimitResult {
  const now = Date.now();

  // Read existing timestamps from localStorage
  let timestamps: number[] = [];
  try {
    const raw = localStorage.getItem(config.storageKey);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        timestamps = parsed as number[];
      }
    }
  } catch {
    // localStorage may be unavailable (private mode, storage full).
    // Fail open — allow the call rather than breaking the UX.
    return { allowed: true, remaining: config.maxCalls - 1, resetInMs: 0 };
  }

  // Prune timestamps that have slid out of the window
  const windowStart = now - config.windowMs;
  const active = timestamps.filter(t => t > windowStart);

  if (active.length >= config.maxCalls) {
    // Oldest active timestamp determines when the next slot opens
    const oldest = Math.min(...active);
    const resetInMs = oldest + config.windowMs - now;

    return {
      allowed: false,
      remaining: 0,
      resetInMs: Math.max(0, resetInMs),
    };
  }

  // Within limit — record this call and persist
  const updated = [...active, now];
  try {
    localStorage.setItem(config.storageKey, JSON.stringify(updated));
  } catch {
    // If write fails, still allow the call (non-fatal)
  }

  return {
    allowed: true,
    remaining: config.maxCalls - updated.length,
    resetInMs: 0,
  };
}

/**
 * Convenience wrapper that throws a `RateLimitError` if the limit is exceeded.
 * Use this when you want to propagate the error up the call stack.
 *
 * @throws {RateLimitError} when rate limit is exceeded
 */
export function enforceRateLimit(config: RateLimitConfig): void {
  const result = checkRateLimit(config);
  if (!result.allowed) {
    const secs = Math.ceil(result.resetInMs / 1000);
    throw new RateLimitError(
      `${config.label} limit reached (${config.maxCalls} per ${config.windowMs / 1000}s). ` +
      `Please wait ${secs} second${secs !== 1 ? 's' : ''}.`,
      result.resetInMs,
    );
  }
}

/**
 * Returns the current usage stats for a rate-limited action without
 * recording a new call. Useful for displaying remaining quota in the UI.
 */
export function getRateLimitStatus(config: RateLimitConfig): {
  used: number;
  remaining: number;
  resetInMs: number;
} {
  const now = Date.now();
  let timestamps: number[] = [];
  try {
    const raw = localStorage.getItem(config.storageKey);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) timestamps = parsed as number[];
    }
  } catch { /* fail open */ }

  const windowStart = now - config.windowMs;
  const active = timestamps.filter(t => t > windowStart);
  const oldest = active.length > 0 ? Math.min(...active) : 0;

  return {
    used: active.length,
    remaining: Math.max(0, config.maxCalls - active.length),
    resetInMs: active.length >= config.maxCalls
      ? Math.max(0, oldest + config.windowMs - now)
      : 0,
  };
}
