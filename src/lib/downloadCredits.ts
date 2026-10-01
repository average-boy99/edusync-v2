/**
 * downloadCredits.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Download credit economy for the EduSync question paper repository.
 *
 * ── How the economy works ────────────────────────────────────────────────────
 *
 * BASE QUOTA:
 *   Every user gets 15 free counted downloads per rolling 30-day window.
 *   No account, no upload, no credit card required. After 15, they must earn
 *   credits by contributing papers.
 *
 * EARNING CREDITS BY UPLOADING:
 *   Uploading a paper awards download credits based on originality and
 *   whether the account has already uploaded the same paper before.
 *
 *   │  Scenario                                        │ Credits awarded │
 *   ├──────────────────────────────────────────────────┼─────────────────┤
 *   │  Original paper (similarity < 40%)               │      +5         │
 *   │  Partial duplicate (40–84% similar)              │      +2         │
 *   │  High duplicate (≥85%), different uploader       │      +1         │
 *   │  Self re-upload (own paper, 1st repeat)          │      +1         │
 *   │  Self re-upload (own paper, 2nd+ repeat)         │       0         │
 *   └──────────────────────────────────────────────────┴─────────────────┘
 *
 *   Diminishing returns per self-upload prevent gaming the system by uploading
 *   the same file repeatedly.
 *
 * EARNINGS MILESTONES (per paper, counted downloads only):
 *   Downloads reaching each milestone trigger a ₹ credit to the uploader.
 *   Only fraud-filtered "counted" downloads advance the meter.
 *
 *   │  Milestone  │ ₹ awarded at milestone │ Cumulative max per paper │
 *   ├─────────────┼───────────────────────┼──────────────────────────┤
 *   │     25 dls  │         ₹5            │         ₹5               │
 *   │    100 dls  │        ₹15            │        ₹20               │
 *   │    250 dls  │        ₹25            │        ₹45               │
 *   │    500 dls  │        ₹35            │        ₹80               │
 *   │   1000 dls  │        ₹50            │       ₹130               │
 *   └─────────────┴───────────────────────┴──────────────────────────┘
 *
 *   Max earnings per paper: ₹130. To reach the ₹500 payout threshold, a
 *   contributor needs ~4 genuinely popular papers. This makes fraud
 *   economically unattractive — you need sustained real engagement, not
 *   a single burst of fake downloads.
 *
 * PAYOUT THRESHOLD:
 *   Earnings are accumulated. When `pendingPayout >= PAYOUT_THRESHOLD (₹500)`,
 *   the payout is flagged for admin review. No auto-transfer; manual review
 *   before first payout of any new contributor.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 */

// ── Constants ────────────────────────────────────────────────────────────────

/** Free downloads per user per rolling window (no upload required). */
export const BASE_DOWNLOAD_QUOTA = 15;

/** How many days the base quota window spans. */
export const BASE_WINDOW_DAYS = 30;

/** ₹ balance that triggers a payout review. */
export const PAYOUT_THRESHOLD = 500;

/** Minimum account age in milliseconds before downloads are counted (120 hours = 5 days). */
export const MIN_ACCOUNT_AGE_MS = 120 * 60 * 60 * 1000;

/** IKGPTU roll number regex: 7 digits / course / branch / year */
export const IKGPTU_ROLL_REGEX = /^\d{7}\/[A-Za-z.]+\/[A-Za-z]+\/\d{4}$/;

// ── Credit award table ───────────────────────────────────────────────────────

export const UPLOAD_CREDITS = {
  /** Genuinely original paper (similarity < 40%) */
  original: 5,
  /** Partial duplicate (40–84% similar) */
  partialDuplicate: 2,
  /** High duplicate (≥85%), uploaded by a DIFFERENT user previously */
  highDuplicateOther: 1,
  /** Same user uploading their OWN paper again (first repeat) */
  selfReuploadFirst: 1,
  /** Same user uploading their OWN paper again (2nd+ repeat) — no reward */
  selfReuploadRepeat: 0,
} as const;

// ── Earnings milestones ──────────────────────────────────────────────────────

export interface EarningsMilestone {
  downloads: number;
  earnRupees: number;
}

export const EARNINGS_MILESTONES: readonly EarningsMilestone[] = [
  { downloads: 25,   earnRupees: 5  },
  { downloads: 100,  earnRupees: 15 },
  { downloads: 250,  earnRupees: 25 },
  { downloads: 500,  earnRupees: 35 },
  { downloads: 1000, earnRupees: 50 },
];

/** Maximum ₹ a single paper can ever earn. */
export const MAX_EARNINGS_PER_PAPER = EARNINGS_MILESTONES.reduce(
  (sum, m) => sum + m.earnRupees,
  0,
);

// ── Pure helper functions (no Firestore deps — safe to call anywhere) ────────

/**
 * Decide how many download credits to award for an upload, based on
 * the duplicate checker result and self-duplicate history.
 *
 * @param similarityScore  0–100 score from the Gemini duplicate checker
 * @param isSelfDuplicate  true if the most-similar paper was also uploaded by this user
 * @param selfDuplicateCount  how many times this user has already uploaded this paper (0 = first time)
 */
export function computeUploadCredits(params: {
  similarityScore: number;
  isSelfDuplicate: boolean;
  selfDuplicateCount: number;
}): number {
  const { similarityScore, isSelfDuplicate, selfDuplicateCount } = params;

  if (isSelfDuplicate) {
    // First self-re-upload earns 1, subsequent earns 0
    return selfDuplicateCount === 0
      ? UPLOAD_CREDITS.selfReuploadFirst
      : UPLOAD_CREDITS.selfReuploadRepeat;
  }

  if (similarityScore < 40)  return UPLOAD_CREDITS.original;
  if (similarityScore < 85)  return UPLOAD_CREDITS.partialDuplicate;
  return UPLOAD_CREDITS.highDuplicateOther;
}

/**
 * Compute total ₹ earned for a paper given its current counted download count.
 * This is purely additive — sum of all milestone rewards reached so far.
 */
export function computePaperEarnings(downloadCount: number): number {
  return EARNINGS_MILESTONES.filter(m => downloadCount >= m.downloads)
    .reduce((sum, m) => sum + m.earnRupees, 0);
}

/**
 * Returns the NEXT milestone the paper hasn't reached yet, or null if at max.
 */
export function getNextMilestone(downloadCount: number): EarningsMilestone | null {
  return EARNINGS_MILESTONES.find(m => downloadCount < m.downloads) ?? null;
}

/**
 * Returns only the NEW milestone reward triggered by going from
 * `previousCount` to `newCount`. Returns 0 if no new milestone was crossed.
 * Used server-side to award incremental earnings.
 */
export function computeNewMilestoneEarnings(
  previousCount: number,
  newCount: number,
): number {
  return EARNINGS_MILESTONES
    .filter(m => previousCount < m.downloads && newCount >= m.downloads)
    .reduce((sum, m) => sum + m.earnRupees, 0);
}

/**
 * Human-readable label for a credit count.
 * @example creditLabel(1) → "1 download"
 * @example creditLabel(5) → "5 downloads"
 */
export function creditLabel(n: number): string {
  return `${n} download${n !== 1 ? 's' : ''}`;
}

/**
 * Returns a CSS colour class (Tailwind) for a similarity score badge.
 */
export function similarityColour(score: number): {
  bg: string; text: string; border: string;
} {
  if (score >= 80) return { bg: 'bg-red-500/10',   text: 'text-red-400',   border: 'border-red-500/20'   };
  if (score >= 40) return { bg: 'bg-amber-500/10', text: 'text-amber-400', border: 'border-amber-500/20' };
  return              { bg: 'bg-green-500/10',  text: 'text-green-400',  border: 'border-green-500/20'  };
}
