/**
 * gradeCalculator.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Pure calculation engine for the EduSync Multi-Paper Assessment System.
 *
 * Supports:
 * - Dynamic number of papers (1 to 6 papers, e.g. 4-paper annual cycle)
 * - Multiple aggregation methods: Equal Average, Weighted Average, Best N of M, Direct Sum
 * - Assignment tracking: Per-Paper linked or Global Course Pool
 * - Attendance ladder scaling
 * - Backward compatibility with legacy msg1 / msg2 values
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { InstitutionConfig, EvaluationPaperConfig, attMarksFromPct } from './institutionConfig';
import { InternalGrade, Assignment, AssignmentSubmission } from '../types';

export interface CalculationInput {
  paperScores: Record<string, number>;
  attendanceRate: number; // e.g. 85 for 85%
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
    paperBreakdown: { id: string; name: string; score: number; max: number; weight: number; pct: number }[];
    paperAggregateScore: number;
    assignmentMode: 'course_global' | 'per_paper';
    perPaperAssignments?: Record<string, { count: number; earned: number; max: number }>;
  };
}

/**
 * Normalizes student paper scores, guaranteeing fallbacks for legacy records (msg1, msg2).
 */
export function extractStudentPaperScores(
  grade: Partial<InternalGrade> | null | undefined,
  papers: EvaluationPaperConfig[] = []
): Record<string, number> {
  const result: Record<string, number> = {};
  if (!grade) return result;

  // Modern dictionary if present
  if (grade.paperScores && typeof grade.paperScores === 'object') {
    Object.assign(result, grade.paperScores);
  }

  // Fallback for legacy records or missing keys
  papers.forEach((paper, idx) => {
    if (result[paper.id] === undefined) {
      if (idx === 0 || paper.id === 'paper_1' || paper.id === 'mst_1') {
        result[paper.id] = Number(grade.msg1 ?? 0);
      } else if (idx === 1 || paper.id === 'paper_2' || paper.id === 'mst_2') {
        result[paper.id] = Number(grade.msg2 ?? 0);
      } else {
        result[paper.id] = 0;
      }
    }
  });

  return result;
}

/**
 * Computes the aggregate score for exams/papers based on the configured method.
 */
export function computePaperAggregate(
  paperScores: Record<string, number>,
  papers: EvaluationPaperConfig[] = [],
  method: InstitutionConfig['paperAggregationMethod'] = 'equal_average',
  bestCount: number = 3
): { score: number; max: number } {
  if (!papers || papers.length === 0) return { score: 0, max: 0 };

  const validScores = papers.map(p => {
    const rawScore = Number(paperScores[p.id] ?? 0);
    const clampedScore = Math.min(p.maxMarks, Math.max(0, isNaN(rawScore) ? 0 : rawScore));
    return {
      id: p.id,
      name: p.name,
      score: clampedScore,
      max: p.maxMarks > 0 ? p.maxMarks : 25,
      weight: p.weight > 0 ? p.weight : 1,
      pct: p.maxMarks > 0 ? (clampedScore / p.maxMarks) : 0,
    };
  });

  if (method === 'best_n') {
    // Sort descending by percentage scored
    const sorted = [...validScores].sort((a, b) => b.pct - a.pct);
    const n = Math.max(1, Math.min(bestCount, sorted.length));
    const topN = sorted.slice(0, n);
    const totalEarned = topN.reduce((acc, curr) => acc + curr.score, 0);
    const totalMax = topN.reduce((acc, curr) => acc + curr.max, 0);
    return {
      score: Math.round(totalEarned * 10) / 10,
      max: totalMax,
    };
  }

  if (method === 'weighted_average') {
    const totalWeight = validScores.reduce((acc, curr) => acc + curr.weight, 0);
    if (totalWeight <= 0) return { score: 0, max: 100 };
    const weightedSum = validScores.reduce((acc, curr) => acc + (curr.pct * 100 * curr.weight), 0);
    const pctScore = weightedSum / totalWeight;
    const avgMax = validScores.reduce((acc, curr) => acc + curr.max, 0) / validScores.length;
    return {
      score: Math.round((pctScore / 100) * avgMax * 10) / 10,
      max: Math.round(avgMax),
    };
  }

  if (method === 'direct_sum') {
    const totalEarned = validScores.reduce((acc, curr) => acc + curr.score, 0);
    const totalMax = validScores.reduce((acc, curr) => acc + curr.max, 0);
    return {
      score: Math.round(totalEarned * 10) / 10,
      max: totalMax,
    };
  }

  // Default: 'equal_average'
  const avgPct = validScores.reduce((acc, curr) => acc + curr.pct, 0) / validScores.length;
  const avgMax = validScores.reduce((acc, curr) => acc + curr.max, 0) / validScores.length;
  return {
    score: Math.round(avgPct * avgMax * 10) / 10,
    max: Math.round(avgMax),
  };
}

/**
 * Calculates complete student internal grade with a detailed breakdown.
 */
export function calculateStudentGrade(input: CalculationInput): CalculationResult {
  const { paperScores, attendanceRate, assignments, submissions, studentId, courseId, config } = input;
  const papers = config.evaluationPapers || [];

  // 1. Calculate Attendance Marks
  const attendanceMarks = Math.min(
    config.maxAttendanceMarks,
    attMarksFromPct(attendanceRate, config.attendanceGradingLadder)
  );

  // 2. Calculate Paper Exam Aggregate
  const { score: paperScore, max: paperMax } = computePaperAggregate(
    paperScores,
    papers,
    config.paperAggregationMethod || 'equal_average',
    config.bestPaperCount ?? 3
  );

  // 3. Calculate Assignment Marks
  let finalAssignmentMarks = 0;
  const courseAssignments = assignments.filter(a => a.courseId === courseId);
  const studentSubs = submissions.filter(
    s => s.studentId === studentId && s.status === 'graded' && courseAssignments.some(a => a.id === s.assignmentId)
  );

  const perPaperAssignments: Record<string, { count: number; earned: number; max: number }> = {};

  if (config.assignmentMode === 'per_paper' && papers.length > 0) {
    let totalPaperAssignMarks = 0;
    let countedPapers = 0;

    papers.forEach(paper => {
      const paperAssigns = courseAssignments.filter(a => a.paperId === paper.id);
      const expectedCount = paper.assignmentCount && paper.assignmentCount > 0 ? paper.assignmentCount : paperAssigns.length;
      const pMax = paper.assignmentMaxMarks ?? config.maxAssignmentMarks;

      if (paperAssigns.length > 0) {
        const paperSubs = studentSubs.filter(s => paperAssigns.some(a => a.id === s.assignmentId));
        const sum = paperSubs.reduce((acc, s) => acc + (s.marks ?? 0), 0);
        const divisor = expectedCount > 0 ? expectedCount : 1;
        const avgMarks = Math.min(pMax, sum / divisor);
        totalPaperAssignMarks += avgMarks;
        countedPapers++;
        perPaperAssignments[paper.id] = {
          count: paperAssigns.length,
          earned: Math.round(sum * 10) / 10,
          max: pMax,
        };
      }
    });

    const effectiveMaxAssignmentMarks = Math.max(
      config.maxAssignmentMarks || 10,
      ...papers.map(p => p.assignmentMaxMarks ?? 0)
    );

    if (countedPapers > 0) {
      finalAssignmentMarks = Math.min(
        effectiveMaxAssignmentMarks,
        Math.round((totalPaperAssignMarks / countedPapers) * 10) / 10
      );
    } else if (courseAssignments.length > 0) {
      // Fallback if assignments are not tagged with paperId yet
      const sum = studentSubs.reduce((acc, s) => acc + (s.marks ?? 0), 0);
      finalAssignmentMarks = Math.min(
        effectiveMaxAssignmentMarks,
        Math.round((sum / courseAssignments.length) * 10) / 10
      );
    }
  } else {
    // Course global pool
    const totalCount = courseAssignments.length;
    if (totalCount > 0) {
      const sum = studentSubs.reduce((acc, s) => acc + (s.marks ?? 0), 0);
      finalAssignmentMarks = Math.min(
        config.maxAssignmentMarks || 10,
        Math.round((sum / totalCount) * 10) / 10
      );
    }
  }

  // 4. Compute Total Internal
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
      paperBreakdown: papers.map(p => {
        const score = Math.min(p.maxMarks, Math.max(0, Number(paperScores[p.id] ?? 0)));
        return {
          id: p.id,
          name: p.name,
          score,
          max: p.maxMarks,
          weight: p.weight ?? 1,
          pct: p.maxMarks > 0 ? Math.round((score / p.maxMarks) * 100) : 0,
        };
      }),
      paperAggregateScore: paperScore,
      assignmentMode: config.assignmentMode || 'per_paper',
      perPaperAssignments: Object.keys(perPaperAssignments).length > 0 ? perPaperAssignments : undefined,
    },
  };
}
