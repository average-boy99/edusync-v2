/**
 * schemeLearner.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Dual-Brain Conversational Evaluation Scheme Architect & Learner.
 *
 * "Child" = Continuous Learning Local Bot:
 *   - Offline Regex/NLP heuristic parser that understands academic marking schemes
 *     (e.g., "mst 24 marks, att 6, assign 10, mean = 40 internal, final 60").
 *   - Indexed knowledge store in localStorage + Firestore that permanently learns
 *     patterns, terms, and user confirmations.
 *   - 0ms response time and 0 Gemini quota used once learned.
 *
 * "Elder" = Gemini AI:
 *   - Invoked for novel, unstructured, or complex conversational inputs.
 *   - Extracts structured scheme JSON and smart follow-up questions.
 *   - Automatically feeds results back to the Child bot for lifelong learning.
 *
 * The user experiences a unified, seamless assistant without knowing whether
 * Gemini or the local bot processed the request.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { GoogleGenAI } from '@google/genai';
import { getAuth } from 'firebase/auth';
import { db } from './firebase';
import { doc, getDoc, getDocs, collection, setDoc, serverTimestamp } from 'firebase/firestore';
import {
  EvaluationPaperConfig,
  PaperAggregationMethod,
} from '../types';
import { InstitutionConfig, AttendanceLadderEntry, DEFAULT_CONFIG } from './institutionConfig';
import { computePaperAggregate } from './gradeCalculator';

export interface SchemeFollowUpQuestion {
  id: string;
  question: string;
  options: { label: string; value: any; description?: string }[];
  answered?: boolean;
  selectedOption?: any;
}

export interface ParsedEvaluationScheme {
  evaluationPapers: EvaluationPaperConfig[];
  maxMarksPerExam: number;
  maxAttendanceMarks: number;
  maxAssignmentMarks: number;
  maxTotalInternal: number;
  maxFinalMarks: number;
  paperAggregationMethod: PaperAggregationMethod;
  bestPaperCount?: number;
  attendanceLadder: AttendanceLadderEntry[];
  assignmentCountPerPaper?: number;
  assignmentScoringMode?: 'average' | 'best' | 'sum';
  explanation: string;
  followUpQuestions: SchemeFollowUpQuestion[];
  confidence: number;
  source: 'local_learned' | 'gemini_learned' | 'local_heuristic';
}

export interface DummyStudentScore {
  name: string;
  rollNo: string;
  paperScores: Record<string, number>;
  assignmentScore: number;
  attendancePct: number;
  attendanceMarks: number;
  examAggregate: number;
  totalInternal: number;
  finalPaperMarks: number;
  grandTotal: number;
}

const LOCAL_STORAGE_KEY = 'edusync_learned_schemes_v1';

// ─── Local Knowledge Cache Helpers ────────────────────────────────────────────

function loadLearnedKnowledge(): Array<{ normalized: string; keywords: string[]; scheme: ParsedEvaluationScheme }> {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return [];
    return JSON.parse(raw);
  } catch (e) {
    return [];
  }
}

export function saveLearnedPattern(promptText: string, scheme: ParsedEvaluationScheme) {
  try {
    const existing = loadLearnedKnowledge();
    const words = promptText.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(w => w.length > 1);
    const uniqueWords = [...new Set(words)];

    // Check if already learned
    const filtered = existing.filter(e => e.normalized !== promptText.trim().toLowerCase());
    filtered.unshift({
      normalized: promptText.trim().toLowerCase(),
      keywords: uniqueWords,
      scheme: { ...scheme, source: 'local_learned' },
    });

    // Keep top 100 learned patterns
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(filtered.slice(0, 100)));

    // Background sync to Firestore if authenticated (silent fire-and-forget)
    const auth = getAuth();
    if (auth.currentUser) {
      const docId = promptText.toLowerCase().slice(0, 30).replace(/[^a-z0-9]/g, '_');
      setDoc(doc(db, 'institution_learned_schemes', docId), {
        prompt: promptText,
        keywords: uniqueWords,
        scheme,
        updatedAt: serverTimestamp(),
      }, { merge: true }).catch(() => {});
    }
  } catch (e) {
    console.warn('[SchemeLearner] Could not persist learned pattern:', e);
  }
}

// ─── Local Rule Engine & NLP Extractor (The Child Bot) ────────────────────────

export function extractSchemeLocally(
  prompt: string,
  baseConfig: InstitutionConfig,
  userAnswers?: Record<string, any>
): ParsedEvaluationScheme | null {
  const p = prompt.toLowerCase();

  // Check learned knowledge base first
  const learned = loadLearnedKnowledge();
  const inputTokens = new Set(p.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(w => w.length > 1));

  for (const entry of learned) {
    const matchCount = entry.keywords.filter(k => inputTokens.has(k)).length;
    const similarity = matchCount / Math.max(entry.keywords.length, 1);
    if (similarity >= 0.75) {
      return {
        ...entry.scheme,
        confidence: 0.95,
        source: 'local_learned',
      };
    }
  }

  // 1. Paper / MST Marks detection
  // e.g. "mst of 24 marks", "mst 24", "each paper 25", "exam of 30 marks", "papers 25"
  let maxMarksPerExam = baseConfig.maxMarksPerExam || 24;
  const examMarkMatch = p.match(/(?:mst|paper|exam|test)[^\d]{0,15}(\d{1,3})\s*(?:marks|pts|points)?/i)
    || p.match(/(\d{1,3})\s*(?:marks|pts)\s*(?:per\s*)?(?:mst|paper|exam|test)/i);
  if (examMarkMatch) {
    const val = parseInt(examMarkMatch[1], 10);
    if (val >= 5 && val <= 200) maxMarksPerExam = val;
  }

  // 2. Attendance Marks detection
  // e.g. "attendence 6 marks", "att 5", "attendance of 6"
  let maxAttendanceMarks = baseConfig.maxAttendanceMarks || 6;
  const attMatch = p.match(/(?:attendence|attendance|att)[^\d]{0,15}(\d{1,2})\s*(?:marks|pts)?/i)
    || p.match(/(\d{1,2})\s*(?:marks|pts)?\s*(?:for\s*)?(?:attendence|attendance|att)/i);
  if (attMatch) {
    const val = parseInt(attMatch[1], 10);
    if (val >= 1 && val <= 50) maxAttendanceMarks = val;
  }

  // 3. Assignment Marks detection
  // e.g. "10 maeks assignmeent", "10 marks assignment", "assignment 10", "assign 20"
  let maxAssignmentMarks = baseConfig.maxAssignmentMarks || 10;
  const assignMatch = p.match(/(\d{1,3})\s*(?:maeks|marks|pts)?\s*(?:for\s*)?(?:assignmeent|assignment|assign)/i)
    || p.match(/(?:assignmeent|assignment|assign)[^\d]{0,15}(\d{1,3})\s*(?:marks|pts)?/i);
  if (assignMatch) {
    const val = parseInt(assignMatch[1], 10);
    if (val >= 1 && val <= 100) maxAssignmentMarks = val;
  }

  // 4. Total Internal Marks detection
  // e.g. "make it 40 marks", "total 40", "internal 40", "40 internal"
  let maxTotalInternal = baseConfig.maxTotalInternal || 40;
  const internalMatch = p.match(/(?:make\s*it|total|internal|sum|aggregate)[^\d]{0,15}(\d{1,3})\s*(?:marks|pts)?/i)
    || p.match(/(\d{1,3})\s*(?:marks|pts)?\s*(?:total\s*)?internal/i);
  if (internalMatch) {
    const val = parseInt(internalMatch[1], 10);
    if (val >= 10 && val <= 200) maxTotalInternal = val;
  }

  // 5. Final Exam Marks detection
  // e.g. "final of 60", "final 60 marks", "end-sem 60"
  let maxFinalMarks = baseConfig.maxFinalMarks || 60;
  const finalMatch = p.match(/(?:final|end\s*sem|external|theory)[^\d]{0,15}(\d{1,3})\s*(?:marks|pts)?/i)
    || p.match(/(\d{1,3})\s*(?:marks|pts)?\s*(?:for\s*)?(?:final|end\s*sem)/i);
  if (finalMatch) {
    const val = parseInt(finalMatch[1], 10);
    if (val >= 20 && val <= 500) maxFinalMarks = val;
  }

  // 6. Paper Count & Names detection
  let paperCount = 2;
  let examPrefix = 'MST';
  if (p.includes('4 paper') || p.includes('4-paper') || p.includes('four paper') || (p.includes('p1') && p.includes('p4'))) {
    paperCount = 4;
    examPrefix = 'Paper';
  } else if (p.includes('3 paper') || p.includes('3 unit') || p.includes('3 test') || p.includes('three paper')) {
    paperCount = 3;
    examPrefix = p.includes('unit') ? 'UT' : 'Test';
  } else if (p.includes('mst') || p.includes('mst1') || p.includes('mst2') || p.includes('same for mst2')) {
    paperCount = 2;
    examPrefix = 'MST';
  }

  // 7. Aggregation Method detection
  let paperAggregationMethod: PaperAggregationMethod = 'equal_average';
  let bestPaperCount: number | undefined = undefined;

  if (p.includes('best 3') || p.includes('best three') || p.includes('best 2') || p.includes('best of')) {
    paperAggregationMethod = 'best_n';
    bestPaperCount = p.includes('best 2') ? 2 : (paperCount > 3 ? 3 : 2);
  } else if (p.includes('weighted') || p.includes('weight')) {
    paperAggregationMethod = 'weighted_average';
  } else if (p.includes('direct sum') || p.includes('sum of all')) {
    paperAggregationMethod = 'direct_sum';
  } else {
    paperAggregationMethod = 'equal_average';
  }

  // Generate Evaluation Papers list
  const papers: EvaluationPaperConfig[] = [];
  for (let i = 1; i <= paperCount; i++) {
    const isMst = examPrefix === 'MST';
    papers.push({
      id: `paper_${i}`,
      name: isMst ? `Mid-Semester Test ${i}` : `${examPrefix} ${i}`,
      shortCode: isMst ? `MST ${i}` : `P${i}`,
      maxMarks: maxMarksPerExam,
      weight: 1,
      termLabel: isMst ? `Mid-Term ${i}` : `Term ${i}`,
      assignmentCount: userAnswers?.assignmentCount || 2,
      assignmentMaxMarks: maxAssignmentMarks,
    });
  }

  // Dynamic Attendance Ladder for the detected maxAttendanceMarks
  const ladder: AttendanceLadderEntry[] = [
    { minPct: 85, marks: maxAttendanceMarks },
    { minPct: 80, marks: Math.max(1, maxAttendanceMarks - 1) },
    { minPct: 75, marks: Math.max(1, maxAttendanceMarks - 2) },
    { minPct: 70, marks: Math.max(0, maxAttendanceMarks - 4) },
    { minPct: 0,  marks: 0 },
  ];

  // Smart Contextual Follow-Up Questions (as requested: "textbox ask question like number of assigment?, does agginment give give average?")
  const followUpQuestions: SchemeFollowUpQuestion[] = [
    {
      id: 'assignmentCount',
      question: 'Number of assignments: How many assignments should each student submit?',
      options: [
        { label: `1 per ${examPrefix} (${paperCount} total)`, value: 1, description: '1 assignment linked per exam' },
        { label: `2 per ${examPrefix} (${paperCount * 2} total)`, value: 2, description: 'Standard recommended pacing' },
        { label: '3 total course-wide', value: 3, description: 'Flexible semester assignments' },
      ],
      answered: userAnswers?.assignmentCount !== undefined,
      selectedOption: userAnswers?.assignmentCount ?? 2,
    },
    {
      id: 'assignScoringMode',
      question: 'Assignment scoring rule: Does assignment score take average across submissions?',
      options: [
        { label: 'Average of submissions (Standard)', value: 'average', description: 'Average marks scaled to assignment max' },
        { label: 'Best submission only', value: 'best', description: 'Takes highest single assignment submission' },
        { label: 'Cumulative direct mark sum', value: 'sum', description: 'Sums individual marks directly' },
      ],
      answered: userAnswers?.assignScoringMode !== undefined,
      selectedOption: userAnswers?.assignScoringMode ?? 'average',
    },
    {
      id: 'examAggregation',
      question: `Exam aggregation rule: How should multiple ${examPrefix} scores be combined?`,
      options: [
        { label: `Equal Mean of all ${paperCount} ${examPrefix}s`, value: 'equal_average', description: `Mean score out of ${maxMarksPerExam}` },
        ...(paperCount >= 3 ? [{ label: `Best ${paperCount - 1} of ${paperCount} papers`, value: 'best_n', description: `Drops student lowest paper score` }] : []),
        { label: 'Weighted Average', value: 'weighted_average', description: 'Configurable custom percentage weights' },
      ],
      answered: userAnswers?.aggMethod !== undefined,
      selectedOption: userAnswers?.aggMethod ?? paperAggregationMethod,
    },
  ];

  // Dynamic explanation
  const explanation = `Configured for ${paperCount} ${examPrefix}s of ${maxMarksPerExam} marks each. ` +
    `Internal calculation combines ${examPrefix} aggregate (${paperAggregationMethod === 'equal_average' ? 'equal mean' : paperAggregationMethod}) + ` +
    `Assignments (max ${maxAssignmentMarks}) + Attendance (max ${maxAttendanceMarks}) into ${maxTotalInternal} Total Internal marks, ` +
    `with an End-Semester Final Paper of ${maxFinalMarks} marks (Total: ${maxTotalInternal + maxFinalMarks}).`;

  return {
    evaluationPapers: papers,
    maxMarksPerExam,
    maxAttendanceMarks,
    maxAssignmentMarks,
    maxTotalInternal,
    maxFinalMarks,
    paperAggregationMethod,
    bestPaperCount,
    attendanceLadder: ladder,
    assignmentCountPerPaper: userAnswers?.assignmentCount ?? 2,
    assignmentScoringMode: userAnswers?.assignScoringMode ?? 'average',
    explanation,
    followUpQuestions,
    confidence: 0.92,
    source: 'local_heuristic',
  };
}

// ─── Gemini Elder Integration ─────────────────────────────────────────────────

async function getAvailableGeminiKey(): Promise<string> {
  let activeKey = import.meta.env.VITE_GEMINI_API_KEY as string || '';
  try {
    const auth = getAuth();
    if (auth.currentUser) {
      const userSnap = await getDoc(doc(db, 'users', auth.currentUser.uid));
      if (userSnap.exists()) {
        const data = userSnap.data();
        if (Array.isArray(data.geminiApiKeys) && data.geminiApiKeys.length > 0) {
          activeKey = data.geminiApiKeys[0];
        }
      }
    }
    if (!activeKey) {
      const snap = await getDocs(collection(db, 'masterApiKeys'));
      if (!snap.empty) {
        const keys = snap.docs.map(d => d.data().key).filter(k => typeof k === 'string' && k.length > 20);
        if (keys.length > 0) activeKey = keys[0];
      }
    }
  } catch (e) {
    // fallback
  }
  return activeKey;
}

export async function analyzeSchemeWithGemini(
  prompt: string,
  baseConfig: InstitutionConfig,
  userAnswers?: Record<string, any>
): Promise<ParsedEvaluationScheme> {
  const apiKey = await getAvailableGeminiKey();
  if (!apiKey) {
    const local = extractSchemeLocally(prompt, baseConfig, userAnswers);
    if (local) return local;
    throw new Error('No Gemini API key available and could not extract scheme locally.');
  }

  const ai = new GoogleGenAI({ apiKey });

  const systemPrompt = `You are an expert academic assessment architect specializing in Indian university grading systems, particularly IKGPTU (I.K. Gujral Punjab Technical University).

═══ TEACHER'S DESCRIPTION ═══
"${prompt}"

═══ PREVIOUSLY ANSWERED QUESTIONS ═══
${userAnswers ? JSON.stringify(userAnswers) : 'None yet'}

═══ IKGPTU COMMON SCHEMES (use as reference, NOT as default) ═══
Scheme A (Most Common):
  - MST 1: 24 marks, MST 2: 24 marks → Average = 24 marks
  - Attendance: 6 marks (ladder: 85%+ = 6, 80% = 5, 75% = 4, 70% = 2, below = 0)
  - Assignment: 10 marks (average of submissions)
  - Total Internal: 40 marks
  - External/Final: 60 marks

Scheme B (Some Departments):
  - MST 1: 25 marks, MST 2: 25 marks → Best of 2 = 25 marks
  - Attendance: 5 marks
  - Assignment: 20 marks
  - Total Internal: 50 marks
  - External/Final: 50 marks

═══ EXTRACTION RULES ═══
1. Parse the teacher's EXACT numbers — do NOT default to Scheme A unless the description is vague.
2. If the teacher says "average" → paperAggregationMethod = "equal_average"
3. If the teacher says "best of" → paperAggregationMethod = "best_n" + set bestPaperCount
4. If the teacher says "weighted" or gives weights → paperAggregationMethod = "weighted_average"
5. If the teacher says "add both" or "sum" → paperAggregationMethod = "direct_sum"

═══ MATHEMATICAL VALIDATION (CRITICAL) ═══
Before outputting, verify:
  (maxMarksPerExam_after_aggregation) + maxAttendanceMarks + maxAssignmentMarks = maxTotalInternal
If the numbers don't add up, adjust maxTotalInternal to match the actual sum.

═══ OUTPUT FORMAT ═══
Return ONLY valid JSON (no markdown, no explanation):
{
  "maxMarksPerExam": <number>,
  "maxAttendanceMarks": <number>,
  "maxAssignmentMarks": <number>,
  "maxTotalInternal": <number>,
  "maxFinalMarks": <number>,
  "paperAggregationMethod": "equal_average" | "weighted_average" | "best_n" | "direct_sum",
  "bestPaperCount": <number or null>,
  "papers": [
    {
      "id": "paper_1",
      "name": "Mid-Semester Test 1",
      "shortCode": "MST 1",
      "maxMarks": <number>,
      "weight": 1,
      "termLabel": "Mid-Term 1",
      "assignmentCount": <number>,
      "assignmentMaxMarks": <number>
    }
  ],
  "explanation": "Clear 2-sentence summary of how marks flow: MST → internal → total"
}

IMPORTANT: Output pure JSON only. No markdown quotes, no backticks.`;


  try {
    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: systemPrompt,
    });

    const text = response.text ?? '';
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error('No JSON found in Gemini response');

    const parsed = JSON.parse(jsonMatch[0]);

    const papers: EvaluationPaperConfig[] = Array.isArray(parsed.papers) && parsed.papers.length > 0
      ? parsed.papers.map((p: any, idx: number) => ({
          id: p.id || `paper_${idx + 1}`,
          name: p.name || `Paper ${idx + 1}`,
          shortCode: p.shortCode || `P${idx + 1}`,
          maxMarks: Number(p.maxMarks) || Number(parsed.maxMarksPerExam) || 24,
          weight: Number(p.weight) || 1,
          termLabel: p.termLabel || `Term ${idx + 1}`,
          assignmentCount: Number(p.assignmentCount) || 2,
          assignmentMaxMarks: Number(p.assignmentMaxMarks) || Number(parsed.maxAssignmentMarks) || 10,
        }))
      : [
          { id: 'paper_1', name: 'MST 1', shortCode: 'MST 1', maxMarks: Number(parsed.maxMarksPerExam) || 24, weight: 1, termLabel: 'Mid-Term 1', assignmentCount: 2, assignmentMaxMarks: Number(parsed.maxAssignmentMarks) || 10 },
          { id: 'paper_2', name: 'MST 2', shortCode: 'MST 2', maxMarks: Number(parsed.maxMarksPerExam) || 24, weight: 1, termLabel: 'Mid-Term 2', assignmentCount: 2, assignmentMaxMarks: Number(parsed.maxAssignmentMarks) || 10 },
        ];

    const maxAtt = Number(parsed.maxAttendanceMarks) || 6;
    const ladder: AttendanceLadderEntry[] = [
      { minPct: 85, marks: maxAtt },
      { minPct: 80, marks: Math.max(1, maxAtt - 1) },
      { minPct: 75, marks: Math.max(1, maxAtt - 2) },
      { minPct: 70, marks: Math.max(0, maxAtt - 4) },
      { minPct: 0,  marks: 0 },
    ];

    const schemeResult: ParsedEvaluationScheme = {
      evaluationPapers: papers,
      maxMarksPerExam: Number(parsed.maxMarksPerExam) || 24,
      maxAttendanceMarks: maxAtt,
      maxAssignmentMarks: Number(parsed.maxAssignmentMarks) || 10,
      maxTotalInternal: Number(parsed.maxTotalInternal) || 40,
      maxFinalMarks: Number(parsed.maxFinalMarks) || 60,
      paperAggregationMethod: parsed.paperAggregationMethod || 'equal_average',
      bestPaperCount: parsed.bestPaperCount || undefined,
      attendanceLadder: ladder,
      explanation: parsed.explanation || 'Scheme parsed successfully.',
      followUpQuestions: [
        {
          id: 'assignmentCount',
          question: 'Number of assignments: How many assignments should each student submit?',
          options: [
            { label: '2 assignments total', value: 2 },
            { label: '4 assignments total', value: 4 },
            { label: '1 per exam paper', value: papers.length },
          ],
          answered: true,
          selectedOption: 2,
        },
        {
          id: 'assignScoringMode',
          question: 'Assignment scoring rule: Does assignment score take average across submissions?',
          options: [
            { label: 'Average of submissions (Standard)', value: 'average' },
            { label: 'Best submission only', value: 'best' },
            { label: 'Direct mark sum', value: 'sum' },
          ],
          answered: true,
          selectedOption: 'average',
        },
      ],
      confidence: 0.98,
      source: 'gemini_learned',
    };

    // Feed back into continuous learning cache so the child bot learns it for next time!
    saveLearnedPattern(prompt, schemeResult);

    return schemeResult;
  } catch (err) {
    console.warn('[SchemeLearner] Gemini call failed or returned invalid JSON, falling back to local extractor:', err);
    const local = extractSchemeLocally(prompt, baseConfig, userAnswers);
    if (local) return local;
    throw err;
  }
}

// ─── Unified Assistant Query ──────────────────────────────────────────────────

export async function processSchemePrompt(
  prompt: string,
  baseConfig: InstitutionConfig,
  userAnswers?: Record<string, any>
): Promise<ParsedEvaluationScheme> {
  const cleanPrompt = prompt.trim();
  if (!cleanPrompt) {
    return extractSchemeLocally('mst of 24 marks attendance 6 marks 10 marks assignment mean of all 40 marks final 60', baseConfig, userAnswers)!;
  }

  // 1. Try local bot first (fast, 0 quota, checks learned knowledge & heuristics)
  const localResult = extractSchemeLocally(cleanPrompt, baseConfig, userAnswers);
  if (localResult && localResult.confidence >= 0.85) {
    return localResult;
  }

  // 2. Fall back to Gemini Elder for novel natural language
  try {
    return await analyzeSchemeWithGemini(cleanPrompt, baseConfig, userAnswers);
  } catch (e) {
    if (localResult) return localResult;
    return extractSchemeLocally('mst 24 marks attendance 6 marks 10 assignment mean 40 final 60', baseConfig, userAnswers)!;
  }
}

// ─── Live Dummy Calculations (1 Student & 1 Class) ────────────────────────────

export function calculateDummyStudent(
  scheme: ParsedEvaluationScheme,
  overrides?: {
    name?: string;
    rollNo?: string;
    paperScores?: Record<string, number>;
    assignmentScore?: number;
    attendancePct?: number;
    finalPaperMarks?: number;
  }
): DummyStudentScore {
  const name = overrides?.name || 'Sabrina Kaur';
  const rollNo = overrides?.rollNo || '2301401';

  // Paper scores
  const paperScores: Record<string, number> = {};
  scheme.evaluationPapers.forEach((p, idx) => {
    if (overrides?.paperScores && overrides.paperScores[p.id] !== undefined) {
      paperScores[p.id] = overrides.paperScores[p.id];
    } else {
      const defaults = [0.92, 0.83, 0.88, 0.95];
      const ratio = defaults[idx % defaults.length];
      paperScores[p.id] = Math.round(p.maxMarks * ratio);
    }
  });

  // Assignment score
  const maxAssign = scheme.maxAssignmentMarks || 10;
  const assignmentScore = overrides?.assignmentScore !== undefined
    ? overrides.assignmentScore
    : Math.round(maxAssign * 0.9);

  // Attendance
  const attendancePct = overrides?.attendancePct !== undefined ? overrides.attendancePct : 92;
  let attendanceMarks = 0;
  const sortedLadder = [...(scheme.attendanceLadder || DEFAULT_CONFIG.attendanceGradingLadder)].sort(
    (a, b) => b.minPct - a.minPct
  );
  for (const step of sortedLadder) {
    if (attendancePct >= step.minPct) {
      attendanceMarks = step.marks;
      break;
    }
  }

  // Exam Aggregate
  const aggResult = computePaperAggregate(
    paperScores,
    scheme.evaluationPapers,
    scheme.paperAggregationMethod,
    scheme.bestPaperCount || 3
  );
  const examAgg = Number(aggResult?.score ?? 0);

  // Total Internal
  const calculatedInternal = Number((examAgg + assignmentScore + attendanceMarks).toFixed(1));
  const totalInternal = Math.min(scheme.maxTotalInternal, calculatedInternal);

  // Final Paper
  const maxFinal = scheme.maxFinalMarks || 60;
  const finalPaperMarks = overrides?.finalPaperMarks !== undefined
    ? overrides.finalPaperMarks
    : Math.round(maxFinal * 0.85);

  const grandTotal = Number((totalInternal + finalPaperMarks).toFixed(1));

  return {
    name,
    rollNo,
    paperScores,
    assignmentScore,
    attendancePct,
    attendanceMarks,
    examAggregate: examAgg,
    totalInternal,
    finalPaperMarks,
    grandTotal,
  };
}

export function generateDummyClass(scheme: ParsedEvaluationScheme): DummyStudentScore[] {
  return [
    calculateDummyStudent(scheme, {
      name: 'Aarav Sharma (High Achiever)',
      rollNo: '2301401',
      attendancePct: 96,
      assignmentScore: Math.round(scheme.maxAssignmentMarks * 0.95),
      finalPaperMarks: Math.round(scheme.maxFinalMarks * 0.92),
      paperScores: scheme.evaluationPapers.reduce((acc, p) => {
        acc[p.id] = Math.round(p.maxMarks * 0.95);
        return acc;
      }, {} as Record<string, number>),
    }),
    calculateDummyStudent(scheme, {
      name: 'Priya Verma (Average Student)',
      rollNo: '2301402',
      attendancePct: 82,
      assignmentScore: Math.round(scheme.maxAssignmentMarks * 0.75),
      finalPaperMarks: Math.round(scheme.maxFinalMarks * 0.72),
      paperScores: scheme.evaluationPapers.reduce((acc, p) => {
        acc[p.id] = Math.round(p.maxMarks * 0.76);
        return acc;
      }, {} as Record<string, number>),
    }),
    calculateDummyStudent(scheme, {
      name: 'Rohan Singh (Borderline)',
      rollNo: '2301403',
      attendancePct: 74,
      assignmentScore: Math.round(scheme.maxAssignmentMarks * 0.50),
      finalPaperMarks: Math.round(scheme.maxFinalMarks * 0.55),
      paperScores: scheme.evaluationPapers.reduce((acc, p) => {
        acc[p.id] = Math.round(p.maxMarks * 0.52);
        return acc;
      }, {} as Record<string, number>),
    }),
  ];
}
