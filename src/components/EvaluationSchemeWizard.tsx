import React, { useState, useEffect, useMemo } from 'react';
import {
  Sparkles,
  BrainCircuit,
  HelpCircle,
  CheckCircle2,
  ArrowRight,
  Sliders,
  User,
  Users,
  RotateCcw,
  Check,
  Send,
  Loader2,
  FileSpreadsheet,
  GraduationCap,
  Layers,
  Zap,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { InstitutionConfig } from '../lib/institutionConfig';
import {
  ParsedEvaluationScheme,
  SchemeFollowUpQuestion,
  processSchemePrompt,
  calculateDummyStudent,
  generateDummyClass,
  DummyStudentScore,
} from '../lib/schemeLearner';

interface EvaluationSchemeWizardProps {
  currentConfig: InstitutionConfig;
  onApplyScheme: (scheme: ParsedEvaluationScheme) => Promise<void> | void;
  isSaving?: boolean;
}

const QUICK_PROMPTS = [
  {
    label: '2 MSTs (24m), 6 Att, 10 Assign = 40 Int + 60 Final',
    text: 'A student will have MST of 24 marks and then his attendance 6 marks, and 10 marks assignment, then same for MST2 then mean of all which makes it 40 marks, then final of 60',
  },
  {
    label: '4 Papers (25m), 5 Att, 10 Assign, Best 3 = 40 Int + 60 Final',
    text: '4 papers of 25 marks each with 10 marks assignments and 5 marks attendance, best 3 of 4 papers averaged into 40 internal marks plus 60 final paper',
  },
  {
    label: 'Continuous 3 Unit Tests (20m), 10 Att, 10 Assign = 50 Int + 50 Final',
    text: 'Continuous evaluation with 3 Unit Tests of 20 marks each, 10 marks assignments, 10 marks attendance, equal mean into 50 total internal and 50 final marks',
  },
];

export default function EvaluationSchemeWizard({
  currentConfig,
  onApplyScheme,
  isSaving = false,
}: EvaluationSchemeWizardProps) {
  // Input prompt state — persistent textbox
  const [promptInput, setPromptInput] = useState(
    'A student will have MST of 24 marks and then his attendance 6 marks, and 10 marks assignment, then same for MST2 then mean of all which makes it 40 marks then final of 60'
  );
  const [isProcessing, setIsProcessing] = useState(false);
  const [activeTab, setActiveTab] = useState<'student' | 'class'>('student');
  const [userAnswers, setUserAnswers] = useState<Record<string, any>>({});
  const [parsedScheme, setParsedScheme] = useState<ParsedEvaluationScheme | null>(null);
  const [appliedSuccess, setAppliedSuccess] = useState(false);

  // Live tempering test values for 1 student (matching the user screenshot)
  const [temperValues, setTemperValues] = useState<{
    paperScores: Record<string, number>;
    assign: number;
    attPct: number;
    finalMarks: number;
  }>({
    paperScores: { paper_1: 22, paper_2: 24, paper_3: 20, paper_4: 25 },
    assign: 9,
    attPct: 92,
    finalMarks: 52,
  });

  // Initial parse on load
  useEffect(() => {
    handleRunAnalysis(promptInput, {});
  }, []);

  // Handler to analyze prompt
  const handleRunAnalysis = async (text: string, answers: Record<string, any>) => {
    setIsProcessing(true);
    setAppliedSuccess(false);
    try {
      const result = await processSchemePrompt(text, currentConfig, answers);
      setParsedScheme(result);

      // Initialize default test marks based on paper maxMarks
      const initialScores: Record<string, number> = {};
      result.evaluationPapers.forEach((p, idx) => {
        // High, realistic initial demo marks
        const ratios = [0.92, 0.85, 0.88, 0.95];
        initialScores[p.id] = Math.round(p.maxMarks * (ratios[idx % ratios.length] || 0.88));
      });

      setTemperValues(prev => ({
        ...prev,
        paperScores: initialScores,
        assign: Math.round((result.maxAssignmentMarks || 10) * 0.9),
        attPct: 92,
        finalMarks: Math.round((result.maxFinalMarks || 60) * 0.86),
      }));
    } catch (err) {
      console.error('Failed to parse scheme:', err);
    } finally {
      setIsProcessing(false);
    }
  };

  // Handle follow-up question answering
  const handleAnswerQuestion = (questionId: string, value: any) => {
    const updated = { ...userAnswers, [questionId]: value };
    setUserAnswers(updated);
    handleRunAnalysis(promptInput, updated);
  };

  // Live calculation of 1 student
  const dummyStudent = useMemo(() => {
    if (!parsedScheme) return null;
    return calculateDummyStudent(parsedScheme, {
      paperScores: temperValues.paperScores,
      assignmentScore: temperValues.assign,
      attendancePct: temperValues.attPct,
      finalPaperMarks: temperValues.finalMarks,
    });
  }, [parsedScheme, temperValues]);

  // Live calculation of 1 class (3 sample students)
  const dummyClass = useMemo(() => {
    if (!parsedScheme) return [];
    return generateDummyClass(parsedScheme);
  }, [parsedScheme]);

  // Handle Apply button
  const handleApply = async () => {
    if (!parsedScheme) return;
    try {
      await onApplyScheme(parsedScheme);
      setAppliedSuccess(true);
      setTimeout(() => setAppliedSuccess(false), 4000);
    } catch (e) {
      console.error('Error applying scheme:', e);
    }
  };

  return (
    <Card className="border-2 border-purple-200/80 shadow-lg rounded-3xl bg-gradient-to-b from-white via-neutral-50/50 to-purple-50/30 overflow-hidden">
      {/* ── Top Header ──────────────────────────────────────────────────────── */}
      <CardHeader className="pb-4 border-b border-purple-100 bg-gradient-to-r from-purple-100/60 via-indigo-50/50 to-blue-50/40">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-purple-600 to-indigo-600 flex items-center justify-center shadow-md shadow-purple-500/20 text-white">
              <BrainCircuit className="w-6 h-6 animate-pulse" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <CardTitle className="text-lg font-black text-neutral-900 tracking-tight">
                  Academic Evaluation Walkthrough & Assistant
                </CardTitle>
                <Badge className="bg-purple-600/10 text-purple-700 border-purple-200 font-mono text-[10px] font-bold">
                  {parsedScheme?.source === 'local_learned'
                    ? '⚡ Local Learned Memory'
                    : parsedScheme?.source === 'gemini_learned'
                    ? '✨ Gemini AI Accelerated'
                    : '🧠 Adaptive Rule Engine'}
                </Badge>
              </div>
              <CardDescription className="text-xs text-neutral-600 mt-0.5">
                Describe in plain English how 1 student in 1 class is graded. The assistant asks follow-up questions, builds a live simulator, and applies the format across the institution.
              </CardDescription>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              onClick={handleApply}
              disabled={!parsedScheme || isSaving}
              className={`rounded-2xl font-bold gap-2 shadow-md transition-all ${
                appliedSuccess
                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-emerald-500/20'
                  : 'bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-700 hover:to-indigo-700 text-white shadow-purple-500/20'
              }`}
            >
              {isSaving ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" /> Applying…
                </>
              ) : appliedSuccess ? (
                <>
                  <Check className="w-4 h-4" /> Applied to Institution!
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" /> Apply This Scheme
                </>
              )}
            </Button>
          </div>
        </div>
      </CardHeader>

      <CardContent className="p-5 md:p-6 space-y-6">
        {/* ── Persistent Textbox Section ───────────────────────────────────── */}
        <div className="space-y-3 bg-white p-4 md:p-5 rounded-2xl border border-purple-100 shadow-xs">
          <div className="flex items-center justify-between">
            <label className="text-xs font-black text-neutral-700 uppercase tracking-widest font-mono flex items-center gap-2">
              <Sparkles className="w-3.5 h-3.5 text-purple-600" />
              Please tell me how 1 student is evaluated:
            </label>
            <span className="text-[11px] text-neutral-400 font-medium">
              Textbox remains open for real-time adjustments
            </span>
          </div>

          <div className="relative">
            <textarea
              value={promptInput}
              onChange={e => setPromptInput(e.target.value)}
              placeholder="e.g. A student will have MST of 24 marks and then his attendance 6 marks, and 10 marks assignment, then same for MST2 then mean of all which makes it 40 marks then final of 60"
              rows={3}
              className="w-full text-sm font-medium p-3.5 pr-28 rounded-xl border border-neutral-200 focus:border-purple-500 focus:ring-2 focus:ring-purple-200 focus:outline-none transition-all resize-none shadow-inner"
            />
            <Button
              size="sm"
              onClick={() => handleRunAnalysis(promptInput, userAnswers)}
              disabled={isProcessing || !promptInput.trim()}
              className="absolute right-3 bottom-3 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold gap-1.5 shadow-sm"
            >
              {isProcessing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              {isProcessing ? 'Thinking…' : 'Update Plan'}
            </Button>
          </div>

          {/* Quick Pre-fill Prompt Chips */}
          <div className="space-y-1.5 pt-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-neutral-400 font-mono">
              Quick Suggestions (Click to Try):
            </span>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_PROMPTS.map((qp, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => {
                    setPromptInput(qp.text);
                    handleRunAnalysis(qp.text, userAnswers);
                  }}
                  className="text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-purple-50 hover:bg-purple-100 text-purple-700 border border-purple-200/60 transition-all text-left flex items-center gap-1.5 cursor-pointer"
                >
                  <Sparkles className="w-2.5 h-2.5 text-purple-500 shrink-0" />
                  {qp.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* ── Follow-Up Clarification Questions ───────────────────────────── */}
        {parsedScheme && parsedScheme.followUpQuestions.length > 0 && (
          <div className="space-y-3 bg-indigo-50/40 p-4 md:p-5 rounded-2xl border border-indigo-100">
            <div className="flex items-center gap-2 text-indigo-900">
              <HelpCircle className="w-4 h-4 text-indigo-600 shrink-0" />
              <h4 className="text-xs font-black uppercase tracking-widest font-mono">
                Clarifying Questions for Precision
              </h4>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {parsedScheme.followUpQuestions.map(q => (
                <div
                  key={q.id}
                  className="bg-white p-3.5 rounded-xl border border-indigo-100/80 shadow-xs space-y-2"
                >
                  <p className="text-xs font-bold text-neutral-800">{q.question}</p>
                  <div className="flex flex-wrap gap-1.5">
                    {q.options.map(opt => {
                      const isSelected = userAnswers[q.id] === opt.value || q.selectedOption === opt.value;
                      return (
                        <button
                          key={String(opt.value)}
                          type="button"
                          onClick={() => handleAnswerQuestion(q.id, opt.value)}
                          className={`text-xs px-2.5 py-1 rounded-lg font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                            isSelected
                              ? 'bg-indigo-600 text-white shadow-xs'
                              : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200'
                          }`}
                        >
                          {isSelected && <Check className="w-3 h-3" />}
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ── LIVE USABLE DUMMY SIMULATOR & WALKTHROUGH (User's Attached Picture!) ── */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setActiveTab('student')}
                className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold transition-all ${
                  activeTab === 'student'
                    ? 'bg-neutral-900 text-white shadow-md'
                    : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200'
                }`}
              >
                <User className="w-3.5 h-3.5" /> 1 Student Walkthrough
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('class')}
                className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold transition-all ${
                  activeTab === 'class'
                    ? 'bg-neutral-900 text-white shadow-md'
                    : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200'
                }`}
              >
                <Users className="w-3.5 h-3.5" /> 1 Class Grade Sheet Preview
              </button>
            </div>

            <span className="text-[11px] text-neutral-500 font-medium hidden sm:inline">
              Adjust numbers below to see instant formula calculation
            </span>
          </div>

          {/* 1 Student Dark Theme Simulator (matching screenshot) */}
          {activeTab === 'student' && parsedScheme && dummyStudent && (
            <div className="bg-[#121417] text-white p-5 md:p-6 rounded-3xl border border-neutral-800 shadow-2xl space-y-6">
              {/* Header */}
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-full bg-emerald-500/20 text-emerald-400 flex items-center justify-center border border-emerald-500/30">
                    <Sparkles className="w-4 h-4" />
                  </div>
                  <div>
                    <h5 className="text-xs md:text-sm font-black text-emerald-400 font-mono tracking-wider uppercase">
                      Live Interactive Grade Simulator
                    </h5>
                    <p className="text-[11px] text-neutral-400">
                      See how student marks flow through your rules in real-time. Try changing test values:
                    </p>
                  </div>
                </div>

                <Badge className="bg-emerald-500/20 text-emerald-300 border-emerald-500/30 font-mono text-[10px] font-bold px-3 py-1">
                  Formula Active
                </Badge>
              </div>

              {/* Editable Tempering Inputs Row */}
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-3">
                {parsedScheme.evaluationPapers.map(p => (
                  <div
                    key={p.id}
                    className="bg-[#1c2024] p-3 rounded-2xl border border-neutral-700/60 text-center space-y-1.5 focus-within:border-purple-500 transition-colors"
                  >
                    <div className="flex items-center justify-between text-[11px] font-mono text-neutral-400 px-1">
                      <span className="font-bold text-neutral-200">{p.shortCode}</span>
                      <span>/{p.maxMarks}</span>
                    </div>
                    <input
                      type="number"
                      min={0}
                      max={p.maxMarks}
                      value={temperValues.paperScores[p.id] ?? ''}
                      onChange={e => {
                        const val = Math.max(0, Math.min(p.maxMarks, Number(e.target.value) || 0));
                        setTemperValues(v => ({
                          ...v,
                          paperScores: { ...v.paperScores, [p.id]: val },
                        }));
                      }}
                      className="w-full bg-[#121417] text-white text-center font-mono font-black text-base py-1.5 rounded-xl border border-neutral-700 focus:outline-none focus:border-purple-400"
                    />
                  </div>
                ))}

                {/* Assignment Input */}
                <div className="bg-[#1c2024] p-3 rounded-2xl border border-neutral-700/60 text-center space-y-1.5 focus-within:border-blue-500 transition-colors">
                  <div className="flex items-center justify-between text-[11px] font-mono text-neutral-400 px-1">
                    <span className="font-bold text-neutral-200">Assign</span>
                    <span>/{parsedScheme.maxAssignmentMarks}</span>
                  </div>
                  <input
                    type="number"
                    min={0}
                    max={parsedScheme.maxAssignmentMarks}
                    value={temperValues.assign}
                    onChange={e => {
                      const val = Math.max(0, Math.min(parsedScheme.maxAssignmentMarks, Number(e.target.value) || 0));
                      setTemperValues(v => ({ ...v, assign: val }));
                    }}
                    className="w-full bg-[#121417] text-white text-center font-mono font-black text-base py-1.5 rounded-xl border border-neutral-700 focus:outline-none focus:border-blue-400"
                  />
                </div>

                {/* Attendance Input */}
                <div className="bg-[#1c2024] p-3 rounded-2xl border border-neutral-700/60 text-center space-y-1.5 focus-within:border-amber-500 transition-colors">
                  <div className="flex items-center justify-between text-[11px] font-mono text-neutral-400 px-1">
                    <span className="font-bold text-neutral-200">Att. %</span>
                    <span className="text-amber-400 font-bold">({dummyStudent.attendanceMarks}m)</span>
                  </div>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={temperValues.attPct}
                    onChange={e => {
                      const val = Math.max(0, Math.min(100, Number(e.target.value) || 0));
                      setTemperValues(v => ({ ...v, attPct: val }));
                    }}
                    className="w-full bg-[#121417] text-white text-center font-mono font-black text-base py-1.5 rounded-xl border border-neutral-700 focus:outline-none focus:border-amber-400"
                  />
                </div>

                {/* Final End-Sem Exam Input */}
                <div className="bg-[#1c2024] p-3 rounded-2xl border border-neutral-700/60 text-center space-y-1.5 focus-within:border-cyan-500 transition-colors">
                  <div className="flex items-center justify-between text-[11px] font-mono text-neutral-400 px-1">
                    <span className="font-bold text-neutral-200">Final</span>
                    <span>/{parsedScheme.maxFinalMarks}</span>
                  </div>
                  <input
                    type="number"
                    min={0}
                    max={parsedScheme.maxFinalMarks}
                    value={temperValues.finalMarks}
                    onChange={e => {
                      const val = Math.max(0, Math.min(parsedScheme.maxFinalMarks, Number(e.target.value) || 0));
                      setTemperValues(v => ({ ...v, finalMarks: val }));
                    }}
                    className="w-full bg-[#121417] text-white text-center font-mono font-black text-base py-1.5 rounded-xl border border-neutral-700 focus:outline-none focus:border-cyan-400"
                  />
                </div>
              </div>

              {/* Formula Result Breakdown Row (Exact picture match!) */}
              <div className="bg-[#181b20] p-4 rounded-2xl border border-neutral-800 flex flex-wrap items-center justify-between gap-4 font-mono">
                <div className="flex flex-wrap items-center gap-2 text-sm font-bold">
                  {/* Exams Aggregate Badge */}
                  <span className="px-3 py-1 rounded-xl bg-purple-950/80 text-purple-300 border border-purple-800/80">
                    Exams: {Number(dummyStudent?.examAggregate ?? 0).toFixed(1)}/{parsedScheme.maxMarksPerExam}
                  </span>
                  <span className="text-neutral-500">+</span>
                  {/* Assign Badge */}
                  <span className="px-3 py-1 rounded-xl bg-blue-950/80 text-blue-300 border border-blue-800/80">
                    Assign: {dummyStudent.assignmentScore}
                  </span>
                  <span className="text-neutral-500">+</span>
                  {/* Attendance Badge */}
                  <span className="px-3 py-1 rounded-xl bg-amber-950/80 text-amber-300 border border-amber-800/80">
                    Att: {dummyStudent.attendanceMarks}
                  </span>
                  <span className="text-neutral-500">=</span>
                </div>

                {/* Total Internal Output */}
                <div className="flex items-center gap-3">
                  <span className="text-xs font-mono uppercase tracking-widest text-neutral-400">
                    TOTAL INTERNAL:
                  </span>
                  <div className="px-4 py-1.5 rounded-xl bg-emerald-950/90 text-emerald-400 border border-emerald-700/80 text-lg font-black tracking-wider shadow-inner">
                    {dummyStudent.totalInternal} / {parsedScheme.maxTotalInternal}
                  </div>
                </div>

                {/* Grand Total (Internal + Final) */}
                <div className="flex items-center gap-3 pl-4 border-l border-neutral-800">
                  <span className="text-xs font-mono uppercase tracking-widest text-neutral-400">
                    GRAND TOTAL:
                  </span>
                  <div className="px-4 py-1.5 rounded-xl bg-cyan-950/90 text-cyan-400 border border-cyan-700/80 text-lg font-black tracking-wider shadow-inner">
                    {dummyStudent.grandTotal} / {parsedScheme.maxTotalInternal + parsedScheme.maxFinalMarks}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 1 Class Dummy Sheet Preview Table */}
          {activeTab === 'class' && parsedScheme && (
            <div className="bg-white rounded-2xl border border-neutral-200 overflow-hidden shadow-xs">
              <div className="p-3.5 bg-neutral-50 border-b border-neutral-200 flex items-center justify-between">
                <span className="text-xs font-black uppercase tracking-widest font-mono text-neutral-700 flex items-center gap-2">
                  <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
                  Class Grade Sheet Simulation (3 Dummy Students)
                </span>
                <span className="text-[11px] text-neutral-500">
                  Showing how columns export to Excel and Classrooms
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs font-mono">
                  <thead className="bg-neutral-100 text-neutral-600 text-[10px] uppercase font-bold border-b border-neutral-200">
                    <tr>
                      <th className="p-2.5">Roll No</th>
                      <th className="p-2.5 font-sans">Student Name</th>
                      {parsedScheme.evaluationPapers.map(p => (
                        <th key={p.id} className="p-2.5 text-center">
                          {p.shortCode} ({p.maxMarks})
                        </th>
                      ))}
                      <th className="p-2.5 text-center">Att. ({parsedScheme.maxAttendanceMarks})</th>
                      <th className="p-2.5 text-center">Assign ({parsedScheme.maxAssignmentMarks})</th>
                      <th className="p-2.5 text-center font-bold text-emerald-700 bg-emerald-50">
                        Internal ({parsedScheme.maxTotalInternal})
                      </th>
                      <th className="p-2.5 text-center">Final ({parsedScheme.maxFinalMarks})</th>
                      <th className="p-2.5 text-center font-bold text-purple-700 bg-purple-50">
                        Total ({parsedScheme.maxTotalInternal + parsedScheme.maxFinalMarks})
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100 font-medium">
                    {dummyClass.map(s => (
                      <tr key={s.rollNo} className="hover:bg-neutral-50/80 transition-colors">
                        <td className="p-2.5 font-bold text-neutral-700">{s.rollNo}</td>
                        <td className="p-2.5 font-sans font-semibold text-neutral-900">{s.name}</td>
                        {parsedScheme.evaluationPapers.map(p => (
                          <td key={p.id} className="p-2.5 text-center text-neutral-700">
                            {s.paperScores[p.id] ?? '—'}
                          </td>
                        ))}
                        <td className="p-2.5 text-center text-amber-700 font-bold">
                          {s.attendanceMarks}{' '}
                          <span className="text-[10px] text-neutral-400">({s.attendancePct}%)</span>
                        </td>
                        <td className="p-2.5 text-center text-blue-700 font-bold">{s.assignmentScore}</td>
                        <td className="p-2.5 text-center font-black text-emerald-700 bg-emerald-50/50">
                          {s.totalInternal}
                        </td>
                        <td className="p-2.5 text-center text-cyan-700 font-bold">{s.finalPaperMarks}</td>
                        <td className="p-2.5 text-center font-black text-purple-700 bg-purple-50/50 text-sm">
                          {s.grandTotal}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* ── Summary & Synchronization Note ───────────────────────────────── */}
        {parsedScheme && (
          <div className="p-4 bg-purple-50/60 rounded-2xl border border-purple-100 text-xs text-purple-900 flex items-start gap-3">
            <GraduationCap className="w-5 h-5 text-purple-600 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-bold">Institution-Wide Automatic Synchronization:</p>
              <p className="text-neutral-600 leading-relaxed">
                {parsedScheme.explanation} Once applied, this automatically updates the{' '}
                <strong className="text-purple-800">Question Paper Generator</strong> (target marks:{' '}
                {parsedScheme.maxMarksPerExam} & {parsedScheme.maxFinalMarks}),{' '}
                <strong className="text-purple-800">Classroom Grade Sheets</strong>,{' '}
                <strong className="text-purple-800">Student Portals</strong>, and{' '}
                <strong className="text-purple-800">EduSync Sheets</strong>.
              </p>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
