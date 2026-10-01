/**
 * spreadsheetAI.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Elder-Child Learning System for spreadsheet header normalization.
 *
 * Elder  = Gemini AI      (called when local isn't confident enough)
 * Child  = IndexedDB model (learns from every import; eventually works alone)
 *           + Firestore cloud sync (same weights follow the teacher across
 *             all devices — stored under users/{uid}/learned_mappings/)
 *
 * Reward rule:
 *   ✅ Correct prediction  → weight += 0.10
 *   ❌ Wrong  prediction   → weight -= 0.20
 *   Both clamped to [0, 1]
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { GoogleGenAI } from '@google/genai';
import { db, auth } from './firebase';
import {
  doc, getDoc, setDoc, getDocs,
  collection,
} from 'firebase/firestore';
import { enforceRateLimit, RATE_LIMITS } from './rateLimiter';
import { API } from './apiRoutes';
import { attMarksFromPct as attMarksFromPctConfig, type AttendanceLadderEntry } from './institutionConfig';

// ─── Field importance ────────────────────────────────────────────────────────

export type FieldImportance = 'critical' | 'support' | 'derived';

export interface StandardField {
  name: string;
  keywords: string[];
  importance: FieldImportance;
}

/**
 * Master list of standard column definitions.
 * - critical  → calculable fields with highest importance (shown in red)
 * - support   → identifier fields (shown in yellow)
 * - derived   → auto-computed, never imported (shown in green)
 */
export const STANDARD_FIELDS: StandardField[] = [
  {
    name: 'Roll No',
    keywords: [
      'roll', 'roll no', 'roll number', 'rollno', 'sr', 'sr no', 's.no', 'sno',
      'enrollment', 'enroll no', 'reg no', 'registration', 'student id', 'id no',
      'serial', 'serial no', 'uni roll no', 'uni .roll no', 'university roll',
      'univ roll', 'univ. roll', 'roll no.', 'roll nos', 'exam roll',
    ],
    importance: 'support',
  },
  {
    name: 'Name',
    keywords: [
      'name', 'student name', 'full name', 'student', 'pupil', 'pupil name',
      'candidate', 'candidate name', 'students', 'student\'s name',
    ],
    importance: 'support',
  },
  {
    name: 'MST 1',
    keywords: [
      'mst1', 'mst 1', 'mst-1', 'mst-1 marks', 'mst 1 marks', 'mst1 marks',
      'mid 1', 'mid-1', 'mid term 1', 'midterm1', 'midterm 1',
      'internal 1', 'internal-1', 'internal1', 'test 1', 'ut1', 'unit test 1',
      'ct1', 'class test 1', 'first internal', 'term1', 'term 1',
      'mid sem 1', 'mid sem test 1', 'midsem1',
    ],
    importance: 'critical',
  },
  {
    name: 'MST 2',
    keywords: [
      'mst2', 'mst 2', 'mst-2', 'mst-2 marks', 'mst 2 marks', 'mst2 marks',
      'mid 2', 'mid-2', 'mid term 2', 'midterm2', 'midterm 2',
      'internal 2', 'internal-2', 'internal2', 'test 2', 'ut2', 'unit test 2',
      'ct2', 'class test 2', 'second internal', 'term2', 'term 2',
      'mid sem 2', 'mid sem test 2', 'midsem2',
    ],
    importance: 'critical',
  },
  {
    name: 'Att (6)',
    keywords: [
      'att (6)', 'att(6)', 'att6', 'attendance marks', 'att marks', 'att. marks',
      'attendance (6)', 'attendance mark', 'att mark',
      'attendence marks', 'attendence marks out of 6', 'attendance marks out of 6',
      'att marks out of 6', 'attendance out of 6', 'marks out of 6',
    ],
    importance: 'critical',
  },
  {
    name: 'Assign. (10)',
    keywords: [
      // Only match SUMMARY/AVERAGE assignment columns here.
      // Individual assignments are matched to Assignment 1, Assignment 2, etc. below.
      'assign. (10)', 'assignment (10)', 'assignment marks',
      'average of assignments', 'average of assignments out of 10',
      'assignment out of 10', 'assignments out of 10',
      'avg of assignments', 'assignment avg', 'assignment average',
      'total assignment', 'assign total',
    ],
    importance: 'critical',
  },
  {
    name: 'Attendance %',
    keywords: [
      'attendance %', 'att %', 'att%', 'attendance percentage', 'present %',
      '% attendance', 'attendance', 'att. %', 'percentage', 'percent',
      'lecture percentage', 'att percentage',
    ],
    importance: 'support',
  },
  {
    name: 'Final (40)',
    keywords: [
      'final', 'total', 'grand total', 'total internal', 'final (40)',
      'final marks', 'internal total', 'total marks', 'overall',
      'internal marks', 'internal marks out of 40', 'marks out of 40',
      'total internal marks', 'final internal', 'internal out of 40',
    ],
    importance: 'support',
  },
  // ── Individual assignment columns (up to 5) ─────────────────────────────
  // These map individual submission marks; Assign.(10) is computed from them.
  {
    name: 'Assignment 1',
    keywords: [
      'assignment 1', 'assignment-1', 'assignment -1', 'assignment1',
      'assignment 1 marks', 'assignment -1 marks', 'assign 1', 'assign-1',
      'assignment no 1', 'assignment no. 1', 'assign. 1', 'hw1', 'hw 1',
    ],
    importance: 'critical',
  },
  {
    name: 'Assignment 2',
    keywords: [
      'assignment 2', 'assignment-2', 'assignment - 2', 'assignment2',
      'assignment 2 marks', 'assignment - 2 marks', 'assign 2', 'assign-2',
      'assignment no 2', 'assignment no. 2', 'assign. 2', 'hw2', 'hw 2',
    ],
    importance: 'critical',
  },
  {
    name: 'Assignment 3',
    keywords: [
      'assignment 3', 'assignment-3', 'assignment - 3', 'assignment3',
      'assignment 3 marks', 'assignment - 3 marks', 'assign 3', 'assign-3',
      'assignment no 3', 'assignment no. 3', 'assign. 3', 'hw3', 'hw 3',
    ],
    importance: 'critical',
  },
  {
    name: 'Assignment 4',
    keywords: [
      'assignment 4', 'assignment-4', 'assignment - 4', 'assignment4',
      'assignment 4 marks', 'assignment - 4 marks', 'assign 4', 'assign-4',
      'assignment no 4', 'assignment no. 4', 'assign. 4', 'hw4', 'hw 4',
    ],
    importance: 'critical',
  },
  {
    name: 'Assignment 5',
    keywords: [
      'assignment 5', 'assignment-5', 'assignment - 5', 'assignment5',
      'assignment 5 marks', 'assignment - 5 marks', 'assign 5', 'assign-5',
      'assignment no 5', 'assignment no. 5', 'assign. 5', 'hw5', 'hw 5',
    ],
    importance: 'critical',
  },
  // ── Lecture tracking columns (source for Attendance % formula) ───────────
  {
    name: 'Lectures Delivered',
    keywords: [
      'lectures delivered', 'total lectures', 'delivered', 'lecture delivered',
      'classes held', 'total classes', 'classes conducted', 'lect. delivered',
      'lect delivered', 'total lect', 'total lect.', 'conducted',
      'lectures taken', 'classes taken',
    ],
    importance: 'critical',
  },
  {
    name: 'Lectures Attended',
    keywords: [
      'lectures attended', 'attended', 'lecture attended', 'classes attended',
      'lect. attended', 'lect attended', 'present', 'classes present',
      'no. of lectures attended', 'no of classes attended',
      'total attended', 'student attendance',
    ],
    importance: 'critical',
  },
];

// ─── Locked columns + row recompute helper ───────────────────────────────────

/**
 * Column names that are READ-ONLY in the [Org] grid.
 * Formula-computed or protected — teacher cannot type into these cells.
 * They auto-update when any dependent editable column changes.
 */
export const LOCKED_COLUMN_NAMES = new Set([
  'Final MST',       // formula: avg(MST 1, MST 2)
  'Assign. (10)',    // formula: avg(Assignment 1..N)
  'Final (40)',      // formula: Att(6) + FinalMST + Assign.(10)
  'Att (6)',         // protected: attendance marks out of 6
  'Attendance %',   // formula: (Lectures Attended / Lectures Delivered) × 100
]);

/**
 * Maps an Attendance % value to the 0–6 marks grading scale:
 *   ≥ 96% → 6,  91–95% → 5,  86–90% → 4,
 *   81–85% → 3,  75–80% → 2,  <75% → 0
 *
 * Accepts an optional ladder from InstitutionConfig; falls back to defaults.
 */
export function attMarksFromPct(pct: number, ladder?: AttendanceLadderEntry[]): number {
  return attMarksFromPctConfig(pct, ladder);
}

/**
 * After a teacher edits any editable cell, call this to recompute
 * all FORMULA_COLUMNS in that row. Returns a NEW row array.
 * stdData is updated after each formula so downstream formulas
 * (e.g. Att(6) depending on Attendance %) get the fresh value.
 */
export function recomputeRow(headers: string[], values: any[]): any[] {
  const stdData: Record<string, any> = {};
  headers.forEach((h, ci) => { stdData[h] = values[ci]; });
  const result = [...values];
  headers.forEach((h, ci) => {
    const fc = FORMULA_COLUMNS.find(f => f.name === h);
    if (fc) {
      const computed = fc.compute(stdData);
      result[ci] = computed;
      stdData[h] = computed;   // update stdData so dependent formulas see this value
    }
  });
  return result;
}

export interface FormulaColumn {
  name: string;
  description: string;
  dependsOn: string[];
  compute: (row: Record<string, any>) => string | number;
}

export const FORMULA_COLUMNS: FormulaColumn[] = [
  // ── Formula 0: Attendance % from manual lecture data ─────────────────────
  {
    name: 'Attendance %',
    description: '(Lectures Attended ÷ Lectures Delivered) × 100',
    dependsOn: ['Lectures Attended', 'Lectures Delivered'],
    compute: (row) => {
      const attended  = parseFloat(row['Lectures Attended']);
      const delivered = parseFloat(row['Lectures Delivered']);
      if (isNaN(delivered) || isNaN(attended) || delivered === 0) return '';
      return Math.round((attended / delivered) * 1000) / 10;
    },
  },

  // ── Formula 1: Att(6) marks from Attendance % grading scale ─────────────
  {
    name: 'Att (6)',
    description: '96%+→6 | 91%→5 | 86%→4 | 81%→3 | 75%→2 | <75%→0',
    dependsOn: ['Attendance %'],
    compute: (row) => {
      const pct = parseFloat(row['Attendance %']);
      if (isNaN(pct)) return '';
      return attMarksFromPct(pct);
    },
  },

  // ── Formula 2: Average of both MST scores ────────────────────────────────
  {
    name: 'Final MST',
    description: '(MST 1 + MST 2) ÷ 2',
    dependsOn: ['MST 1', 'MST 2'],
    compute: (row) => {
      const m1 = parseFloat(row['MST 1']);
      const m2 = parseFloat(row['MST 2']);
      const has1 = !isNaN(m1);
      const has2 = !isNaN(m2);
      if (!has1 && !has2) return '';
      if (!has1) return m2;
      if (!has2) return m1;
      return Math.round(((m1 + m2) / 2) * 10) / 10;
    },
  },

  // ── Formula 2: Assign.(10) = average of all Assignment N columns ─────────
  //   If the teacher imports Assignment 1, Assignment 2, Assignment 3,
  //   this auto-computes their average capped at 10.
  //   dependsOn is left empty — activation is controlled in buildOrganizedRows
  //   based on whether any Assignment N column is present.
  {
    name: 'Assign. (10)',
    description: 'Average of all Assignment columns [max 10]',
    dependsOn: [],   // checked dynamically in buildOrganizedRows
    compute: (row) => {
      // Collect all Assignment N values present in this row
      const vals = Object.keys(row)
        .filter(k => /^Assignment \d+$/.test(k))
        .map(k => parseFloat(row[k]))
        .filter(v => !isNaN(v));
      if (!vals.length) return '';
      const avg = vals.reduce((s, v) => s + v, 0) / vals.length;
      return Math.min(10, Math.round(avg * 10) / 10);
    },
  },

  // ── Formula 3: Total internal marks ─────────────────────────────────────
  //   Att(6) + (MST1+MST2)/2 + Assign.(10) = Final(40), max 40
  {
    name: 'Final (40)',
    description: 'Att (6) + (MST 1 + MST 2) ÷ 2 + Assign. (10)  [max 40]',
    dependsOn: ['Att (6)', 'MST 1', 'MST 2'],  // Assign.(10) added dynamically or from import
    compute: (row) => {
      const att      = parseFloat(row['Att (6)'])      || 0;
      const mst1     = parseFloat(row['MST 1'])        || 0;
      const mst2     = parseFloat(row['MST 2'])        || 0;
      const finalMST = (mst1 + mst2) / 2;
      // Use imported Assign.(10) if present, else compute from Assignment N
      let assign = parseFloat(row['Assign. (10)']);
      if (isNaN(assign)) {
        const vals = Object.keys(row)
          .filter(k => /^Assignment \d+$/.test(k))
          .map(k => parseFloat(row[k]))
          .filter(v => !isNaN(v));
        assign = vals.length
          ? Math.min(10, vals.reduce((s, v) => s + v, 0) / vals.length)
          : 0;
      }
      return Math.min(40, Math.round((att + finalMST + assign) * 10) / 10);
    },
  },
];

// ─── Mapping types ────────────────────────────────────────────────────────────

export interface ColumnMapping {
  rawHeader: string;
  standardField: string | null;
  confidence: number;    // 0 – 1
  source: 'local' | 'ai' | 'none';
}

export interface PipelineResult {
  headerRowIndex: number;
  headers: string[];     // headers from the detected row
  dataRows: any[][];     // rows after the header
  allRows: any[][];      // ALL rows (needed for manual header row selection)
  mappings: ColumnMapping[];
  needsAI: boolean;
}

// ─── IndexedDB local model ────────────────────────────────────────────────────

const DB_NAME = 'SpreadAI_DB';
const DB_VERSION = 1;
const STORE_NAME = 'header_weights';

/** Confidence threshold — above this, local model acts alone without calling AI */
const CONFIDENCE_THRESHOLD = 0.85;

interface WeightEntry {
  id: string;           // `${normalisedRawHeader}::${standardField}`
  rawHeader: string;    // normalised
  standardField: string;
  weight: number;       // 0 – 1
  sampleCount: number;
}

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(STORE_NAME, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function dbGet(db: IDBDatabase, key: string): Promise<WeightEntry | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function dbPut(db: IDBDatabase, entry: WeightEntry): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(entry);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function dbGetAllForHeader(db: IDBDatabase, normRaw: string): Promise<WeightEntry[]> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () =>
      resolve((req.result as WeightEntry[]).filter(e => e.rawHeader === normRaw));
    req.onerror = () => reject(req.error);
  });
}

/** Normalise a raw header string for consistent key comparison */
function normalise(h: string): string {
  return h.toLowerCase().trim().replace(/[\s_\-\.]+/g, ' ');
}

// ─── Query local model ────────────────────────────────────────────────────────

export async function queryLocalModel(rawHeaders: string[]): Promise<ColumnMapping[]> {
  const db = await openDB();
  const results: ColumnMapping[] = [];

  for (const raw of rawHeaders) {
    const norm = normalise(raw);
    const entries = await dbGetAllForHeader(db, norm);

    if (entries.length === 0) {
      results.push({ rawHeader: raw, standardField: null, confidence: 0, source: 'none' });
      continue;
    }

    const best = entries.reduce((a, b) => (a.weight > b.weight ? a : b));
    results.push({
      rawHeader: raw,
      standardField: best.standardField,
      confidence: best.weight,
      source: best.weight >= CONFIDENCE_THRESHOLD ? 'local' : 'none',
    });
  }

  return results;
}

// ─── Rule-based fallback (no DB, no AI) ──────────────────────────────────────

function ruleBasedScore(raw: string): { field: string; confidence: number } | null {
  const norm = normalise(raw);
  let best: { field: string; score: number } | null = null;

  for (const sf of STANDARD_FIELDS) {
    // BUG FIX: importance multiplier only used for ranking, NOT baked into the
    // confidence score — otherwise critical fields can exceed 1.0 and appear
    // falsely certain, causing wrong column selections.
    const rankBoost = sf.importance === 'critical' ? 1.5 : 1.0;
    for (const kw of sf.keywords) {
      const kwNorm = normalise(kw);
      // raw scores (before boost) stay in [0, 0.95]
      let rawScore = 0;
      if (norm === kwNorm) rawScore = 0.95;
      else if (norm.includes(kwNorm) || kwNorm.includes(norm)) rawScore = 0.72;

      // rankScore used only for picking the best match, not as final confidence
      const rankScore = rawScore * rankBoost;
      if (rawScore > 0 && (!best || rankScore > best.score)) {
        best = { field: sf.name, score: Math.min(1, rawScore) };
      }
    }
  }

  if (!best) return null;
  return { field: best.field, confidence: Math.min(1, best.score) };
}

// ─── Gemini AI (the Elder) ────────────────────────────────────────────────────

export async function askGeminiForMapping(
  rawHeaders: string[],
  sampleRows: any[][],
  apiKey: string,
): Promise<ColumnMapping[]> {
  // ── Rate limit check (5 calls / 60 s) — throws RateLimitError if exceeded ──
  enforceRateLimit(RATE_LIMITS.gemini);

  const ai = new GoogleGenAI({ apiKey });

  const fieldList = STANDARD_FIELDS.map(
    sf => `"${sf.name}" (importance: ${sf.importance})`,
  ).join(', ');

  const sampleStr = sampleRows
    .slice(0, 3)
    .map(r => r.map(c => (c ?? '')).join(' | '))
    .join('\n');

  const prompt = `You are an expert academic data normalizer for Indian university (IKGPTU) spreadsheets.
Your job is to map raw column headers from teacher-uploaded attendance/grade sheets to standard field names.

═══ AVAILABLE STANDARD FIELDS ═══
${fieldList}

═══ FEW-SHOT EXAMPLES ═══
These show correct mappings for common Hindi/English header variations:

Example 1: "Roll No." → "rollNo" (confidence: 1.0)
Example 2: "Student Name" / "Name of Student" / "नाम" → "name" (confidence: 1.0)
Example 3: "MST-1 Marks" / "MST 1" / "Mid Sem 1" → "mst1" (confidence: 0.95)
Example 4: "MST-2" / "Mid Term Test 2" / "MST II" → "mst2" (confidence: 0.95)
Example 5: "Att (6)" / "Attendance Marks" / "Att." → "attendance6" (confidence: 0.9)
Example 6: "Assign. (10)" / "Assignment Marks" / "Assgn" → "assignment10" (confidence: 0.9)
Example 7: "Total" / "Grand Total" / "Total Internal" → "totalInternal" (confidence: 0.85)
Example 8: "S.No." / "Sr. No." / "क्रम" → null (serial numbers are not mapped)
Example 9: "Reg. No." / "URN" / "University Roll" → "universityRollNo" (confidence: 0.9)

═══ RAW HEADERS TO MAP ═══
${rawHeaders.map((h, i) => `${i + 1}. "${h}"`).join('\n')}

═══ SAMPLE DATA (first 3 rows after header — use to disambiguate) ═══
${sampleStr}

═══ DISAMBIGUATION RULES ═══
- If a header is ambiguous, use the SAMPLE DATA to resolve:
  • Column with numbers like "101, 102, 103" → likely rollNo or serialNo
  • Column with names like "Rahul, Priya, Amit" → likely name
  • Column with small numbers (0-24) → likely exam marks (mst1/mst2)
  • Column with small numbers (0-6) → likely attendance marks
  • Column with small numbers (0-10) → likely assignment marks
  • Column with "P", "A", "L" or dates → likely attendance records
- PRIORITY: Always try hardest to match MST 1, MST 2, Att (6), Assign. (10) — these are CRITICAL for grading

═══ CONFIDENCE CALIBRATION ═══
- 0.95-1.0: Exact or near-exact match (e.g., "Roll No" → rollNo)
- 0.80-0.94: Strong match with minor variation (e.g., "Mid Sem Test 1" → mst1)
- 0.60-0.79: Reasonable guess based on data patterns
- 0.40-0.59: Uncertain — could be multiple fields
- Below 0.40: Use null instead

═══ OUTPUT ═══
Reply ONLY with valid JSON, no extra text:
{
  "mappings": [
    { "rawHeader": "...", "standardField": "..." | null, "confidence": 0.0 }
  ]
}`;


  try {
    const response = await ai.models.generateContent({
      model: API.external.geminiModel,
      contents: prompt,
    });

    const text = response.text ?? '';
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error('No JSON found in Gemini response');

    const parsed = JSON.parse(jsonMatch[0]);
    if (!Array.isArray(parsed.mappings)) {
      throw new Error('Gemini response JSON is missing a "mappings" array');
    }
    return (parsed.mappings as any[]).map(m => ({
      rawHeader: m.rawHeader,
      standardField: m.standardField ?? null,
      confidence: Math.max(0, Math.min(1, m.confidence ?? 0)),
      source: 'ai' as const,
    }));
  } catch (e) {
    console.warn('[SpreadAI] Gemini failed, falling back to rule-based:', e);
    // Rule-based fallback
    return rawHeaders.map(raw => {
      const rb = ruleBasedScore(raw);
      return {
        rawHeader: raw,
        standardField: rb?.field ?? null,
        confidence: rb?.confidence ?? 0,
        source: 'none' as const,
      };
    });
  }
}

// ─── Firestore cloud sync ─────────────────────────────────────────────────────

/**
 * Firestore path: users/{uid}/learned_mappings/{id}
 * id = `${normalisedRawHeader}::${standardField}` (same key as IndexedDB)
 */
function cloudMappingDocRef(uid: string, id: string) {
  return doc(db, 'users', uid, 'learned_mappings', id);
}

function cloudMappingCollRef(uid: string) {
  return collection(db, 'users', uid, 'learned_mappings');
}

/** Pull all learned mappings from Firestore for the current teacher */
async function fetchCloudMappings(uid: string): Promise<WeightEntry[]> {
  try {
    const snap = await getDocs(cloudMappingCollRef(uid));
    return snap.docs.map(d => d.data() as WeightEntry);
  } catch (e) {
    console.warn('[SpreadAI] fetchCloudMappings failed (offline?):', e);
    return [];
  }
}

/** Merge cloud entries into local IndexedDB — highest weight wins.
 *  Only replaces local if cloud has a strictly higher weight score.
 *  sampleCount alone is NOT a reliable proxy for accuracy (a model
 *  with fewer but more recent confirmations may have higher weight).
 */
async function mergeCloudIntoLocal(uid: string): Promise<void> {
  const [idb, cloudEntries] = await Promise.all([openDB(), fetchCloudMappings(uid)]);
  for (const cloud of cloudEntries) {
    const local = await dbGet(idb, cloud.id);
    // Only overwrite local if cloud weight is strictly greater
    if (!local || cloud.weight > local.weight) {
      await dbPut(idb, cloud);
    }
  }
}

/** Write a single entry to Firestore (fire-and-forget, non-blocking) */
function pushEntryToCloud(uid: string, entry: WeightEntry): void {
  setDoc(cloudMappingDocRef(uid, entry.id), entry, { merge: true })
    .catch(e => console.warn('[SpreadAI] pushEntryToCloud failed:', e));
}

// ─── Reward system (child learns) ────────────────────────────────────────────

/**
 * Call this after the teacher confirms the mapping.
 * Each (rawHeader → standardField) pair gets rewarded or penalised.
 *
 * wasCorrect = true  → weight += 0.10
 * wasCorrect = false → weight -= 0.20
 *
 * Writes to BOTH IndexedDB (local, fast) and Firestore (cloud, cross-device).
 */
export async function rewardLocalModel(
  rawHeader: string,
  standardField: string,
  wasCorrect: boolean,
): Promise<void> {
  try {
    const idb = await openDB();
    const norm = normalise(rawHeader);
    const id = `${norm}::${standardField}`;
    const existing = await dbGet(idb, id);
    const delta = wasCorrect ? 0.1 : -0.2;

    const entry: WeightEntry = existing
      ? {
        ...existing,
        weight: Math.max(0, Math.min(1, existing.weight + delta)),
        sampleCount: existing.sampleCount + 1,
      }
      : {
        id,
        rawHeader: norm,
        standardField,
        weight: wasCorrect ? 0.6 : 0.2,
        sampleCount: 1,
      };

    // 1. Save locally (IndexedDB — instant, works offline)
    await dbPut(idb, entry);

    // 2. Sync to Firestore (cloud — cross-device, fire-and-forget)
    const uid = auth.currentUser?.uid;
    if (uid) pushEntryToCloud(uid, entry);

  } catch (e) {
    console.warn('[SpreadAI] rewardLocalModel failed:', e);
  }
}

// ─── Header row detection ─────────────────────────────────────────────────────

/**
 * Scans up to 15 rows looking for the one most likely to be a header.
 * Critical-field keyword matches score 2×; support-field matches score 1×.
 *
 * MULTI-ROW HEADER MERGE:
 * Indian university Excel files often use 2–3 merged/spanned rows as headers.
 * e.g. row 6 = "S.NO | Faculty | Roll No"
 *      row 8 = "[blank] | Students | [blank] | LECTURE DELIVERED | ..."
 * In this case the BEST row (row 8) has blank cells in columns 0 & 2.
 * We fill those blanks by looking up to 3 rows ABOVE for a non-empty value
 * at the same column index — this reconstructs the composite merged header.
 */
export function detectHeaderRow(rows: any[][]): { headerRowIndex: number; headers: string[] } {
  const allKeywords = STANDARD_FIELDS.flatMap(sf =>
    sf.keywords.map(kw => ({ kw: normalise(kw), importance: sf.importance })),
  );

  let bestScore = -1;
  let bestRowIndex = 0;

  const limit = Math.min(rows.length, 15);
  for (let i = 0; i < limit; i++) {
    const row = rows[i];
    if (!row || row.length === 0) continue;

    // ── Data-row guard: if >50% of non-empty cells are pure numbers → skip ──
    const nonEmpty = row.filter(c => c != null && String(c).trim() !== '');
    const numericCount = nonEmpty.filter(c => !isNaN(Number(String(c).trim()))).length;
    if (nonEmpty.length > 0 && numericCount / nonEmpty.length > 0.5) continue;

    let score = 0;
    for (const cell of row) {
      if (cell == null) continue;
      const cNorm = normalise(String(cell));
      for (const { kw, importance } of allKeywords) {
        if (cNorm === kw || cNorm.includes(kw) || kw.includes(cNorm)) {
          score += importance === 'critical' ? 2 : 1;
          break;
        }
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestRowIndex = i;
    }
  }

  // ── Build composite header (fills blanks from rows above) ─────────────────
  const bestRow = rows[bestRowIndex] ?? [];
  const colCount = Math.max(
    bestRow.length,
    ...rows.slice(Math.max(0, bestRowIndex - 3), bestRowIndex).map(r => r?.length ?? 0),
  );

  const headers: string[] = [];
  for (let ci = 0; ci < colCount; ci++) {
    const cellVal = bestRow[ci];
    if (cellVal != null && String(cellVal).trim() !== '') {
      // Best row has a value → use it
      headers.push(String(cellVal).trim());
    } else {
      // Blank in best row → look up to 3 rows above for a label at this column
      let filled = '';
      for (let lookback = 1; lookback <= 3; lookback++) {
        const aboveIdx = bestRowIndex - lookback;
        if (aboveIdx < 0) break;
        const above = rows[aboveIdx]?.[ci];
        if (above != null && String(above).trim() !== '') {
          filled = String(above).trim();
          break;
        }
      }
      // Only use filled value if it looks like a label, not a lone number
      headers.push(filled && isNaN(Number(filled)) ? filled : '');
    }
  }

  return { headerRowIndex: bestRowIndex, headers };
}

// ─── Build organised rows ─────────────────────────────────────────────────────

/**
 * Canonical column order for the [Org] tab:
 *   Roll No → Name → Att(6) → Att% → Assignment 1..N (individual)
 *   → Assign.(10) [formula = avg of Assignment N]
 *   → MST 1 → MST 2 → Final MST → Final (40)
 *
 * If the teacher imports individual assignment columns (Assignment 1, 2, 3…),
 * each gets its own column and Assign.(10) is auto-calculated as their average.
 * If only Assign.(10) is directly imported, it is used as-is.
 */
export function buildOrganizedRows(
  dataRows: any[][],
  rawHeaders: string[],
  mappings: ColumnMapping[],
): { headers: string[]; rows: any[][] } {
  // Build raw → standard map
  const map: Record<string, string | null> = {};
  for (const m of mappings) map[m.rawHeader] = m.standardField;

  // Helper — is this standard field present in the import?
  const has = (name: string) => mappings.some(m => m.standardField === name);

  // Unmapped columns (no standard field match)
  const unmappedRaw = rawHeaders.filter(h => !map[h]);

  // ── Individual assignment columns in sorted order ─────────────────────
  const MAX_ASSIGNMENTS = 5;
  const assignItems = Array.from({ length: MAX_ASSIGNMENTS }, (_, i) => `Assignment ${i + 1}`)
    .filter(has);                        // only those actually mapped

  // ── Ordered standard-field blocks ──────────────────────────────────────
  const identifiers    = (['Roll No', 'Name'] as const).filter(has);
  // Lecture source columns — editable inputs that drive Attendance % formula
  const lectureFields  = (['Lectures Delivered', 'Lectures Attended'] as const).filter(has);
  // Att (6) = editable marks; Attendance % = formula (or direct import)
  const attFields      = (['Att (6)', 'Attendance %'] as const).filter(has);
  const mstFields      = (['MST 1', 'MST 2'] as const).filter(has);
  const tailFields     = (['Final (40)'] as const).filter(has);
  // Assign.(10) from import only if no individual assignments were detected
  const assignSummary  = (!assignItems.length && has('Assign. (10)')) ? ['Assign. (10)'] : [];

  // ── Formula columns ────────────────────────────────────────────────────
  const activeFormulaCols = FORMULA_COLUMNS.filter(fc => {
    if (fc.name === 'Assign. (10)') {
      // Activate if any individual Assignment N is present AND
      // Assign.(10) is not already directly imported
      return assignItems.length > 0 && !has('Assign. (10)');
    }
    // Attendance % formula: activate only when BOTH lecture columns are present
    // and Attendance % was not directly imported (avoid double column)
    if (fc.name === 'Attendance %') {
      return lectureFields.length === 2 && !has('Attendance %');
    }
    // Att(6) formula: activate when Attendance % is available (direct import
    // OR formula-derived from lecture columns) and Att(6) not directly imported
    if (fc.name === 'Att (6)') {
      const attPctAvailable = has('Attendance %') || lectureFields.length === 2;
      return attPctAvailable && !has('Att (6)');
    }
    // Standard check for other formula columns
    return fc.dependsOn.every(dep => has(dep)) && !has(fc.name);
  });

  // Split attFields so direct-import Attendance% and Att(6) slot into the
  // correct positions relative to their formula equivalents.
  const attPctDirect = (attFields as string[]).filter(f => f === 'Attendance %');
  const att6Direct   = (attFields as string[]).filter(f => f === 'Att (6)');

  // ── Final column order ─────────────────────────────────────────────────
  //   Roll No | Name | Lect. Delivered | Lect. Attended
  //   | Att% [formula or direct] | Att(6) [formula or direct]
  //   | unmapped | Assignment 1..N | Assign.(10)
  //   | MST 1 | MST 2 | Final MST | Final (40)
  const finalHeaders = [
    ...identifiers,
    ...lectureFields,
    ...activeFormulaCols.filter(f => f.name === 'Attendance %').map(f => f.name),
    ...attPctDirect,
    ...activeFormulaCols.filter(f => f.name === 'Att (6)').map(f => f.name),
    ...att6Direct,
    ...unmappedRaw,
    ...assignItems,
    ...assignSummary,
    ...activeFormulaCols.filter(f => f.name !== 'Attendance %' && f.name !== 'Att (6)').map(f => f.name),
    ...mstFields,
    ...tailFields,
  ];

  // BUG FIX: Pre-build a column-index map so unmapped columns are looked up
  // by their exact position, not by name.
  const rawHeaderIndexMap: Map<string, number> = new Map(
    rawHeaders.map((h, i) => [h, i] as [string, number])
  );
  const unmappedRawIndices: number[] = unmappedRaw.map(
    h => rawHeaderIndexMap.get(h) ?? rawHeaders.indexOf(h)
  );

  // Build rows in the same order
  const rows = dataRows.map(rawRow => {
    const stdData: Record<string, any> = {};
    rawHeaders.forEach((h, ci) => {
      const sf = map[h];
      if (sf) stdData[sf] = rawRow[ci];
    });

    // ── Dependency chain: Attendance % → Att(6) → Final(40) ──────────────
    // Pre-compute each in order so downstream formulas see the correct value.
    const attPctFormula = activeFormulaCols.find(f => f.name === 'Attendance %');
    if (attPctFormula) stdData['Attendance %'] = attPctFormula.compute(stdData);

    const att6Formula = activeFormulaCols.find(f => f.name === 'Att (6)');
    if (att6Formula) stdData['Att (6)'] = att6Formula.compute(stdData);

    return [
      ...identifiers.map(sf  => stdData[sf] ?? ''),
      ...lectureFields.map(sf => stdData[sf] ?? ''),
      // Attendance % — formula value (already in stdData) or direct import
      ...activeFormulaCols.filter(f => f.name === 'Attendance %').map(() => stdData['Attendance %'] ?? ''),
      ...attPctDirect.map(sf => stdData[sf] ?? ''),
      // Att(6) — formula value (already in stdData) or direct import
      ...activeFormulaCols.filter(f => f.name === 'Att (6)').map(() => stdData['Att (6)'] ?? ''),
      ...att6Direct.map(sf  => stdData[sf] ?? ''),
      ...unmappedRawIndices.map(ci => rawRow[ci] ?? ''),
      ...assignItems.map(sf  => stdData[sf] ?? ''),
      ...assignSummary.map(sf => stdData[sf] ?? ''),
      // Other formula cols (Final MST, Assign.(10), Final(40)) — stdData has fresh Att(6)
      ...activeFormulaCols
        .filter(f => f.name !== 'Attendance %' && f.name !== 'Att (6)')
        .map(fc => fc.compute(stdData)),
      ...mstFields.map(sf => stdData[sf] ?? ''),
      ...tailFields.map(sf => stdData[sf] ?? ''),
    ];
  });

  return { headers: finalHeaders, rows };
}

// ─── Full pipeline ────────────────────────────────────────────────────────────

/**
 * Entry point called on every import.
 *
 * Decision flow:
 *  0. Sync Firestore cloud mappings → IndexedDB (so cross-device learning works)
 *  1. Detect header row
 *  2. Query local model for all headers
 *  3a. If local is confident (≥ threshold) for all → done, no AI call
 *  3b. For ambiguous headers → try rule-based first
 *  3c. Still ambiguous + apiKey present → call Gemini (elder)
 */
export async function runImportPipeline(
  allRows: any[][],
  apiKey?: string,
  forcedHeaderRowIndex?: number,
): Promise<PipelineResult> {
  // 0. Pull any cloud-learned mappings into local IndexedDB before querying.
  //    Must be awaited so the local model query in step 2 sees fresh cloud data.
  const uid = auth.currentUser?.uid;
  if (uid) {
    await mergeCloudIntoLocal(uid).catch(e =>
      console.warn('[SpreadAI] cloud sync skipped (offline?):', e)
    );
  }

  // 1. Detect header row (or use the teacher's manual override)
  let headerRowIndex: number;
  let headers: string[];
  if (forcedHeaderRowIndex !== undefined) {
    headerRowIndex = forcedHeaderRowIndex;
    headers = (allRows[headerRowIndex] ?? []).map(h => (h != null ? String(h) : ''));
  } else {
    ({ headerRowIndex, headers } = detectHeaderRow(allRows));
  }

  const dataRows = allRows
    .slice(headerRowIndex + 1)
    .filter(r => r.some(c => c != null && c !== ''));

  // 2. Check local model
  const localResults = await queryLocalModel(headers);
  const allConfident = localResults.every(r => r.source === 'local');

  if (allConfident) {
    return { headerRowIndex, headers, dataRows, allRows, mappings: localResults, needsAI: false };
  }

  // 3b. Fill gaps with rule-based
  const partialMappings: ColumnMapping[] = localResults.map(lr => {
    if (lr.source === 'local') return lr;
    const rb = ruleBasedScore(lr.rawHeader);
    if (rb && rb.confidence >= CONFIDENCE_THRESHOLD) {
      return { ...lr, standardField: rb.field, confidence: rb.confidence, source: 'local' as const };
    }
    return lr;
  });

  const stillAmbiguous = partialMappings.some(m => m.source === 'none');

  if (!stillAmbiguous) {
    return { headerRowIndex, headers, dataRows, allRows, mappings: partialMappings, needsAI: false };
  }

  // 3c. Call Gemini for ambiguous headers only
  if (apiKey) {
    const ambiguousHeaders = partialMappings
      .filter(m => m.source === 'none')
      .map(m => m.rawHeader);

    const aiResults = await askGeminiForMapping(ambiguousHeaders, dataRows, apiKey);

    const finalMappings = partialMappings.map((pm, idx) => {
      if (pm.source !== 'none') return pm;
      // BUG FIX: Gemini may return a slightly different casing/formatting of
      // the rawHeader it was sent. Match by normalised string OR by position
      // (Gemini always returns mappings in the same order it received them).
      const ambigIdx = ambiguousHeaders.indexOf(pm.rawHeader);
      const aiMatch =
        aiResults.find(a => normalise(a.rawHeader) === normalise(pm.rawHeader)) ??
        (ambigIdx !== -1 ? aiResults[ambigIdx] : undefined);
      // Always keep rawHeader from our side — never trust Gemini's reformatting
      return aiMatch ? { ...aiMatch, rawHeader: pm.rawHeader } : pm;
    });

    return { headerRowIndex, headers, dataRows, allRows, mappings: finalMappings, needsAI: true };
  }

  // No API key — use partial rule-based results
  return { headerRowIndex, headers, dataRows, allRows, mappings: partialMappings, needsAI: false };
}
