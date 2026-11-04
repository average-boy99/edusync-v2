/**
 * SyllabusStudyMode.tsx — v2 (GPT-style rendering + image-upload in doubt chat)
 * Persists entirely in Firestore: survives logout/login.
 */

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { db } from '../lib/firebase';
import { doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore';
import {
  callGemini, extractJsonFromText, fileToMediaAttachment,
  MediaAttachment, LanguageMode, GeminiQuotaError,
} from '../lib/geminiAIService';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import {
  Upload, BookOpen, ChevronRight, ChevronLeft, CheckCircle2,
  Loader2, RefreshCw, Trash2, BookMarked, ListChecks, Sparkles,
  MessageSquare, Send, X, FileText, Image as ImageIcon,
  AlertTriangle, Camera, Lightbulb, Target, Cpu, Globe,
  FlaskConical, ClipboardList, HelpCircle,
} from 'lucide-react';

/* ────────────────────────── Types ────────────────────────────────────────── */

interface ChatMsg {
  role: 'user' | 'ai';
  text: string;
  imagePreview?: string; // base64 data-url for display
  imageMime?: string;
  imageBase64?: string;  // raw base64 for Gemini
}

interface SyllabusTopic { name: string; done: boolean; explanation?: string; }
interface SyllabusUnit  { name: string; topics: SyllabusTopic[]; }
interface SyllabusSession {
  subjectName: string; units: SyllabusUnit[];
  currentUnit: number; currentTopic: number;
  chatHistory: Record<string, ChatMsg[]>;
  createdAt?: any; updatedAt?: any;
}

function sessionDocRef(uid: string) { return doc(db, 'syllabusStudySessions', uid); }

/* ──────────────────── Streaming hook ─────────────────────────────────────── */

function useStreamText() {
  const [displayed, setDisplayed] = useState('');
  const [streaming, setStreaming] = useState(false);
  const buf   = useRef('');
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const startStream = useCallback((fullText: string) => {
    if (timer.current) clearInterval(timer.current);
    buf.current = fullText; setDisplayed(''); setStreaming(true);
    let idx = 0;
    timer.current = setInterval(() => {
      idx += 8; setDisplayed(buf.current.slice(0, idx));
      if (idx >= buf.current.length) {
        if (timer.current) clearInterval(timer.current);
        setDisplayed(buf.current); setStreaming(false);
      }
    }, 10);
  }, []);

  const setInstant = useCallback((text: string) => {
    if (timer.current) clearInterval(timer.current);
    setDisplayed(text); setStreaming(false);
  }, []);

  useEffect(() => () => { if (timer.current) clearInterval(timer.current); }, []);
  return { displayed, streaming, startStream, setInstant };
}

/* ──────────────────── LaTeX → Plain Text Cleaner ─────────────────────────────
   Applied to ALL AI output before display or storage.
   Eliminates: $ signs, \\frac, \\times, \\ldots, subscripts, etc.
   ───────────────────────────────────────────────────────────────────────────── */
function cleanLatex(raw: string): string {
  return raw
    // Block math $$...$$ → just the inner content
    .replace(/\$\$([\s\S]+?)\$\$/g, (_m, inner) => inner.trim())
    // Inline math $...$ → just the inner content (strip $ signs)
    .replace(/\$([^$\n]+?)\$/g, (_m, inner) => inner.trim())
    // \frac{a}{b} → a/b
    .replace(/\\frac\{([^}]*)\}\{([^}]*)\}/g, '($1)/($2)')
    // \sqrt{x} → √(x)
    .replace(/\\sqrt\{([^}]*)\}/g, '√($1)')
    .replace(/\\sqrt/g, '√')
    // Superscript ^{...} → ^...
    .replace(/\^\{([^}]*)\}/g, '^$1')
    // Subscript _{...} → _...
    .replace(/\_\{([^}]*)\}/g, '_$1')
    // Greek letters
    .replace(/\\alpha/g, 'α').replace(/\\beta/g, 'β').replace(/\\gamma/g, 'γ')
    .replace(/\\delta/g, 'δ').replace(/\\theta/g, 'θ').replace(/\\lambda/g, 'λ')
    .replace(/\\mu/g, 'μ').replace(/\\sigma/g, 'σ').replace(/\\omega/g, 'ω')
    .replace(/\\pi(?![a-z])/g, 'π').replace(/\\epsilon/g, 'ε').replace(/\\phi/g, 'φ')
    .replace(/\\rho/g, 'ρ').replace(/\\tau/g, 'τ').replace(/\\eta/g, 'η')
    // Math operators
    .replace(/\\times/g, '×').replace(/\\div/g, '÷').replace(/\\pm/g, '±')
    .replace(/\\geq/g, '≥').replace(/\\leq/g, '≤').replace(/\\neq/g, '≠')
    .replace(/\\approx/g, '≈').replace(/\\infty/g, '∞').replace(/\\sum/g, 'Σ')
    .replace(/\\prod/g, 'Π').replace(/\\int/g, '∫').replace(/\\partial/g, '∂')
    .replace(/\\cdot/g, '·').replace(/\\cdots/g, '...').replace(/\\ldots/g, '...')
    .replace(/\\dots/g, '...').replace(/\\vdots/g, '⋮').replace(/\\ddots/g, '⋱')
    .replace(/\\rightarrow/g, '→').replace(/\\leftarrow/g, '←')
    .replace(/\\Rightarrow/g, '⇒').replace(/\\Leftarrow/g, '⇐')
    .replace(/\\to(?![a-z])/g, '→').replace(/\\implies/g, '⇒')
    .replace(/\\forall/g, '∀').replace(/\\exists/g, '∃').replace(/\\in/g, '∈')
    .replace(/\\subset/g, '⊂').replace(/\\cup/g, '∪').replace(/\\cap/g, '∩')
    .replace(/\\not/g, '¬').replace(/\\neg/g, '¬')
    // Remove remaining \commands (\text{}, \mathbf{}, etc.)
    .replace(/\\[a-zA-Z]+\{([^}]*)\}/g, '$1')
    .replace(/\\[a-zA-Z]+/g, '')
    // Remove orphan braces
    .replace(/\{|\}/g, '')
    // Clean up extra spaces
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

/* ──────────────────── Inline-rich text renderer ──────────────────────────── */

function InlineText({ text }: { text: string }) {
  // Handle bold (**text**) and italic (*text*)
  const parts = text.split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g);
  return (
    <>
      {parts.map((p, i) => {
        if (p.startsWith('**') && p.endsWith('**'))
          return <strong key={i} className="font-bold text-neutral-900">{p.slice(2, -2)}</strong>;
        if (p.startsWith('*') && p.endsWith('*'))
          return <em key={i} className="italic text-neutral-700">{p.slice(1, -1)}</em>;
        return <span key={i}>{p}</span>;
      })}
    </>
  );
}

/* ──────────────────── GPT-style section card ─────────────────────────────── */

interface SectionDef {
  label: string;
  icon: React.ReactNode;
  bg: string;
  border: string;
  iconBg: string;
  textColor: string;
}

const SECTION_DEFS: Record<string, SectionDef> = {
  'what':    { label: 'What is it?',        icon: <HelpCircle   className="w-4 h-4" />, bg: 'bg-blue-50',    border: 'border-blue-200',   iconBg: 'bg-blue-500',    textColor: 'text-blue-800'   },
  'why':     { label: 'Why does it exist?', icon: <Lightbulb    className="w-4 h-4" />, bg: 'bg-amber-50',   border: 'border-amber-200',  iconBg: 'bg-amber-500',   textColor: 'text-amber-800'  },
  'key':     { label: 'Key Concepts',       icon: <Target       className="w-4 h-4" />, bg: 'bg-purple-50',  border: 'border-purple-200', iconBg: 'bg-purple-500',  textColor: 'text-purple-800' },
  'how':     { label: 'How it Works',       icon: <Cpu          className="w-4 h-4" />, bg: 'bg-emerald-50', border: 'border-emerald-200',iconBg: 'bg-emerald-500', textColor: 'text-emerald-800'},
  'example': { label: 'Real-world Example', icon: <Globe        className="w-4 h-4" />, bg: 'bg-sky-50',     border: 'border-sky-200',    iconBg: 'bg-sky-500',     textColor: 'text-sky-800'    },
  'formula': { label: 'Formula / Rule',     icon: <FlaskConical className="w-4 h-4" />, bg: 'bg-rose-50',    border: 'border-rose-200',   iconBg: 'bg-rose-500',    textColor: 'text-rose-800'   },
  'exam':    { label: 'Exam Tip',           icon: <ClipboardList className="w-4 h-4" />,bg: 'bg-indigo-50',  border: 'border-indigo-200', iconBg: 'bg-indigo-500',  textColor: 'text-indigo-800' },
};

function detectSectionKey(line: string): string | null {
  const l = line.toLowerCase();
  if (l.includes('what is') || l.includes('definition') || l.includes('kya hai')) return 'what';
  if (l.includes('why') || l.includes('kyun') || l.includes('exist') || l.includes('problem')) return 'why';
  if (l.includes('key concept') || l.includes('important') || l.includes('concepts')) return 'key';
  if (l.includes('how it') || l.includes('kaise') || l.includes('step') || l.includes('works')) return 'how';
  if (l.includes('example') || l.includes('real') || l.includes('udaharan') || l.includes('misal')) return 'example';
  if (l.includes('formula') || l.includes('equation') || l.includes('rule') || l.includes('law')) return 'formula';
  if (l.includes('exam') || l.includes('tip') || l.includes('remember') || l.includes('yaad')) return 'exam';
  return null;
}

/* Parses the AI text into structured sections */
interface ParsedSection { key: string | null; heading: string; lines: string[]; }

function parseExplanation(text: string): ParsedSection[] {
  const raw = text.split('\n');
  const sections: ParsedSection[] = [];
  let current: ParsedSection = { key: null, heading: '', lines: [] };

  for (const rawLine of raw) {
    const line = rawLine.trim();
    if (!line) { if (current.lines.length) current.lines.push(''); continue; }

    // Detect numbered section header like "1. What is it?" or "**1. Heading**"
    const isHeader =
      /^\d+\.\s+\*\*/.test(line) ||     // 1. **Heading**
      /^\d+\.\s+[A-Z]/.test(line) ||     // 1. Heading (capital start)
      (line.startsWith('#'))  ||
      (/^\*\*[^*]+\*\*:?$/.test(line)); // **Heading** standalone

    if (isHeader) {
      if (current.heading || current.lines.length) sections.push(current);
      const cleanHeading = line
        .replace(/^\d+\.\s*/, '')
        .replace(/^#+\s*/, '')
        .replace(/\*\*/g, '')
        .replace(/:$/, '')
        .trim();
      const key = detectSectionKey(cleanHeading);
      current = { key, heading: cleanHeading, lines: [] };
    } else {
      current.lines.push(line);
    }
  }
  if (current.heading || current.lines.length) sections.push(current);
  return sections.filter(s => s.heading || s.lines.some(l => l.trim()));
}

/* Renders a single line with bullet/numbered/math/plain logic */
function RenderLine({ line, idx }: { key?: React.Key; line: string; idx: number }) {
  if (!line.trim()) return <div key={idx} className="h-2" />;

  // Block math: $$...$$
  if (line.startsWith('$$') && line.endsWith('$$')) {
    const math = line.slice(2, -2).trim();
    return (
      <div key={idx} className="my-2 px-4 py-3 rounded-xl bg-neutral-900 text-emerald-300 font-mono text-sm overflow-x-auto">
        {math}
      </div>
    );
  }

  // Inline math segments ($...$) — display in styled span
  const cleanLine = line.replace(/\$([^$]+)\$/g, (_m: string, inner: string) => `[${inner}]`);

  // Bullet
  if (line.match(/^[\-\*•] /)) {
    const content = cleanLine.replace(/^[\-\*•] /, '');
    return (
      <div key={idx} className="flex items-start gap-2.5 py-0.5">
        <span className="mt-1.5 w-2 h-2 rounded-full bg-current shrink-0 opacity-40" />
        <span className="text-sm leading-relaxed flex-1"><InlineText text={content} /></span>
      </div>
    );
  }

  // Numbered list
  const numMatch = line.match(/^(\d+)[.)\s]\s+(.*)/);
  if (numMatch) {
    return (
      <div key={idx} className="flex items-start gap-3 py-1">
        <span className="min-w-[22px] h-[22px] rounded-full bg-current/10 text-xs font-black flex items-center justify-center shrink-0 mt-0.5">
          {numMatch[1]}
        </span>
        <span className="text-sm leading-relaxed flex-1"><InlineText text={numMatch[2]} /></span>
      </div>
    );
  }

  // Plain paragraph
  return (
    <p key={idx} className="text-sm leading-relaxed py-0.5">
      <InlineText text={cleanLine} />
    </p>
  );
}

/* Full explanation renderer — GPT card-per-section style */
function ExplanationRenderer({ text }: { text: string }) {
  if (!text) return null;
  const sections = parseExplanation(text);

  // If no structured sections detected, fallback to flat render
  if (sections.length <= 1 && !sections[0]?.heading) {
    const allLines = text.split('\n');
    return (
      <div className="space-y-1 text-neutral-800">
        {allLines.map((line, i) => <RenderLine key={i} line={line} idx={i} />)}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {sections.map((section, si) => {
        const def = section.key ? SECTION_DEFS[section.key] : null;
        const nonEmptyLines = section.lines.filter(l => l.trim());

        if (!def) {
          // Unknown section — simple block
          return (
            <div key={si} className="space-y-1">
              {section.heading && (
                <p className="text-sm font-black text-neutral-800 mt-2 mb-1">{section.heading}</p>
              )}
              <div className="space-y-0.5 text-neutral-700">
                {section.lines.map((line, li) => <RenderLine key={`s-${li}`} line={line} idx={li} />)}
              </div>
            </div>
          );
        }

        return (
          <div key={si} className={cn('rounded-2xl border p-4', def.bg, def.border)}>
            {/* Section header */}
            <div className="flex items-center gap-2.5 mb-3">
              <div className={cn('w-7 h-7 rounded-xl flex items-center justify-center text-white shrink-0', def.iconBg)}>
                {def.icon}
              </div>
              <h4 className={cn('text-sm font-black', def.textColor)}>
                {section.heading || def.label}
              </h4>
            </div>
            {/* Section content */}
            <div className={cn('space-y-0.5', def.textColor, 'opacity-90')}>
              {section.lines.map((line, li) => <RenderLine key={`d-${li}`} line={line} idx={li} />)}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ──────────────────── AI response renderer (chat) ───────────────────────── */

function ChatBubbleText({ text }: { text: string }) {
  return (
    <div className="space-y-1 text-sm leading-relaxed">
      {text.split('\n').map((line, i) => {
        if (!line.trim()) return <div key={i} className="h-1" />;
        if (line.match(/^[\-\*•] /)) {
          return (
            <div key={i} className="flex items-start gap-2">
              <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-neutral-500 shrink-0" />
              <span><InlineText text={line.slice(2)} /></span>
            </div>
          );
        }
        if (line.match(/^\d+[.)\s]/)) {
          const m = line.match(/^(\d+)[.)\s]\s*(.*)/);
          return (
            <div key={i} className="flex gap-2">
              <span className="font-bold text-neutral-500 shrink-0">{m?.[1]}.</span>
              <span><InlineText text={m?.[2] || ''} /></span>
            </div>
          );
        }
        return <p key={i}><InlineText text={line} /></p>;
      })}
    </div>
  );
}

/* ──────────────────── Main Component ─────────────────────────────────────── */

interface Props {
  profile: { uid: string; name: string } | null;
  language: LanguageMode;
  onApiQuotaExceeded?: () => void;
}

export default function SyllabusStudyMode({ profile, language, onApiQuotaExceeded }: Props) {
  const isH = language === 'hinglish';
  const uid = profile?.uid || '';

  const [session,        setSession]        = useState<SyllabusSession | null>(null);
  const [loadingSession, setLoadingSession] = useState(true);
  const [subjectInput,   setSubjectInput]   = useState('');
  const [syllabusText,   setSyllabusText]   = useState('');
  const [uploading,      setUploading]      = useState(false);
  const [uploadError,    setUploadError]    = useState('');
  const [attachment,     setAttachment]     = useState<MediaAttachment | null>(null);
  const fileInputRef  = useRef<HTMLInputElement>(null);

  const [loadingExpl, setLoadingExpl] = useState(false);
  const [explError,   setExplError]   = useState('');
  const { displayed, streaming, startStream, setInstant } = useStreamText();

  const [showChat,    setShowChat]    = useState(false);
  const [chatInput,   setChatInput]   = useState('');
  const [chatSending, setChatSending] = useState(false);
  const [chatImage,   setChatImage]   = useState<{ preview: string; base64: string; mime: string } | null>(null);
  const chatImageRef  = useRef<HTMLInputElement>(null);
  const chatBottom    = useRef<HTMLDivElement>(null);
  const persistTimer  = useRef<ReturnType<typeof setTimeout> | null>(null);

  /* Load from Firestore on mount */
  useEffect(() => {
    if (!uid) { setLoadingSession(false); return; }
    getDoc(sessionDocRef(uid)).then(snap => {
      if (snap.exists()) {
        const data = snap.data() as SyllabusSession;
        if (data.units?.length) {
          setSession(data);
          const cached = data.units[data.currentUnit]?.topics[data.currentTopic]?.explanation;
          if (cached) setInstant(cleanLatex(cached));
        }
      }
    }).catch(() => {}).finally(() => setLoadingSession(false));
  }, [uid]);

  /* Debounced Firestore persist */
  const persist = useCallback((s: SyllabusSession) => {
    if (!uid) return;
    if (persistTimer.current) clearTimeout(persistTimer.current);
    persistTimer.current = setTimeout(() => {
      setDoc(sessionDocRef(uid), { ...s, updatedAt: serverTimestamp() }).catch(() => {});
    }, 900);
  }, [uid]);

  useEffect(() => {
    if (showChat) chatBottom.current?.scrollIntoView({ behavior: 'smooth' });
  }, [showChat, session?.chatHistory]);

  const topicKey = (u: number, t: number) => `u${u}_t${t}`;
  const curTopic = session ? session.units[session.currentUnit]?.topics[session.currentTopic] : null;
  const curChat  = session ? (session.chatHistory[topicKey(session.currentUnit, session.currentTopic)] || []) : [];
  const totalTopics = session ? session.units.reduce((s, u) => s + u.topics.length, 0) : 0;
  const doneTopics  = session ? session.units.reduce((s, u) => s + u.topics.filter(t => t.done).length, 0) : 0;

  /* File select for syllabus upload */
  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; if (!file) return;
    setUploadError('');
    try { setAttachment(await fileToMediaAttachment(file)); }
    catch { setUploadError('File read failed.'); }
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  /* Chat image select */
  const handleChatImageSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      const base64 = dataUrl.split(',')[1] || '';
      setChatImage({ preview: dataUrl, base64, mime: file.type || 'image/jpeg' });
    };
    reader.readAsDataURL(file);
    if (chatImageRef.current) chatImageRef.current.value = '';
  };

  /* Extract syllabus structure */
  const handleExtract = async () => {
    if (!subjectInput.trim() && !syllabusText.trim() && !attachment) {
      setUploadError('Add subject name + paste syllabus text or upload a file.'); return;
    }
    setUploading(true); setUploadError('');
    const sys = `You are a syllabus parser for IKGPTU B.Tech engineering. Extract units and topics. Return ONLY valid JSON:
{"subjectName":"Subject","units":[{"name":"Unit 1: ...","topics":["Topic A","Topic B"]}]}
Rules: topic names SHORT (5-8 words), 3-8 topics per unit. No text outside JSON.`;
    const prompt = `Subject: ${subjectInput || 'Engineering'}\n${syllabusText ? 'Syllabus:\n' + syllabusText : ''}${attachment ? '\n[File: ' + attachment.name + ']' : ''}\nExtract structure.`;
    try {
      const raw = await callGemini(prompt, uid, sys, 'gemini-2.5-flash', attachment ? [attachment] : undefined);
      const parsed = extractJsonFromText(raw);
      if (!parsed?.units?.length) throw new Error('No units found');
      const units: SyllabusUnit[] = parsed.units.map((u: any) => ({
        name: u.name || 'Unit',
        topics: (u.topics || []).map((t: string) => ({ name: t, done: false })),
      }));
      const ns: SyllabusSession = {
        subjectName: parsed.subjectName || subjectInput || 'Subject',
        units, currentUnit: 0, currentTopic: 0, chatHistory: {},
        createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      };
      setSession(ns); persist(ns); setInstant('');
      loadExpl(ns, 0, 0);
    } catch (err: any) {
      setUploadError(err instanceof GeminiQuotaError ? 'API quota exceeded. Add free Gemini key.' : `Extraction failed: ${err?.message || 'Unknown'}. Try pasting text.`);
    } finally { setUploading(false); }
  };

  /* Load topic explanation */
  const loadExpl = async (sess: SyllabusSession, ui: number, ti: number) => {
    const topic = sess.units[ui]?.topics[ti]; if (!topic) return;
    if (topic.explanation) { setInstant(cleanLatex(topic.explanation)); return; }
    setLoadingExpl(true); setExplError(''); setInstant('');

    // IMPORTANT: Tell AI to NEVER use $ signs or LaTeX commands
    const sys = `You are an expert university professor teaching a B.Tech student.

CRITICAL FORMATTING RULES — YOU MUST FOLLOW THESE OR THE ANSWER IS UNUSABLE:
❌ NEVER use $ signs, $$, \\frac, \\times, \\ldots, \\sum or ANY LaTeX command.
❌ NEVER write math like: $a_n$, $\\frac{1}{2}$, $$S = \\sum$$
✅ Write math like a teacher writes on a whiteboard in plain English:
   - Fractions: write as "(a)/(b)" or "a divided by b"
   - Powers: write as "x^2" or "x squared"
   - Subscripts: write as "a_n" or "a(n)" or "the nth term"
   - Summation: write as "Sum of..." not Sigma notation
   - Roots: write as "sqrt(x)" or "root of x"

STRUCTURE: Write exactly 7 sections with these numbered headings:
1. **What is it?** — 2-3 sentence core definition.
2. **Why does it exist?** — The problem it solves.
3. **Key Concepts** — 3-4 bullet points (use - bullets).
4. **How it Works** — Step-by-step numbered (3-4 steps).
5. **Real-world Example** — A concrete, relatable example.
6. **Formula / Rule** — Written in PLAIN TEXT only. No symbols except +, -, *, /, ^.
7. **Exam Tip** — The single most important thing to remember.

ADDITIONAL RULES:
- Use **bold** for key terms.
- Leave a blank line between each section.
- Keep each section SHORT (2-4 sentences or bullets).
- Total: 350-500 words.
${isH ? '- LANGUAGE: Write in HINGLISH (conversational Hindi-English mix in Roman script). Technical terms stay in English.' : '- LANGUAGE: Write in clear simple English. No complex academic jargon.'}`;

    const prompt = `Subject: ${sess.subjectName}\nUnit: ${sess.units[ui].name}\nTopic: ${topic.name}\n\nExplain this topic following all formatting rules exactly.`;
    try {
      const raw = await callGemini(prompt, uid, sys, 'gemini-2.5-flash');
      // Clean any LaTeX the AI still generated despite instructions
      const explanation = cleanLatex(raw);
      const updated: SyllabusSession = {
        ...sess,
        units: sess.units.map((u, ux) => ux !== ui ? u : {
          ...u, topics: u.topics.map((t, tx) => tx !== ti ? t : { ...t, explanation }),
        }),
      };
      setSession(updated); persist(updated); startStream(explanation);
    } catch (err: any) {
      setExplError(err instanceof GeminiQuotaError ? 'API quota exceeded.' : `Failed: ${err?.message || ''}`);
    } finally { setLoadingExpl(false); }
  };

  const navTo = (ui: number, ti: number) => {
    if (!session) return;
    const updated = { ...session, currentUnit: ui, currentTopic: ti };
    setSession(updated); persist(updated); setShowChat(false); setChatInput(''); setChatImage(null);
    const cached = updated.units[ui]?.topics[ti]?.explanation;
    if (cached) setInstant(cleanLatex(cached)); else loadExpl(updated, ui, ti);
  };

  const handleNext = () => {
    if (!session) return;
    const { units, currentUnit: cu, currentTopic: ct } = session;
    const marked: SyllabusSession = {
      ...session,
      units: units.map((u, ui) => ui !== cu ? u : {
        ...u, topics: u.topics.map((t, ti) => ti !== ct ? t : { ...t, done: true }),
      }),
    };
    let nu = cu; let nt = ct + 1;
    if (nt >= units[cu].topics.length) { nu = cu + 1; nt = 0; }
    if (nu < units.length) {
      marked.currentUnit = nu; marked.currentTopic = nt;
      setSession(marked); persist(marked); setShowChat(false); setChatInput(''); setChatImage(null);
      const cached = marked.units[nu]?.topics[nt]?.explanation;
      if (cached) setInstant(cleanLatex(cached)); else loadExpl(marked, nu, nt);
    } else { setSession(marked); persist(marked); }
  };

  const handlePrev = () => {
    if (!session) return;
    const { units, currentUnit: cu, currentTopic: ct } = session;
    let pu = cu; let pt = ct - 1;
    if (pt < 0) { pu = cu - 1; if (pu < 0) return; pt = units[pu].topics.length - 1; }
    navTo(pu, pt);
  };

  const handleSendChat = async () => {
    if (!session || !chatInput.trim() || chatSending) return;
    const key = topicKey(session.currentUnit, session.currentTopic);
    const userMsg: ChatMsg = {
      role: 'user',
      text: chatInput.trim(),
      ...(chatImage ? { imagePreview: chatImage.preview, imageBase64: chatImage.base64, imageMime: chatImage.mime } : {}),
    };
    setChatInput(''); const imgCopy = chatImage; setChatImage(null); setChatSending(true);
    const prev = session.chatHistory[key] || [];
    const withUser: SyllabusSession = { ...session, chatHistory: { ...session.chatHistory, [key]: [...prev, userMsg] } };
    setSession(withUser);

    const sys = `You are a helpful university tutor. Subject: ${session.subjectName}. Unit: ${session.units[session.currentUnit]?.name}. Topic: ${curTopic?.name}.${curTopic?.explanation ? '\nContext: ' + curTopic.explanation.slice(0, 400) : ''}
FORMATTING: Plain readable text ONLY. ❌ NO $ signs, NO \\frac, NO \\times, NO LaTeX at all. Write math in plain English: x^2, sqrt(x), a/b. Use - bullets for lists. Use **bold** for key terms.
${isH ? 'LANGUAGE: Respond in HINGLISH (Hindi-English mix in Roman script).' : 'LANGUAGE: Respond in clear simple English.'}
Keep answer SHORT and CLEAR (100-220 words). Be direct and helpful.`;
    const histCtx = prev.slice(-6).map(m => `${m.role === 'user' ? 'Student' : 'Tutor'}: ${m.text}`).join('\n');
    const userPrompt = `${histCtx ? histCtx + '\n' : ''}Student: ${userMsg.text}`;

    try {
      const attachments: MediaAttachment[] = [];
      if (imgCopy) {
        attachments.push({ name: 'student_solution.jpg', mimeType: imgCopy.mime, base64Data: imgCopy.base64, fileType: 'image' });
      }
      const reply = cleanLatex(await callGemini(userPrompt, uid, sys, 'gemini-2.5-flash', attachments.length ? attachments : undefined));
      const aiMsg: ChatMsg = { role: 'ai', text: reply.trim() };
      const final: SyllabusSession = { ...withUser, chatHistory: { ...withUser.chatHistory, [key]: [...(withUser.chatHistory[key] || []), aiMsg] } };
      setSession(final); persist(final);
    } catch {
      const errMsg: ChatMsg = { role: 'ai', text: 'Could not get response. Please try again.' };
      setSession({ ...withUser, chatHistory: { ...withUser.chatHistory, [key]: [...(withUser.chatHistory[key] || []), errMsg] } });
    } finally { setChatSending(false); }
  };

  const handleReset = () => {
    if (!confirm('Remove current syllabus and start fresh?')) return;
    setSession(null); setInstant(''); setSyllabusText(''); setSubjectInput(''); setAttachment(null);
    if (uid) setDoc(sessionDocRef(uid), {}).catch(() => {});
  };

  const allDone = session ? doneTopics >= totalTopics && totalTopics > 0 : false;

  if (loadingSession) return (
    <div className="flex items-center justify-center py-24">
      <Loader2 className="w-6 h-6 animate-spin text-purple-500" />
    </div>
  );

  /* ── UPLOAD SCREEN ─────────────────────────────────────────────────────── */
  if (!session || !session.units?.length) return (
    <div className="max-w-2xl mx-auto px-3 pt-6 pb-16 space-y-5">
      <div className="text-center space-y-2">
        <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-purple-600 to-indigo-600 mx-auto flex items-center justify-center shadow-lg shadow-purple-500/20">
          <BookOpen className="w-7 h-7 text-white" />
        </div>
        <h2 className="text-xl font-black text-neutral-900">Syllabus Study Mode</h2>
        <p className="text-xs text-neutral-500 max-w-sm mx-auto">
          {isH ? 'Apna syllabus upload karo — AI ek-ek topic samjhayega, Next button se aage jao.' : 'Upload your syllabus — AI explains one topic at a time. Navigate with Next.'}
        </p>
      </div>
      <Card className="border border-purple-100 rounded-2xl shadow-sm">
        <CardContent className="p-5 space-y-4">
          <div>
            <label className="text-xs font-bold text-neutral-600 block mb-1.5">Subject Name *</label>
            <input type="text" value={subjectInput} onChange={e => setSubjectInput(e.target.value)}
              placeholder="e.g. Data Structures & Algorithms"
              className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 bg-neutral-50 text-sm font-semibold focus:outline-none focus:border-purple-500 focus:ring-2 focus:ring-purple-500/10" />
          </div>
          <div onClick={() => fileInputRef.current?.click()}
            className={cn('border-2 border-dashed rounded-2xl p-6 text-center cursor-pointer transition-all',
              attachment ? 'border-purple-400 bg-purple-50/50' : 'border-neutral-200 hover:border-purple-300 hover:bg-purple-50/30')}>
            {attachment ? (
              <div className="flex items-center justify-center gap-2">
                {attachment.fileType === 'pdf' ? <FileText className="w-6 h-6 text-purple-600" /> : <ImageIcon className="w-6 h-6 text-purple-600" />}
                <div className="text-left">
                  <p className="text-sm font-bold text-purple-900">{attachment.name}</p>
                  <p className="text-xs text-purple-600">{((attachment.fileSize || 0) / 1024).toFixed(1)} KB</p>
                </div>
                <button onClick={e => { e.stopPropagation(); setAttachment(null); }} className="ml-auto p-1 rounded-lg hover:bg-purple-100">
                  <X className="w-4 h-4 text-purple-500" />
                </button>
              </div>
            ) : (
              <>
                <Upload className="w-8 h-8 text-neutral-300 mx-auto mb-2" />
                <p className="text-sm font-bold text-neutral-600">Upload Syllabus PDF or Image</p>
                <p className="text-xs text-neutral-400 mt-0.5">Click to browse</p>
              </>
            )}
            <input ref={fileInputRef} type="file" accept=".pdf,image/*" className="hidden" onChange={handleFileSelect} />
          </div>
          <div>
            <label className="text-xs font-bold text-neutral-600 block mb-1.5">Or Paste Syllabus Text</label>
            <textarea value={syllabusText} onChange={e => setSyllabusText(e.target.value)} rows={5}
              placeholder="Unit 1: Arrays, Linked Lists, Stacks, Queues\nUnit 2: Trees, Binary Search Trees\nUnit 3: Graphs, Shortest Paths..."
              className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 bg-neutral-50 text-xs font-semibold focus:outline-none focus:border-purple-500 focus:ring-2 focus:ring-purple-500/10 resize-none" />
          </div>
          {uploadError && (
            <div className="flex items-start gap-2 p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" /><span>{uploadError}</span>
            </div>
          )}
          <Button onClick={handleExtract} disabled={uploading || (!subjectInput.trim() && !syllabusText.trim() && !attachment)}
            className="w-full rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-700 hover:to-indigo-700 text-white font-bold shadow-md shadow-purple-500/20 h-11">
            {uploading ? <><Loader2 className="w-4 h-4 animate-spin mr-2" /> Extracting Units...</> : <><Sparkles className="w-4 h-4 mr-2" /> Extract &amp; Start Studying</>}
          </Button>
        </CardContent>
      </Card>
    </div>
  );

  /* ── STUDY SCREEN ──────────────────────────────────────────────────────── */
  const { units, currentUnit: cu, currentTopic: ct } = session;
  const unit = units[cu];
  const isLast  = cu === units.length - 1 && ct === units[cu].topics.length - 1;
  const isFirst = cu === 0 && ct === 0;
  let flatIdx = 0;
  for (let i = 0; i < cu; i++) flatIdx += units[i].topics.length;
  flatIdx += ct;
  const pct = totalTopics > 0 ? Math.round((doneTopics / totalTopics) * 100) : 0;

  return (
    <div className="max-w-3xl mx-auto px-2 sm:px-4 pt-4 pb-20 space-y-4">

      {/* Top Bar */}
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="text-xs font-mono font-bold text-purple-500 uppercase tracking-widest">{isH ? 'Padhna Jari Hai' : 'Study in Progress'}</p>
          <h2 className="text-base sm:text-lg font-black text-neutral-900 tracking-tight">{session.subjectName}</h2>
        </div>
        <div className="flex items-center gap-3">
          <div className="text-right">
            <p className="text-xs font-bold text-neutral-700">{doneTopics}/{totalTopics} done</p>
            <div className="w-28 h-2 bg-neutral-200 rounded-full overflow-hidden mt-0.5">
              <div className="h-full bg-gradient-to-r from-purple-500 to-indigo-500 rounded-full transition-all duration-700" style={{ width: `${pct}%` }} />
            </div>
          </div>
          <button onClick={handleReset} className="p-2 rounded-xl text-neutral-400 hover:text-red-500 hover:bg-red-50 transition-colors"><Trash2 className="w-4 h-4" /></button>
        </div>
      </div>

      {/* Unit Tabs */}
      <div className="flex gap-1.5 overflow-x-auto scrollbar-hide pb-0.5">
        {units.map((u, ui) => {
          const done = u.topics.filter(t => t.done).length;
          return (
            <button key={ui} onClick={() => navTo(ui, 0)}
              className={cn('flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 transition-all border',
                ui === cu ? 'bg-purple-600 text-white border-purple-600 shadow-sm' : 'bg-white text-neutral-600 border-neutral-200 hover:border-purple-300')}>
              <span>Unit {ui + 1}</span>
              {done > 0 && (
                <span className={cn('text-xs px-1.5 py-0.5 rounded-full font-mono', ui === cu ? 'bg-white/25 text-white' : 'bg-purple-100 text-purple-700')}>
                  {done}/{u.topics.length}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Topic Pills */}
      <div className="flex gap-1.5 overflow-x-auto scrollbar-hide pb-0.5">
        {unit?.topics.map((t, ti) => (
          <button key={ti} onClick={() => navTo(cu, ti)}
            className={cn('flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 transition-all border max-w-[160px]',
              ti === ct ? 'bg-indigo-100 text-indigo-700 border-indigo-300 shadow-sm'
                : t.done ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : 'bg-white text-neutral-500 border-neutral-200 hover:border-purple-200')}>
            {t.done && ti !== ct && <CheckCircle2 className="w-3 h-3 text-emerald-500 shrink-0" />}
            <span className="truncate">{t.name}</span>
          </button>
        ))}
      </div>

      {/* ── Main Content Card ────────────────────────────────────────────── */}
      <Card className="border border-neutral-200 rounded-2xl shadow-xl shadow-purple-500/5 overflow-hidden">
        {/* Card header */}
        <div className="px-5 py-4 bg-gradient-to-r from-purple-950 via-indigo-950 to-slate-900 text-white flex items-center justify-between">
          <div>
            <p className="text-xs font-mono text-purple-300 uppercase tracking-widest mb-0.5">{unit?.name}</p>
            <h3 className="text-sm sm:text-base font-black text-white leading-snug">{curTopic?.name || 'Loading...'}</h3>
          </div>
          <div className="flex flex-col items-end gap-1">
            <span className="text-xs font-mono text-purple-300">{flatIdx + 1} / {totalTopics}</span>
            {curTopic?.done && (
              <span className="flex items-center gap-1 text-xs text-emerald-400 font-bold">
                <CheckCircle2 className="w-3 h-3" /> Done
              </span>
            )}
          </div>
        </div>

        <CardContent className="p-5 sm:p-6 bg-white">
          {loadingExpl ? (
            <div className="flex flex-col items-center justify-center py-16 gap-4">
              <div className="relative">
                <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-purple-100 to-indigo-100 flex items-center justify-center">
                  <Sparkles className="w-7 h-7 text-purple-600 animate-pulse" />
                </div>
                <div className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full bg-purple-600 flex items-center justify-center">
                  <Loader2 className="w-3 h-3 text-white animate-spin" />
                </div>
              </div>
              <div className="text-center">
                <p className="text-sm font-bold text-neutral-700 mb-1">{isH ? 'Samjha raha hoon...' : 'Preparing explanation...'}</p>
                <p className="text-xs text-neutral-400">{curTopic?.name}</p>
              </div>
            </div>
          ) : explError ? (
            <div className="flex flex-col items-center justify-center py-12 gap-3">
              <AlertTriangle className="w-10 h-10 text-amber-400" />
              <p className="text-sm text-neutral-600 text-center max-w-xs">{explError}</p>
              <Button variant="outline" size="sm" className="rounded-xl"
                onClick={() => session && loadExpl(session, cu, ct)}>
                <RefreshCw className="w-3.5 h-3.5 mr-1.5" /> Retry
              </Button>
            </div>
          ) : allDone ? (
            <div className="flex flex-col items-center justify-center py-16 gap-4 text-center">
              <div className="w-20 h-20 rounded-3xl bg-gradient-to-br from-emerald-100 to-teal-100 flex items-center justify-center">
                <CheckCircle2 className="w-10 h-10 text-emerald-600" />
              </div>
              <div>
                <h3 className="text-xl font-black text-neutral-900 mb-1">{isH ? 'Poora syllabus padh liya!' : 'Syllabus Complete!'}</h3>
                <p className="text-sm text-neutral-500">{isH ? `${session.subjectName} ke sabhi ${totalTopics} topics cover ho gaye.` : `All ${totalTopics} topics of ${session.subjectName} covered.`}</p>
              </div>
            </div>
          ) : (
            <div className="min-h-[200px]">
              {/* GPT-style card rendering */}
              <ExplanationRenderer text={displayed || (curTopic?.explanation || '')} />
              {streaming && (
                <div className="flex items-center gap-2 mt-4 pt-3 border-t border-neutral-100">
                  <div className="flex gap-0.5">
                    {[0,1,2].map(i => (
                      <div key={i} className="w-2 h-2 rounded-full bg-purple-400 animate-bounce" style={{ animationDelay: `${i*0.18}s` }} />
                    ))}
                  </div>
                  <span className="text-xs text-purple-500 font-semibold">{isH ? 'Samjha raha hoon...' : 'Generating...'}</span>
                </div>
              )}
            </div>
          )}
        </CardContent>

        {/* Navigation Footer */}
        {!loadingExpl && !explError && !allDone && (
          <div className="px-5 pb-5 pt-3 flex items-center justify-between gap-2 border-t border-neutral-100 bg-neutral-50/50">
            <Button variant="outline" size="sm" onClick={handlePrev} disabled={isFirst || streaming}
              className="rounded-xl font-bold text-xs h-9 px-4">
              <ChevronLeft className="w-3.5 h-3.5 mr-1" />{isH ? 'Pichla' : 'Previous'}
            </Button>

            <button onClick={() => setShowChat(c => !c)}
              className={cn('flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-all border h-9',
                showChat ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm' : 'bg-white text-neutral-700 border-neutral-200 hover:bg-indigo-50 hover:border-indigo-200 hover:text-indigo-700')}>
              <MessageSquare className="w-3.5 h-3.5" />
              {isH ? 'Doubt Poochho' : 'Ask Doubt'}
              {curChat.length > 0 && (
                <span className={cn('w-5 h-5 rounded-full text-xs font-black flex items-center justify-center', showChat ? 'bg-white/20 text-white' : 'bg-indigo-600 text-white')}>
                  {curChat.filter(m => m.role === 'user').length}
                </span>
              )}
            </button>

            <Button size="sm" onClick={handleNext} disabled={streaming}
              className="rounded-xl font-bold text-xs h-9 px-4 bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-700 hover:to-indigo-700 text-white shadow-sm">
              {isLast ? (isH ? 'Complete!' : 'Finish') : (isH ? 'Agla Topic' : 'Next Topic')}
              {!isLast && <ChevronRight className="w-3.5 h-3.5 ml-1" />}
            </Button>
          </div>
        )}
      </Card>

      {/* ── Doubt Chat with Image Upload ─────────────────────────────────── */}
      {showChat && !allDone && (
        <Card className="border border-indigo-200 rounded-2xl overflow-hidden shadow-md">
          {/* Chat header */}
          <div className="px-4 py-3 bg-gradient-to-r from-indigo-600 to-purple-600 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-white" />
              <div>
                <p className="text-xs font-black text-white">Doubt Chat</p>
                <p className="text-xs text-indigo-200 truncate max-w-[180px]">{curTopic?.name}</p>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-xs text-indigo-200">{isH ? 'Photo bhi bhej sakte ho' : 'Photos supported'}</span>
              <button onClick={() => setShowChat(false)} className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 transition-colors">
                <X className="w-3.5 h-3.5 text-white" />
              </button>
            </div>
          </div>

          {/* Messages */}
          <div className="bg-neutral-50 p-3 space-y-3 max-h-72 overflow-y-auto">
            {curChat.length === 0 && (
              <div className="text-center py-6">
                <MessageSquare className="w-8 h-8 text-neutral-200 mx-auto mb-2" />
                <p className="text-xs text-neutral-400">
                  {isH ? 'Koi bhi doubt poochho... ya apna handwritten solution ki photo bhejo' : 'Ask any doubt... or upload a photo of your handwritten solution'}
                </p>
              </div>
            )}
            {curChat.map((msg, i) => (
              <div key={i} className={cn('flex flex-col', msg.role === 'user' ? 'items-end' : 'items-start')}>
                {/* Image preview if present */}
                {msg.imagePreview && (
                  <div className={cn('mb-1', msg.role === 'user' ? 'ml-8' : 'mr-8')}>
                    <img src={msg.imagePreview} alt="Attached" className="max-w-[200px] max-h-[150px] rounded-xl object-cover border border-neutral-200 shadow-sm" />
                  </div>
                )}
                {msg.text && (
                  <div className={cn(
                    'max-w-[88%] px-4 py-3 rounded-2xl shadow-sm',
                    msg.role === 'user'
                      ? 'bg-gradient-to-br from-purple-600 to-indigo-600 text-white rounded-tr-sm'
                      : 'bg-white border border-neutral-200 text-neutral-800 rounded-tl-sm'
                  )}>
                    {msg.role === 'ai'
                      ? <ChatBubbleText text={msg.text} />
                      : <p className="text-sm leading-relaxed">{msg.text}</p>}
                  </div>
                )}
              </div>
            ))}
            {chatSending && (
              <div className="flex items-start gap-2">
                <div className="px-4 py-3 rounded-2xl rounded-tl-sm bg-white border border-neutral-200 shadow-sm">
                  <div className="flex gap-1">{[0,1,2].map(i => <div key={i} className="w-2 h-2 rounded-full bg-indigo-400 animate-bounce" style={{ animationDelay: `${i*0.18}s` }} />)}</div>
                </div>
              </div>
            )}
            <div ref={chatBottom} />
          </div>

          {/* Image preview above input */}
          {chatImage && (
            <div className="px-3 pt-2 flex items-start gap-2 bg-neutral-50 border-t border-neutral-100">
              <div className="relative">
                <img src={chatImage.preview} alt="To send" className="w-16 h-16 rounded-xl object-cover border border-neutral-200" />
                <button onClick={() => setChatImage(null)} className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-red-500 text-white flex items-center justify-center shadow">
                  <X className="w-3 h-3" />
                </button>
              </div>
              <p className="text-xs text-neutral-500 mt-1">{isH ? 'Photo taiyar hai bhejne ke liye' : 'Image ready to send'}</p>
            </div>
          )}

          {/* Input bar */}
          <div className="px-3 pb-3 pt-2 bg-white border-t border-neutral-100 flex items-end gap-2">
            {/* Image attach button */}
            <button
              onClick={() => chatImageRef.current?.click()}
              className="p-2.5 rounded-xl bg-neutral-100 text-neutral-500 hover:bg-indigo-50 hover:text-indigo-600 transition-colors shrink-0"
              title={isH ? 'Photo attach karo' : 'Attach image'}
            >
              <Camera className="w-4 h-4" />
            </button>
            <input ref={chatImageRef} type="file" accept="image/*" className="hidden" onChange={handleChatImageSelect} />

            <input
              type="text" value={chatInput} onChange={e => setChatInput(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && !e.shiftKey && handleSendChat()}
              placeholder={isH ? 'Apna doubt likhein ya photo attach karo...' : 'Type your doubt or attach a photo...'}
              className="flex-1 px-3.5 py-2.5 rounded-xl border border-neutral-200 bg-neutral-50 text-sm focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/10"
              disabled={chatSending}
            />
            <button
              onClick={handleSendChat}
              disabled={(!chatInput.trim() && !chatImage) || chatSending}
              className="p-2.5 rounded-xl bg-gradient-to-br from-indigo-600 to-purple-600 text-white hover:from-indigo-700 hover:to-purple-700 disabled:opacity-40 transition-all shadow-sm shrink-0"
            >
              <Send className="w-4 h-4" />
            </button>
          </div>
        </Card>
      )}

      {/* ── All Topics Overview ────────────────────────────────────────────── */}
      <details className="group">
        <summary className="cursor-pointer flex items-center gap-2 text-xs font-bold text-neutral-500 hover:text-neutral-800 transition-colors list-none py-1.5">
          <ListChecks className="w-4 h-4" />
          <span>{isH ? 'Sab Topics Dekho' : 'See All Topics'}</span>
          <ChevronRight className="w-3.5 h-3.5 ml-auto group-open:rotate-90 transition-transform" />
        </summary>
        <div className="mt-3 space-y-3">
          {units.map((u, ui) => (
            <div key={ui} className="bg-white rounded-2xl border border-neutral-100 overflow-hidden">
              <div className={cn('px-4 py-2 text-xs font-black uppercase tracking-wider', ui === cu ? 'bg-purple-600 text-white' : 'bg-neutral-100 text-neutral-600')}>
                {u.name}
              </div>
              <div className="p-2 grid grid-cols-1 gap-1">
                {u.topics.map((t, ti) => (
                  <button key={ti} onClick={() => navTo(ui, ti)}
                    className={cn('flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs text-left transition-all',
                      ui === cu && ti === ct ? 'bg-purple-100 text-purple-900 font-bold ring-1 ring-purple-300'
                        : t.done ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                          : 'bg-neutral-50 text-neutral-600 hover:bg-neutral-100')}>
                    {t.done
                      ? <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                      : <BookMarked className={cn('w-4 h-4 shrink-0', ui === cu && ti === ct ? 'text-purple-500' : 'text-neutral-300')} />}
                    <span className="font-semibold">{t.name}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </details>
    </div>
  );
}
