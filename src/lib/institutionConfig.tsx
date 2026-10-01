/**
 * institutionConfig.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Single source of truth for all institution-specific configuration values.
 *
 * The HOD (admin) can edit these values from the Admin Panel → Settings tab.
 * They are stored in Firestore at `system/institutionConfig` and broadcast
 * in real-time to all connected clients via React Context + onSnapshot.
 *
 * Usage anywhere in the app:
 *   const config = useInstitutionConfig();
 *   // config.instituteName, config.maxMarksPerExam, etc.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { createContext, useContext, useEffect, useState, ReactNode } from 'react';
import { doc, onSnapshot, setDoc } from 'firebase/firestore';
import { db } from './firebase';
import { EvaluationPaperConfig, PaperAggregationMethod } from '../types';
export type { EvaluationPaperConfig, PaperAggregationMethod };

// ─── Attendance grading ladder entry ─────────────────────────────────────────

export interface AttendanceLadderEntry {
  /** Minimum attendance % to earn this many marks */
  minPct: number;
  /** Marks awarded */
  marks: number;
}

// ─── Default 4-Paper Annual Evaluation Configuration ──────────────────────────

export const DEFAULT_EVALUATION_PAPERS: EvaluationPaperConfig[] = [
  {
    id: 'paper_1',
    name: 'Paper 1 (Mid-Term 1 / UT-1)',
    shortCode: 'P1',
    maxMarks: 25,
    weight: 1,
    termLabel: 'Term 1',
    assignmentCount: 2,
    assignmentMaxMarks: 10,
  },
  {
    id: 'paper_2',
    name: 'Paper 2 (Mid-Term 2 / UT-2)',
    shortCode: 'P2',
    maxMarks: 25,
    weight: 1,
    termLabel: 'Term 2',
    assignmentCount: 3,
    assignmentMaxMarks: 10,
  },
  {
    id: 'paper_3',
    name: 'Paper 3 (Mid-Term 3 / UT-3)',
    shortCode: 'P3',
    maxMarks: 25,
    weight: 1,
    termLabel: 'Term 3',
    assignmentCount: 2,
    assignmentMaxMarks: 10,
  },
  {
    id: 'paper_4',
    name: 'Paper 4 (Pre-Final / UT-4)',
    shortCode: 'P4',
    maxMarks: 25,
    weight: 1,
    termLabel: 'Term 4',
    assignmentCount: 4,
    assignmentMaxMarks: 10,
  },
];

// ─── Institution config shape ─────────────────────────────────────────────────

export interface InstitutionConfig {
  /** Short name of the institute, e.g. "IKGPTU" */
  instituteName: string;
  /** Subtitle shown below the institute name, e.g. "Attendance Management System" */
  instituteSubtitle: string;
  /**
   * URL of the institute logo (hosted on Cloudinary or any public CDN).
   * Falls back to "/ptu-logo.png" when empty.
   */
  logoUrl: string;

  /** Name used for mid-semester tests, e.g. "MST", "UT", "CA" */
  examName: string;
  /** Maximum marks per MST/test exam */
  maxMarksPerExam: number;
  /** Maximum marks for the final/end-semester paper */
  maxFinalMarks: number;
  /** Maximum total internal marks (Att + Exam Avg + Assignment) */
  maxTotalInternal: number;
  /** Maximum marks for attendance component */
  maxAttendanceMarks: number;
  /** Maximum marks for assignment component */
  maxAssignmentMarks: number;

  /**
   * Grade formula weights for Total Internal calculation.
   * Preserved for backward compatibility.
   */
  mst1Weight: number;
  mst2Weight: number;
  assignmentWeight: number;
  attendanceWeight: number;

  /**
   * Dynamic evaluation paper list (e.g. 4 papers in an academic year).
   */
  evaluationPapers: EvaluationPaperConfig[];

  /** How paper marks are combined together */
  paperAggregationMethod: PaperAggregationMethod;

  /** When paperAggregationMethod is 'best_n', count top N papers */
  bestPaperCount?: number;

  /**
   * Assignment association mode:
   * - 'course_global': all course assignments contribute to single assignment pool
   * - 'per_paper': assignments are tagged per paper with dedicated count & marks
   */
  assignmentMode: 'course_global' | 'per_paper';

  /** Multiplier weight for the paper exam component in the total internal grade */
  paperTotalWeight: number;

  /**
   * Admin-configurable paper type options shown in the Upload Paper modal
   * and in the filter panel. Each entry has:
   *   - `value`: stored in Firestore on each paper document (e.g. "MST1")
   *   - `label`: shown in the UI (e.g. "MST 1 (Mid Semester Test 1)")
   */
  paperTypes: { value: string; label: string }[];

  /**
   * Minimum attendance % required to earn any marks (below this → 0 marks).
   * Also used as the "low attendance" warning threshold across all UI.
   */
  minAttendancePercent: number;

  /**
   * Grading ladder — ordered descending by minPct.
   * The first entry whose minPct ≤ actual% wins.
   * Example default: [{minPct:96,marks:6},{minPct:91,marks:5},...]
   */
  attendanceGradingLadder: AttendanceLadderEntry[];
}

// ─── Defaults (original IKGPTU values + 4-paper standard) ─────────────────────

export const DEFAULT_CONFIG: InstitutionConfig = {
  instituteName: 'IKGPTU',
  instituteSubtitle: 'Attendance Management System',
  logoUrl: '',  // empty = use /ptu-logo.png

  examName: 'MST',
  maxMarksPerExam: 24,
  maxFinalMarks: 60,
  maxTotalInternal: 40,
  maxAttendanceMarks: 6,
  maxAssignmentMarks: 10,

  // Formula weights — default 1 = standard IKGPTU formula
  mst1Weight: 1,
  mst2Weight: 1,
  assignmentWeight: 1,
  attendanceWeight: 1,

  // Multi-paper evaluation defaults (4 papers)
  evaluationPapers: DEFAULT_EVALUATION_PAPERS,
  paperAggregationMethod: 'equal_average',
  bestPaperCount: 3,
  assignmentMode: 'per_paper',
  paperTotalWeight: 1,

  paperTypes: [
    { value: 'MST1', label: 'MST 1 (Mid Semester Test 1)' },
    { value: 'MST2', label: 'MST 2 (Mid Semester Test 2)' },
    { value: 'Final', label: 'Final Examination' },
  ],

  minAttendancePercent: 75,

  attendanceGradingLadder: [
    { minPct: 96, marks: 6 },
    { minPct: 91, marks: 5 },
    { minPct: 86, marks: 4 },
    { minPct: 81, marks: 3 },
    { minPct: 75, marks: 2 },
    // Below minAttendancePercent (75%) → 0 marks (handled in attMarksFromPct)
  ],
};

// ─── Helper: compute attendance marks from % using a ladder ──────────────────

/**
 * Given an attendance percentage and a grading ladder, returns the marks.
 * Ladder entries must be sorted DESCENDING by minPct.
 * If pct is below the lowest entry's minPct, returns 0.
 */
export function attMarksFromPct(
  pct: number,
  ladder: AttendanceLadderEntry[] = DEFAULT_CONFIG.attendanceGradingLadder,
): number {
  for (const entry of ladder) {
    if (pct >= entry.minPct) return entry.marks;
  }
  return 0;
}

// ─── Firestore path ───────────────────────────────────────────────────────────

const CONFIG_DOC_PATH = { collection: 'system', doc: 'institutionConfig' };

// ─── React Context ────────────────────────────────────────────────────────────

const InstitutionConfigContext = createContext<InstitutionConfig>(DEFAULT_CONFIG);

// ─── Provider ────────────────────────────────────────────────────────────────

interface ProviderProps { children: ReactNode; }

export function InstitutionConfigProvider({ children }: ProviderProps) {
  const [config, setConfig] = useState<InstitutionConfig>(DEFAULT_CONFIG);

  useEffect(() => {
    const ref = doc(db, CONFIG_DOC_PATH.collection, CONFIG_DOC_PATH.doc);
    const unsub = onSnapshot(ref, (snap) => {
      if (snap.exists()) {
        // Merge with defaults so any missing fields fall back gracefully
        const data = snap.data() as Partial<InstitutionConfig>;
        const evaluationPapers = (data.evaluationPapers && data.evaluationPapers.length > 0)
          ? data.evaluationPapers
          : DEFAULT_EVALUATION_PAPERS;
        setConfig({
          ...DEFAULT_CONFIG,
          ...data,
          evaluationPapers,
        });
      }
      // If doc doesn't exist yet, keep defaults
    }, (err) => {
      console.warn('[InstitutionConfig] Could not load config, using defaults:', err);
    });
    return () => unsub();
  }, []);

  return (
    <InstitutionConfigContext.Provider value={config}>
      {children}
    </InstitutionConfigContext.Provider>
  );
}

// ─── Hook ────────────────────────────────────────────────────────────────────

/** Returns the current institution config. Updates in real-time when admin edits it. */
export function useInstitutionConfig(): InstitutionConfig {
  return useContext(InstitutionConfigContext);
}

// ─── Save helper (used by AdminPanel) ────────────────────────────────────────

/**
 * Persist the full config to Firestore.
 * Only the admin (HOD) should call this.
 */
export async function saveInstitutionConfig(config: InstitutionConfig): Promise<void> {
  const ref = doc(db, CONFIG_DOC_PATH.collection, CONFIG_DOC_PATH.doc);
  await setDoc(ref, config, { merge: true });
}
