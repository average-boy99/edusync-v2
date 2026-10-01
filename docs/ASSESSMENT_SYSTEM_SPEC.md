# EduSync Academic Assessment & Evaluation System Specification
## Multi-Paper (4-Paper) & Dynamic Assignment Evaluation Architecture

> **Document Purpose**: This specification serves as the comprehensive architectural blueprint and implementation manual for Gemini (or any AI/developer agent) to implement the next-generation Academic Evaluation System in EduSync. It solves the rigidity of the legacy 2-MST model, supports 4-paper annual/semester structures with variable assignments, and provides an intuitive, newcomer-friendly visual interface.

---

## 1. Problem Statement & Design Objectives

### 1.1 The Problem with the Legacy Layout
The current EduSync assessment system is hardcoded around a single rigid paradigm:
1. **Fixed 2 Mid-Semester Tests**: Fields `msg1` and `msg2` (both hardcoded to MST-1 and MST-2 out of 24 marks).
2. **Disconnected Assignments**: A single generic `assignmentMarks` bucket (out of 10 marks), with no link to specific papers or academic quarters/terms.
3. **Cryptic Settings UI**: The Admin Panel uses technical math formulas (`Total = ((MST1×w1+MST2×w2)/(w1+w2)) + Att×wa + Assign×wg`) with loose numbers ($w_1, w_2, w_a, w_g$) that confuse new teachers, administrators, and students.
4. **Mismatch with Real-World Curricula**: In modern universities and colleges (including annual 4-paper schemes, continuous internal evaluation, and multi-unit assessments):
   - Institutions administer **4 papers per year/course** (e.g., *Paper 1: Unit Test 1*, *Paper 2: Mid-Term Exam*, *Paper 3: Unit Test 2*, *Paper 4: Pre-Final Examination*).
   - Each paper has a **different number of assignments** (e.g., Paper 1 has 3 assignments, Paper 2 has 2 assignments, Paper 3 has 4 assignments, Paper 4 has 1 major project assignment).

### 1.2 Design Objectives
1. **Universal Multi-Paper Support (1 to 6 Papers, Default 4)**:
   - Fully customizable paper count, labels, max marks, and weights.
   - Presets for: **4-Paper Annual System**, **2-MST Semester System**, **Continuous Evaluation (Best 3 of 4)**, and **Custom**.
2. **Dynamic Per-Paper Assignment Association**:
   - Ability to link assignments to specific papers or maintain a course-wide assignment pool.
   - Teachers can configure how many assignments are required per paper.
3. **Visual "Zero-Confusion" Builder for Newcomers**:
   - Replace cryptic formula inputs with an interactive **Evaluation Pipeline Visualizer** (Papers ➔ Assignments ➔ Attendance ➔ Total Internal).
   - **Live Interactive Grade Simulator**: Allows any administrator or teacher to drag sliders or type sample marks to immediately see how the final grade is calculated before saving.
4. **100% Backward Compatibility**:
   - Zero breaking changes to existing Firestore databases. Existing documents containing `msg1` and `msg2` must continue to work without data loss.

---

## 2. Core Data Models & TypeScript Specifications

### 2.1 Paper Configuration Model (`EvaluationPaperConfig`)
Location: `src/lib/institutionConfig.tsx` & `src/types/index.ts`

```typescript
/**
 * Configuration for an individual evaluation paper / examination component.
 */
export interface EvaluationPaperConfig {
  /** Unique identifier, e.g. "paper_1", "paper_2", "mst_1" */
  id: string;
  /** Display title, e.g. "Paper 1 (Unit Test 1)", "Mid-Term Exam" */
  name: string;
  /** Short abbreviation for table column headers, e.g. "P1", "P2", "MST1" */
  shortCode: string;
  /** Maximum marks possible for this paper (e.g., 25, 30, 50, 100) */
  maxMarks: number;
  /** Relative weight multiplier in the calculation (default: 1) */
  weight: number;
  /** Optional term / quarter / semester tag, e.g. "Term 1", "Quarter 2" */
  termLabel?: string;
  /** Number of expected assignments tied to this paper (e.g., 3 assignments) */
  assignmentCount?: number;
  /** Maximum marks allocated to assignments for this paper */
  assignmentMaxMarks?: number;
}
```

### 2.2 Paper Aggregation Strategy
```typescript
/**
 * How paper scores are aggregated together into the exam component of internal marks.
 */
export type PaperAggregationMethod = 
  | 'equal_average'    // Simple mean average of all active papers
  | 'weighted_average' // Sum(marks * weight) / Sum(weight)
  | 'best_n'           // Best N papers (e.g. Best 3 of 4)
  | 'direct_sum';      // Direct summation of all paper marks
```

### 2.3 Extended `InstitutionConfig` Model
Location: `src/lib/institutionConfig.tsx`

```typescript
export interface InstitutionConfig {
  // Existing fields
  instituteName: string;
  instituteSubtitle: string;
  logoUrl: string;
  examName: string;
  maxMarksPerExam: number;
  maxFinalMarks: number;
  maxTotalInternal: number;
  maxAttendanceMarks: number;
  maxAssignmentMarks: number;

  // Legacy weights (preserved for backward compatibility)
  mst1Weight: number;
  mst2Weight: number;
  assignmentWeight: number;
  attendanceWeight: number;

  // ─── Multi-Paper & Evaluation Redesign Fields ─────────────────────────
  /**
   * List of configured papers (1 to 6).
   * Default provides a standard 4-Paper Annual / Term system.
   */
  evaluationPapers: EvaluationPaperConfig[];

  /** How papers are combined (equal_average, weighted_average, best_n, direct_sum) */
  paperAggregationMethod: PaperAggregationMethod;

  /** When paperAggregationMethod === 'best_n', count only the top N papers */
  bestPaperCount?: number;

  /**
   * Assignment association mode:
   * - 'course_global': All assignments in the course contribute to a shared assignment pool.
   * - 'per_paper': Assignments are tagged and tracked per paper.
   */
  assignmentMode: 'course_global' | 'per_paper';

  /** Weight allocated to total paper exams in the internal grade (e.g. 1.0) */
  paperTotalWeight: number;

  paperTypes: { value: string; label: string }[];
  minAttendancePercent: number;
  attendanceGradingLadder: AttendanceLadderEntry[];
}
```

### 2.4 Default Multi-Paper Configuration (4-Paper System)
```typescript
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
```

### 2.5 Extended `InternalGrade` Model
Location: `src/types/index.ts`

```typescript
export interface InternalGrade {
  id: string;
  studentId: string;
  courseId: string;

  // ─── Legacy fields (preserved for backward compatibility) ──────────────
  /** Legacy MST-1 mark (mirrors paperScores['paper_1'] or paperScores['mst_1']) */
  msg1: number;
  /** Legacy MST-2 mark (mirrors paperScores['paper_2'] or paperScores['mst_2']) */
  msg2: number;

  // ─── Dynamic Multi-Paper Fields ───────────────────────────────────────
  /**
   * Map of paperId -> marks obtained by student
   * Example: { "paper_1": 22, "paper_2": 24, "paper_3": 19, "paper_4": 25 }
   */
  paperScores?: Record<string, number>;

  /**
   * Optional map of paperId -> student assignment marks for that specific paper
   * Example: { "paper_1": 9.5, "paper_2": 8.0, "paper_3": 10.0, "paper_4": 9.0 }
   */
  paperAssignmentScores?: Record<string, number>;

  attendanceMarks: number;
  assignmentMarks: number;
  otherInternal: number;
  totalInternal: number;
  updatedAt: string;
}
```

### 2.6 Extended `Assignment` Model
Location: `src/types/index.ts`

```typescript
export interface Assignment {
  id: string;
  courseId: string;
  teacherId: string;
  title: string;
  description?: string;
  fileUrl?: string;
  fileName?: string;
  type: 'text' | 'pdf';
  createdAt: string;
  dueDate?: string;
  
  // ─── Paper Association ───────────────────────────────────────────────
  /**
   * Optional ID of the paper this assignment is associated with.
   * e.g. "paper_1", "paper_2", "paper_3", "paper_4"
   * If null/undefined, it belongs to the general course pool.
   */
  paperId?: string;
}
```

---

## 3. Grade Calculation Engine (`src/lib/gradeCalculator.ts`)

A clean, pure function library for recalculating grades with zero side effects.

```typescript
/**
 * src/lib/gradeCalculator.ts
 * Comprehensive calculation logic for multi-paper academic assessments.
 */

import { InstitutionConfig, EvaluationPaperConfig } from './institutionConfig';
import { InternalGrade, Assignment, AssignmentSubmission } from '../types';

export interface CalculationInput {
  paperScores: Record<string, number>;
  attendanceMarks: number;
  assignments: Assignment[];
  submissions: AssignmentSubmission[];
  studentId: string;
  courseId: string;
  config: InstitutionConfig;
}

export interface CalculationResult {
  paperScores: Record<string, number>;
  paperComponentScore: number;
  paperComponentMax: number;
  assignmentMarks: number;
  attendanceMarks: number;
  totalInternal: number;
  breakdown: {
    paperBreakdown: { id: string; name: string; score: number; max: number; weight: number }[];
    paperAggregateScore: number;
    assignmentMode: 'course_global' | 'per_paper';
    perPaperAssignments?: Record<string, { count: number; earned: number; max: number }>;
  };
}

/**
 * Computes paper aggregate score based on the configured aggregation method.
 */
export function computePaperAggregate(
  paperScores: Record<string, number>,
  papers: EvaluationPaperConfig[],
  method: InstitutionConfig['paperAggregationMethod'],
  bestCount: number = 3
): { score: number; max: number } {
  if (!papers || papers.length === 0) return { score: 0, max: 0 };

  const validScores = papers.map(p => ({
    id: p.id,
    score: Math.min(p.maxMarks, Math.max(0, Number(paperScores[p.id] ?? 0))),
    max: p.maxMarks,
    weight: p.weight ?? 1,
    pct: p.maxMarks > 0 ? (Number(paperScores[p.id] ?? 0) / p.maxMarks) : 0
  }));

  if (method === 'best_n') {
    // Sort descending by percentage score
    const sorted = [...validScores].sort((a, b) => b.pct - a.pct);
    const topN = sorted.slice(0, Math.min(bestCount, validScores.length));
    const totalEarned = topN.reduce((acc, curr) => acc + curr.score, 0);
    const totalMax = topN.reduce((acc, curr) => acc + curr.max, 0);
    return { score: totalEarned, max: totalMax };
  }

  if (method === 'weighted_average') {
    const totalWeight = validScores.reduce((acc, curr) => acc + curr.weight, 0);
    if (totalWeight <= 0) return { score: 0, max: 100 };
    // Weighted average normalized to percentage
    const weightedSum = validScores.reduce((acc, curr) => acc + (curr.pct * 100 * curr.weight), 0);
    return { score: weightedSum / totalWeight, max: 100 };
  }

  if (method === 'direct_sum') {
    const totalEarned = validScores.reduce((acc, curr) => acc + curr.score, 0);
    const totalMax = validScores.reduce((acc, curr) => acc + curr.max, 0);
    return { score: totalEarned, max: totalMax };
  }

  // Default: 'equal_average'
  // Average of percentages scaled to average of max marks
  const avgPct = validScores.reduce((acc, curr) => acc + curr.pct, 0) / validScores.length;
  const avgMax = validScores.reduce((acc, curr) => acc + curr.max, 0) / validScores.length;
  return { score: Math.round(avgPct * avgMax * 10) / 10, max: Math.round(avgMax) };
}

/**
 * Calculates complete internal grade with breakdown.
 */
export function calculateStudentGrade(input: CalculationInput): CalculationResult {
  const { paperScores, attendanceMarks, assignments, submissions, studentId, courseId, config } = input;
  const papers = config.evaluationPapers || [];

  // 1. Calculate Paper Exam Aggregate
  const { score: paperScore, max: paperMax } = computePaperAggregate(
    paperScores,
    papers,
    config.paperAggregationMethod || 'equal_average',
    config.bestPaperCount ?? 3
  );

  // 2. Calculate Assignment Marks
  let finalAssignmentMarks = 0;
  const courseAssignments = assignments.filter(a => a.courseId === courseId);
  const studentSubs = submissions.filter(
    s => s.studentId === studentId && s.status === 'graded' && courseAssignments.some(a => a.id === s.assignmentId)
  );

  if (config.assignmentMode === 'per_paper') {
    // Average across papers that have assignments
    let totalPaperAssignMarks = 0;
    let countedPapers = 0;
    papers.forEach(paper => {
      const paperAssigns = courseAssignments.filter(a => a.paperId === paper.id);
      if (paperAssigns.length > 0) {
        const paperSubs = studentSubs.filter(s => paperAssigns.some(a => a.id === s.assignmentId));
        const sum = paperSubs.reduce((acc, s) => acc + (s.marks ?? 0), 0);
        const avg = sum / paperAssigns.length;
        totalPaperAssignMarks += avg;
        countedPapers++;
      }
    });
    finalAssignmentMarks = countedPapers > 0
      ? Math.min(config.maxAssignmentMarks, Math.round((totalPaperAssignMarks / countedPapers) * 10) / 10)
      : 0;
  } else {
    // Course Global: simple average scaled to maxAssignmentMarks
    const totalCount = courseAssignments.length;
    if (totalCount > 0) {
      const sum = studentSubs.reduce((acc, s) => acc + (s.marks ?? 0), 0);
      finalAssignmentMarks = Math.min(config.maxAssignmentMarks, Math.round((sum / totalCount) * 10) / 10);
    }
  }

  // 3. Compute Total Internal with Weights
  const attWeight = config.attendanceWeight ?? 1;
  const assignWeight = config.assignmentWeight ?? 1;
  const paperWeight = config.paperTotalWeight ?? 1;

  const rawTotal = (paperScore * paperWeight) + (finalAssignmentMarks * assignWeight) + (attendanceMarks * attWeight);
  const totalInternal = Math.min(config.maxTotalInternal, Math.max(0, Math.round(rawTotal)));

  return {
    paperScores,
    paperComponentScore: paperScore,
    paperComponentMax: paperMax,
    assignmentMarks: finalAssignmentMarks,
    attendanceMarks,
    totalInternal,
    breakdown: {
      paperBreakdown: papers.map(p => ({
        id: p.id,
        name: p.name,
        score: paperScores[p.id] ?? 0,
        max: p.maxMarks,
        weight: p.weight ?? 1,
      })),
      paperAggregateScore: paperScore,
      assignmentMode: config.assignmentMode,
    }
  };
}
```

---

## 4. UI/UX Redesign & Layout Components

### 4.1 Visual Evaluation Pipeline Builder (`AdminPanel.tsx`)
Replace the current plain text inputs with a structured 3-part layout:

```
+─────────────────────────────────────────────────────────────────────────────+
|  ACADEMIC EVALUATION SCHEME BUILDER                                          |
|  Configure how Papers, Assignments, and Attendance compose Total Internal   |
+─────────────────────────────────────────────────────────────────────────────+
|  [ Preset Quick-Select ]                                                     |
|  [ 4-Paper Annual (Recommended) ]  [ 2-MST Semester ]  [ Best 3 of 4 ]  [+] |
+─────────────────────────────────────────────────────────────────────────────+
|                                                                             |
|  STAGE 1: EVALUATION PAPERS (4 Active Papers)                               |
|  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐    |
|  | Paper 1      |  | Paper 2      |  | Paper 3      |  | Paper 4      |    |
|  | Mid-Term 1   |  | Mid-Term 2   |  | Mid-Term 3   |  | Pre-Final    |    |
|  | Max: 25 pts  |  | Max: 25 pts  |  | Max: 25 pts  |  | Max: 25 pts  |    |
|  | Weight: 1.0  |  | Weight: 1.0  |  | Weight: 1.0  |  | Weight: 1.0  |    |
|  | 2 Assign.    |  | 3 Assign.    |  | 2 Assign.    |  | 4 Assign.    |    |
|  └──────────────┘  └──────────────┘  └──────────────┘  └──────────────┘    |
|  Calculation Rule: [ Equal Average (P1+P2+P3+P4)/4 v ]                      |
|                                                                             |
+─────────────────────────────────────────────────────────────────────────────+
|                                                                             |
|  STAGE 2: ASSIGNMENT POLICY                                                  |
|  (o) Per-Paper Assignments: Each paper has distinct required assignments     |
|  ( ) Global Pool: Assignments averaged uniformly across semester             |
|  Maximum Assignment Marks Ceiling: [ 10 ]                                   |
|                                                                             |
+─────────────────────────────────────────────────────────────────────────────+
|                                                                             |
|  STAGE 3: ATTENDANCE REWARD LADDER                                           |
|  >= 96%: 6 pts  |  >= 91%: 5 pts  |  >= 86%: 4 pts  |  >= 75%: 2 pts        |
|                                                                             |
+─────────────────────────────────────────────────────────────────────────────+
|                                                                             |
|  * LIVE INTERACTIVE GRADE SIMULATOR *                                        |
|  Test calculation in real-time with sample student inputs:                   |
|  P1:[22/25]  P2:[20/25]  P3:[24/25]  P4:[22/25]  Assign:[9/10]  Att:[92%]    |
|                                                                             |
|  Formula Flow:                                                              |
|  [ Paper Avg: 22.0 ] + [ Assign: 9.0 ] + [ Att: 5.0 ] = TOTAL: 36 / 40 pts  |
+─────────────────────────────────────────────────────────────────────────────+
```

### 4.2 Classroom Teacher Matrix (`Classrooms.tsx` & `SpreadsheetModal.tsx`)
- **Dynamic Columns**: The grade table automatically adapts to the number of configured papers (e.g. Columns: `Roll No | Student | Att % | P1 (25) | P2 (25) | P3 (25) | P4 (25) | Assign (10) | Total Internal (40)`).
- **Inline Editing with Boundary Protection**: Teachers can click directly on any paper cell to edit marks. Value is automatically clamped between `0` and `paper.maxMarks`.
- **Assignment Sub-Pill**: Under each paper column header, a tiny indicator displays `(2 assigns)` or `(3 assigns)` informing teachers of the assignment progress for that paper.

### 4.3 Student Dashboard View (`Exams.tsx`)
- Instead of 2 hardcoded MST cards, render a responsive dynamic grid of Paper Cards (`col-span-1 md:col-span-2 lg:col-span-4`):
  - Card 1: Paper 1 Score (Progress ring + term badge + assigned assignments count)
  - Card 2: Paper 2 Score
  - Card 3: Paper 3 Score
  - Card 4: Paper 4 Score
- **Total Internal Summary Card**: An animated breakdown card displaying:
  $$\text{Total Internal} = \text{Paper Aggregate} + \text{Assignments} + \text{Attendance}$$

---

## 5. Step-by-Step Implementation Roadmap for Gemini

### Step 1: Update Types (`src/types/index.ts`)
1. Add `EvaluationPaperConfig` and `PaperAggregationMethod` interfaces.
2. Extend `InternalGrade` with optional `paperScores?: Record<string, number>` and `paperAssignmentScores?: Record<string, number>`.
3. Add `paperId?: string` to `Assignment`.

### Step 2: Extend Institution Configuration (`src/lib/institutionConfig.tsx`)
1. Add `evaluationPapers`, `paperAggregationMethod`, `bestPaperCount`, `assignmentMode`, and `paperTotalWeight` to `InstitutionConfig`.
2. Populate `DEFAULT_CONFIG` with `DEFAULT_EVALUATION_PAPERS` (4 papers: P1, P2, P3, P4).
3. Ensure fallback in `useInstitutionConfig()`: if `evaluationPapers` is undefined or empty in Firestore, fall back to `DEFAULT_EVALUATION_PAPERS` or generate from legacy `msg1`/`msg2`.

### Step 3: Implement Calculation Engine (`src/lib/gradeCalculator.ts`)
1. Create `src/lib/gradeCalculator.ts` containing `computePaperAggregate` and `calculateStudentGrade`.
2. Add unit test / verification script to confirm calculation correctness for 4-paper scenarios, Best-N, and assignment aggregation.

### Step 4: Redesign Admin Panel Evaluation Builder (`src/pages/AdminPanel.tsx`)
1. Replace lines 1832–1878 (`Grade Formula Weights` card) with the new visual **Academic Evaluation Scheme Builder**.
2. Include Preset buttons (`4-Paper Annual`, `2-MST Semester`, `Best 3 of 4`).
3. Add Paper cards with Add/Remove paper controls (clamped between 1 and 6 papers).
4. Add the **Live Interactive Grade Simulator** at the bottom of the card.
5. Wire state changes into `settingsForm` and save to `system/institutionConfig` in Firestore.

### Step 5: Update Classroom Grade Logic & Matrix (`src/pages/Classrooms.tsx`)
1. Replace hardcoded `msg1` and `msg2` computation in `generateClassReport` with `calculateStudentGrade` from `gradeCalculator.ts`.
2. Update the Internal Grades table to render dynamic columns mapping over `config.evaluationPapers`.
3. In `handleUpdateInternalGrade`, support updating dynamic `paperScores[paperId]` and keep legacy `msg1`/`msg2` synchronized.

### Step 6: Update Student View (`src/pages/Exams.tsx`)
1. Replace hardcoded MST 1 & MST 2 cards with a `.map()` over `config.evaluationPapers`.
2. Read marks from `internalGrade.paperScores?.[paper.id] ?? (paper.id === 'paper_1' ? internalGrade.msg1 : internalGrade.msg2)`.
3. Display dynamic aggregate score banner.

### Step 7: Update Spreadsheet Modal & AI Pipeline (`src/components/SpreadsheetModal.tsx`)
1. Dynamically generate column headers based on `config.evaluationPapers`.
2. Allow export and import of custom paper columns.

---

## 6. Data Migration & Backward Compatibility Guarantee

### 6.1 Safe Fallback Algorithm
When encountering an existing student record in Firestore:
```typescript
function getStudentPaperScore(grade: InternalGrade, paperId: string, index: number): number {
  // 1. If modern paperScores map exists, use it
  if (grade.paperScores && grade.paperScores[paperId] !== undefined) {
    return grade.paperScores[paperId];
  }
  // 2. Fallback to legacy fields for Paper 1 and Paper 2
  if (index === 0 || paperId === 'paper_1' || paperId === 'mst_1') return grade.msg1 ?? 0;
  if (index === 1 || paperId === 'paper_2' || paperId === 'mst_2') return grade.msg2 ?? 0;
  return 0;
}
```

### 6.2 Dual-Write Strategy
When saving any grade:
```typescript
const updatedGrade: InternalGrade = {
  ...existing,
  paperScores: newPaperScores,
  // Mirror to legacy fields for backward compatibility
  msg1: newPaperScores['paper_1'] ?? newPaperScores['mst_1'] ?? 0,
  msg2: newPaperScores['paper_2'] ?? newPaperScores['mst_2'] ?? 0,
  totalInternal: calculatedTotal,
  updatedAt: new Date().toISOString()
};
```
This guarantees that any external queries or older components will continue to function seamlessly.

---

## 7. Quality Assurance & Verification Plan

1. **Preset Switching Test**:
   - Verify switching between `4-Paper Annual` and `2-MST Semester` updates the UI instantly.
2. **Calculation Accuracy Test**:
   - Verify with 4 papers (22, 24, 20, 25 out of 25) + 3 assignments (9.5/10) + 90% attendance (5/6 marks) that `totalInternal` is accurately calculated.
3. **Boundary Conditions**:
   - Scores cannot exceed max marks.
   - Total internal is capped at `maxTotalInternal` (e.g. 40 or 100).
4. **Offline / Fast Realtime**:
   - Ensure Firestore updates propagate via `useInstitutionConfig` within <200ms.
