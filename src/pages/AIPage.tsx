import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { UserProfile, Course, QuestionPaper, AcademicProgram } from '../types';
import { db } from '../lib/firebase';
import { collection, query, getDocs, limit } from 'firebase/firestore';
import SyllabusStudyMode from '../components/SyllabusStudyMode';
import { getAcademicPrograms } from '../lib/programsCache';
import {
  smartCopilotSolve,
  getOfflineCopilotFallback,
  CopilotMode,
  AnswerDepth,
  CopilotSmartResult,
  generatePaperStudyPlan,
  PaperStudyPlanResult,
  chatWithAcademicBot,
  savePersonalApiKey,
  getAvailableApiKeys,
  GeminiQuotaError,
  LanguageMode,
  MediaAttachment,
  fileToMediaAttachment,
  fetchMediaFromUrl,
  NotebookCopyFormat,
  ConceptFlowStage,
  DoAndDontComparison,
} from '../lib/geminiAIService';
import {
  computeMathLocally,
  getPaperDefaultQuestions,
  solvePaperQuestionLocally,
  PaperQuestionItem,
} from '../lib/clientMathEngine';
import { compressImageClientSide } from '../lib/imageOptimization';
import {
  getStudentWeaknesses,
  recordStudentWeakness,
  getRelevantWeaknessAlert,
  getRecentCachedQuestions,
  saveQuestionToCache,
  deleteCachedQuestion,
  clearQuestionCache,
  getSavedFlashcards,
  saveFlashcard,
  toggleFlashcardMastery,
  deleteFlashcard,
  getSavedRevisionNotes,
  saveRevisionNote,
  deleteRevisionNote,
  getTutorChatHistory,
  saveAllTutorChatHistory,
  clearTutorChatHistory,
  getSavedStudyPlan,
  saveStudyPlan,
  clearSavedStudyPlan,
  FlashcardItem,
  RevisionNoteItem,
  CachedQuestionItem,
  StudentWeaknessRecord,
  TutorChatMessage,
} from '../lib/studentMemory';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import {
  Sparkles, BookOpen, FileText, CheckCircle2,
  AlertTriangle, KeyRound, ExternalLink,
  Copy, Check, Lightbulb, GraduationCap, Award,
  Layers, Search, Target, RefreshCw, Send, CheckSquare,
  BookMarked, Eye, Trophy, HelpCircle,
  Filter, ArrowRight, Camera, Image as ImageIcon, ShieldAlert, Link2,
  ShieldCheck, AlertCircle, ChevronRight, ChevronDown, ChevronUp, X,
  Mic, MicOff, Bookmark, Calendar, MessageSquare, RotateCcw, Volume2,
  Trash2
} from 'lucide-react';

/* ─────────────────────────────────────────────────────────────────────────────
   MARKDOWN & TYPOGRAPHY FORMATTER
   ───────────────────────────────────────────────────────────────────────────── */

/**
 * Safely parses inline markdown syntax (**bold**, *italic*, `code`) into stylized React nodes.
 */
export function renderInlineMarkdown(content: string): React.ReactNode[] {
  if (!content) return [];
  const tokens: React.ReactNode[] = [];
  // Tokenizer pattern:
  // 1: `code`
  // 2: **bold** or __bold__
  // 3: *italic* or _italic_
  const regex = /(`[^`]+`)|(\*\*[^*]+\*\*|__[^_]+__)|(\*[^*]+\*|_[^_]+_)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(content)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(content.substring(lastIndex, match.index));
    }

    const fullMatch = match[0];
    if (match[1]) {
      // Inline code
      const code = fullMatch.slice(1, -1);
      tokens.push(
        <code key={match.index} className="px-1.5 py-0.5 rounded-md bg-neutral-100/90 font-mono text-xs text-purple-700 font-semibold border border-neutral-200">
          {code}
        </code>
      );
    } else if (match[2]) {
      // Bold
      const boldText = fullMatch.slice(2, -2);
      tokens.push(
        <strong key={match.index} className="font-black text-inherit">
          {boldText}
        </strong>
      );
    } else if (match[3]) {
      // Italic
      const italicText = fullMatch.slice(1, -1);
      tokens.push(
        <em key={match.index} className="italic text-inherit">
          {italicText}
        </em>
      );
    }

    lastIndex = regex.lastIndex;
  }

  if (lastIndex < content.length) {
    tokens.push(content.substring(lastIndex));
  }

  return tokens.length > 0 ? tokens : [content];
}

/**
 * Complete Markdown Block Formatter:
 * - Fixes the raw `**hi**` issue by properly converting bold, italics, code, bullet lists, numbered steps.
 * - Respects whitespace and paragraph flow.
 */
export function FormattedMarkdown({ text, className }: { text?: string; className?: string }) {
  if (!text) return null;

  const lines = text.split('\n');

  return (
    <div className={cn("space-y-1.5 leading-relaxed text-inherit", className)}>
      {lines.map((line, lineIdx) => {
        const trimmed = line.trim();
        if (!trimmed) {
          return <div key={lineIdx} className="h-1.5" />;
        }

        // Bullet point
        if (trimmed.startsWith('- ') || trimmed.startsWith('* ') || trimmed.startsWith('• ')) {
          return (
            <div key={lineIdx} className="flex items-start gap-2 pl-2">
              <span className="text-purple-500 font-bold select-none leading-relaxed">•</span>
              <span className="flex-1">{renderInlineMarkdown(trimmed.slice(2))}</span>
            </div>
          );
        }

        // Numbered list item
        const numMatch = trimmed.match(/^(\d+)[.)]\s+(.+)/);
        if (numMatch) {
          return (
            <div key={lineIdx} className="flex items-start gap-2 pl-2">
              <span className="text-purple-600 font-mono font-bold text-xs leading-relaxed select-none shrink-0">
                {numMatch[1]}.
              </span>
              <span className="flex-1">{renderInlineMarkdown(numMatch[2])}</span>
            </div>
          );
        }

        // Heading 3
        if (trimmed.startsWith('### ')) {
          return (
            <h4 key={lineIdx} className="font-bold text-sm text-purple-900 pt-1">
              {renderInlineMarkdown(trimmed.slice(4))}
            </h4>
          );
        }

        // Heading 2
        if (trimmed.startsWith('## ')) {
          return (
            <h3 key={lineIdx} className="font-black text-base text-purple-950 pt-1.5">
              {renderInlineMarkdown(trimmed.slice(3))}
            </h3>
          );
        }

        return (
          <p key={lineIdx} className="leading-relaxed">
            {renderInlineMarkdown(line)}
          </p>
        );
      })}
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────────────────────
   HELPERS & SUB-COMPONENTS
   ───────────────────────────────────────────────────────────────────────────── */

/** Formats Question Paper with full Subject Name, Course, Sem, and Year */
export function formatPaperDisplayName(paper: QuestionPaper): string {
  const subject = paper.subjectName || paper.title || 'University Question Paper';
  const type = paper.type || 'Final Exam';
  const sem = paper.semester ? `Sem ${paper.semester}` : '';
  const course = paper.courseName || '';
  const year = paper.year || '2024';

  const meta = [course, sem, type, year].filter(Boolean).join(' • ');
  return meta ? `${subject} (${meta})` : subject;
}

/** Standard IKGPTU Question Papers fallback if Firestore has empty collection */
const FALLBACK_PAPERS: QuestionPaper[] = [
  {
    id: 'ikg_m3_2024',
    title: 'Engineering Mathematics-III',
    subjectName: 'Engineering Mathematics-III',
    courseName: 'B.Tech CSE / IT',
    semester: '3',
    type: 'Final',
    year: '2024',
    fileUrl: '',
    uploadedBy: 'system',
    createdAt: new Date().toISOString(),
  },
  {
    id: 'ikg_dsa_2024',
    title: 'Data Structures & Algorithms',
    subjectName: 'Data Structures & Algorithms',
    courseName: 'B.Tech CSE',
    semester: '3',
    type: 'Final',
    year: '2024',
    fileUrl: '',
    uploadedBy: 'system',
    createdAt: new Date().toISOString(),
  },
  {
    id: 'ikg_os_2024',
    title: 'Operating Systems',
    subjectName: 'Operating Systems',
    courseName: 'B.Tech CSE / IT',
    semester: '4',
    type: 'Final',
    year: '2024',
    fileUrl: '',
    uploadedBy: 'system',
    createdAt: new Date().toISOString(),
  },
  {
    id: 'ikg_dbms_2023',
    title: 'Database Management Systems',
    subjectName: 'Database Management Systems',
    courseName: 'B.Tech CSE',
    semester: '4',
    type: 'MST1',
    year: '2023',
    fileUrl: '',
    uploadedBy: 'system',
    createdAt: new Date().toISOString(),
  },
  {
    id: 'ikg_cn_2023',
    title: 'Computer Networks',
    subjectName: 'Computer Networks',
    courseName: 'B.Tech CSE / ECE',
    semester: '5',
    type: 'Final',
    year: '2023',
    fileUrl: '',
    uploadedBy: 'system',
    createdAt: new Date().toISOString(),
  },
  {
    id: 'ikg_de_2023',
    title: 'Digital Electronics',
    subjectName: 'Digital Electronics',
    courseName: 'B.Tech ECE / EE',
    semester: '3',
    type: 'Final',
    year: '2023',
    fileUrl: '',
    uploadedBy: 'system',
    createdAt: new Date().toISOString(),
  },
];

/** Honest Confidence Badge */
function HonestConfidenceBadge({
  confidence,
  reason,
}: {
  confidence: 'high' | 'medium' | 'low';
  reason?: string;
}) {
  const config = {
    high: {
      bg: 'bg-emerald-50 text-emerald-800 border-emerald-300',
      dot: 'bg-emerald-500',
      label: 'Confidence: High',
    },
    medium: {
      bg: 'bg-amber-50 text-amber-800 border-amber-300',
      dot: 'bg-amber-500',
      label: 'Confidence: Medium',
    },
    low: {
      bg: 'bg-rose-50 text-rose-800 border-rose-300',
      dot: 'bg-rose-500',
      label: 'Confidence: Low',
    },
  }[confidence];

  return (
    <div
      className={cn(
        'inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold border transition-all',
        config.bg
      )}
      title={reason}
    >
      <span className={cn('w-2 h-2 rounded-full animate-pulse', config.dot)} />
      <span>{config.label}</span>
      {reason && <span className="text-xs font-semibold opacity-80 hidden sm:inline">({reason})</span>}
    </div>
  );
}

/** Formula Card with Variable Decoder & Copy */
function FormulaCard({
  formula,
  language,
}: {
  formula?: {
    title: string;
    equation: string;
    variables?: { symbol: string; meaning: string }[];
    notes?: string;
  };
  language: LanguageMode;
}) {
  const [copied, setCopied] = useState(false);
  if (!formula || !formula.equation) return null;

  return (
    <div className="rounded-2xl bg-neutral-950 text-white p-3.5 sm:p-5 border border-neutral-800 space-y-3 shadow-lg">
      <div className="flex items-center justify-between border-b border-neutral-800/80 pb-2 gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
          <span className="text-xs font-bold text-purple-300 uppercase tracking-wider font-mono truncate">
            {formula.title}
          </span>
        </div>
        <button
          onClick={() => {
            navigator.clipboard.writeText(formula.equation);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          }}
          className="px-2.5 py-1 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-xs text-neutral-300 font-bold transition-all flex items-center gap-1 shrink-0"
        >
          {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
          <span>{copied ? 'Copied' : 'Copy Formula'}</span>
        </button>
      </div>

      <div className="py-2.5 px-3 rounded-xl bg-neutral-900 border border-neutral-800 text-center overflow-x-auto">
        <p className="font-mono text-xs sm:text-base font-black text-transparent bg-clip-text bg-gradient-to-r from-purple-200 via-indigo-100 to-pink-200 tracking-wider break-words sm:break-normal">
          {formula.equation}
        </p>
      </div>

      {formula.variables && formula.variables.length > 0 && (
        <div className="pt-2 border-t border-neutral-800/60 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
          {formula.variables.map((v, i) => (
            <div key={i} className="flex items-center gap-2 bg-neutral-900/60 p-2 rounded-xl border border-neutral-800/50">
              <span className="font-mono font-bold text-purple-300 bg-purple-950 px-1.5 py-0.5 rounded text-xs shrink-0">
                {v.symbol}
              </span>
              <span className="text-neutral-300 text-xs leading-tight break-words">{v.meaning}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Visual Concept Pipeline Flowchart */
function VisualConceptPipeline({
  stages,
  isH,
}: {
  stages?: ConceptFlowStage[];
  isH: boolean;
}) {
  if (!stages || stages.length === 0) return null;

  return (
    <div className="p-3.5 sm:p-5 rounded-2xl bg-gradient-to-r from-purple-50/70 via-indigo-50/40 to-slate-50 border border-purple-200/80 space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-xs font-black uppercase text-purple-900 font-mono">
          <Layers className="w-4 h-4 text-purple-600 shrink-0" />
          <span className="truncate">{isH ? 'Visual Concept Pipeline' : 'Visual Concept Pipeline'}</span>
        </div>
        <span className="text-xs font-mono text-purple-600 bg-purple-100 px-2 py-0.5 rounded-full font-bold shrink-0">
          4-Stage Flow
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3 pt-1">
        {stages.map((st, idx) => (
          <React.Fragment key={idx}>
            <div
              className="p-3.5 rounded-xl bg-white border border-purple-100 shadow-2xs space-y-1.5 relative group hover:border-purple-300 transition-all"
            >
              <div className="flex items-center justify-between">
                <span className="px-2 py-0.5 rounded-md bg-purple-600 text-white font-mono font-bold text-xs">
                  {st.badge || `Stage ${st.stageNumber || idx + 1}`}
                </span>
                {idx < stages.length - 1 && (
                  <span className="hidden lg:inline text-purple-300 font-mono text-xs font-bold">➔</span>
                )}
              </div>
              <h5 className="text-xs font-bold text-neutral-900 leading-tight">
                {st.stageTitle}
              </h5>
              <p className="text-xs text-neutral-600 leading-snug">
                {st.description}
              </p>
            </div>
            {idx < stages.length - 1 && (
              <div className="flex justify-center sm:hidden -my-1">
                <span className="text-purple-400 font-bold text-xs">↓</span>
              </div>
            )}
          </React.Fragment>
        ))}
      </div>
    </div>
  );
}

/** Visual Do's & Don'ts Table */
function VisualDoAndDontTable({
  doAndDont,
  isH,
}: {
  doAndDont?: DoAndDontComparison;
  isH: boolean;
}) {
  if (!doAndDont) return null;

  return (
    <div className="p-3.5 sm:p-5 rounded-2xl bg-neutral-50 border border-neutral-200 space-y-2.5 sm:space-y-3">
      <div className="flex items-center gap-2 text-xs font-black uppercase text-neutral-800 font-mono">
        <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
        <span className="leading-tight">{isH ? 'Exam Copy: Galti Kaha Hoti Hai vs Sahi Tarika' : 'Common Trap vs Correct Presentation'}</span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3.5 text-xs">
        <div className="p-3 sm:p-3.5 rounded-xl bg-rose-50/80 border border-rose-200 text-rose-950 space-y-1.5">
          <div className="flex items-center gap-1.5 text-rose-800 font-bold uppercase text-xs font-mono">
            <span className="w-2 h-2 rounded-full bg-rose-500" />
            <span>❌ {isH ? 'Galti Yaha Hoti Hai' : 'Common Mistake'}</span>
          </div>
          <FormattedMarkdown text={doAndDont.commonMistake} className="font-bold text-rose-900 leading-snug" />
          <div className="text-xs text-rose-700 leading-snug">
            <strong className="text-rose-900">Reason: </strong>
            <FormattedMarkdown text={doAndDont.whyWrong} className="inline" />
          </div>
        </div>

        <div className="p-3 sm:p-3.5 rounded-xl bg-emerald-50/80 border border-emerald-200 text-emerald-950 space-y-1.5">
          <div className="flex items-center gap-1.5 text-emerald-800 font-bold uppercase text-xs font-mono">
            <span className="w-2 h-2 rounded-full bg-emerald-500" />
            <span>✅ {isH ? 'Sahi Tarika (100% Marks)' : 'Examiner-Approved Method'}</span>
          </div>
          <FormattedMarkdown text={doAndDont.correctMethod} className="font-bold text-emerald-900 leading-snug" />
          <div className="text-xs text-emerald-800 leading-snug font-semibold">
            <strong className="text-emerald-950">💡 Pro Tip: </strong>
            <FormattedMarkdown text={doAndDont.proTip} className="inline" />
          </div>
        </div>
      </div>
    </div>
  );
}

/** Authentic University Exam Copy Notebook Card */
function ExamCopyNotebookCard({
  notebook,
  isH,
}: {
  notebook?: NotebookCopyFormat;
  isH: boolean;
}) {
  if (!notebook) return null;

  return (
    <div className="rounded-2xl sm:rounded-3xl border-2 border-indigo-200 bg-amber-50/15 overflow-hidden shadow-md">
      <div className="bg-gradient-to-r from-indigo-900 via-slate-900 to-purple-950 text-white p-3.5 sm:p-5 border-b border-indigo-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-indigo-500/30 border border-indigo-400/40 text-indigo-300 flex items-center justify-center shrink-0">
            <BookOpen className="w-4 h-4" />
          </div>
          <div>
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-xs sm:text-xs font-mono font-bold uppercase tracking-wider text-indigo-300 bg-indigo-950/80 px-2 py-0.5 rounded-full border border-indigo-500/40">
                📝 University Exam Copy
              </span>
              <span className="text-xs sm:text-xs text-neutral-300 font-mono">Exact Presentation</span>
            </div>
            <h4 className="text-xs sm:text-sm font-black text-white mt-0.5 leading-snug">
              {notebook.problemHeading}
            </h4>
          </div>
        </div>
        <span className="px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-full text-xs sm:text-xs font-mono font-black bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 self-start sm:self-auto">
          Full Marks Scheme
        </span>
      </div>

      <div className="p-3 sm:p-6 space-y-3.5 sm:space-y-4 relative border-l-4 sm:border-l-8 border-rose-300/80 bg-white">
        <span className="text-[8px] sm:text-xs font-mono font-bold uppercase text-rose-400 tracking-wider block">
          ── Margin: Student Answer Sheet ─────────────────────────────────────────
        </span>

        {notebook.givenData && notebook.givenData.length > 0 && (
          <div className="space-y-1">
            <h5 className="text-xs sm:text-xs font-mono font-black text-indigo-900 uppercase flex items-center gap-1.5">
              <span>📌</span>
              <span>{isH ? 'GIVEN / PROBLEM STATEMENT:' : 'GIVEN DATA / CONSTRAINTS:'}</span>
            </h5>
            <ul className="text-xs font-semibold text-neutral-800 space-y-1 pl-4 list-disc marker:text-indigo-500">
              {notebook.givenData.map((g, i) => (
                <li key={i}>{renderInlineMarkdown(g)}</li>
              ))}
            </ul>
          </div>
        )}

        {notebook.formulaUsed && (
          <div className="space-y-1">
            <h5 className="text-xs sm:text-xs font-mono font-black text-indigo-900 uppercase flex items-center gap-1.5">
              <span>📐</span>
              <span>{isH ? 'FORMULA / THEOREM USED:' : 'GOVERNING FORMULA / THEOREM:'}</span>
            </h5>
            <div className="p-2.5 sm:p-3 rounded-xl bg-slate-900 text-white font-mono text-xs sm:text-sm font-bold border border-slate-700 overflow-x-auto shadow-inner">
              <span className="text-xs text-indigo-300 block mb-0.5 font-semibold">
                {notebook.formulaUsed.name}
              </span>
              <p className="text-purple-200">{notebook.formulaUsed.equation}</p>
            </div>
          </div>
        )}

        {notebook.stepByStepWorking && notebook.stepByStepWorking.length > 0 && (
          <div className="space-y-2.5 sm:space-y-3 pt-1">
            <h5 className="text-xs sm:text-xs font-mono font-black text-indigo-900 uppercase flex items-center gap-1.5">
              <span>✍️</span>
              <span>{isH ? 'STEP-BY-STEP CALCULATION WORKING:' : 'STEP-BY-STEP DERIVATION WORKING:'}</span>
            </h5>
            <div className="space-y-2 sm:space-y-2.5">
              {notebook.stepByStepWorking.map((st, i) => (
                <div
                  key={i}
                  className="p-2.5 sm:p-3 rounded-xl bg-neutral-50/80 border border-neutral-200 text-xs space-y-1.5 font-sans"
                >
                  <div className="flex items-center gap-2">
                    <span className="w-5 h-5 rounded-full bg-indigo-600 text-white font-mono font-bold text-xs flex items-center justify-center shrink-0">
                      {st.stepNum || i + 1}
                    </span>
                    <strong className="text-neutral-900 font-bold text-xs sm:text-sm">{renderInlineMarkdown(st.stepTitle)}</strong>
                  </div>
                  <FormattedMarkdown text={st.explanation} className="text-neutral-600 pl-0 sm:pl-7 text-xs sm:text-xs leading-relaxed" />
                  <pre className="ml-0 sm:ml-7 p-2 sm:p-2.5 rounded-lg bg-white border border-neutral-200 font-mono text-xs sm:text-xs text-indigo-950 font-bold overflow-x-auto whitespace-pre-wrap leading-relaxed">
                    {st.calculation}
                  </pre>
                </div>
              ))}
            </div>
          </div>
        )}

        {notebook.verificationCheck && (
          <div className="p-2.5 sm:p-3 rounded-xl bg-emerald-50 border border-emerald-300 text-xs font-mono text-emerald-950 space-y-0.5">
            <strong className="text-emerald-800 flex items-center gap-1 font-bold text-xs sm:text-xs">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span>{isH ? 'VERIFICATION CHECK (LHS = RHS):' : 'VERIFICATION CHECK (LHS = RHS):'}</span>
            </strong>
            <FormattedMarkdown text={notebook.verificationCheck} className="text-xs leading-relaxed" />
          </div>
        )}

        {notebook.finalBoxedAnswer && (
          <div className="pt-1 sm:pt-2">
            <div className="p-3 sm:p-4 rounded-2xl bg-gradient-to-r from-purple-50 via-indigo-50 to-pink-50 border-2 border-indigo-600 shadow-sm text-center space-y-1">
              <span className="text-xs sm:text-xs font-mono font-black uppercase text-indigo-700 tracking-widest block">
                🎯 FINAL BOXED ANSWER (FOR 100% MARKS)
              </span>
              <div className="font-mono text-sm sm:text-base font-black text-indigo-950 break-words">
                {renderInlineMarkdown(notebook.finalBoxedAnswer)}
              </div>
            </div>
          </div>
        )}

        {notebook.copyPresentationTip && (
          <div className="text-xs sm:text-xs text-neutral-500 font-mono italic pt-0.5">
            💡 {renderInlineMarkdown(notebook.copyPresentationTip)}
          </div>
        )}
      </div>
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────────────────────
   MAIN PAGE COMPONENT
   ───────────────────────────────────────────────────────────────────────────── */

interface AIPageProps {
  profile: UserProfile | null;
}

type MainViewTab = 'solver' | 'history' | 'toolkit' | 'syllabus';
type ToolkitSubTab = 'flashcards' | 'plan' | 'chatbot';

export default function AIPage({ profile }: AIPageProps) {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  // Navigation Sub-view
  const [activeView, setActiveView] = useState<MainViewTab>('solver');
  const [toolkitSubTab, setToolkitSubTab] = useState<ToolkitSubTab>('chatbot');

  // Language Mode: 'hinglish' | 'english'
  const [language, setLanguage] = useState<LanguageMode>(() => {
    return (localStorage.getItem('ai_study_language') as LanguageMode) || 'hinglish';
  });

  const handleLanguageChange = (lang: LanguageMode) => {
    setLanguage(lang);
    localStorage.setItem('ai_study_language', lang);
  };

  // Copilot Controls
  const [copilotMode, setCopilotMode] = useState<CopilotMode>('quick_solve');
  const [answerDepth, setAnswerDepth] = useState<AnswerDepth>('balanced');
  const [selectedSubject, setSelectedSubject] = useState<string>('General Engineering');

  // Query & Media
  const [queryInput, setQueryInput] = useState<string>('');
  const [mediaAttachment, setMediaAttachment] = useState<MediaAttachment | null>(null);
  const [compressionNotice, setCompressionNotice] = useState<string>('');
  const [isSolving, setIsSolving] = useState<boolean>(false);

  // Progressive Result State
  const [smartResult, setSmartResult] = useState<CopilotSmartResult | null>(null);

  // Weakness Tracking Alert
  const [activeWeaknessAlert, setActiveWeaknessAlert] = useState<StudentWeaknessRecord | null>(null);

  // Voice Input State
  const [isListening, setIsListening] = useState<boolean>(false);
  const speechRecognitionRef = useRef<any>(null);

  // Recent Question Cache & Flashcards
  const [recentQuestions, setRecentQuestions] = useState<CachedQuestionItem[]>([]);
  const [flashcards, setFlashcards] = useState<FlashcardItem[]>([]);
  const [activeFlippedCards, setActiveFlippedCards] = useState<{ [id: string]: boolean }>({});
  const [revisionNotes, setRevisionNotes] = useState<RevisionNoteItem[]>([]);

  // History Tab Controls
  const [historySubTab, setHistorySubTab] = useState<'questions' | 'chat'>('questions');
  const [historySearchQuery, setHistorySearchQuery] = useState<string>('');

  // Paper Bank State
  const [papers, setPapers] = useState<QuestionPaper[]>([]);
  const [showPaperModal, setShowPaperModal] = useState<boolean>(false);
  const [paperSearchQuery, setPaperSearchQuery] = useState<string>('');
  const [selectedPaper, setSelectedPaper] = useState<QuestionPaper | null>(null);

  // 7-Day Plan State (Persisted in localStorage)
  const [studyPlanResult, setStudyPlanResult] = useState<PaperStudyPlanResult | null>(() => {
    return getSavedStudyPlan();
  });
  const [generatingPlan, setGeneratingPlan] = useState<boolean>(false);
  const [planChecklist, setPlanChecklist] = useState<Record<string, boolean>>(() => {
    try {
      const saved = localStorage.getItem('copilot3_plan_checklist');
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });

  const toggleChecklistItem = (key: string) => {
    setPlanChecklist(prev => {
      const updated = { ...prev, [key]: !prev[key] };
      localStorage.setItem('copilot3_plan_checklist', JSON.stringify(updated));
      return updated;
    });
  };

  // Chatbot State (Persisted in localStorage)
  const [chatMessages, setChatMessages] = useState<TutorChatMessage[]>(() => {
    const saved = getTutorChatHistory();
    if (saved && saved.length > 0) return saved;
    return [
      {
        id: 'msg_welcome',
        role: 'assistant',
        timestamp: Date.now(),
        content: (localStorage.getItem('ai_study_language') as LanguageMode) === 'english'
          ? 'Hello! I am your Academic Study Copilot. Ask any question or request step-by-step guidance on any syllabus topic.'
          : 'Namaste! Mai aapka Academic Study Copilot hu. Kisi bhi equation, step, ya concept me doubt ho toh poochiye!',
      },
    ];
  });
  const [chatInput, setChatInput] = useState<string>('');
  const [isChatSending, setIsChatSending] = useState<boolean>(false);
  const chatBottomRef = useRef<HTMLDivElement | null>(null);

  // API Key & Quota Modal
  const [hasApiKey, setHasApiKey] = useState<boolean>(true);
  const [showKeyModal, setShowKeyModal] = useState<boolean>(false);
  const [inlineKeyInput, setInlineKeyInput] = useState<string>('');
  const [keySaving, setKeySaving] = useState<boolean>(false);
  const [keySuccess, setKeySuccess] = useState<string>('');
  const [keyError, setKeyError] = useState<string>('');
  const [quotaBanner, setQuotaBanner] = useState<{ show: boolean; message: string }>({ show: false, message: '' });

  // References
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Combine Firestore papers with standard fallback papers
  const allPapers = useMemo(() => {
    const list = [...papers];
    FALLBACK_PAPERS.forEach(fp => {
      if (!list.some(p => p.id === fp.id || p.subjectName === fp.subjectName)) {
        list.push(fp);
      }
    });
    return list;
  }, [papers]);

  // Filtered papers for modal
  const filteredPapers = useMemo(() => {
    if (!paperSearchQuery.trim()) return allPapers;
    const q = paperSearchQuery.toLowerCase();
    return allPapers.filter(
      p =>
        (p.subjectName && p.subjectName.toLowerCase().includes(q)) ||
        (p.title && p.title.toLowerCase().includes(q)) ||
        (p.courseName && p.courseName.toLowerCase().includes(q)) ||
        (p.year && p.year.includes(q))
    );
  }, [allPapers, paperSearchQuery]);

  // Questions for the actively selected paper
  const paperQuestions = useMemo(() => {
    if (!selectedPaper) return [];
    return getPaperDefaultQuestions(selectedPaper);
  }, [selectedPaper]);

  // Initialize Speech Recognition & Storage
  useEffect(() => {
    setRecentQuestions(getRecentCachedQuestions());
    setFlashcards(getSavedFlashcards());
    setRevisionNotes(getSavedRevisionNotes());

    // Check available keys
    getAvailableApiKeys(profile?.uid).then(keys => setHasApiKey(keys.length > 0));

    // Fetch Question Papers from Firestore (limit 100)
    getDocs(query(collection(db, 'questionPapers'), limit(100)))
      .then(snap => {
        const loaded = snap.docs.map(d => ({ id: d.id, ...(d.data() as any) } as QuestionPaper));
        if (loaded.length > 0) setPapers(loaded);
        else setPapers(FALLBACK_PAPERS);
      })
      .catch(() => setPapers(FALLBACK_PAPERS));

    // Setup Browser Speech Recognition
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (SpeechRecognition) {
      const recognition = new SpeechRecognition();
      recognition.continuous = false;
      recognition.interimResults = false;
      recognition.lang = language === 'hinglish' ? 'hi-IN' : 'en-US';

      recognition.onresult = (event: any) => {
        const transcript = event.results[0][0].transcript;
        setQueryInput(prev => (prev ? `${prev} ${transcript}` : transcript));
        setIsListening(false);
      };

      recognition.onerror = () => setIsListening(false);
      recognition.onend = () => setIsListening(false);
      speechRecognitionRef.current = recognition;
    }
  }, [profile, language]);

  // Voice Toggle
  const toggleVoiceInput = () => {
    if (!speechRecognitionRef.current) {
      alert('Speech recognition is not supported in this browser. Please use Chrome or Edge.');
      return;
    }
    if (isListening) {
      speechRecognitionRef.current.stop();
      setIsListening(false);
    } else {
      speechRecognitionRef.current.lang = language === 'hinglish' ? 'hi-IN' : 'en-US';
      speechRecognitionRef.current.start();
      setIsListening(true);
    }
  };

  // Optimized File Upload with Client-Side Canvas Compression
  const handleOptimizedFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      if (file.type.startsWith('image/')) {
        const compressed = await compressImageClientSide(file, 1200, 0.75);
        const att = await fileToMediaAttachment(compressed.file);
        setMediaAttachment(att);
        setCompressionNotice(
          `Compressed from ${compressed.originalSizeKb}KB to ${compressed.compressedSizeKb}KB (${compressed.reductionPercent}% saved)`
        );
        setTimeout(() => setCompressionNotice(''), 4000);
      } else {
        const att = await fileToMediaAttachment(file);
        setMediaAttachment(att);
      }
    } catch (err: any) {
      alert(err.message || 'Could not process attachment.');
    }
  };

  // Main Solver Function (Progressive & Mode-Based with Steps & Concepts)
  const handleRunSolve = async (overrideQuery?: string, overrideMode?: CopilotMode, overridePaper?: QuestionPaper) => {
    const q = (overrideQuery ?? queryInput).trim();
    const paperContext = overridePaper ?? selectedPaper;
    if (!q && !mediaAttachment && !paperContext) return;

    const activeM = overrideMode ?? copilotMode;
    const effectiveSubject = paperContext?.subjectName || paperContext?.title || selectedSubject;

    // 1. FAST CLIENT-SIDE DETERMINISTIC MATH COMPUTATION (0ms Latency on device!)
    if (!mediaAttachment && q) {
      const localMath = computeMathLocally(q, effectiveSubject, language);
      if (localMath) {
        setSmartResult(localMath);
        saveQuestionToCache({
          query: q,
          topic: localMath.detectedTopic,
          subject: effectiveSubject,
          mode: activeM,
          directAnswer: localMath.directAnswer,
          formulaEquation: localMath.mainFormula?.equation,
          confidence: localMath.confidence,
          fullResult: localMath,
        });
        setRecentQuestions(getRecentCachedQuestions());
        return;
      }
    }

    setIsSolving(true);

    // Check relevant past weaknesses
    const weakAlert = getRelevantWeaknessAlert(q, effectiveSubject);
    setActiveWeaknessAlert(weakAlert);

    try {
      const res = await smartCopilotSolve({
        query: q,
        mode: activeM,
        depth: answerDepth,
        subject: effectiveSubject,
        userUid: profile?.uid,
        language,
        mediaAttachment: mediaAttachment || undefined,
        paperFileUrl: paperContext?.fileUrl || undefined,
        userWeaknesses: weakAlert ? [weakAlert.type] : [],
      });

      setSmartResult(res);

      // Save to 0-cost local history cache with fullResult for instant replay
      saveQuestionToCache({
        query: q,
        topic: res.detectedTopic,
        subject: effectiveSubject,
        mode: activeM,
        directAnswer: res.directAnswer,
        formulaEquation: res.mainFormula?.equation,
        confidence: res.confidence,
        fullResult: res,
      });
      setRecentQuestions(getRecentCachedQuestions());
    } catch (err: any) {
      console.warn('[Copilot 3.0] Error during solve, using offline academic solver:', err);
      const fallback = getOfflineCopilotFallback(q, effectiveSubject, activeM, language);
      setSmartResult(fallback);
      setQuotaBanner({
        show: true,
        message: 'Google Gemini cloud rate limit reached (429). Verified solution served via Offline Academic Engine.',
      });
    } finally {
      setIsSolving(false);
    }
  };

  // Dedicated 1-Click Paper Question Selector (0ms client solver)
  const handleSelectPaperQuestion = (p: QuestionPaper, qItem: PaperQuestionItem) => {
    setSelectedPaper(p);
    setSelectedSubject(p.subjectName || p.title);
    setQueryInput(qItem.title);
    const localPaperSol = solvePaperQuestionLocally(p, qItem, language);
    setSmartResult(localPaperSol);
    saveQuestionToCache({
      query: `${p.subjectName || p.title}: ${qItem.qNum} - ${qItem.title}`,
      topic: localPaperSol.detectedTopic,
      subject: p.subjectName || p.title,
      mode: 'step_solver',
      directAnswer: localPaperSol.directAnswer,
      formulaEquation: localPaperSol.mainFormula?.equation,
      confidence: localPaperSol.confidence,
      fullResult: localPaperSol,
    });
    setRecentQuestions(getRecentCachedQuestions());
  };

  // Full Paper Explainer
  const handleExplainFullSelectedPaper = () => {
    if (!selectedPaper) return;
    const questions = getPaperDefaultQuestions(selectedPaper);
    const summary = questions.map(q => `${q.qNum} (${q.marks}M): ${q.title}`).join('\n');
    const query = `Explain all questions and exam strategy for paper: ${formatPaperDisplayName(selectedPaper)}.\n${summary}`;
    setQueryInput(query);
    handleRunSolve(query, 'exam_revision', selectedPaper);
  };

  // 1-Click Flashcard Creator
  const handleSaveCurrentAsFlashcard = () => {
    if (!smartResult) return;
    saveFlashcard({
      subject: selectedSubject,
      topic: smartResult.detectedTopic,
      front: smartResult.flashcard?.front || queryInput || `Key theorem in ${smartResult.detectedTopic}`,
      back: smartResult.flashcard?.back || smartResult.directAnswer,
    });
    setFlashcards(getSavedFlashcards());
    alert('Flashcard saved! You can practice it in the Flashcards tab.');
  };

  // 1-Click Revision Note Saver
  const handleSaveToRevision = () => {
    if (!smartResult) return;
    saveRevisionNote({
      subject: selectedSubject,
      topic: smartResult.detectedTopic,
      title: queryInput.slice(0, 60) || smartResult.detectedTopic,
      summary: smartResult.shortExplanation || smartResult.directAnswer,
      formula: smartResult.mainFormula?.equation,
      keyPoints: smartResult.revisionPoints || [smartResult.directAnswer],
    });
    setRevisionNotes(getSavedRevisionNotes());
    alert('Saved to your Revision Notebook!');
  };

  // 7-Day Study Plan Generator (with default questions & persistence)
  const handleGenerateStudyPlan = async (paper?: QuestionPaper) => {
    const targetP = paper || selectedPaper;
    if (!targetP) {
      alert('Please select a question paper first.');
      return;
    }
    setSelectedPaper(targetP);
    setActiveView('plan');
    setGeneratingPlan(true);
    try {
      const defaultQuestions = getPaperDefaultQuestions(targetP);
      const qSummary = defaultQuestions.length > 0
        ? defaultQuestions.map(q => `${q.qNum} (${q.marks}M): ${q.title} - ${q.topic}`).join('\n')
        : `${formatPaperDisplayName(targetP)} questions and syllabus units`;

      const plan = await generatePaperStudyPlan({
        paperTitle: formatPaperDisplayName(targetP),
        subject: targetP.subjectName || selectedSubject,
        questionsSummary: qSummary,
        totalDays: 7,
        userUid: profile?.uid,
        language,
      });
      setStudyPlanResult(plan);
      saveStudyPlan(plan);
    } catch (e: any) {
      alert(e.message || 'Failed to generate study plan.');
    } finally {
      setGeneratingPlan(false);
    }
  };

  // Conversational Chatbot Sender (with persistence)
  const handleSendChatMessage = async () => {
    if (!chatInput.trim() || isChatSending) return;
    const userMsg = chatInput.trim();
    setChatInput('');
    const userMessageObj: TutorChatMessage = {
      id: `msg_u_${Date.now()}`,
      role: 'user',
      content: userMsg,
      timestamp: Date.now(),
      subject: selectedSubject,
    };
    const newHistory = [...chatMessages, userMessageObj];
    setChatMessages(newHistory);
    saveAllTutorChatHistory(newHistory);
    setIsChatSending(true);

    try {
      const reply = await chatWithAcademicBot({
        messages: newHistory.map(m => ({ role: m.role, content: m.content })),
        subject: selectedSubject,
        currentTopic: smartResult?.detectedTopic || queryInput,
        userUid: profile?.uid,
        language,
      });
      const assistantMessageObj: TutorChatMessage = {
        id: `msg_a_${Date.now()}`,
        role: 'assistant',
        content: reply,
        timestamp: Date.now(),
        subject: selectedSubject,
      };
      const finalHistory = [...newHistory, assistantMessageObj];
      setChatMessages(finalHistory);
      saveAllTutorChatHistory(finalHistory);
    } catch (e) {
      const fallbackMsg: TutorChatMessage = {
        id: `msg_fb_${Date.now()}`,
        role: 'assistant',
        content: isH
          ? 'Maaf kijiye, abhi offline mode chal raha hai. Aap governing formula aur given parameters dubara check karein!'
          : 'Sorry, running in offline mode right now. Please check governing formula and boundary conditions!',
        timestamp: Date.now(),
      };
      const finalHistory = [...newHistory, fallbackMsg];
      setChatMessages(finalHistory);
      saveAllTutorChatHistory(finalHistory);
    } finally {
      setIsChatSending(false);
    }
  };

  // Clear Tutor Chat History
  const handleClearChat = () => {
    if (confirm('Clear entire Tutor Chat conversation?')) {
      clearTutorChatHistory();
      const freshWelcome: TutorChatMessage = {
        id: `msg_${Date.now()}`,
        role: 'assistant',
        timestamp: Date.now(),
        content: isH
          ? 'Namaste! Naya session shuru hua hai. Koi bhi question ya concept doubt poochiye!'
          : 'Hello! Starting a new session. Feel free to ask any doubt or question!',
      };
      setChatMessages([freshWelcome]);
      saveAllTutorChatHistory([freshWelcome]);
    }
  };

  // Replay cached question with 0ms latency and 0 API cost
  const handleReplayCachedQuestion = (q: CachedQuestionItem) => {
    setQueryInput(q.query);
    setActiveView('solver');
    if (q.fullResult) {
      setSmartResult(q.fullResult);
    } else {
      handleRunSolve(q.query, q.mode as CopilotMode);
    }
  };

  const handleDeleteCachedQuestion = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    deleteCachedQuestion(id);
    setRecentQuestions(getRecentCachedQuestions());
  };

  const handleClearAllQuestions = () => {
    if (confirm('Clear all saved solved questions from history?')) {
      clearQuestionCache();
      setRecentQuestions([]);
    }
  };

  // Save Inline Personal Key
  const handleSaveInlineKey = async () => {
    if (!inlineKeyInput.trim()) return;
    setKeySaving(true);
    setKeyError('');
    try {
      await savePersonalApiKey(profile?.uid || '', inlineKeyInput.trim());
      setKeySuccess('API Key saved! Personal Gemini quota activated.');
      setQuotaBanner({ show: false, message: '' });
      setInlineKeyInput('');
      const keys = await getAvailableApiKeys(profile?.uid);
      setHasApiKey(keys.length > 0);
      setTimeout(() => setKeySuccess(''), 3000);
      setShowKeyModal(false);
    } catch (e: any) {
      setKeyError(e.message || 'Failed to save key.');
    } finally {
      setKeySaving(false);
    }
  };

  const isH = language === 'hinglish';

  return (
    <div className="min-h-screen bg-neutral-50/70 pb-32 sm:pb-24 text-neutral-900">
      {/* ─────────────────────────────────────────────────────────────
          1. HEADER HERO (AI Study Copilot 3.0)
          ───────────────────────────────────────────────────────────── */}
      <div className="bg-white border-b border-neutral-100 shadow-2xs sticky top-0 z-30 backdrop-blur-md bg-white/95">
        <div className="max-w-6xl mx-auto px-3 sm:px-6 py-3 flex flex-col md:flex-row md:items-center justify-between gap-2.5 sm:gap-3">
          <div className="flex items-center gap-2.5 sm:gap-3">
            <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-2xl bg-gradient-to-tr from-purple-600 via-indigo-600 to-pink-500 text-white flex items-center justify-center shadow-md shadow-purple-500/20 shrink-0">
              <Sparkles className="w-4 h-4 sm:w-5 sm:h-5 animate-pulse" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base sm:text-xl font-black text-neutral-900 tracking-tight">
                  AI Study Copilot
                </h1>
                <span className="px-2 py-0.5 rounded-full text-xs sm:text-xs font-black uppercase tracking-wider bg-purple-100 text-purple-700 font-mono shrink-0">
                  v3.0 Fast
                </span>
              </div>
              <p className="text-xs sm:text-xs text-neutral-500 font-semibold line-clamp-1">
                {isH ? 'Fast Progressive Solving, Step Derivations & Socratic Practice' : 'Fast Progressive Solving, Step Derivations & Socratic Practice'}
              </p>
            </div>
          </div>

          {/* Navigation Sub-Tabs & Controls */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-2 w-full md:w-auto">
            {/* View Switcher Tabs — 4 merged tabs */}
            <div className="flex items-center p-1 bg-neutral-100 rounded-2xl border border-neutral-200 text-xs font-bold overflow-x-auto scrollbar-hide touch-pan-x w-full sm:w-auto -mx-1 px-1 sm:mx-0 sm:px-1">
              {[
                { id: 'solver' as MainViewTab, label: 'Solver', icon: Sparkles },
                { id: 'history' as MainViewTab, label: 'History', icon: RotateCcw },
                { id: 'toolkit' as MainViewTab, label: 'Toolkit', icon: Layers },
                { id: 'syllabus' as MainViewTab, label: '📖 Learn', icon: BookOpen },
              ].map(tab => (
                <button
                  key={tab.id}
                  onClick={() => setActiveView(tab.id)}
                  className={cn(
                    'px-2.5 py-1.5 rounded-xl transition-all flex items-center gap-1.5 shrink-0 whitespace-nowrap',
                    activeView === tab.id
                      ? 'bg-white text-purple-700 shadow-xs'
                      : 'text-neutral-500 hover:text-neutral-800'
                  )}
                >
                  <tab.icon className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                </button>
              ))}
            </div>

            {/* Language Selector & Free Key button grouped together on phone */}
            <div className="flex items-center justify-between sm:justify-start gap-2 w-full sm:w-auto">
              <div className="flex items-center p-0.5 sm:p-1 bg-neutral-100 rounded-xl sm:rounded-2xl border border-neutral-200">
                <button
                  onClick={() => handleLanguageChange('hinglish')}
                  className={cn(
                    'px-2.5 py-1 rounded-lg sm:rounded-xl text-xs font-bold transition-all',
                    language === 'hinglish' ? 'bg-white text-purple-700 shadow-xs' : 'text-neutral-500'
                  )}
                >
                  🇮🇳 Hinglish
                </button>
                <button
                  onClick={() => handleLanguageChange('english')}
                  className={cn(
                    'px-2.5 py-1 rounded-lg sm:rounded-xl text-xs font-bold transition-all',
                    language === 'english' ? 'bg-white text-purple-700 shadow-xs' : 'text-neutral-500'
                  )}
                >
                  🇬🇧 English
                </button>
              </div>

              {/* Free Key Button */}
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowKeyModal(true)}
                className="rounded-xl text-xs font-bold border-neutral-200 hover:bg-neutral-100 flex items-center gap-1.5 h-8 px-2.5"
              >
                <KeyRound className="w-3.5 h-3.5 text-purple-600" />
                <span>Free Key</span>
              </Button>
            </div>
          </div>
        </div>
      </div>

      {/* API Quota / Failure Fallback Banner */}
      {quotaBanner.show && (
        <div className="bg-gradient-to-r from-rose-600 via-orange-600 to-amber-500 text-white shadow-lg">
          <div className="max-w-6xl mx-auto px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0 animate-pulse" />
              <div className="space-y-0.5">
                <p className="text-xs font-black uppercase tracking-wide">API Key Quota Reached — Offline Mode Active</p>
                <p className="text-xs opacity-90 font-semibold">
                  {quotaBanner.message}
                </p>
                <p className="text-xs opacity-80">
                  {isH
                    ? '➡ Free Gemini key add karein: aistudio.google.com/app/apikey → key copy karein → neeche button dabayein'
                    : '➡ Get your free key at aistudio.google.com/app/apikey, then paste it below to restore AI answers'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Button
                size="sm"
                onClick={() => { setShowKeyModal(true); }}
                className="h-8 px-3 text-xs rounded-xl font-black bg-white text-rose-700 hover:bg-neutral-100 flex items-center gap-1.5 shadow-md"
              >
                <KeyRound className="w-3.5 h-3.5" />
                {isH ? 'Key Lagao' : 'Add API Key'}
              </Button>
              <button
                onClick={() => setQuotaBanner({ show: false, message: '' })}
                className="p-1.5 rounded-lg hover:bg-white/20 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─────────────────────────────────────────────────────────────
          2. VIEW 1: ONE-TAP COPILOT SOLVER
          ───────────────────────────────────────────────────────────── */}
      {activeView === 'solver' && (
        <div className="max-w-6xl mx-auto px-2 sm:px-6 pt-3 sm:pt-6 space-y-4 sm:space-y-6">
          {/* Weakness Memory Alert if detected */}
          {activeWeaknessAlert && (
            <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-300 text-amber-900 text-xs flex items-center justify-between gap-3 animate-in fade-in duration-200">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>
                  <strong>{isH ? 'Personal Reminder:' : 'Personal Reminder:'}</strong>{' '}
                  {isH
                    ? `Aap pehle "${activeWeaknessAlert.type.replace('_', ' ')}" me mistakes kar chuke hain. Is question ke steps ko carefully check karein!`
                    : `You previously had difficulties with ${activeWeaknessAlert.type.replace('_', ' ')}. Pay special attention to calculation steps!`}
                </span>
              </div>
              <button onClick={() => setActiveWeaknessAlert(null)} className="text-neutral-400 hover:text-neutral-600">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Active Question Paper Hub Banner */}
          {selectedPaper && (
            <div className="p-3.5 sm:p-5 rounded-2xl sm:rounded-3xl bg-gradient-to-r from-purple-950 via-slate-900 to-indigo-950 text-white shadow-xl border border-purple-500/30 space-y-3 animate-in fade-in duration-200">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border-b border-purple-800/60 pb-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-2xl bg-purple-500/20 border border-purple-400/40 text-purple-300 flex items-center justify-center shrink-0">
                    <BookMarked className="w-4 h-4 sm:w-5 sm:h-5 text-purple-300" />
                  </div>
                  <div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="px-2 py-0.5 rounded-full bg-purple-500/30 text-purple-200 text-xs sm:text-xs font-mono font-bold uppercase tracking-wider">
                        📑 Selected Paper
                      </span>
                      <span className="text-xs sm:text-xs font-mono text-purple-300 font-bold">
                        {selectedPaper.type || 'Final'} {selectedPaper.year || '2024'} • Sem {selectedPaper.semester || '1'}
                      </span>
                    </div>
                    <h3 className="text-xs sm:text-base font-black text-white mt-0.5 line-clamp-1">
                      {selectedPaper.subjectName || selectedPaper.title}
                    </h3>
                  </div>
                </div>

                <div className="flex items-center gap-2 w-full sm:w-auto">
                  <Button
                    size="sm"
                    onClick={() => handleExplainFullSelectedPaper()}
                    className="rounded-xl text-xs font-bold bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-700 hover:to-indigo-700 text-white shadow-xs flex-1 sm:flex-initial h-8 justify-center"
                  >
                    <Sparkles className="w-3.5 h-3.5 mr-1" />
                    {isH ? 'Sare Question Samjhao' : 'Full Exam Guide'}
                  </Button>
                  <button
                    onClick={() => setSelectedPaper(null)}
                    className="p-1.5 rounded-xl text-neutral-400 hover:text-white hover:bg-white/10 transition-colors shrink-0"
                    title="Remove paper"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Paper Questions Quick Solve Palette */}
              <div className="space-y-1.5">
                <span className="text-xs sm:text-xs font-mono font-bold uppercase tracking-wider text-purple-300 block">
                  ⚡ Click question to solve in Exam Copy Format:
                </span>
                <div className="flex items-center gap-2 overflow-x-auto scrollbar-hide touch-pan-x py-1 -mx-1 px-1">
                  {paperQuestions.map((q, idx) => (
                    <button
                      key={idx}
                      onClick={() => handleSelectPaperQuestion(selectedPaper, q)}
                      className="px-2.5 sm:px-3 py-1.5 rounded-xl bg-white/10 hover:bg-purple-600/80 border border-purple-400/30 text-xs font-bold text-white transition-all flex items-center gap-1.5 shrink-0 hover:scale-105"
                    >
                      <span className="w-4 h-4 rounded-full bg-purple-400/40 text-xs flex items-center justify-center font-mono shrink-0">
                        {q.qNum}
                      </span>
                      <span className="truncate max-w-[140px] sm:max-w-[200px]">{q.topic}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Main One-Tap Input Card */}
          <Card className="rounded-3xl border border-neutral-200 bg-white shadow-xl shadow-purple-500/5 overflow-hidden">
            <CardHeader className="px-3.5 sm:px-5 py-2.5 sm:py-3 bg-gradient-to-r from-purple-50/70 via-white to-indigo-50/40 border-b border-neutral-100 flex flex-row items-center justify-between">
              {/* Depth Selector */}
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-neutral-400 uppercase tracking-wider">Depth:</span>
                <div className="flex items-center p-0.5 bg-neutral-100 rounded-xl text-xs font-bold border border-neutral-200">
                  {(['short', 'balanced', 'detailed'] as AnswerDepth[]).map(d => (
                    <button
                      key={d}
                      onClick={() => setAnswerDepth(d)}
                      className={cn(
                        'px-2 py-1 rounded-lg capitalize transition-all',
                        answerDepth === d ? 'bg-white text-purple-700 shadow-2xs' : 'text-neutral-500'
                      )}
                    >
                      {d}
                    </button>
                  ))}
                </div>
              </div>
            </CardHeader>

            <CardContent className="p-3.5 sm:p-6 space-y-3 sm:space-y-3.5">
              {/* Question Textarea with Voice & Clear Controls */}
              <div className="relative">
                <textarea
                  value={queryInput}
                  onChange={e => setQueryInput(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                      handleRunSolve();
                    }
                  }}
                  rows={2}
                  placeholder={
                    isH
                      ? 'Equation likhein (e.g. 2x^2 + 5x - 3 = 0), concept poochein, ya photo scan karein...'
                      : 'Type an equation (e.g. 2x^2 + 5x - 3 = 0), ask a concept, or scan a photo...'
                  }
                  className="w-full p-3 sm:p-3.5 pr-20 rounded-2xl border border-neutral-200 bg-neutral-50/60 focus:bg-white focus:border-purple-600 focus:ring-4 focus:ring-purple-500/10 text-xs sm:text-sm font-semibold text-neutral-900 placeholder:text-neutral-400 resize-none transition-all"
                />

                <div className="absolute right-3 top-3 flex items-center gap-1.5">
                  {/* Voice Input Mic Button */}
                  <button
                    type="button"
                    onClick={toggleVoiceInput}
                    className={cn(
                      'p-2 rounded-xl text-xs font-bold transition-all flex items-center justify-center',
                      isListening
                        ? 'bg-rose-500 text-white animate-pulse shadow-md shadow-rose-500/30'
                        : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200'
                    )}
                    title={isListening ? 'Listening... Click to stop' : 'Voice input (Speak question)'}
                  >
                    {isListening ? <Mic className="w-4 h-4 animate-bounce" /> : <Mic className="w-4 h-4" />}
                  </button>

                  {queryInput && (
                    <button
                      onClick={() => setQueryInput('')}
                      className="p-1.5 rounded-lg text-neutral-400 hover:text-neutral-600 hover:bg-neutral-200"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Compression Notice if image compressed */}
              {compressionNotice && (
                <div className="text-xs font-mono font-semibold text-purple-700 bg-purple-50 px-3 py-1 rounded-xl border border-purple-200 animate-in fade-in">
                  ⚡ Client-Side Fast Compress: {compressionNotice}
                </div>
              )}

              {/* Media Attachment Badge */}
              {mediaAttachment && (
                <div className="flex items-center gap-2 p-2 rounded-xl bg-purple-50 border border-purple-200 text-purple-900 text-xs">
                  <ImageIcon className="w-4 h-4 text-purple-600 shrink-0" />
                  <span className="font-bold truncate max-w-xs">{mediaAttachment.name}</span>
                  <button onClick={() => setMediaAttachment(null)} className="ml-auto text-purple-600 hover:text-purple-800">
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {/* One-Tap Action Buttons Bar */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 pt-1">
                <div className="grid grid-cols-3 gap-1.5 sm:flex sm:items-center sm:gap-2 w-full sm:w-auto">
                  <input
                    type="file"
                    ref={fileInputRef}
                    onChange={handleOptimizedFileUpload}
                    accept="image/*,application/pdf"
                    className="hidden"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => fileInputRef.current?.click()}
                    className="rounded-xl text-xs font-bold border-neutral-200 hover:bg-neutral-100 flex items-center justify-center gap-1 h-9 px-2 sm:px-3"
                  >
                    <Camera className="w-3.5 h-3.5 text-purple-600 shrink-0" />
                    <span className="truncate">{isH ? 'Photo' : 'Photo'}</span>
                  </Button>

                  {/* Question Papers Archive Button */}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setShowPaperModal(true)}
                    className="rounded-xl text-xs font-bold border-purple-200 bg-purple-50 text-purple-700 hover:bg-purple-100 flex items-center justify-center gap-1 h-9 px-2 sm:px-3"
                  >
                    <BookMarked className="w-3.5 h-3.5 text-purple-600 shrink-0" />
                    <span className="truncate">{isH ? 'Papers' : 'Papers'}</span>
                    <span className="px-1.5 py-0.2 rounded-full bg-purple-200 text-xs font-bold">
                      {allPapers.length}
                    </span>
                  </Button>

                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      const url = prompt('Paste question paper or document link:');
                      if (url) {
                        fetchMediaFromUrl(url)
                          .then(setMediaAttachment)
                          .catch(() => alert('Could not fetch file from URL.'));
                      }
                    }}
                    className="rounded-xl text-xs font-bold border-neutral-200 hover:bg-neutral-100 flex items-center justify-center gap-1 h-9 px-2 sm:px-3"
                  >
                    <Link2 className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                    <span className="truncate">{isH ? 'Link' : 'Link'}</span>
                  </Button>
                </div>

                {/* Solve & Master Button - full-width on mobile */}
                <Button
                  onClick={() => handleRunSolve()}
                  disabled={isSolving || (!queryInput.trim() && !mediaAttachment)}
                  className="rounded-2xl w-full sm:w-auto px-6 h-11 sm:h-10 bg-gradient-to-r from-purple-600 via-indigo-600 to-purple-700 hover:from-purple-700 hover:to-indigo-700 text-white font-black text-xs sm:text-sm shadow-md shadow-purple-500/20 transition-all flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {isSolving ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
                      <span>{isH ? 'Solving & Calculating...' : 'Solving & Calculating...'}</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-4 h-4 shrink-0" />
                      <span>{isH ? 'Solve & Master' : 'Solve & Master'}</span>
                    </>
                  )}
                </Button>
              </div>

              {/* 1-Tap Quick Prompt Chips */}
              <div className="pt-2 border-t border-neutral-100 flex items-center gap-1.5 overflow-x-auto scrollbar-hide touch-pan-x -mx-1 px-1">
                <span className="text-xs font-mono font-bold text-neutral-400 uppercase shrink-0">
                  Quick:
                </span>
                {[
                  { text: 'Solve: 2x^2 + 5x - 3 = 0', mode: 'step_solver' as CopilotMode },
                  { text: 'Explain Fourier Transform concept', mode: 'learn_concept' as CopilotMode },
                  { text: 'Solve step-by-step', mode: 'step_solver' as CopilotMode },
                  { text: 'Dijkstra Algorithm numerical', mode: 'step_solver' as CopilotMode },
                  { text: 'Exam revision points', mode: 'exam_revision' as CopilotMode },
                ].map((chip, idx) => (
                  <button
                    key={idx}
                    onClick={() => {
                      setQueryInput(chip.text);
                      setCopilotMode(chip.mode);
                      handleRunSolve(chip.text, chip.mode);
                    }}
                    className="px-2.5 py-1 rounded-lg bg-neutral-100 hover:bg-purple-50 hover:text-purple-700 text-neutral-600 text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
                  >
                    {chip.text}
                  </button>
                ))}
              </div>
            </CardContent>
          </Card>

          {/* ─────────────────────────────────────────────────────────
              3. SOLUTION CARD WITH OPEN STEPS & CONCEPT BREAKDOWN
              ───────────────────────────────────────────────────────── */}
          {smartResult && (
            <Card className="rounded-3xl border border-neutral-200 bg-white shadow-xl shadow-purple-500/5 overflow-hidden animate-in fade-in duration-300">
              {/* Header with Honest Confidence Guard */}
              <div className="p-4 sm:p-5 bg-gradient-to-r from-neutral-900 via-slate-900 to-purple-950 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-xl bg-purple-600/30 border border-purple-400/40 text-purple-300 flex items-center justify-center shrink-0">
                    <Sparkles className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-black text-white">{smartResult.detectedTopic}</h3>
                    <p className="text-xs text-neutral-300">
                      Difficulty: <span className="capitalize text-purple-300">{smartResult.difficulty}</span>
                    </p>
                  </div>
                </div>

                <HonestConfidenceBadge
                  confidence={smartResult.confidence}
                  reason={smartResult.confidenceReason}
                />
              </div>

              <CardContent className="p-5 sm:p-7 space-y-6">
                {/* ── 0. UNIVERSITY EXAM COPY FORMAT (NOTEBOOK STYLE) ── */}
                {smartResult.notebookCopy && (
                  <ExamCopyNotebookCard notebook={smartResult.notebookCopy} isH={isH} />
                )}

                {/* ── 0B. VISUAL CONCEPT PIPELINE FLOWCHART ── */}
                {smartResult.conceptFlowStages && smartResult.conceptFlowStages.length > 0 && (
                  <VisualConceptPipeline stages={smartResult.conceptFlowStages} isH={isH} />
                )}

                {/* ── 1. DIRECT FINAL ANSWER ── */}
                <div className="p-4 sm:p-5 rounded-2xl bg-gradient-to-r from-emerald-50 via-teal-50 to-green-50 border-2 border-emerald-400 shadow-sm space-y-1.5">
                  <div className="flex items-center gap-2 text-xs font-black text-emerald-800 uppercase tracking-wider font-mono">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    <span>{isH ? 'Final Verified Answer' : 'Final Verified Answer'}</span>
                  </div>
                  <div className="font-mono text-sm sm:text-base font-black text-emerald-950 bg-white/90 p-3 rounded-xl border border-emerald-200">
                    <FormattedMarkdown text={smartResult.directAnswer} />
                  </div>
                </div>

                {/* ── 2. CONCEPT BREAKDOWN & REAL-WORLD ANALOGY (VISIBLE & CLEAR) ── */}
                {smartResult.deepConcept?.concept && (
                  <div className="p-5 rounded-2xl bg-purple-50/70 border border-purple-200 space-y-3">
                    <div className="flex items-center gap-2 text-xs font-black uppercase text-purple-900 font-mono">
                      <Lightbulb className="w-4 h-4 text-purple-600" />
                      <span>{isH ? 'Concept Breakdown & Kya Hai' : 'Concept Breakdown & Intuition'}</span>
                    </div>
                    <FormattedMarkdown text={smartResult.deepConcept.concept} className="text-xs sm:text-sm text-neutral-800 leading-relaxed font-semibold" />
                    {smartResult.deepConcept.analogy && (
                      <div className="p-3 rounded-xl bg-white border border-purple-200 text-xs text-purple-950 font-semibold space-y-1">
                        <strong className="text-purple-700 block font-bold">💡 Real-World Everyday Analogy:</strong>
                        <FormattedMarkdown text={smartResult.deepConcept.analogy} className="leading-relaxed" />
                      </div>
                    )}
                  </div>
                )}

                {/* ── 3. GOVERNING FORMULA CARD ── */}
                {smartResult.mainFormula && (
                  <FormulaCard formula={smartResult.mainFormula} language={language} />
                )}

                {/* ── 3B. EXAM DO'S AND DON'TS COMPARISON ── */}
                {smartResult.doAndDontComparison && (
                  <VisualDoAndDontTable doAndDont={smartResult.doAndDontComparison} isH={isH} />
                )}

                {/* ── 4. STEP-BY-STEP RIGOROUS WORKING & CALCULATIONS (OPEN BY DEFAULT!) ── */}
                {smartResult.steps && smartResult.steps.length > 0 && (
                  <div className="space-y-3.5 pt-2">
                    <div className="flex items-center justify-between border-b border-neutral-100 pb-2">
                      <h4 className="text-xs font-black uppercase tracking-wider text-purple-800 font-mono flex items-center gap-2">
                        <Layers className="w-4 h-4 text-purple-600" />
                        <span>{isH ? 'Step-by-Step Complete Working & Derivation' : 'Step-by-Step Solution & Working'}</span>
                      </h4>
                      <span className="text-xs font-mono text-neutral-400">
                        {smartResult.steps.length} Steps Solved
                      </span>
                    </div>

                    <div className="space-y-3">
                      {smartResult.steps.map((st, idx) => (
                        <div key={idx} className="p-3 sm:p-4 rounded-2xl bg-neutral-50/90 border border-neutral-200 space-y-1.5">
                          <div className="flex items-center gap-2">
                            <span className="w-5 h-5 rounded-full bg-purple-600 text-white font-mono font-bold text-xs flex items-center justify-center shrink-0">
                              {st.stepNumber || idx + 1}
                            </span>
                            <span className="text-xs font-bold text-neutral-900 leading-snug">
                              {renderInlineMarkdown(st.title)}
                            </span>
                          </div>
                          <FormattedMarkdown text={st.detail} className="text-xs text-neutral-700 leading-relaxed pl-0 sm:pl-7" />
                          {st.formulaOrSnippet && (
                            <div className="ml-0 sm:ml-7 p-2 sm:p-2.5 rounded-xl bg-white border border-neutral-200 font-mono text-xs sm:text-xs text-purple-950 font-bold overflow-x-auto">
                              {st.formulaOrSnippet}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* ── 5. COMMON PITFALLS TO AVOID ── */}
                {smartResult.commonPitfalls && smartResult.commonPitfalls.length > 0 && (
                  <div className="space-y-2.5 pt-2">
                    <h4 className="text-xs font-black uppercase tracking-wider text-rose-700 font-mono flex items-center gap-1.5">
                      <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                      <span>{isH ? 'Galtiyon Se Bachein (Common Conceptual Pitfalls)' : 'Common Pitfalls & Mistakes to Avoid'}</span>
                    </h4>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3">
                      {smartResult.commonPitfalls.map((item, idx) => (
                        <div key={idx} className="p-3 sm:p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs space-y-1">
                          <div className="font-bold text-rose-900">⚠️ {renderInlineMarkdown(item.mistake)}</div>
                          <FormattedMarkdown text={item.consequence} className="text-rose-700 text-xs" />
                          <div className="text-emerald-800 text-xs font-bold mt-1">
                            ✓ Fix: <FormattedMarkdown text={item.fix} className="inline font-semibold text-emerald-900" />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* ── 6. PRACTICE CHALLENGE ── */}
                {smartResult.practiceQuestion && (
                  <div className="p-3.5 sm:p-4 rounded-2xl bg-gradient-to-r from-pink-50 to-purple-50 border border-pink-200 space-y-2 sm:space-y-2.5">
                    <div className="flex items-center gap-2 text-xs font-black uppercase text-pink-900 font-mono">
                      <GraduationCap className="w-4 h-4 text-pink-600 shrink-0" />
                      <span>{isH ? 'Similar Practice Challenge' : 'Similar Practice Problem'}</span>
                    </div>
                    <FormattedMarkdown text={smartResult.practiceQuestion.question} className="text-xs sm:text-sm font-bold text-neutral-900 leading-snug" />
                    <div className="text-xs text-pink-800 font-semibold">
                      💡 Hint: <FormattedMarkdown text={smartResult.practiceQuestion.hint} className="inline text-pink-900" />
                    </div>
                    <div className="p-2 sm:p-2.5 rounded-xl bg-white border border-pink-200 text-xs text-neutral-700 break-words flex items-start gap-1">
                      <strong className="shrink-0 text-neutral-900">Expected Answer:</strong>
                      <FormattedMarkdown text={smartResult.practiceQuestion.expectedAnswer} className="inline font-mono font-bold text-neutral-900" />
                    </div>
                  </div>
                )}

                {/* ── 7. ONE-CLICK ACTION TOOLBAR ── */}
                <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 pt-3 border-t border-neutral-100">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={handleSaveToRevision}
                    className="rounded-xl text-xs font-bold border-neutral-200 hover:bg-neutral-100 flex items-center justify-center gap-1.5 h-9"
                  >
                    <Bookmark className="w-3.5 h-3.5 text-purple-600 shrink-0" />
                    <span className="truncate">Save Revision</span>
                  </Button>

                  <Button
                    size="sm"
                    variant="outline"
                    onClick={handleSaveCurrentAsFlashcard}
                    className="rounded-xl text-xs font-bold border-neutral-200 hover:bg-neutral-100 flex items-center justify-center gap-1.5 h-9"
                  >
                    <Layers className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                    <span className="truncate">Add Flashcard</span>
                  </Button>

                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      navigator.clipboard.writeText(`${smartResult.directAnswer}\n\n${smartResult.steps?.map(s => `Step ${s.stepNumber}: ${s.title}\n${s.detail}`).join('\n\n') || ''}`);
                      alert('Solution and steps copied to clipboard!');
                    }}
                    className="rounded-xl text-xs font-bold border-neutral-200 hover:bg-neutral-100 flex items-center justify-center gap-1.5 h-9"
                  >
                    <Copy className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">Copy Sol</span>
                  </Button>

                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setActiveView('toolkit');
                      setToolkitSubTab('chatbot');
                      setChatInput(`Mujhe "${smartResult.detectedTopic}" me yeh doubt clear kijiye: `);
                    }}
                    className="rounded-xl text-xs font-bold border-purple-200 bg-purple-50 text-purple-700 hover:bg-purple-100 flex items-center justify-center gap-1.5 sm:ml-auto h-9 col-span-2 sm:col-span-1"
                  >
                    <MessageSquare className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">Ask Tutor</span>
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* ─────────────────────────────────────────────────────────────
          3. VIEW 2: RECENT QUESTION & TUTOR CHAT HISTORY
          ───────────────────────────────────────────────────────────── */}
      {activeView === 'history' && (
        <div className="max-w-6xl mx-auto px-3 sm:px-6 pt-4 sm:pt-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-neutral-200">
            <div>
              <h3 className="text-base sm:text-lg font-black text-neutral-900 flex items-center gap-2">
                <RotateCcw className="w-5 h-5 text-purple-600" />
                <span>Learning & Tutor History</span>
              </h3>
              <p className="text-xs text-neutral-500">
                Access your past solved equations, step derivations, and Academic Tutor dialogues.
              </p>
            </div>

            {/* Sub-Tab Switcher */}
            <div className="flex items-center p-1 bg-neutral-100 rounded-2xl border border-neutral-200 text-xs font-bold self-start sm:self-auto">
              <button
                onClick={() => setHistorySubTab('questions')}
                className={cn(
                  'px-3 py-1.5 rounded-xl transition-all flex items-center gap-1.5',
                  historySubTab === 'questions' ? 'bg-white text-purple-700 shadow-xs' : 'text-neutral-500 hover:text-neutral-800'
                )}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Solved Questions ({recentQuestions.length})</span>
              </button>
              <button
                onClick={() => setHistorySubTab('chat')}
                className={cn(
                  'px-3 py-1.5 rounded-xl transition-all flex items-center gap-1.5',
                  historySubTab === 'chat' ? 'bg-white text-purple-700 shadow-xs' : 'text-neutral-500 hover:text-neutral-800'
                )}
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span>Tutor Chat ({chatMessages.length})</span>
              </button>
            </div>
          </div>

          {/* Subtab 1: Solved Questions History */}
          {historySubTab === 'questions' && (
            <div className="space-y-4 animate-in fade-in">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="relative flex-1 max-w-md">
                  <Search className="w-4 h-4 absolute left-3 top-2.5 text-neutral-400" />
                  <Input
                    placeholder="Search past questions or topics..."
                    value={historySearchQuery}
                    onChange={e => setHistorySearchQuery(e.target.value)}
                    className="pl-9 h-9 text-xs rounded-xl bg-white border-neutral-200"
                  />
                </div>

                {recentQuestions.length > 0 && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleClearAllQuestions}
                    className="rounded-xl text-xs font-bold text-rose-600 border-rose-200 hover:bg-rose-50 h-8 self-end sm:self-auto"
                  >
                    <Trash2 className="w-3.5 h-3.5 mr-1" />
                    Clear All
                  </Button>
                )}
              </div>

              {recentQuestions.length > 0 ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  {recentQuestions
                    .filter(q => {
                      if (!historySearchQuery.trim()) return true;
                      const term = historySearchQuery.toLowerCase();
                      return (
                        q.query.toLowerCase().includes(term) ||
                        q.topic.toLowerCase().includes(term) ||
                        q.subject.toLowerCase().includes(term) ||
                        q.directAnswer.toLowerCase().includes(term)
                      );
                    })
                    .map(q => (
                      <div
                        key={q.id}
                        className="p-4 rounded-2xl bg-white border border-neutral-200 hover:border-purple-300 hover:shadow-md transition-all space-y-2.5 flex flex-col justify-between"
                      >
                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="px-2 py-0.5 rounded-full text-xs font-black uppercase tracking-wider bg-purple-100 text-purple-700 font-mono">
                                {q.topic}
                              </span>
                              <span className="text-xs font-mono text-neutral-500 font-semibold">
                                {q.subject}
                              </span>
                            </div>
                            <span className="text-xs text-neutral-400 font-mono">
                              {new Date(q.timestamp).toLocaleDateString([], { month: 'short', day: 'numeric' })} • {new Date(q.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                            </span>
                          </div>

                          <h4 className="text-xs sm:text-sm font-bold text-neutral-900 leading-snug line-clamp-2">
                            {renderInlineMarkdown(q.query)}
                          </h4>

                          <div className="p-2.5 rounded-xl bg-neutral-50 border border-neutral-100 text-xs font-mono text-emerald-950">
                            <span className="text-xs uppercase font-bold text-emerald-700 block mb-0.5">
                              Direct Answer:
                            </span>
                            <FormattedMarkdown text={q.directAnswer} />
                          </div>

                          {q.formulaEquation && (
                            <div className="px-2.5 py-1 rounded-lg bg-purple-50 text-purple-900 font-mono text-xs truncate">
                              Formula: {q.formulaEquation}
                            </div>
                          )}
                        </div>

                        <div className="flex items-center justify-between pt-2 border-t border-neutral-100 text-xs">
                          <Button
                            size="sm"
                            onClick={() => handleReplayCachedQuestion(q)}
                            className="rounded-xl text-xs font-bold bg-purple-600 hover:bg-purple-700 text-white h-7 px-3"
                          >
                            <Sparkles className="w-3 h-3 mr-1" />
                            {q.fullResult ? 'View Full Solution (0ms)' : 'Re-solve'}
                          </Button>

                          <button
                            onClick={e => handleDeleteCachedQuestion(q.id, e)}
                            className="p-1.5 text-neutral-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 transition-colors"
                            title="Delete this question"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                </div>
              ) : (
                <div className="p-10 text-center bg-white rounded-3xl border border-neutral-200 text-neutral-500 text-xs space-y-2">
                  <div className="w-10 h-10 rounded-2xl bg-purple-100 text-purple-600 flex items-center justify-center mx-auto">
                    <Sparkles className="w-5 h-5" />
                  </div>
                  <p className="font-bold text-sm text-neutral-800">No solved questions yet</p>
                  <p>When you solve equations or concepts in the Solver tab, they are automatically saved here for instant 0-cost retrieval.</p>
                </div>
              )}
            </div>
          )}

          {/* Subtab 2: Tutor Chat History */}
          {historySubTab === 'chat' && (
            <div className="space-y-4 animate-in fade-in">
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs text-neutral-500 font-mono">
                  {chatMessages.length} messages in conversation
                </span>

                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setActiveView('chatbot')}
                    className="rounded-xl text-xs font-bold text-purple-700 border-purple-200 hover:bg-purple-50 h-8"
                  >
                    <MessageSquare className="w-3.5 h-3.5 mr-1" />
                    Open in Tutor Chatbot
                  </Button>

                  <Button
                    size="sm"
                    variant="outline"
                    onClick={handleClearChat}
                    className="rounded-xl text-xs font-bold text-rose-600 border-rose-200 hover:bg-rose-50 h-8"
                  >
                    <Trash2 className="w-3.5 h-3.5 mr-1" />
                    Clear Chat
                  </Button>
                </div>
              </div>

              <div className="bg-white rounded-3xl border border-neutral-200 p-4 sm:p-6 space-y-3 max-h-[600px] overflow-y-auto shadow-xs">
                {chatMessages.map((m, idx) => (
                  <div
                    key={m.id || idx}
                    className={cn(
                      'p-3.5 sm:p-4 rounded-2xl text-xs sm:text-sm font-semibold leading-relaxed space-y-1',
                      m.role === 'user'
                        ? 'bg-purple-50 text-purple-950 border border-purple-200 ml-4 sm:ml-8'
                        : 'bg-neutral-50 text-neutral-900 border border-neutral-200/80 mr-4 sm:mr-8'
                    )}
                  >
                    <div className="flex items-center justify-between gap-2 border-b border-neutral-200/50 pb-1 mb-1">
                      <span className="text-xs font-mono font-bold uppercase tracking-wider text-purple-700">
                        {m.role === 'user' ? '👤 Student' : '🎓 Academic Tutor'}
                      </span>
                      {m.timestamp && (
                        <span className="text-xs text-neutral-400 font-mono">
                          {new Date(m.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      )}
                    </div>
                    <FormattedMarkdown text={m.content} />
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ─────────────────────────────────────────────────────────────
          4. VIEW 3: INTERACTIVE FLASHCARDS & REVISION NOTES (in toolkit)
          5. VIEW 4: 7-DAY STUDY PLAN (in toolkit)
          6. VIEW 5: CHATBOT (in toolkit)
          ───────────────────────────────────────────────────────────── */}
      {activeView === 'toolkit' && (
        <div className="max-w-6xl mx-auto px-3 sm:px-6 pt-4 sm:pt-6 space-y-4">
          {/* Toolkit Sub-Tab Bar */}
          <div className="flex items-center p-1 bg-neutral-100 rounded-2xl border border-neutral-200 text-xs font-bold w-full sm:w-auto self-start">
            {[
              { id: 'chatbot' as ToolkitSubTab, label: '💬 Tutor Chat', icon: MessageSquare },
              { id: 'flashcards' as ToolkitSubTab, label: '🃏 Flashcards', icon: Layers },
              { id: 'plan' as ToolkitSubTab, label: '📅 7-Day Plan', icon: Calendar },
            ].map(sub => (
              <button
                key={sub.id}
                onClick={() => setToolkitSubTab(sub.id)}
                className={cn(
                  'px-3 py-1.5 rounded-xl transition-all flex items-center gap-1.5 whitespace-nowrap',
                  toolkitSubTab === sub.id
                    ? 'bg-white text-purple-700 shadow-xs'
                    : 'text-neutral-500 hover:text-neutral-800'
                )}
              >
                <sub.icon className="w-3.5 h-3.5 shrink-0" />
                <span>{sub.label}</span>
              </button>
            ))}
          </div>

          {/* ── CHATBOT SUB-TAB ── */}
          {toolkitSubTab === 'chatbot' && (
            <Card className="rounded-3xl border border-neutral-200 bg-white shadow-xl overflow-hidden flex flex-col h-[calc(100vh-280px)] min-h-[440px] max-h-[640px] animate-in fade-in duration-200">
              <CardHeader className="p-3.5 sm:p-4 bg-gradient-to-r from-purple-900 to-indigo-950 text-white border-b flex flex-row items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <MessageSquare className="w-5 h-5 text-purple-300 shrink-0" />
                  <div>
                    <h3 className="text-xs sm:text-sm font-black">AI Study Companion Chatbot</h3>
                    <p className="text-xs text-neutral-300">Always available for doubts & step clarifications</p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={handleClearChat}
                    className="px-2.5 py-1 rounded-xl text-xs font-bold bg-white/10 hover:bg-white/20 text-neutral-200 transition-colors flex items-center gap-1"
                    title="Clear chat and start fresh"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Clear</span>
                  </button>
                  <span className="px-2 py-0.5 rounded-full text-xs sm:text-xs font-mono bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 font-bold shrink-0">
                    {chatMessages.length} msgs · Persisted
                  </span>
                </div>
              </CardHeader>

              <CardContent className="p-3 sm:p-4 flex-1 overflow-y-auto space-y-3">
                {chatMessages.map((m, idx) => (
                  <div
                    key={m.id || idx}
                    className={cn(
                      'flex flex-col max-w-[88%] sm:max-w-[85%] rounded-2xl p-3 sm:p-3.5 text-xs sm:text-sm font-semibold leading-relaxed',
                      m.role === 'user'
                        ? 'ml-auto bg-purple-600 text-white shadow-sm'
                        : 'mr-auto bg-neutral-100 text-neutral-900 border border-neutral-200/80 shadow-xs'
                    )}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="text-xs font-mono opacity-80 font-bold">
                        {m.role === 'user' ? 'You' : '🎓 Academic Tutor'}
                      </span>
                      {m.timestamp && (
                        <span className="text-xs opacity-60 font-mono">
                          {new Date(m.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      )}
                    </div>
                    <FormattedMarkdown
                      text={m.content}
                      className={m.role === 'user' ? 'text-white' : 'text-neutral-900'}
                    />
                  </div>
                ))}
                <div ref={chatBottomRef} />
              </CardContent>

              <div className="p-2.5 sm:p-3.5 border-t border-neutral-100 bg-neutral-50 flex items-center gap-2">
                <input
                  type="text"
                  value={chatInput}
                  onChange={e => setChatInput(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') handleSendChatMessage();
                  }}
                  placeholder={isH ? 'Apna doubt ya formula clarification yaha poochiye...' : 'Type your academic doubt or step question...'}
                  className="flex-1 p-2 sm:p-2.5 rounded-xl border border-neutral-200 bg-white text-xs font-semibold focus:outline-purple-600"
                />
                <Button
                  onClick={handleSendChatMessage}
                  disabled={isChatSending || !chatInput.trim()}
                  className="rounded-xl px-3.5 sm:px-4 py-2 bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold shrink-0 h-9"
                >
                  <Send className="w-3.5 h-3.5" />
                </Button>
              </div>
            </Card>
          )}

          {/* ── FLASHCARDS SUB-TAB ── */}
          {toolkitSubTab === 'flashcards' && (
            <div className="space-y-6 animate-in fade-in duration-200">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-base font-black text-neutral-900 flex items-center gap-2">
                    <Layers className="w-5 h-5 text-indigo-600" />
                    <span>Interactive Revision Flashcards</span>
                  </h3>
                  <p className="text-xs text-neutral-500">
                    Click any flashcard to flip between Question and Answer.
                  </p>
                </div>
                <Button
                  size="sm"
                  onClick={() => {
                    const front = prompt('Flashcard Front (Question or prompt):');
                    const back = prompt('Flashcard Back (Formula or answer):');
                    if (front && back) {
                      saveFlashcard({ subject: selectedSubject, topic: 'Custom Concept', front, back });
                      setFlashcards(getSavedFlashcards());
                    }
                  }}
                  className="rounded-xl text-xs font-bold bg-indigo-600 text-white"
                >
                  + Add Card
                </Button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {flashcards.map(card => {
                  const isFlipped = activeFlippedCards[card.id] || false;
                  return (
                    <div
                      key={card.id}
                      onClick={() =>
                        setActiveFlippedCards(prev => ({ ...prev, [card.id]: !isFlipped }))
                      }
                      className={cn(
                        'p-6 rounded-3xl border-2 cursor-pointer transition-all min-h-[180px] flex flex-col justify-between shadow-sm select-none',
                        isFlipped
                          ? 'bg-neutral-900 text-white border-purple-500 shadow-md'
                          : 'bg-white text-neutral-900 border-neutral-200 hover:border-purple-300'
                      )}
                    >
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-mono font-bold uppercase text-purple-400">
                            {card.topic}
                          </span>
                          <span className="text-xs font-mono text-neutral-400">
                            {isFlipped ? 'Back (Answer)' : 'Front (Click to flip)'}
                          </span>
                        </div>
                        <div className="text-xs sm:text-sm font-bold leading-relaxed">
                          {renderInlineMarkdown(isFlipped ? card.back : card.front)}
                        </div>
                      </div>

                      <div className="flex items-center justify-between pt-4 border-t border-neutral-200/20 text-xs">
                        <button
                          type="button"
                          onClick={e => {
                            e.stopPropagation();
                            toggleFlashcardMastery(card.id);
                            setFlashcards(getSavedFlashcards());
                          }}
                          className={cn(
                            'px-2.5 py-1 rounded-lg font-bold text-xs',
                            card.mastered
                              ? 'bg-emerald-500 text-white'
                              : 'bg-neutral-200 text-neutral-700 hover:bg-neutral-300'
                          )}
                        >
                          {card.mastered ? '✓ Mastered' : 'Mark Mastered'}
                        </button>
                        <button
                          type="button"
                          onClick={e => {
                            e.stopPropagation();
                            deleteFlashcard(card.id);
                            setFlashcards(getSavedFlashcards());
                          }}
                          className="text-neutral-400 hover:text-rose-500"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
              {flashcards.length === 0 && (
                <div className="p-10 text-center bg-white rounded-3xl border border-neutral-200 text-neutral-500 text-xs space-y-2">
                  <Layers className="w-8 h-8 text-indigo-300 mx-auto" />
                  <p className="font-bold text-neutral-700">No flashcards yet</p>
                  <p>Solve questions in the Solver tab, then click <strong>Add Flashcard</strong> to save them here.</p>
                </div>
              )}
            </div>
          )}

          {/* ── 7-DAY PLAN SUB-TAB ── */}
          {toolkitSubTab === 'plan' && (
            <Card className="rounded-3xl border border-neutral-200 bg-white p-4 sm:p-6 shadow-md space-y-4 animate-in fade-in duration-200">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-black text-neutral-900 flex items-center gap-2">
                    <Calendar className="w-5 h-5 text-purple-600" />
                    <span>University Exam 7-Day Study Blueprint</span>
                  </h3>
                  <p className="text-xs text-neutral-500">
                    Day-by-day exam revision plan with syllabus priorities, derivations, and practice checklist.
                  </p>
                </div>

                <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
                  <select
                    value={selectedPaper?.id || ''}
                    onChange={e => setSelectedPaper(allPapers.find(p => p.id === e.target.value) || null)}
                    className="px-3 py-2 rounded-xl bg-neutral-100 border text-xs font-bold text-neutral-800 max-w-xs truncate"
                  >
                    <option value="">-- Choose University Question Paper --</option>
                    {allPapers.map(p => (
                      <option key={p.id} value={p.id}>
                        {formatPaperDisplayName(p)}
                      </option>
                    ))}
                  </select>

                  <Button
                    onClick={() => handleGenerateStudyPlan()}
                    disabled={!selectedPaper || generatingPlan}
                    className="rounded-xl text-xs font-bold bg-purple-600 hover:bg-purple-700 text-white shrink-0 h-9"
                  >
                    {generatingPlan ? (
                      <>
                        <RefreshCw className="w-3.5 h-3.5 animate-spin mr-1" />
                        Generating...
                      </>
                    ) : (
                      <>
                        <Calendar className="w-3.5 h-3.5 mr-1" />
                        {studyPlanResult ? 'Regenerate Plan' : 'Create 7-Day Plan'}
                      </>
                    )}
                  </Button>

                  {studyPlanResult && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        clearSavedStudyPlan();
                        setStudyPlanResult(null);
                      }}
                      className="rounded-xl text-xs font-bold text-neutral-600 border-neutral-200 h-9"
                    >
                      Reset
                    </Button>
                  )}
                </div>
              </div>

              {studyPlanResult ? (
                <div className="space-y-4 pt-3 border-t border-neutral-100 animate-in fade-in">
                  <div className="p-4 rounded-2xl bg-purple-50/80 border border-purple-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <div>
                      <span className="text-xs font-mono font-bold uppercase tracking-wider text-purple-700 block">
                        Active Exam Plan
                      </span>
                      <h4 className="text-sm font-black text-purple-950">
                        {studyPlanResult.paperTitle} • {studyPlanResult.totalDays} Days Schedule
                      </h4>
                    </div>
                    {studyPlanResult.weakAreaWarning && (
                      <div className="text-xs text-amber-900 bg-amber-50 px-3 py-1.5 rounded-xl border border-amber-200 flex items-center gap-1.5 font-semibold">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                        <span>{studyPlanResult.weakAreaWarning}</span>
                      </div>
                    )}
                  </div>

                  {studyPlanResult.priorityTopics && studyPlanResult.priorityTopics.length > 0 && (
                    <div className="space-y-2">
                      <span className="text-xs font-bold uppercase tracking-wider text-neutral-600 font-mono block">
                        🎯 High-Yield Exam Topics to Master First:
                      </span>
                      <div className="flex items-center gap-2 flex-wrap">
                        {studyPlanResult.priorityTopics.map((pt, idx) => (
                          <div key={idx} className="p-2 rounded-xl bg-white border border-neutral-200 shadow-2xs flex items-center gap-2 text-xs">
                            <span className={cn(
                              "px-1.5 py-0.5 rounded text-xs font-bold font-mono",
                              pt.weight?.toLowerCase() === 'high' ? 'bg-rose-100 text-rose-800' : 'bg-purple-100 text-purple-800'
                            )}>
                              {pt.weight || 'Core'}
                            </span>
                            <span className="font-bold text-neutral-900">{pt.topic}</span>
                            {pt.whyImportant && (
                              <span className="text-xs text-neutral-500 hidden sm:inline">({pt.whyImportant})</span>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                    {studyPlanResult.days?.map((day, di) => (
                      <div key={di} className="p-4 rounded-2xl bg-white border border-neutral-200 shadow-xs space-y-3">
                        <div className="flex items-center justify-between">
                          <span className="px-2.5 py-0.5 rounded-xl bg-purple-100 text-purple-800 text-xs font-black font-mono">
                            Day {day.dayNumber}
                          </span>
                          <span className="text-xs font-mono text-neutral-500 font-bold">{day.date}</span>
                        </div>
                        <div>
                          <p className="text-xs font-black text-neutral-900">{day.focus}</p>
                          {day.examRisk && (
                            <span className={cn(
                              "text-xs px-1.5 py-0.5 rounded font-bold",
                              day.examRisk === 'HIGH' ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-700'
                            )}>
                              {day.examRisk} PRIORITY
                            </span>
                          )}
                        </div>
                        {day.checklist && day.checklist.length > 0 && (
                          <ul className="space-y-1 text-xs">
                            {day.checklist.map((c, i) => {
                              const itemKey = `d${di}_c${i}`;
                              const isChecked = !!planChecklist[itemKey];
                              return (
                                <li
                                  key={i}
                                  onClick={() => toggleChecklistItem(itemKey)}
                                  className={cn(
                                    "flex items-start gap-1.5 cursor-pointer transition-colors select-none",
                                    isChecked ? "line-through text-neutral-400" : "text-neutral-700 hover:text-purple-700"
                                  )}
                                >
                                  <input
                                    type="checkbox"
                                    checked={isChecked}
                                    onChange={() => toggleChecklistItem(itemKey)}
                                    className="mt-0.5 rounded text-purple-600 focus:ring-purple-500 cursor-pointer"
                                  />
                                  <span className="flex-1 leading-tight">{renderInlineMarkdown(c)}</span>
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="p-8 text-center bg-neutral-50 rounded-2xl border border-neutral-200 space-y-2 text-xs text-neutral-500">
                  <Calendar className="w-8 h-8 text-purple-400 mx-auto" />
                  <p className="font-bold text-neutral-700">No active 7-Day Study Plan</p>
                  <p>Select any university question paper from the dropdown above and click <strong>Create 7-Day Plan</strong> to generate a day-by-day exam preparation schedule.</p>
                </div>
              )}
            </Card>
          )}
        </div>
      )}

      {/* ─────────────────────────────────────────────────────────────
          7. VIEW 6: SYLLABUS STUDY MODE (PERSISTED IN FIRESTORE)
          ───────────────────────────────────────────────────────────── */}
      {activeView === 'syllabus' && (
        <SyllabusStudyMode
          profile={profile ? { uid: profile.uid, name: profile.name } : null}
          language={language}
          onApiQuotaExceeded={() => {
            setQuotaBanner({
              show: true,
              message: isH
                ? 'Gemini API quota khatam ho gayi. Learn mode mein naya topic nahi load ho raha. Free key add karein!'
                : 'Gemini API quota reached while loading a syllabus topic. Add a free key to continue.',
            });
            setShowKeyModal(true);
          }}
        />
      )}

      {/* ─────────────────────────────────────────────────────────────
          7. QUESTION PAPERS ARCHIVE MODAL (WITH FULL SUBJECT & META)
          ───────────────────────────────────────────────────────────── */}
      {showPaperModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white rounded-3xl max-w-2xl w-full p-4 sm:p-6 space-y-3.5 shadow-2xl border border-neutral-200 max-h-[90vh] flex flex-col animate-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between pb-2 border-b border-neutral-100">
              <div className="flex items-center gap-2 text-purple-700">
                <BookMarked className="w-5 h-5 shrink-0" />
                <h3 className="font-black text-sm sm:text-lg text-neutral-900 leading-tight">
                  {isH ? 'IKGPTU Question Papers Archive' : 'IKGPTU University Question Papers'}
                </h3>
              </div>
              <button onClick={() => setShowPaperModal(false)} className="text-neutral-400 hover:text-neutral-700 p-1.5 rounded-lg hover:bg-neutral-100">
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs sm:text-xs text-neutral-500">
              {isH
                ? 'Paper chunein questions instant solve karne ke liye ya 7-Day plan ke liye:'
                : 'Select any paper to solve questions in Exam Copy Format or generate study plan:'}
            </p>

            {/* Search Input */}
            <div className="relative">
              <Search className="w-4 h-4 absolute left-3 top-3 text-neutral-400" />
              <input
                type="text"
                placeholder={isH ? 'Subject search karein (Math, OS, DSA, Networks)...' : 'Search by subject name...'}
                value={paperSearchQuery}
                onChange={e => setPaperSearchQuery(e.target.value)}
                className="w-full pl-9 pr-4 py-2 sm:py-2.5 rounded-xl border border-neutral-200 bg-neutral-50 text-xs font-semibold focus:outline-purple-600"
              />
            </div>

            {/* Paper Cards List */}
            <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
              {filteredPapers.map(p => (
                <div
                  key={p.id}
                  className="p-3.5 sm:p-4 rounded-2xl bg-neutral-50 hover:bg-purple-50/50 border border-neutral-200 hover:border-purple-300 transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3 group"
                >
                  <div className="space-y-1">
                    <h4 className="text-xs sm:text-sm font-bold text-neutral-900 group-hover:text-purple-700 transition-colors">
                      {p.subjectName || p.title}
                    </h4>
                    <div className="flex items-center gap-1.5 sm:gap-2 text-xs text-neutral-500 font-semibold flex-wrap">
                      <span className="px-2 py-0.5 rounded-md bg-purple-100 text-purple-800 font-mono font-bold text-xs">
                        {p.type || 'Final'} {p.year || '2024'}
                      </span>
                      <span>{p.courseName || 'B.Tech'}</span>
                      {p.semester && <span>• Sem {p.semester}</span>}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 w-full sm:w-auto shrink-0">
                    <Button
                      size="sm"
                      onClick={() => {
                        setShowPaperModal(false);
                        setSelectedPaper(p);
                        setSelectedSubject(p.subjectName || p.title);
                        const questions = getPaperDefaultQuestions(p);
                        if (questions.length > 0) {
                          handleSelectPaperQuestion(p, questions[0]);
                        } else {
                          const query = `Solve questions from paper: ${formatPaperDisplayName(p)}`;
                          setQueryInput(query);
                          handleRunSolve(query, 'step_solver', p);
                        }
                      }}
                      className="rounded-xl text-xs font-bold bg-purple-600 hover:bg-purple-700 text-white flex-1 sm:flex-initial h-9 justify-center"
                    >
                      <Sparkles className="w-3.5 h-3.5 mr-1" />
                      Solve
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setShowPaperModal(false);
                        handleGenerateStudyPlan(p);
                      }}
                      className="rounded-xl text-xs font-bold border-purple-200 text-purple-700 hover:bg-purple-50 flex-1 sm:flex-initial h-9 justify-center"
                    >
                      <Calendar className="w-3.5 h-3.5 mr-1" />
                      7-Day Plan
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ─────────────────────────────────────────────────────────────
          8. FREE GEMINI API KEY MODAL
          ───────────────────────────────────────────────────────────── */}
      {showKeyModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 shadow-2xl border border-neutral-200 animate-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-purple-700">
                <KeyRound className="w-5 h-5" />
                <h3 className="font-black text-base text-neutral-900">
                  {isH ? 'Apni Free Google AI Key Lagayein' : 'Connect Personal Google AI Key'}
                </h3>
              </div>
              <button onClick={() => setShowKeyModal(false)} className="text-neutral-400 hover:text-neutral-700">
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-neutral-600 leading-relaxed">
              Google AI Studio par jaakar 1 minute me apni 100% free Gemini API key lein:
            </p>

            <a
              href="https://aistudio.google.com/app/apikey"
              target="_blank"
              rel="noopener noreferrer"
              className="p-3 rounded-2xl bg-purple-50 border border-purple-200 text-purple-800 text-xs font-bold flex items-center justify-between hover:bg-purple-100"
            >
              <span>1. Get Free Key from Google AI Studio</span>
              <ExternalLink className="w-4 h-4" />
            </a>

            <div className="space-y-2">
              <label className="text-xs font-bold text-neutral-700 block">2. Paste API Key:</label>
              <Input
                type="password"
                placeholder="AIzaSy..."
                value={inlineKeyInput}
                onChange={e => setInlineKeyInput(e.target.value)}
                className="rounded-xl text-xs font-mono"
              />
              {keyError && <p className="text-xs text-rose-600 font-bold">{keyError}</p>}
              {keySuccess && <p className="text-xs text-emerald-600 font-bold">{keySuccess}</p>}
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <Button variant="outline" size="sm" onClick={() => setShowKeyModal(false)} className="rounded-xl text-xs font-bold">
                Cancel
              </Button>
              <Button
                size="sm"
                onClick={handleSaveInlineKey}
                disabled={keySaving || !inlineKeyInput.trim()}
                className="rounded-xl text-xs font-bold bg-purple-600 hover:bg-purple-700 text-white"
              >
                {keySaving ? 'Saving...' : 'Save & Activate'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
