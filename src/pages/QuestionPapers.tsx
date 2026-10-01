import { useState, useEffect, useRef, FormEvent } from 'react';
import { UserProfile, QuestionPaper, DuplicateLog, GeneratedPaper, AcademicProgram } from '../types';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { collection, query, onSnapshot, addDoc, serverTimestamp, orderBy, getDocs, deleteDoc, doc, updateDoc, increment, where, deleteField } from 'firebase/firestore';
import { getAuth } from 'firebase/auth';
import { validateUpload } from '../lib/uploadValidator';
import { enforceRateLimit, checkRateLimit, RATE_LIMITS } from '../lib/rateLimiter';
import { checkForDuplicate, calculateFileHash, checkSafetyCache } from '../lib/paperDuplicateChecker';
import { generateAIPaper, reanalyzePapersWithoutFingerprints, ReanalyzeProgress } from '../lib/paperGenerator';
import { getAcademicPrograms } from '../lib/programsCache';
import { API } from '../lib/apiRoutes';
import { getDeviceFingerprint } from '../lib/deviceFingerprint';
import { computeUploadCredits, computePaperEarnings, getNextMilestone, EARNINGS_MILESTONES, BASE_DOWNLOAD_QUOTA, PAYOUT_THRESHOLD, creditLabel } from '../lib/downloadCredits';
import { useInstitutionConfig } from '../lib/institutionConfig';

import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { FileText, Download, Filter, BookOpen, Upload, GraduationCap, Camera, Loader2, AlertCircle, AlertTriangle, Eye, X, ShieldAlert, CheckCircle2, Percent, User, Sparkles, BrainCircuit, History, Info, Printer, FolderDown, RefreshCw, Trash2, Crown, Trophy, Medal, Star, Zap, Gift, TrendingUp, Award, Edit2, Save } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

interface QuestionPapersProps {
  profile: UserProfile | null;
}


export default function QuestionPapers({ profile }: QuestionPapersProps) {
  const config = useInstitutionConfig();
  const [papers, setPapers] = useState<QuestionPaper[]>([]);
  // uid → display name map, built from Firestore users collection once
  const [userNameMap, setUserNameMap] = useState<Record<string, string>>({});
  useEffect(() => {
    getDocs(query(collection(db, 'users'))).then(snap => {
      const map: Record<string, string> = {};
      snap.docs.forEach(d => {
        const data = d.data();
        if (data.name) map[d.id] = data.name;
      });
      setUserNameMap(map);
    }).catch(() => {});
  }, []);
  const [filterSubject, setFilterSubject] = useState('All');
  const [filterType, setFilterType] = useState<string>('All');
  const [filterSemester, setFilterSemester] = useState<string>('All');
  const [filterCourse, setFilterCourse] = useState<string>('All');

  // Dynamic academic programs — fetched once and cached for the session
  const [programs, setPrograms] = useState<AcademicProgram[]>([]);
  useEffect(() => {
    getAcademicPrograms().then(setPrograms).catch(() => {});
  }, []);

  // Dynamic helpers derived from Firestore programs
  const getSubjectsForSemester = (course: string, semester: string | number): string[] => {
    const prog = programs.find(p => p.name === course);
    return prog?.subjects?.[String(semester)] ?? [];
  };
  const getAllSubjectsForCourse = (course: string): string[] => {
    const prog = programs.find(p => p.name === course);
    if (!prog) return [];
    return (Object.values(prog.subjects ?? {}).flat() as string[]).filter((s, i, arr) => s && arr.indexOf(s) === i).sort();
  };
  const getSemesterCount = (course: string): number => {
    return programs.find(p => p.name === course)?.semesters ?? 8;
  };
  const courseNames = programs.map(p => p.name);

  // Tab state: 'papers' | 'duplicates' | 'reviews' (teacher/admin only)
  const [activeTab, setActiveTab] = useState<'papers' | 'duplicates' | 'reviews'>('papers');
  const [duplicateLogs, setDuplicateLogs] = useState<DuplicateLog[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [pendingPapers, setPendingPapers] = useState<QuestionPaper[]>([]);

  // Load pending papers for teacher review (non-academic images flagged during upload)
  useEffect(() => {
    if (!profile || (profile.role !== 'teacher' && profile.role !== 'admin')) return;
    const q = query(
      collection(db, 'questionPapers'),
      where('status', '==', 'pending_approval'),
      orderBy('createdAt', 'desc')
    );
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const list = snapshot.docs.map(d => ({ id: d.id, ...d.data() } as QuestionPaper));
      setPendingPapers(list);
    }, (error) => {
      // Silently fail — index may not exist yet
      console.warn('[PendingPapers] Query failed (composite index may be missing):', error);
    });
    return () => unsubscribe();
  }, [profile]);

  const handleApprovePaper = async (paper: QuestionPaper) => {
    try {
      await updateDoc(doc(db, 'questionPapers', paper.id), {
        status: 'published',
        flagReason: deleteField(),
        flaggedPhotoUrl: deleteField(),
      });
    } catch (error: any) {
      console.error('Approve error:', error);
      alert(`Error approving paper: ${error?.message || 'Missing or insufficient permissions. Please ask admin to deploy Firestore rules.'}`);
    }
  };

  const handleRejectPaper = async (paperId: string) => {
    try {
      if (paperId) {
        await updateDoc(doc(db, 'questionPapers', paperId), {
          status: 'rejected',
        });
      }
    } catch (error: any) {
      console.error('Reject error:', error);
      alert(`Error rejecting paper: ${error?.message || 'Missing or insufficient permissions.'}`);
    }
  };

  // ── Download credit economy state ─────────────────────────────────────────
  /** How many papers the user has opened in this browser session. */
  const [sessionDownloadCount, setSessionDownloadCount] = useState(0);
  /** Local credit deductions applied immediately on view (before Firestore snapshot arrives). */
  const [localCreditsUsed, setLocalCreditsUsed] = useState(0);
  /** Toast feedback after each download attempt (shown briefly). */
  const [downloadToast, setDownloadToast] = useState<{
    paperId: string;
    counted: boolean;
    message: string;
  } | null>(null);
  /** Credits balance read from Firestore profile (re-read on change). */
  const downloadCredits = profile?.downloadCredits ?? 0;
  const baseUsed        = profile?.baseDownloadsUsed ?? 0;

  // ── Leaderboard rank bonus ───────────────────────────────────────────────
  // Determine the current user's leaderboard rank from the papers array.
  // Rank 1 = 50 bonus downloads/month, Rank 2 = 30, Rank 3 = 15.
  const RANK_BONUS_MAP: Record<number, number> = { 1: 50, 2: 30, 3: 15 };
  const myLeaderboardRank = (() => {
    if (!profile?.uid) return 0;
    const counts: Record<string, number> = {};
    papers.forEach(p => {
      if (!p.uploadedBy || p.isAIGenerated) return;
      counts[p.uploadedBy] = (counts[p.uploadedBy] ?? 0) + 1;
    });
    const sorted = Object.entries(counts)
      .sort(([, a], [, b]) => b - a)
      .map(([uid], idx) => ({ uid, rank: idx + 1 }));
    return sorted.find(e => e.uid === profile.uid)?.rank ?? 0;
  })();
  const rankBonusDownloads = RANK_BONUS_MAP[myLeaderboardRank] ?? 0;

  // Total downloads remaining = (base quota - used) + rank bonus + upload credits - local session deductions
  const canDownload = (baseUsed + localCreditsUsed) < BASE_DOWNLOAD_QUOTA || downloadCredits > 0 || rankBonusDownloads > 0;
  const creditsLeft = Math.max(0, BASE_DOWNLOAD_QUOTA - baseUsed - localCreditsUsed) + downloadCredits + rankBonusDownloads;

  /** Dismiss the download toast after 4 seconds. */
  useEffect(() => {
    if (!downloadToast) return;
    const t = setTimeout(() => setDownloadToast(null), 4000);
    return () => clearTimeout(t);
  }, [downloadToast]);

  // Upload state
  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);   // Gemini extraction phase
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadError, setUploadError] = useState('');
  const [genError, setGenError] = useState('');
  // Success dialog state (shown for both real uploads and silent duplicates)
  const [successInfo, setSuccessInfo] = useState<{
    paperId: string;
    questionCount: number;
    detectedSubject: string;
    creditsEarned?: number;
  } | null>(null);
  const [newPaper, setNewPaper] = useState({
    title: '',
    type: 'MST1' as string,
    year: new Date().getFullYear().toString(),
    semester: profile?.semester || '1',
    courseName: profile?.course || '',
    subjectName: '',
  });
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [forceBypassDuplicate, setForceBypassDuplicate] = useState(false);
  // ── Upload Queue ─────────────────────────────────────────────────────────
  type QueuedUpload = { file: File; paper: typeof newPaper; };
  const [uploadQueue, setUploadQueue] = useState<QueuedUpload[]>([]);
  const isProcessingQueue = useRef(false);

  // ── Edit paper state ─────────────────────────────────────────────────────
  const [editingPaper, setEditingPaper] = useState<QuestionPaper | null>(null);
  const [editForm, setEditForm] = useState<{
    subjectName: string;
    year: string;
    type: string;
    semester: string;
    courseName: string;
  }>({ subjectName: '', year: '', type: 'MST1', semester: '1', courseName: '' });
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState('');
  // Pending duplicate override: when teacher/admin sees duplicate, this holds the
  // full context so they can "Proceed Anyway" or "Cancel".
  const [pendingDuplicateOverride, setPendingDuplicateOverride] = useState<{
    url: string;
    file: File;
    isImage: boolean;
    paper: { title: string; type: string; year: string; semester: string; courseName: string; subjectName: string };
    dupResult: { isDuplicate: boolean; similarityScore: number; matchedPaperId?: string | null; analysis: any };
  } | null>(null);
  const fileInputRef   = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);

  // ── Camera modal state ───────────────────────────────────────────────────
  const [cameraOpen, setCameraOpen]           = useState(false);
  const [cameraStream, setCameraStream]       = useState<MediaStream | null>(null);
  const [capturedDataUrl, setCapturedDataUrl] = useState<string | null>(null);
  const [capturedPhotos, setCapturedPhotos]   = useState<string[]>([]);
  const [blurScore, setBlurScore]             = useState<number | null>(null);
  const [blurWarning, setBlurWarning]         = useState(false);
  const videoRef   = useRef<HTMLVideoElement>(null);
  const canvasRef  = useRef<HTMLCanvasElement>(null);

  /** Laplacian-variance blur detector — low variance = blurry.
   *  Threshold empirically set: <40 = blurry, >=40 = sharp enough to read. */
  const measureBlur = (canvas: HTMLCanvasElement): number => {
    const ctx = canvas.getContext('2d')!;
    const { width, height } = canvas;
    const imgData = ctx.getImageData(0, 0, width, height);
    const gray: number[] = [];
    for (let i = 0; i < imgData.data.length; i += 4) {
      gray.push(0.299 * imgData.data[i] + 0.587 * imgData.data[i+1] + 0.114 * imgData.data[i+2]);
    }
    // 3x3 Laplacian kernel
    const laplacian = [0, 1, 0, 1, -4, 1, 0, 1, 0];
    const W = width;
    let mean = 0;
    const lap: number[] = [];
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < W - 1; x++) {
        let v = 0;
        for (let ky = -1; ky <= 1; ky++)
          for (let kx = -1; kx <= 1; kx++)
            v += laplacian[(ky+1)*3 + (kx+1)] * gray[(y+ky)*W + (x+kx)];
        lap.push(v);
        mean += v;
      }
    }
    mean /= lap.length;
    const variance = lap.reduce((s, v) => s + (v - mean) ** 2, 0) / lap.length;
    return Math.round(variance * 10) / 10;
  };

  const openCamera = () => {
    setCapturedPhotos([]);
    setCameraOpen(true);
  };

  const acceptPhotos = async () => {
    let photos = [...capturedPhotos];
    if (photos.length === 0) return;

    try {
      const { jsPDF } = await import('jspdf');
      const doc = new jsPDF({
        orientation: 'p',
        unit: 'mm',
        format: 'a4',
      });

      const pageWidth = 210;
      const pageHeight = 297;

      for (let i = 0; i < photos.length; i++) {
        if (i > 0) {
          doc.addPage();
        }
        doc.addImage(photos[i], 'JPEG', 0, 0, pageWidth, pageHeight);
      }

      const pdfBlob = doc.output('blob');
      const file = new File([pdfBlob], `paper_${Date.now()}.pdf`, { type: 'application/pdf' });
      setUploadFile(file);
      closeCamera();
    } catch (err) {
      console.error('Failed to generate PDF:', err);
      alert('Could not package photos into a PDF. Please try again.');
    }
  };

  const closeCamera = () => {
    setCameraOpen(false);
    setCapturedPhotos([]);
  };

  // ── Viewer state ─────────────────────────────────────────────────────────────
  // Lightbox for image papers
  const [lightbox, setLightbox] = useState<{ url: string; title: string } | null>(null);
  // PDF viewer for uploaded PDF papers (in-app iframe to avoid auth/CORS issues)
  const [pdfViewer, setPdfViewer] = useState<{ url: string; title: string } | null>(null);
  // AI paper viewer for AI-generated papers
  const [aiPaperViewer, setAiPaperViewer] = useState<{ paper: QuestionPaper; content: GeneratedPaper } | null>(null);
  // Save-image loading state (fetch+blob cross-origin download)
  const [savingImage, setSavingImage] = useState(false);

  /** Save image cross-origin: fetch the URL as a blob, then trigger download. */
  const handleSaveImage = async (url: string, title: string) => {
    if (savingImage) return;
    setSavingImage(true);
    try {
      const res = await fetch(url);
      const blob = await res.blob();
      const ext = blob.type.includes('png') ? 'png' : blob.type.includes('webp') ? 'webp' : 'jpg';
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${title.replace(/[^a-zA-Z0-9 _-]/g, '').replace(/\s+/g, '_')}.${ext}`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch {
      // Fallback: open in new tab for manual save
      window.open(url, '_blank', 'noopener,noreferrer');
    } finally {
      setSavingImage(false);
    }
  };

  // Per-paper download state
  const [downloadState, setDownloadState] = useState<Record<string, 'idle' | 'loading'>>({});

  // AI Generation State
  const [isGenerateOpen, setIsGenerateOpen] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [generatedPaper, setGeneratedPaper] = useState<GeneratedPaper | null>(null);
  const [genTopics, setGenTopics] = useState('');
  const [genDifficulty, setGenDifficulty] = useState<'easy' | 'medium' | 'hard'>('medium');

  // Re-analyze / Fix AI Learning state (scoped to selected subject inside generate dialog)
  const [reanalyzing, setReanalyzing] = useState(false);
  const [reanalyzeProgress, setReanalyzeProgress] = useState<ReanalyzeProgress | null>(null);

  const handleReanalyze = async () => {
    setReanalyzing(true);
    setReanalyzeProgress({ total: 0, done: 0, currentTitle: 'Scanning papers…', errors: [] });
    try {
      // Pass subject filter — only re-analyze papers for the currently selected subject
      const result = await reanalyzePapersWithoutFingerprints(
        undefined,
        newPaper.subjectName || undefined,
        (p) => { setReanalyzeProgress({ ...p }); }
      );
      setReanalyzeProgress({ ...result });
    } catch (err: any) {
      setReanalyzeProgress(prev => ({
        ...(prev ?? { total: 0, done: 0, currentTitle: '' }),
        errors: [...(prev?.errors ?? []), err?.message ?? String(err)],
      }));
    } finally {
      setReanalyzing(false);
    }
  };

  // Pre-fill form and filters for students based on their profile
  useEffect(() => {
    if (profile?.role === 'student') {
      // Coerce semester to string — Firestore may store it as a number
      const sem = profile.semester ? String(profile.semester) : '1';
      const crs = profile.course ?? '';
      setFilterSemester(sem);
      if (crs) setFilterCourse(crs);
      setNewPaper(prev => ({
        ...prev,
        semester: sem,
        courseName: crs,
      }));
    }
  }, [profile]);

  // Realtime listener for question papers
  useEffect(() => {
    const q = query(collection(db, 'questionPapers'), orderBy('createdAt', 'desc'));
    const unsub = onSnapshot(q, snap => {
      setPapers(snap.docs.map(d => ({ id: d.id, ...d.data() } as QuestionPaper)));
    }, e => handleFirestoreError(e, OperationType.LIST, 'questionPapers'));
    return () => unsub();
  }, []);

  // Load duplicate logs when teacher/admin switches to that tab
  useEffect(() => {
    if (activeTab !== 'duplicates') return;
    if (profile?.role !== 'teacher' && profile?.role !== 'admin') return;
    setLoadingLogs(true);
    getDocs(query(collection(db, 'duplicateLogs'), orderBy('loggedAt', 'desc')))
      .then(snap => {
        setDuplicateLogs(snap.docs.map(d => ({ id: d.id, ...d.data() } as DuplicateLog)));
      })
      .catch(e => console.error('[DuplicateLogs] fetch failed:', e))
      .finally(() => setLoadingLogs(false));
  }, [activeTab, profile?.role]);

  // Dismiss lightbox on ESC key
  useEffect(() => {
    if (!lightbox && !pdfViewer && !aiPaperViewer) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLightbox(null);
        setPdfViewer(null);
        setAiPaperViewer(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightbox, pdfViewer, aiPaperViewer]);

  /**
   * Open / view a question paper — with server-side fraud-gate.
   *
   * Flow:
   *  1. Client-side pre-checks (rate limit, credits).
   *  2. POST to /api/v1/papers/download with device fingerprint + Firebase ID token.
   *  3. Server returns { allowed, counted, reason, newCredits }.
   *  4. If allowed: open the paper in the appropriate viewer.
   *  5. Show a brief toast indicating whether the download was counted.
   *
   * Routing logic:
   *  • AI-generated paper  → AI paper viewer
   *  • Image file          → lightbox
   *  • PDF / raw file      → in-app iframe viewer
   */
  const handleDownload = async (paper: QuestionPaper) => {
    // ── AI-generated paper — no counting needed ─────────────────────────────
    if (paper.isAIGenerated) {
      const content = paper.content as GeneratedPaper | undefined;
      if (content) {
        setAiPaperViewer({ paper, content });
      } else {
        alert('This AI-generated paper has no viewable content stored.');
      }
      return;
    }

    const url = paper.fileUrl;
    if (!url) {
      alert('No file is attached to this paper. It may have been removed.');
      return;
    }

    // ── Layer 2 client-side pre-check: download rate limit ──────────────────
    const rlCheck = checkRateLimit(RATE_LIMITS.download);
    if (!rlCheck.allowed) {
      const waitSecs = Math.ceil(rlCheck.resetInMs / 1000);
      setDownloadToast({
        paperId: paper.id,
        counted: false,
        message: `You've opened 3 papers this hour. Wait ${waitSecs}s to count more.`,
      });
    }

    // ── Layer 4 client-side pre-check: credits ──────────────────────────────
    const downloadCredits = profile?.downloadCredits ?? 0;
    const baseUsed        = profile?.baseDownloadsUsed ?? 0;
    const clientCanDownload = baseUsed < BASE_DOWNLOAD_QUOTA || downloadCredits > 0;
    if (!clientCanDownload) {
      setDownloadToast({
        paperId: paper.id,
        counted: false,
        message: 'No download credits left. Upload a paper to earn more!',
      });
      return;
    }

    setDownloadState(prev => ({ ...prev, [paper.id]: 'loading' }));

    // ── Server-side fraud gate (non-blocking for UX — fire-and-forget) ───────
    const newCount = sessionDownloadCount + 1;
    setSessionDownloadCount(newCount);

    ;(async () => {
      try {
        const auth = getAuth();
        const idToken = await auth.currentUser?.getIdToken();
        if (!idToken) return;

        const deviceFp = await getDeviceFingerprint();

        const response = await fetch(API.internal.paperDownload, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            paperId:      paper.id,
            idToken,
            deviceFp,
            sessionCount: newCount,
          }),
        });

        const data = await response.json();

        if (!data.allowed) {
          setDownloadToast({
            paperId: paper.id,
            counted: false,
            message: data.message || 'Download blocked — no credits remaining.',
          });
          return;
        }

        setDownloadToast({
          paperId: paper.id,
          counted: data.counted,
          message: data.counted
            ? '✓ Download counted toward earnings'
            : `Not counted: ${data.reason === 'already_counted' ? 'already counted from this device' :
               data.reason === 'incomplete_profile' ? 'complete your profile to earn' :
               data.reason === 'account_too_new' ? 'account must be 5 days old' :
               data.reason || 'unverified account'}`,
        });

        // Milestone earned notification
        if (data.milestoneEarned && data.milestoneEarned > 0) {
          console.log(`[Earnings] Uploader earned ₹${data.milestoneEarned} milestone for paper ${paper.id}`);
        }
      } catch (err) {
        console.warn('[DownloadGate] Server check failed (non-blocking):', err);
      }
    })();

    const looksLikePdf = /\.pdf($|\?)/i.test(url);
    const isImage = !looksLikePdf && ((paper as any).isImage ?? false);

    // Decrement local counter immediately so the banner updates without waiting for Firestore
    setLocalCreditsUsed(prev => prev + 1);

    // Pre-check: verify URL is reachable before opening
    try {
      const headRes = await fetch(url, { method: 'HEAD', mode: 'no-cors' });
      // no-cors means opaque response — we can't check status, but at least it didn't throw
    } catch (fetchErr) {
      // If fetch throws, the URL is completely unreachable
      setDownloadState(prev => ({ ...prev, [paper.id]: 'idle' }));
      alert(`This paper's file link appears to be broken or expired. Please contact the uploader.`);
      return;
    }

    if (isImage) {
      setLightbox({ url, title: `${paper.subjectName} — ${paper.type} ${paper.year}` });
    } else {
      const isFirebaseUrl = url.includes('firebasestorage.googleapis.com') || url.includes('storage.googleapis.com');
      if (isFirebaseUrl) {
        window.open(url, '_blank', 'noopener,noreferrer');
      } else {
        setPdfViewer({ url, title: `${paper.subjectName} — ${paper.type} ${paper.year}` });
      }
    }

    setTimeout(() => setDownloadState(prev => ({ ...prev, [paper.id]: 'idle' })), 500);
  };

  const handleUpload = async (e: FormEvent) => {
    e.preventDefault();
    if (!profile || !uploadFile) return;

    // If upload already in progress, queue this one instead
    if (uploading || analyzing) {
      setUploadQueue(prev => [...prev, { file: uploadFile, paper: { ...newPaper } }]);
      setUploadFile(null);
      setIsUploadOpen(false);
      setDownloadToast({ paperId: 'queue', counted: false, message: `📥 Paper queued — ${uploadQueue.length + 1} in queue` });
      return;
    }

    // ── Step 1: Centralised file validation ──────────────────────────────────
    const validation = await validateUpload(uploadFile, 'question-paper');
    if (!validation.valid) {
      setUploadError(validation.error);
      return;
    }

    // ── Step 1a: Rate limit check (client-side, localStorage-backed) ─────────
    try {
      enforceRateLimit(RATE_LIMITS.cloudinary);
    } catch (rlErr: any) {
      setUploadError(rlErr?.message || 'Too many uploads. Please wait a moment.');
      return;
    }

    const isImage = uploadFile.type.startsWith('image/');

    // ── Step 1b: Pre-flight safety cache check (BEFORE showing spinner) ──────
    try {
      const fileHash = await calculateFileHash(uploadFile);
      const cachedResult = await checkSafetyCache(fileHash);
      if (cachedResult && (cachedResult.isNudeOrNsfw || !cachedResult.isAcademicPaper)) {
        const reason = cachedResult.rejectionReason ||
          (cachedResult.isNudeOrNsfw ? 'Inappropriate content/nudity detected.' : 'File is not an academic question paper.');
        setUploadError(`Upload blocked: This file was previously flagged as inappropriate. Reason: ${reason}`);
        return; 
      }
      (uploadFile as any).hash = fileHash;
    } catch (hashErr) {
      console.warn('[Pre-flight Check] Cache check failed, failing open:', hashErr);
    }

    setUploading(true);
    setUploadError('');
    setUploadProgress(0);

    let fileHash = (uploadFile as any).hash || '';

    try {
      // ── Step 2: Upload to Cloudinary (unsigned, using upload preset) ─────────
      const cloudName = import.meta.env.VITE_CLOUDINARY_CLOUD_NAME;
      const uploadPreset = import.meta.env.VITE_CLOUDINARY_UPLOAD_PRESET;
      if (!cloudName || !uploadPreset) throw new Error('Cloudinary is not configured.');

      const folder = 'questionPapers';

      const formData = new FormData();
      formData.append('file', uploadFile);
      formData.append('upload_preset', uploadPreset);
      formData.append('folder', folder);

      const resourceType = uploadFile.type === 'application/pdf' ? 'raw' : 'image';
      const cloudinaryEndpoint = `https://api.cloudinary.com/v1_1/${cloudName}/${resourceType}/upload`;

      const url = await new Promise<string>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', cloudinaryEndpoint);
        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable) {
            setUploadProgress(Math.round((ev.loaded / ev.total) * 100));
          }
        };
        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) {
            const data = JSON.parse(xhr.responseText);
            resolve(data.secure_url as string);
          } else {
            try {
              const errData = JSON.parse(xhr.responseText);
              reject(new Error(errData?.error?.message || `Cloudinary upload failed (HTTP ${xhr.status})`));
            } catch {
              reject(new Error(`Cloudinary upload failed (HTTP ${xhr.status})`));
            }
          }
        };
        xhr.onerror = () => reject(new Error('Network error during upload. Please check your connection.'));
        xhr.send(formData);
      });

      // ── Step 3: Close dialog immediately — analysis runs in background ───
      setIsUploadOpen(false);
      setUploading(false);
      resetForm();
      // Show a "processing" toast (reuse successInfo but with pending flag)
      setSuccessInfo({
        paperId: '...',
        questionCount: 0,
        detectedSubject: newPaper.subjectName,
      });

      // ── Background: safety + duplicate check + Firestore save ─────────────
      ;(async () => {
        setAnalyzing(true);
        let duplicateResult = null;
        try {
          duplicateResult = await checkForDuplicate(uploadFile, undefined, fileHash || undefined);
          const analysis = duplicateResult.analysis;

          // ── Step 3a: Content safety check ────────────────────────────────
          if (analysis.isNudeOrNsfw) {
            // Hard block: explicit nudity / NSFW — reject entirely
            const reason = analysis.rejectionReason || 'Inappropriate content/nudity detected.';
            await addDoc(collection(db, 'duplicateLogs'), {
              uploadedBy:      profile.uid,
              uploaderName:    profile.name,
              uploaderEmail:   profile.email,
              subjectName:     newPaper.subjectName,
              paperType:       newPaper.type,
              semester:        newPaper.semester,
              similarityScore: 100,
              matchedPaperId:  null,
              analysis: { ...analysis, extractedText: `[REJECTED CONTENT: ${reason}]` },
              loggedAt:        serverTimestamp(),
            });
            setDownloadToast({ paperId: 'upload', counted: false, message: `Upload rejected: ${reason}` });
            return;
          }

          if (!analysis.isAcademicPaper) {
            // Soft flag: personal/non-academic image — send for teacher review
            const flagReason = analysis.rejectionReason || 'File does not appear to be an academic question paper.';
            await addDoc(collection(db, 'questionPapers'), {
              ...newPaper,
              fileUrl:         url,
              isImage:         true,
              fileName:        uploadFile.name,
              uploadedBy:      profile.uid,
              uploaderName:    profile.name,
              textFingerprint: '',
              downloadCount:   0,
              earningsAwarded: 0,
              status:          'pending_approval',
              flaggedPhotoUrl: url,
              flagReason,
              createdAt:       serverTimestamp(),
            });
            setDownloadToast({ paperId: 'upload', counted: false, message: `⚠️ Paper sent for teacher review — will be published once approved.` });
            setSuccessInfo(null);
            return;
          }

          // ── Step 3b: Duplicate detected ─────────────────────────────────
          if (duplicateResult.isDuplicate && !forceBypassDuplicate) {
            if (profile?.role === 'teacher' || profile?.role === 'admin') {
              // Teacher/Admin: show "Proceed Anyway" dialog — file is already on Cloudinary.
              setPendingDuplicateOverride({
                url,
                file: uploadFile,
                isImage,
                paper: { ...newPaper },
                dupResult: {
                  isDuplicate: duplicateResult.isDuplicate,
                  similarityScore: duplicateResult.similarityScore,
                  matchedPaperId: duplicateResult.matchedPaperId ?? null,
                  analysis: duplicateResult.analysis,
                },
              });
              setAnalyzing(false);
              return;
            }

            // Student: silent duplicate logging (existing behavior)
            const prevDuplicateCount = (profile as any)?.duplicateUploadCount ?? 0;
            const duplicateCredits = prevDuplicateCount === 0 ? 2 : prevDuplicateCount === 1 ? 1 : 0;

            if (profile) {
              await updateDoc(doc(db, 'users', profile.uid), {
                duplicateUploadCount: increment(1),
                downloadCredits: increment(duplicateCredits),
              }).catch(err => console.warn('[DuplicateCredits]:', err));
            }

            await addDoc(collection(db, 'duplicateLogs'), {
              uploadedBy:      profile!.uid,
              uploaderName:    profile!.name,
              uploaderEmail:   profile!.email,
              subjectName:     newPaper.subjectName,
              paperType:       newPaper.type,
              semester:        newPaper.semester,
              fileUrl:         url,
              similarityScore: duplicateResult.similarityScore,
              matchedPaperId:  duplicateResult.matchedPaperId ?? null,
              analysis:        duplicateResult.analysis,
              loggedAt:        serverTimestamp(),
            });

            const randomHex = Math.floor(0x100000 + Math.random() * 0x900000).toString(16).toUpperCase();
            setSuccessInfo({
              paperId:         `DUP-${randomHex}`,
              questionCount:   duplicateResult?.analysis?.questionCount ?? 0,
              detectedSubject: duplicateResult?.analysis?.detectedSubject ?? newPaper.subjectName,
              creditsEarned:   duplicateCredits,
            });
            return;
          }

        } catch (analysisErr) {
          console.warn('[Background Check] Analysis failed, proceeding with upload:', analysisErr);
          duplicateResult = null;
        } finally {
          setAnalyzing(false);
        }

        // ── Step 4: Save to Firestore ──────────────────────────────────────
        const textFingerprint = duplicateResult?.analysis?.extractedText ?? '';
        const docRef = await addDoc(collection(db, 'questionPapers'), {
          ...newPaper,
          fileUrl:         url,
          isImage,
          fileName:        uploadFile.name,
          uploadedBy:      profile.uid,
          uploaderName:    profile.name,
          textFingerprint,
          downloadCount:   0,
          earningsAwarded: 0,
          createdAt:       serverTimestamp(),
        });

        // ── Step 5: Award credits ─────────────────────────────────────────
        let creditsEarned = 0;
        if (profile && duplicateResult) {
          const similarityScore = duplicateResult.similarityScore;
          let isSelfDuplicate   = false;
          let selfDuplicateCount = 0;

          if (duplicateResult.matchedPaperId) {
            const matchedPaper = papers.find(p => p.id === duplicateResult.matchedPaperId);
            isSelfDuplicate = matchedPaper?.uploadedBy === profile.uid;
            if (isSelfDuplicate) {
              selfDuplicateCount = papers.filter(
                p => p.uploadedBy === profile.uid && p.id !== docRef.id
              ).length;
            }
          }

          creditsEarned = computeUploadCredits({
            similarityScore,
            isSelfDuplicate,
            selfDuplicateCount,
          });

          if (creditsEarned > 0) {
            await updateDoc(doc(db, 'users', profile.uid), {
              downloadCredits: increment(creditsEarned),
            }).catch(err => console.warn('[Credits] Failed to award upload credits:', err));
          }
        }

        // ── Step 6: Update success dialog with real paper ID ─────────────
        setSuccessInfo({
          paperId:         docRef.id.slice(0, 8).toUpperCase(),
          questionCount:   duplicateResult?.analysis?.questionCount ?? 0,
          detectedSubject: duplicateResult?.analysis?.detectedSubject ?? newPaper.subjectName,
          creditsEarned:   creditsEarned,
        });
      })();

    } catch (error: any) {
      console.error('Upload error:', error);
      setUploadError(error?.message || 'Upload failed. Please try again.');
      setUploading(false);
      setAnalyzing(false);
    }
  };

  const resetForm = () => {
    setUploadFile(null);
    setForceBypassDuplicate(false);
    setUploadProgress(0);
    setNewPaper({
      title: '',
      type: 'MST1',
      year: new Date().getFullYear().toString(),
      semester: profile?.semester || '1',
      courseName: profile?.course || '',
      subjectName: '',
    });
  };

  // ── Duplicate override handlers (teacher/admin only) ──────────────────────

  /** Teacher clicks “Proceed Anyway” — save the already-uploaded file to Firestore */
  const handleProceedAnyway = async () => {
    if (!pendingDuplicateOverride || !profile) return;
    const { url, file, isImage: img, paper, dupResult } = pendingDuplicateOverride;
    setPendingDuplicateOverride(null);
    setAnalyzing(true);
    try {
      const textFingerprint = dupResult?.analysis?.extractedText ?? '';
      const docRef = await addDoc(collection(db, 'questionPapers'), {
        ...paper,
        fileUrl:             url,
        isImage:             img,
        fileName:            file.name,
        uploadedBy:          profile.uid,
        uploaderName:        profile.name,
        textFingerprint,
        downloadCount:       0,
        earningsAwarded:     0,
        createdAt:           serverTimestamp(),
        overriddenDuplicate: true,
        approvedBy:          profile.uid,
      });
      setSuccessInfo({
        paperId:         docRef.id.slice(0, 8).toUpperCase(),
        questionCount:   dupResult?.analysis?.questionCount ?? 0,
        detectedSubject: dupResult?.analysis?.detectedSubject ?? paper.subjectName,
        creditsEarned:   0,
      });
    } catch (err: any) {
      console.error('[ProceedAnyway] Firestore save failed:', err);
    } finally {
      setAnalyzing(false);
    }
  };

  /** Teacher clicks “Cancel Upload” — log as duplicate and dismiss */
  const handleCancelDuplicateOverride = async () => {
    if (!pendingDuplicateOverride || !profile) return;
    const { url, paper, dupResult } = pendingDuplicateOverride;
    const prevCount = (profile as any)?.duplicateUploadCount ?? 0;
    const credits = prevCount === 0 ? 2 : prevCount === 1 ? 1 : 0;
    await updateDoc(doc(db, 'users', profile.uid), {
      duplicateUploadCount: increment(1),
      downloadCredits:      increment(credits),
    }).catch(err => console.warn('[DuplicateCredits]:', err));
    await addDoc(collection(db, 'duplicateLogs'), {
      uploadedBy:        profile.uid,
      uploaderName:      profile.name,
      uploaderEmail:     profile.email,
      subjectName:       paper.subjectName,
      paperType:         paper.type,
      semester:          paper.semester,
      fileUrl:           url,
      similarityScore:   dupResult.similarityScore,
      matchedPaperId:    dupResult.matchedPaperId ?? null,
      analysis:          dupResult.analysis,
      loggedAt:          serverTimestamp(),
      declinedByTeacher: true,
    }).catch(console.warn);
    const hex = Math.floor(0x100000 + Math.random() * 0x900000).toString(16).toUpperCase();
    setSuccessInfo({
      paperId:         `DUP-${hex}`,
      questionCount:   dupResult?.analysis?.questionCount ?? 0,
      detectedSubject: dupResult?.analysis?.detectedSubject ?? paper.subjectName,
      creditsEarned:   credits,
    });
    setPendingDuplicateOverride(null);
  };

  const handleSemesterChange = (value: string) => {
    setFilterSemester(value);
    setFilterSubject('All');
  };

  // Normalize course: trim whitespace and ensure it matches a known program
  const activeCourse = (() => {
    const raw = profile?.role === 'student'
      ? (profile.course ?? '')
      : filterCourse !== 'All' ? filterCourse : '';
    const trimmed = raw.trim();
    // Only treat as known if it exists in our loaded programs
    return programs.some(p => p.name === trimmed) ? trimmed : '';
  })();

  const availableSubjects = (() => {
    const sem = filterSemester !== 'All' ? String(filterSemester) : null;

    if (activeCourse) {
      // ── Known course ─────────────────────────────────────────────────────
      // Case 1: Semester selected → show only that semester's subjects
      if (sem) return getSubjectsForSemester(activeCourse, sem);
      // Case 2: No semester → show all subjects for this course
      return getAllSubjectsForCourse(activeCourse);
    }

    // ── Student with unrecognized/old course → show nothing ──────────────
    // (prevents mixing subjects from all courses confusingly)
    if (profile?.role === 'student') return [];

    // ── Faculty/HOD viewing all courses ──────────────────────────────────
    if (sem) {
      // Case 3: Semester selected → subjects for that semester across ALL courses
      return programs
        .flatMap(p => p.subjects?.[sem] ?? [])
        .filter((s, i, arr) => s && arr.indexOf(s) === i)
        .sort();
    }
    // Case 4: No course, no semester → all subjects from all courses
    return programs
      .flatMap(p => Object.values(p.subjects ?? {}).flat())
      .filter((s, i, arr) => s && arr.indexOf(s) === i)
      .sort();
  })();

  const filteredPapers = papers.filter(paper => {
    const matchesSubject  = filterSubject === 'All' || paper.subjectName === filterSubject;
    const matchesType     = filterType    === 'All' || paper.type === filterType;
    // Coerce both sides to string for safe comparison (Firestore may return number)
    const matchesSemester = filterSemester === 'All' || String(paper.semester) === String(filterSemester);

    // ── Cross-course shared subject matching ─────────────────────────────────
    // A paper is shown if:
    //   1. No course filter active (All), OR
    //   2. Paper's courseName matches the active course filter, OR
    //   3. The paper's subject ALSO exists in the active course's syllabus
    //      (e.g. "OOP" uploaded under BCA also appears for BTech CSE students)
    const courseSubjects  = filterCourse !== 'All' ? getAllSubjectsForCourse(filterCourse) : [];
    const matchesCourse   = filterCourse === 'All'
      || paper.courseName.toLowerCase().includes(filterCourse.toLowerCase())
      || courseSubjects.includes(paper.subjectName);

    return matchesSubject && matchesType && matchesSemester && matchesCourse;
  });

  const presetsCleared = filterCourse === 'All' && filterSemester === 'All';
  const displayedPapers = presetsCleared ? filteredPapers : filteredPapers.slice(0, 10);


  const handleGenerateAI = async () => {
    if (!profile || !newPaper.subjectName) return;

    setGenerating(true);
    setGenError('');
    try {
      const difficultyHint = genDifficulty === 'easy'
        ? '[DIFFICULTY: EASY — straightforward textbook-level questions, direct application of formulas, no multi-step derivations]'
        : genDifficulty === 'hard'
        ? '[DIFFICULTY: HARD — challenging multi-step problems, advanced applications, proofs, and complex derivations]'
        : '[DIFFICULTY: MEDIUM — standard university exam level, balanced mix of direct and applied questions]';
      const topicsWithDifficulty = [difficultyHint, genTopics].filter(Boolean).join(' ');
      const paper = await generateAIPaper(
        newPaper.subjectName,
        newPaper.semester,
        newPaper.type,
        topicsWithDifficulty,
        undefined,
        {
          instituteName:    config.instituteName,
          maxMarksPerExam:  config.maxMarksPerExam,
          maxFinalMarks:    config.maxFinalMarks,
          examName:         config.examName,
        }
      );
      setGeneratedPaper(paper);
    } catch (err: any) {
      setGenError(err.message || 'Generation failed');
    } finally {
      setGenerating(false);
    }
  };

  const handleSaveGenerated = async () => {
    if (!generatedPaper || !profile) return;
    setUploading(true);
    try {
      // For AI generated papers, we save the text content as a pseudo-fingerprint
      const paperText = generatedPaper.sections.map(s =>
        `${s.title}\n${s.questions.map(q => q.text).join('\n')}`
      ).join('\n\n');

      const docRef = await addDoc(collection(db, 'questionPapers'), {
        ...newPaper,
        title: `AI Generated: ${generatedPaper.subjectName}`,
        fileUrl: '', // No physical file — rendered in-app from `content`
        isImage: false,
        isAIGenerated: true,
        content: generatedPaper,
        uploadedBy: profile.uid,
        textFingerprint: paperText,
        createdAt: serverTimestamp(),
      });

      setIsGenerateOpen(false);
      setSuccessInfo({
        paperId: docRef.id.slice(0, 8).toUpperCase(),
        questionCount: generatedPaper.sections.reduce((acc, s) => acc + s.questions.length, 0),
        detectedSubject: generatedPaper.subjectName,
      });
      setGeneratedPaper(null);
      setGenTopics('');
    } catch (error: any) {
      setGenError('Failed to save paper.');
    } finally {
      setUploading(false);
    }
  };

  /**
   * Download the generated AI paper as an HTML file.
   * The teacher can open it in a browser and use Ctrl+P → Save as PDF.
   * Nothing is shared to the repository.
   */
  const handleDownloadGeneratedPaper = () => {
    if (!generatedPaper) return;

    const questionsHtml = generatedPaper.sections.map(section => `
      <div class="section">
        <h3>${section.title}</h3>
        <p class="section-desc">${section.description}</p>
        <ol>
          ${section.questions.map(q => `
            <li>
              <span class="q-text">${q.text}</span>
              <span class="q-marks">[${q.marks} mark${q.marks !== 1 ? 's' : ''}]</span>
            </li>
          `).join('')}
        </ol>
      </div>
    `).join('');

    const isMSTPaper = generatedPaper.type.toUpperCase().startsWith('MST');
    const mstLabel = generatedPaper.type.toUpperCase() === 'MST2' ? 'Mid Semester Test-II' : generatedPaper.type.toUpperCase() === 'MST1' ? 'Mid Semester Test-I' : 'Mid Semester Test';
    const paperLabel = isMSTPaper ? mstLabel : (config.paperTypes?.find((pt: {value:string;label:string}) => pt.value === generatedPaper.type)?.label || 'Final Examination');

    const instructionsHtml = isMSTPaper
      ? `<div class="instructions">
           <p><strong>Instructions:</strong></p>
           <p><strong>Section-A:</strong> All questions are compulsory. Each question carries 2 marks.</p>
           <p><strong>Section-B:</strong> Attempt any two questions. Each question carries 4 marks.</p>
           <p><strong>Section-C:</strong> Attempt any one question. The question carries 8 Marks.</p>
         </div>`
      : `<div class="instructions">
           <p><strong>Instructions:</strong></p>
           <p><strong>Section-A:</strong> All questions are compulsory. Each question carries 2 marks.</p>
           <p><strong>Section-B:</strong> Attempt any four questions. Each question carries 5 marks.</p>
           <p><strong>Section-C:</strong> Attempt any two questions. Each question carries 10 marks.</p>
         </div>`;

    const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8"/>
  <title>${generatedPaper.subjectName} — ${generatedPaper.type} Question Paper</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: 'Times New Roman', 'Georgia', serif; font-size: 12pt; color: #000; padding: 2cm; max-width: 21cm; margin: 0 auto; }
    .header { text-align: center; margin-bottom: 16px; }
    .header .uni-name { font-size: 15pt; font-weight: bold; }
    .header .paper-type { font-size: 13pt; font-weight: bold; margin-top: 4px; }
    .header .info-row { display: flex; justify-content: space-between; margin-top: 10px; font-size: 11pt; text-align: left; }
    .header .info-row .left { text-align: left; }
    .header .info-row .right { text-align: right; }
    .instructions { margin: 14px 0 18px 0; font-size: 11pt; line-height: 1.6; border-bottom: 1px solid #000; padding-bottom: 12px; }
    .section { margin-bottom: 22px; }
    .section h3 { font-size: 13pt; font-weight: bold; text-align: center; margin-bottom: 10px; }
    .section-desc { display: none; }
    ol { padding-left: 24px; }
    li { margin-bottom: 10px; line-height: 1.6; text-align: justify; }
    .q-text { margin-right: 8px; white-space: pre-wrap; }
    .q-marks { font-weight: bold; font-size: 10pt; white-space: nowrap; }
    .footer { margin-top: 30px; border-top: 1px solid #999; padding-top: 8px; font-size: 9pt; color: #555; text-align: center; }
    .tip { display: none; }
    @media screen { .tip { display: block; background: #fffbcc; border: 1px solid #e0d800; padding: 10px 16px; border-radius: 6px; font-family: sans-serif; font-size: 11pt; color: #555; margin-bottom: 20px; } }
    @media print { body { padding: 1cm; } .tip { display: none; } }
  </style>
</head>
<body>
  <div class="tip">💡 <strong>To save as PDF:</strong> Press <kbd>Ctrl+P</kbd> (or Cmd+P on Mac) → set destination to <em>Save as PDF</em> → Save.</div>
  <div class="header">
    <p class="uni-name">IKG Punjab Technical University, Amritsar Campus</p>
    <p class="paper-type">${paperLabel}</p>
    <div class="info-row" style="margin-top: 12px;">
      <div class="left">
        <p><strong>Subject:</strong>${generatedPaper.subjectName}</p>
      </div>
      <div class="right">
        <p><strong>Course/Semester:</strong> ${newPaper.courseName}/${newPaper.semester}<sup>th</sup></p>
      </div>
    </div>
    <div class="info-row" style="margin-top: 4px;">
      <div class="left">
        <p><strong>Year:</strong> ${newPaper.year}</p>
      </div>
      <div class="right">
        <p><strong>Max Time:</strong> ${generatedPaper.timeAllowed === '1.5 Hours' ? '90 Minutes' : generatedPaper.timeAllowed}</p>
      </div>
    </div>
  </div>
  ${instructionsHtml}
  ${questionsHtml}
  <div class="footer">
    AI-Generated Paper &mdash; IKGPTU Attendance System Pro (Private Copy)
  </div>
</body>
</html>`;

    const blob = new Blob([html], { type: 'text/html' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `${generatedPaper.subjectName.replace(/\s+/g, '_')}_${generatedPaper.type}_${newPaper.year}.html`;
    link.click();
    URL.revokeObjectURL(link.href);
  };

  /** Print the currently-open AI paper using a hidden print window. */
  const handlePrintAIPaper = () => {
    if (!aiPaperViewer) return;
    const { paper, content } = aiPaperViewer;

    const questionsHtml = content.sections.map(section => `
      <div class="section">
        <h3>${section.title}</h3>
        <p class="section-desc">${section.description}</p>
        <ol>
          ${section.questions.map(q => `
            <li>
              <span class="q-text">${q.text}</span>
              <span class="q-marks">[${q.marks} mark${q.marks !== 1 ? 's' : ''}]</span>
            </li>
          `).join('')}
        </ol>
      </div>
    `).join('');

    const isMSTPrint = content.type.toUpperCase().startsWith('MST');
    const mstPrintLabel = content.type.toUpperCase() === 'MST2' ? 'Mid Semester Test-II' : content.type.toUpperCase() === 'MST1' ? 'Mid Semester Test-I' : 'Mid Semester Test';
    const paperPrintLabel = isMSTPrint ? mstPrintLabel : (config.paperTypes?.find((pt: {value:string;label:string}) => pt.value === content.type)?.label || 'Final Examination');

    const instructionsPrint = isMSTPrint
      ? `<div class="instructions">
           <p><strong>Instructions:</strong></p>
           <p><strong>Section-A:</strong> All questions are compulsory. Each question carries 2 marks.</p>
           <p><strong>Section-B:</strong> Attempt any two questions. Each question carries 4 marks.</p>
           <p><strong>Section-C:</strong> Attempt any one question. The question carries 8 Marks.</p>
         </div>`
      : `<div class="instructions">
           <p><strong>Instructions:</strong></p>
           <p><strong>Section-A:</strong> All questions are compulsory. Each question carries 2 marks.</p>
           <p><strong>Section-B:</strong> Attempt any four questions. Each question carries 5 marks.</p>
           <p><strong>Section-C:</strong> Attempt any two questions. Each question carries 10 marks.</p>
         </div>`;

    const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8"/>
  <title>${content.subjectName} — ${content.type} Question Paper</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: 'Times New Roman', 'Georgia', serif; font-size: 12pt; color: #000; padding: 2cm; max-width: 21cm; margin: 0 auto; }
    .header { text-align: center; margin-bottom: 16px; }
    .header .uni-name { font-size: 15pt; font-weight: bold; }
    .header .paper-type { font-size: 13pt; font-weight: bold; margin-top: 4px; }
    .header .info-row { display: flex; justify-content: space-between; margin-top: 10px; font-size: 11pt; text-align: left; }
    .header .info-row .left { text-align: left; }
    .header .info-row .right { text-align: right; }
    .instructions { margin: 14px 0 18px 0; font-size: 11pt; line-height: 1.6; border-bottom: 1px solid #000; padding-bottom: 12px; }
    .section { margin-bottom: 22px; }
    .section h3 { font-size: 13pt; font-weight: bold; text-align: center; margin-bottom: 10px; }
    .section-desc { display: none; }
    ol { padding-left: 24px; }
    li { margin-bottom: 10px; line-height: 1.6; text-align: justify; }
    .q-text { margin-right: 8px; white-space: pre-wrap; }
    .q-marks { font-weight: bold; font-size: 10pt; white-space: nowrap; }
    .footer { margin-top: 30px; border-top: 1px solid #999; padding-top: 8px; font-size: 9pt; color: #555; text-align: center; }
    @media print { body { padding: 1cm; } }
  </style>
</head>
<body>
  <div class="header">
    <p class="uni-name">IKG Punjab Technical University, Amritsar Campus</p>
    <p class="paper-type">${paperPrintLabel}</p>
    <div class="info-row" style="margin-top: 12px;">
      <div class="left">
        <p><strong>Subject:</strong>${content.subjectName}</p>
      </div>
      <div class="right">
        <p><strong>Course/Semester:</strong> ${paper.courseName}/${paper.semester}<sup>th</sup></p>
      </div>
    </div>
    <div class="info-row" style="margin-top: 4px;">
      <div class="left">
        <p><strong>Year:</strong> ${paper.year}</p>
      </div>
      <div class="right">
        <p><strong>Max Time:</strong> ${content.timeAllowed === '1.5 Hours' ? '90 Minutes' : content.timeAllowed}</p>
      </div>
    </div>
  </div>
  ${instructionsPrint}
  ${questionsHtml}
  <div class="footer">
    AI-Generated Paper &mdash; IKGPTU Attendance System Pro
  </div>
  <script>window.onload = function(){ window.print(); }<\/script>
</body>
</html>`;

    const win = window.open('', '_blank');
    if (win) {
      win.document.write(html);
      win.document.close();
    }
  };

  const handleApproveDuplicateLog = async (log: DuplicateLog) => {
    if (!profile || (profile.role !== 'teacher' && profile.role !== 'admin')) return;
    try {
      await addDoc(collection(db, 'questionPapers'), {
        title: `${log.subjectName} (${log.paperType})`,
        subjectName: log.subjectName,
        type: log.paperType,
        year: new Date().getFullYear().toString(),
        semester: log.semester,
        courseName: profile.course || 'General',
        fileUrl: (log as any).fileUrl || '',
        isImage: false,
        fileName: `${log.subjectName}_Paper.pdf`,
        uploadedBy: log.uploadedBy,
        uploaderName: log.uploaderName,
        downloadCount: 0,
        earningsAwarded: 0,
        createdAt: serverTimestamp(),
        approvedByOverride: profile.name
      });

      await updateDoc(doc(db, 'duplicateLogs', log.id), {
        isApproved: true,
        approvedBy: profile.name,
        approvedAt: new Date().toISOString()
      });

      await updateDoc(doc(db, 'users', log.uploadedBy), {
        downloadCredits: increment(5)
      }).catch(() => {});

      setDuplicateLogs(prev => prev.map(l => l.id === log.id ? ({ ...l, isApproved: true, approvedBy: profile.name } as any) : l));
      alert(`Approved and published paper for ${log.subjectName}!`);
    } catch (err: any) {
      alert('Error approving paper: ' + (err.message || String(err)));
    }
  };

  const handleDeletePaper = async (paperId: string) => {
    if (!window.confirm('Are you sure you want to delete this question paper? This action cannot be undone.')) {
      return;
    }
    try {
      await deleteDoc(doc(db, 'questionPapers', paperId));
    } catch (err: any) {
      alert('Failed to delete paper: ' + (err.message || String(err)));
    }
  };

  const handleEditPaper = async () => {
    if (!editingPaper) return;
    if (!editForm.subjectName.trim()) { setEditError('Subject name is required.'); return; }
    setEditSaving(true);
    setEditError('');
    try {
      await updateDoc(doc(db, 'questionPapers', editingPaper.id), {
        subjectName: editForm.subjectName.trim(),
        year: editForm.year.trim(),
        type: editForm.type,
        semester: editForm.semester,
        courseName: editForm.courseName,
      });
      setEditingPaper(null);
    } catch (err: any) {
      setEditError('Failed to save: ' + (err.message || String(err)));
    } finally {
      setEditSaving(false);
    }
  };

  // Semester list for filter bar (always show all 8 to allow cross-filtering)
  const semesters = Array.from({ length: 8 }, (_, i) => (i + 1).toString());
  // Semester list for the upload/generate form (based on the selected course)
  const formSemesters = Array.from(
    { length: getSemesterCount(newPaper.courseName || profile?.course || '') },
    (_, i) => (i + 1).toString()
  );

  // Manager Stats
  const stats = {
    total: papers.length,
    duplicates: duplicateLogs.length,
    savedStorage: (duplicateLogs.length * 1.2).toFixed(1) + ' MB', // Estimate
  };

  return (
    <div className="space-y-4 md:space-y-8">
      <header className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl md:text-3xl font-bold text-neutral-900">Question Paper Repository</h2>
          <p className="text-neutral-500 text-sm md:text-base">Access and share previous year examination papers.</p>
        </div>

        {/* ── AI Generation Modal ────────────────────────────────────────── */}
        <Dialog open={isGenerateOpen} onOpenChange={setIsGenerateOpen}>
          <DialogContent className="w-[calc(100vw-16px)] max-w-[600px] bg-white max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <div className="flex items-center gap-2">
                <div className="p-2 bg-purple-100 rounded-lg">
                  <BrainCircuit className="w-5 h-5 text-purple-600" />
                </div>
                <div>
                  <DialogTitle>AI Question Paper Generator</DialogTitle>
                  <DialogDescription>Create a high-quality paper from scratch using Gemini.</DialogDescription>
                </div>
              </div>
            </DialogHeader>

            {!generatedPaper ? (
              <div className="space-y-4 py-4">

                {/* Row 1: Course (required for subject list to populate) */}
                <div className="space-y-2">
                  <label className="text-sm font-medium">Course</label>
                  <Select
                    value={newPaper.courseName}
                    onValueChange={v => setNewPaper({ ...newPaper, courseName: v, subjectName: '', semester: '1' })}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="Select a course first…" />
                    </SelectTrigger>
                    <SelectContent className="bg-white">
                      {courseNames.map(c => (
                        <SelectItem key={c} value={c}>{c}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {!newPaper.courseName && (
                    <p className="text-xs text-amber-600 flex items-center gap-1">
                      <AlertCircle className="w-3 h-3 shrink-0" /> Select a course to see available subjects.
                    </p>
                  )}
                </div>

                {/* Row 2: Paper Type + Subject (full row each on mobile, 2-col on desktop) */}
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-2">
                    <label className="text-sm font-medium">Paper Type</label>
                    <Select value={newPaper.type} onValueChange={v => setNewPaper({ ...newPaper, type: v as any })}>
                      <SelectTrigger><SelectValue placeholder="Type" /></SelectTrigger>
                      <SelectContent className="bg-white">
                        {(config.paperTypes?.length ? config.paperTypes : [
                          { value: 'MST1', label: 'MST 1 (Mid Semester Test 1)' },
                          { value: 'MST2', label: 'MST 2 (Mid Semester Test 2)' },
                          { value: 'Final', label: 'Final Examination' },
                        ]).map(pt => (
                          <SelectItem key={pt.value} value={pt.value}>{pt.label}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-medium">Semester</label>
                    <Select
                      value={newPaper.semester}
                      onValueChange={v => setNewPaper({ ...newPaper, semester: v, subjectName: '' })}
                      disabled={!newPaper.courseName}
                    >
                      <SelectTrigger><SelectValue placeholder="Semester" /></SelectTrigger>
                      <SelectContent className="bg-white">
                        {Array.from(
                          { length: getSemesterCount(newPaper.courseName) },
                          (_, i) => (i + 1).toString()
                        ).map(s => <SelectItem key={s} value={s}>Sem {s}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                {/* Subject — full width so long names never overflow */}
                <div className="space-y-2">
                  <label className="text-sm font-medium">Subject</label>
                  <Select
                    value={newPaper.subjectName}
                    onValueChange={v => setNewPaper({ ...newPaper, subjectName: v })}
                    disabled={!newPaper.courseName}
                  >
                    <SelectTrigger><SelectValue placeholder={newPaper.courseName ? 'Select subject' : 'Pick course first'} /></SelectTrigger>
                    <SelectContent className="bg-white max-h-[300px]">
                      {getSubjectsForSemester(newPaper.courseName, newPaper.semester)
                        .map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium">Specific Topics (Optional)</label>
                  <Input
                    placeholder="e.g. Recursion, Sorting Algorithms, Time Complexity"
                    value={genTopics}
                    onChange={e => setGenTopics(e.target.value)}
                  />
                </div>

                {/* Difficulty Level Selector */}
                <div className="space-y-2">
                  <label className="text-sm font-medium">Difficulty Level</label>
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => setGenDifficulty('easy')}
                      className={`relative flex flex-col items-center gap-1 p-3 rounded-xl border-2 transition-all duration-200 ${
                        genDifficulty === 'easy'
                          ? 'border-emerald-500 bg-emerald-50 shadow-md shadow-emerald-100'
                          : 'border-neutral-200 bg-white hover:border-emerald-300 hover:bg-emerald-50/50'
                      }`}
                    >
                      <span className="text-lg">📗</span>
                      <span className={`text-sm font-semibold ${genDifficulty === 'easy' ? 'text-emerald-700' : 'text-neutral-700'}`}>Easy</span>
                      <span className="text-[10px] text-neutral-500 leading-tight text-center">Direct formulas & textbook level</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setGenDifficulty('medium')}
                      className={`relative flex flex-col items-center gap-1 p-3 rounded-xl border-2 transition-all duration-200 ${
                        genDifficulty === 'medium'
                          ? 'border-amber-500 bg-amber-50 shadow-md shadow-amber-100'
                          : 'border-neutral-200 bg-white hover:border-amber-300 hover:bg-amber-50/50'
                      }`}
                    >
                      <span className="text-lg">📙</span>
                      <span className={`text-sm font-semibold ${genDifficulty === 'medium' ? 'text-amber-700' : 'text-neutral-700'}`}>Medium</span>
                      <span className="text-[10px] text-neutral-500 leading-tight text-center">Standard exam level</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setGenDifficulty('hard')}
                      className={`relative flex flex-col items-center gap-1 p-3 rounded-xl border-2 transition-all duration-200 ${
                        genDifficulty === 'hard'
                          ? 'border-red-500 bg-red-50 shadow-md shadow-red-100'
                          : 'border-neutral-200 bg-white hover:border-red-300 hover:bg-red-50/50'
                      }`}
                    >
                      <span className="text-lg">📕</span>
                      <span className={`text-sm font-semibold ${genDifficulty === 'hard' ? 'text-red-700' : 'text-neutral-700'}`}>Hard</span>
                      <span className="text-[10px] text-neutral-500 leading-tight text-center">Multi-step & advanced</span>
                    </button>
                  </div>
                </div>

                {/* ── Fix AI Learning (inline, subject-scoped) ─────────────── */}
                {newPaper.subjectName && (profile?.role === 'teacher' || profile?.role === 'admin') && (
                  <div className="border border-dashed border-neutral-300 rounded-xl p-3 space-y-2 bg-neutral-50">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <RefreshCw className="w-4 h-4 text-green-600 shrink-0" />
                        <div>
                          <p className="text-sm font-medium text-neutral-800">Fix AI Learning for "{newPaper.subjectName}"</p>
                          <p className="text-xs text-neutral-500">Re-reads uploaded papers that are missing question text. Already-analyzed papers are skipped.</p>
                        </div>
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        className="shrink-0 gap-1.5 border-green-300 text-green-700 hover:bg-green-50"
                        onClick={() => { setReanalyzeProgress(null); handleReanalyze(); }}
                        disabled={reanalyzing || generating}
                      >
                        {reanalyzing ? <><Loader2 className="w-3 h-3 animate-spin" /> Scanning…</> : <><RefreshCw className="w-3 h-3" /> Fix Now</>}
                      </Button>
                    </div>

                    {/* Progress feedback */}
                    {reanalyzeProgress && (
                      <div className="space-y-1.5">
                        <div className="flex justify-between text-xs text-neutral-500">
                          <span>{reanalyzeProgress.currentTitle && reanalyzing ? `Reading: ${reanalyzeProgress.currentTitle}` : ''}</span>
                          <span>{reanalyzeProgress.done}/{reanalyzeProgress.total}</span>
                        </div>
                        {reanalyzeProgress.total > 0 && (
                          <div className="w-full bg-neutral-200 rounded-full h-1.5">
                            <div
                              className="bg-green-500 h-1.5 rounded-full transition-all"
                              style={{ width: `${(reanalyzeProgress.done / reanalyzeProgress.total) * 100}%` }}
                            />
                          </div>
                        )}
                        {!reanalyzing && reanalyzeProgress.total === 0 && (
                          <p className="text-xs text-green-700 flex items-center gap-1"><CheckCircle2 className="w-3 h-3" /> All papers for this subject already analyzed!</p>
                        )}
                        {!reanalyzing && reanalyzeProgress.total > 0 && (
                          <p className="text-xs text-green-700 flex items-center gap-1"><CheckCircle2 className="w-3 h-3" /> Done! {reanalyzeProgress.done - reanalyzeProgress.errors.length} paper(s) updated.</p>
                        )}
                        {reanalyzeProgress.errors.length > 0 && (() => {
                          // Check if all errors are quota/rate-limit errors
                          const allQuota = reanalyzeProgress.errors.every(e =>
                            e.includes('429') || e.includes('quota') || e.includes('RESOURCE_EXHAUSTED') || e.includes('exceeded')
                          );
                          if (allQuota) {
                            return (
                              <div className="flex items-start gap-2 p-2 bg-amber-50 border border-amber-200 rounded-lg">
                                <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                                <p className="text-xs text-amber-800 leading-relaxed">
                                  <strong>API quota reached</strong> — all {reanalyzeProgress.errors.length} paper(s) hit the daily limit.
                                  Wait a few hours or add another Gemini API key in <strong>Settings → AI Acceleration</strong>.
                                </p>
                              </div>
                            );
                          }
                          return (
                            <div className="text-xs text-red-600 space-y-0.5 max-h-16 overflow-y-auto">
                              {reanalyzeProgress.errors.map((e, i) => (
                                <p key={i} className="truncate">⚠ {e.replace(/\{.*?\}/gs, '').trim() || 'Error processing paper'}</p>
                              ))}
                            </div>
                          );
                        })()}
                      </div>
                    )}
                  </div>
                )}

                <Button
                  className="w-full h-12 gap-2 bg-purple-600 hover:bg-purple-700"
                  disabled={generating || !newPaper.subjectName}
                  onClick={handleGenerateAI}
                >
                  {generating ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Analyzing Repository & Generating...
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-4 h-4" />
                      Generate Full Paper
                    </>
                  )}
                </Button>

                {/* AI Error — quota/limit → show API key tip; other errors → plain red */}
                {genError && (() => {
                  const isQuota =
                    genError.toLowerCase().includes('quota') ||
                    genError.toLowerCase().includes('429') ||
                    genError.toLowerCase().includes('limit') ||
                    genError.toLowerCase().includes('exhausted') ||
                    genError.toLowerCase().includes('rate');

                  if (isQuota) {
                    return (
                      <div className="relative overflow-hidden rounded-2xl border border-amber-300 bg-gradient-to-br from-amber-50 to-orange-50 p-4 space-y-3">
                        {/* subtle corner glow */}
                        <div className="pointer-events-none absolute -top-4 -right-4 w-20 h-20 rounded-full bg-amber-200/40 blur-xl" />
                        <div className="relative flex items-start gap-3">
                          <div className="p-1.5 bg-amber-100 rounded-lg shrink-0 mt-0.5">
                            <AlertCircle className="w-4 h-4 text-amber-600" />
                          </div>
                          <div className="space-y-0.5">
                            <p className="text-sm font-bold text-amber-900">AI Usage Limit Reached</p>
                            <p className="text-xs text-amber-800 leading-relaxed">
                              The system's Gemini API quota is temporarily exhausted.
                            </p>
                          </div>
                        </div>

                        {/* CTA */}
                        <div className="relative rounded-xl bg-white border border-amber-200 p-3 space-y-2">
                          <p className="text-xs font-bold text-neutral-800 flex items-center gap-1.5">
                            <Sparkles className="w-3.5 h-3.5 text-purple-500" />
                            🚀 Increase AI Learning Power — Add your API Key
                          </p>
                          <p className="text-[11px] text-neutral-600 leading-relaxed">
                            Teachers who contribute their own <strong>Gemini API key</strong> in Settings help expand
                            the system's capacity. The AI automatically rotates through all contributed keys —
                            <strong> no more quota errors</strong>, faster generation, and smarter question papers for everyone.
                          </p>
                          <div className="flex flex-wrap gap-1.5 pt-0.5">
                            <span className="text-[10px] bg-purple-100 text-purple-700 font-semibold rounded-full px-2 py-0.5">⚡ Faster generation</span>
                            <span className="text-[10px] bg-blue-100 text-blue-700 font-semibold rounded-full px-2 py-0.5">🧠 Smarter AI learning</span>
                            <span className="text-[10px] bg-green-100 text-green-700 font-semibold rounded-full px-2 py-0.5">♾️ No quota limits</span>
                          </div>
                          <p className="text-[11px] text-neutral-500 pt-1 border-t border-neutral-100">
                            Go to <strong>Settings → AI Acceleration</strong> to add your free Gemini API key.
                            Keys are stored securely — only used server-side, never visible to anyone.
                          </p>
                        </div>
                      </div>
                    );
                  }

                  // Normal (non-quota) error
                  return (
                    <div className="flex items-start gap-2 p-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700">
                      <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                      <span>{genError}</span>
                    </div>
                  );
                })()}

              </div>
            ) : (
              <div className="space-y-4 py-4">
                <div className="p-4 bg-neutral-50 rounded-2xl border border-neutral-200 font-serif text-sm relative">
                  <div className="text-center border-b pb-4 mb-4">
                    <h3 className="text-xl font-bold uppercase">{generatedPaper.subjectName}</h3>
                    <p className="text-xs text-neutral-500">{generatedPaper.type} EXAMINATION — SEMESTER {generatedPaper.semester}</p>
                    <div className="flex justify-between mt-2 font-sans font-bold text-xs uppercase">
                      <span>Time: {generatedPaper.timeAllowed}</span>
                      <span>Max Marks: {generatedPaper.totalMarks}</span>
                    </div>
                  </div>
                  <div className="space-y-4">
                    {generatedPaper.sections.map(section => (
                      <div key={section.title}>
                        <h4 className="font-bold underline mb-1">{section.title}</h4>
                        <p className="italic text-xs mb-2">{section.description}</p>
                        <ul className="space-y-2">
                          {section.questions.map((q, i) => (
                            <li key={q.id} className="flex gap-2">
                              <span className="font-bold shrink-0">{i + 1}.</span>
                              <span className="flex-1 whitespace-pre-wrap">{q.text}</span>
                              <span className="font-bold text-[10px] ml-1">({q.marks})</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <Button variant="outline" className="flex-1" onClick={() => setGeneratedPaper(null)}>Regenerate</Button>
                    <Button
                      variant="outline"
                      className="flex-1 gap-2 border-amber-400 text-amber-700 bg-amber-50 hover:bg-amber-100 font-semibold"
                      onClick={handleDownloadGeneratedPaper}
                    >
                      <FolderDown className="w-4 h-4" /> Download PDF
                    </Button>
                    <Button className="flex-1 gap-2 bg-purple-600 hover:bg-purple-700" onClick={handleSaveGenerated}>
                      <CheckCircle2 className="w-4 h-4" /> Share
                    </Button>
                  </div>

                  {/* PDF download instruction — highlighted */}
                  <div className="flex items-start gap-3 p-3 bg-amber-50 border border-amber-300 rounded-xl">
                    <span className="text-lg shrink-0">💡</span>
                    <div className="text-xs text-amber-900 leading-relaxed">
                      <p className="font-bold text-sm mb-0.5">How to save as PDF after downloading:</p>
                      <p>
                        Open the downloaded file in your browser, then press{' '}
                        <kbd className="inline-flex items-center px-1.5 py-0.5 rounded bg-amber-200 border border-amber-400 font-mono font-bold text-[11px] text-amber-900">Ctrl</kbd>
                        {' '}+{' '}
                        <kbd className="inline-flex items-center px-1.5 py-0.5 rounded bg-amber-200 border border-amber-400 font-mono font-bold text-[11px] text-amber-900">P</kbd>
                        {' '}→ set <strong>Destination</strong> to{' '}
                        <strong>"Save as PDF"</strong> → click <strong>Save</strong>.
                      </p>
                    </div>
                  </div>

                  <p className="text-xs text-center text-neutral-400">
                    <strong>Download</strong> saves privately · <strong>Share</strong> publishes to all students
                  </p>
                </div>
              </div>
            )}
          </DialogContent>
        </Dialog>

          <div className="flex gap-2">
            {(profile?.role === 'teacher' || profile?.role === 'admin') && (
              <>
                <Button
                  variant="outline"
                  className="gap-2 border-primary/20 hover:border-primary hover:bg-primary/5 text-primary"
                  onClick={() => { setReanalyzeProgress(null); setIsGenerateOpen(true); }}
                >
                  <Sparkles className="w-4 h-4 text-purple-500" />
                  Generate AI Paper
                </Button>
              </>
            )}
            <Dialog
              open={isUploadOpen}
              onOpenChange={(open) => {
                setIsUploadOpen(open);
                if (!open) { setUploadFile(null); setUploadError(''); setUploadProgress(0); }
              }}
            >
              <DialogTrigger asChild>
                <Button className="gap-2">
                  <Upload className="w-4 h-4" />
                  Upload Paper
                </Button>
              </DialogTrigger>

          <DialogContent className="w-[calc(100vw-16px)] max-w-[500px] bg-white max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Upload Question Paper</DialogTitle>
              <DialogDescription>
                Share a previous year paper with the community. Accepted: PDF or image.
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={handleUpload} className="space-y-4 py-4">
              {/* Subject Name — full width to avoid overlap with Year */}
              <div className="space-y-2">
                <label className="text-sm font-medium">Subject Name</label>
                {(() => {
                  const courseSubjects = getSubjectsForSemester(
                    newPaper.courseName || profile?.course || '', newPaper.semester
                  );
                  if (courseSubjects.length > 0) {
                    return (
                      <Select
                        value={newPaper.subjectName}
                        onValueChange={v => setNewPaper({ ...newPaper, subjectName: v })}
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Select Subject" />
                        </SelectTrigger>
                        <SelectContent className="bg-white max-h-[300px]">
                          {courseSubjects.map(subject => (
                            <SelectItem key={subject} value={subject}>{subject}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    );
                  }
                  return (
                    <Input
                      placeholder="e.g. Data Structures"
                      required
                      value={newPaper.subjectName}
                      onChange={e => setNewPaper({ ...newPaper, subjectName: e.target.value })}
                    />
                  );
                })()}
              </div>

              {/* Year — own row, narrow on larger screens */}
              <div className="space-y-2">
                <label className="text-sm font-medium">Year</label>
                <Input
                  placeholder="e.g. 2023"
                  required
                  value={newPaper.year}
                  onChange={e => setNewPaper({ ...newPaper, year: e.target.value })}
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                {profile?.role !== 'student' && (
                  <div className="space-y-2">
                    <label className="text-sm font-medium">Course</label>
                    <Select
                      value={newPaper.courseName}
                      onValueChange={v => setNewPaper({ ...newPaper, courseName: v })}
                    >
                      <SelectTrigger>
                        <SelectValue placeholder="Select Course" />
                      </SelectTrigger>
                      <SelectContent className="bg-white">
                        {courseNames.map(c => (
                          <SelectItem key={c} value={c}>{c}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
                <div className="space-y-2">
                  <label className="text-sm font-medium">Semester</label>
                  <Select
                    value={newPaper.semester}
                    onValueChange={v => setNewPaper({ ...newPaper, semester: v, subjectName: '' })}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Select Semester" />
                    </SelectTrigger>
                    <SelectContent className="bg-white">
                      {formSemesters.map(s => (
                        <SelectItem key={s} value={s}>Semester {s}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium">Paper Type</label>
                <Select
                  value={newPaper.type}
                  onValueChange={(v: string) => setNewPaper({ ...newPaper, type: v as any })}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Select Type" />
                  </SelectTrigger>
                  <SelectContent className="bg-white">
                    {(config.paperTypes?.length ? config.paperTypes : [
                      { value: 'MST1', label: 'MST 1 (Mid Semester Test 1)' },
                      { value: 'MST2', label: 'MST 2 (Mid Semester Test 2)' },
                      { value: 'Final', label: 'Final Examination' },
                    ]).map(pt => (
                      <SelectItem key={pt.value} value={pt.value}>{pt.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* File picker */}
              <div className="space-y-4">
                <label className="text-sm font-medium">Upload File</label>
                <input
                  type="file"
                  accept="application/pdf,image/*"
                  ref={fileInputRef}
                  className="hidden"
                  onChange={(e) => { setUploadFile(e.target.files?.[0] || null); setUploadError(''); }}
                />
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  multiple
                  ref={cameraInputRef}
                  className="hidden"
                  onChange={(e) => {
                    const files = e.target.files;
                    if (!files || files.length === 0) return;
                    
                    Array.from(files).forEach((file: any) => {
                      const reader = new FileReader();
                      reader.onload = (event) => {
                        const dataUrl = event.target?.result as string;
                        if (dataUrl) {
                          setCapturedPhotos(prev => [...prev, dataUrl]);
                        }
                      };
                      reader.readAsDataURL(file);
                    });
                    
                    e.target.value = '';
                  }}
                />

                {!uploadFile ? (
                  <div className="flex gap-2">
                    <Button type="button" variant="outline" className="flex-1" onClick={() => fileInputRef.current?.click()}>
                      <Upload className="w-4 h-4 mr-2" /> Select File
                    </Button>
                    <Button type="button" variant="outline" className="flex-1" onClick={openCamera}>
                      <Camera className="w-4 h-4 mr-2" /> Take Photo
                    </Button>
                  </div>
                ) : (
                  <div className="flex items-center justify-between p-3 border border-emerald-200 bg-emerald-50 rounded-xl">
                    <span className="text-sm truncate mr-2 max-w-[220px] text-emerald-900 font-medium">{uploadFile.name}</span>
                    <Button type="button" variant="ghost" size="sm" onClick={() => setUploadFile(null)}>Remove</Button>
                  </div>
                )}

                {/* Analyzing indicator — shows briefly, dialog auto-closes once upload starts */}
                {analyzing && (
                  <div className="flex items-center gap-2 p-3 bg-blue-50 border border-blue-200 rounded-xl text-sm text-blue-700">
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    <span>Uploading… Your paper will be ready shortly.</span>
                  </div>
                )}

                {/* Upload progress bar */}
                {uploading && !analyzing && uploadProgress > 0 && (
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs text-neutral-500">
                      <span>Uploading…</span>
                      <span>{uploadProgress}%</span>
                    </div>
                    <div className="h-1.5 w-full bg-neutral-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-primary rounded-full transition-all duration-300"
                        style={{ width: `${uploadProgress}%` }}
                      />
                    </div>
                  </div>
                )}

                {/* Error message */}
                {uploadError && (
                  <div className="flex items-start gap-2 p-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700">
                    <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                    <span>{uploadError}</span>
                  </div>
                )}

              </div>

              <DialogFooter className="space-y-2">
                {uploadQueue.length > 0 && (
                  <div className="w-full px-3 py-2 bg-indigo-50 border border-indigo-100 rounded-xl text-xs text-indigo-700 font-semibold flex items-center gap-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                    <span>{uploadQueue.length} paper{uploadQueue.length > 1 ? 's' : ''} queued — will upload after current</span>
                  </div>
                )}
                <Button
                  type="submit"
                  disabled={uploading || !uploadFile || !newPaper.subjectName}
                  className="w-full gap-2"
                >
                  {uploading || analyzing ? (
                    <><Loader2 className="w-4 h-4 animate-spin" /> Uploading… {uploadProgress > 0 ? `${uploadProgress}%` : ''}</>
                  ) : uploadQueue.length > 0 ? (
                    <><Upload className="w-4 h-4" /> Add to Queue ({uploadQueue.length + 1} total)</>
                  ) : 'Publish Paper'}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </div>
    </header>

      {/* ── Tab switcher (teacher/admin only) ─────────────────────────── */}
      {(profile?.role === 'teacher' || profile?.role === 'admin') && (
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-neutral-200">
          <div className="flex gap-2">
            <button
              id="tab-papers"
              onClick={() => setActiveTab('papers')}
              className={`px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors ${
                activeTab === 'papers'
                  ? 'border-primary text-primary'
                  : 'border-transparent text-neutral-500 hover:text-neutral-800'
              }`}
            >
              <span className="flex items-center gap-1.5"><FileText className="w-4 h-4" /> Question Papers</span>
            </button>
            <button
              id="tab-duplicates"
              onClick={() => setActiveTab('duplicates')}
              className={`px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors ${
                activeTab === 'duplicates'
                  ? 'border-red-500 text-red-600'
                  : 'border-transparent text-neutral-500 hover:text-neutral-800'
              }`}
            >
              <span className="flex items-center gap-1.5">
                <ShieldAlert className="w-4 h-4" /> Duplicate Reports
                {duplicateLogs.length > 0 && (
                  <span className="ml-1 text-xs bg-red-100 text-red-600 font-bold px-1.5 py-0.5 rounded-full">
                    {duplicateLogs.length}
                  </span>
                )}
              </span>
            </button>
            <button
              id="tab-reviews"
              onClick={() => setActiveTab('reviews')}
              className={`px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors ${
                activeTab === 'reviews'
                  ? 'border-amber-500 text-amber-600'
                  : 'border-transparent text-neutral-500 hover:text-neutral-800'
              }`}
            >
              <span className="flex items-center gap-1.5">
                <Eye className="w-4 h-4" /> Photo Reviews
                {pendingPapers.length > 0 && (
                  <span className="ml-1 text-xs bg-amber-100 text-amber-600 font-bold px-1.5 py-0.5 rounded-full animate-pulse">
                    {pendingPapers.length}
                  </span>
                )}
              </span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 py-2 px-3 bg-neutral-50 rounded-t-xl text-xs font-medium text-neutral-500 border-x border-t border-neutral-200">
            <div className="flex items-center gap-1 whitespace-nowrap">
              <History className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
              Total: <span className="text-neutral-900 font-bold">{stats.total}</span>
            </div>
            <div className="w-px h-3 bg-neutral-200 hidden sm:block" />
            <div className="flex items-center gap-1 whitespace-nowrap">
              <ShieldAlert className="w-3.5 h-3.5 text-red-400 shrink-0" />
              Dedup: <span className="text-red-600 font-bold">{stats.duplicates}</span>
            </div>
            <div className="w-px h-3 bg-neutral-200 hidden sm:block" />
            <div className="flex items-center gap-1 whitespace-nowrap">
              <Info className="w-3.5 h-3.5 text-blue-400 shrink-0" />
              Saved: <span className="text-blue-600 font-bold">{stats.savedStorage}</span>
            </div>
          </div>
        </div>
      )}

      {/* ── PHOTO REVIEWS TAB ────────────────────────────────────────── */}
      {activeTab === 'reviews' && (profile?.role === 'teacher' || profile?.role === 'admin') && (
        <div className="space-y-4">
          {pendingPapers.length === 0 ? (
            <div className="py-20 text-center">
              <Eye className="w-12 h-12 mx-auto mb-3 text-neutral-200" />
              <p className="text-neutral-400 font-medium">No papers pending review</p>
              <p className="text-xs text-neutral-300 mt-1">Personal photo uploads will appear here for approval</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {pendingPapers.map(paper => (
                <div key={paper.id} className="border border-amber-200 rounded-2xl overflow-hidden bg-amber-50/30 shadow-sm">
                  <div className="px-4 py-3 bg-amber-50 border-b border-amber-100 flex items-center justify-between">
                    <div>
                      <p className="font-bold text-sm text-neutral-800">{paper.subjectName}</p>
                      <p className="text-xs text-neutral-500">{paper.uploaderName} · {paper.type} {paper.year}</p>
                    </div>
                    <Badge className="bg-amber-100 text-amber-700 border-amber-200 text-[10px] font-bold uppercase">Pending Review</Badge>
                  </div>
                  {paper.flaggedPhotoUrl && (
                    <div className="p-4">
                      <img
                        src={paper.flaggedPhotoUrl}
                        alt="Pending review"
                        className="w-full max-h-48 object-contain rounded-xl border border-neutral-200 bg-white"
                      />
                    </div>
                  )}
                  {paper.flagReason && (
                    <p className="px-4 pb-2 text-xs text-amber-700">
                      <AlertCircle className="w-3 h-3 inline mr-1" />
                      {paper.flagReason}
                    </p>
                  )}
                  <div className="px-4 pb-4 flex gap-2">
                    <Button
                      size="sm"
                      className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white gap-1.5"
                      onClick={() => handleApprovePaper(paper)}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" /> Approve & Publish
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="flex-1 border-red-200 text-red-600 hover:bg-red-50 gap-1.5"
                      onClick={() => handleRejectPaper(paper.id)}
                    >
                      <X className="w-3.5 h-3.5" /> Reject
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ── DUPLICATE REPORTS TAB ─────────────────────────────────────── */}
      {activeTab === 'duplicates' && (profile?.role === 'teacher' || profile?.role === 'admin') && (
        <div className="space-y-4">
          {loadingLogs ? (
            <div className="flex justify-center py-16">
              <Loader2 className="w-8 h-8 animate-spin text-neutral-300" />
            </div>
          ) : duplicateLogs.length === 0 ? (
            <div className="py-20 text-center">
              <div className="inline-flex p-4 bg-green-50 rounded-full mb-4">
                <CheckCircle2 className="w-8 h-8 text-green-400" />
              </div>
              <h3 className="text-lg font-semibold text-neutral-900">No duplicates detected</h3>
              <p className="text-neutral-500">All uploaded papers have been unique so far.</p>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-neutral-200 bg-white shadow-sm">
              <table className="w-full text-sm">
                <thead className="bg-neutral-50 border-b border-neutral-200">
                  <tr>
                    <th className="text-left px-4 py-3 text-xs font-semibold text-neutral-500 uppercase tracking-wider">
                      <User className="inline w-3.5 h-3.5 mr-1" />Uploader
                    </th>
                    <th className="text-left px-4 py-3 text-xs font-semibold text-neutral-500 uppercase tracking-wider">Subject</th>
                    <th className="text-left px-4 py-3 text-xs font-semibold text-neutral-500 uppercase tracking-wider">Type / Sem</th>
                    <th className="text-left px-4 py-3 text-xs font-semibold text-neutral-500 uppercase tracking-wider">
                      <Percent className="inline w-3.5 h-3.5 mr-1" />Similarity
                    </th>
                    <th className="text-left px-4 py-3 text-xs font-semibold text-neutral-500 uppercase tracking-wider">AI Analysis</th>
                    <th className="text-left px-4 py-3 text-xs font-semibold text-neutral-500 uppercase tracking-wider">Date</th>
                    <th className="text-right px-4 py-3 text-xs font-semibold text-neutral-500 uppercase tracking-wider">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {duplicateLogs.map(log => (
                    <tr key={log.id} className="hover:bg-neutral-50 transition-colors">
                      <td className="px-4 py-3">
                        <p className="font-medium text-neutral-900">{log.uploaderName}</p>
                        <p className="text-xs text-neutral-400">{log.uploaderEmail}</p>
                      </td>
                      <td className="px-4 py-3 font-medium text-neutral-800">{log.subjectName}</td>
                      <td className="px-4 py-3">
                        <Badge className={log.paperType === 'Final'
                          ? 'bg-blue-100 text-blue-700 hover:bg-blue-100'
                          : 'bg-orange-100 text-orange-700 hover:bg-orange-100'
                        }>
                          {log.paperType}
                        </Badge>
                        <span className="ml-2 text-xs text-neutral-400">Sem {log.semester}</span>
                      </td>
                      <td className="px-4 py-3">
                        <span className={`font-bold text-sm ${
                          log.similarityScore >= 95 ? 'text-red-600' :
                          log.similarityScore >= 85 ? 'text-orange-600' : 'text-yellow-600'
                        }`}>
                          {log.similarityScore}%
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <p className="text-xs text-neutral-600">{log.analysis?.questionCount ?? 0} questions detected</p>
                        <p className="text-xs text-neutral-400">{log.analysis?.detectedTopics?.slice(0, 2).join(', ')}</p>
                      </td>
                      <td className="px-4 py-3 text-xs text-neutral-400 whitespace-nowrap">
                        {log.loggedAt ? new Date((log.loggedAt as any)?.seconds * 1000).toLocaleDateString() : '—'}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        {(log as any).isApproved ? (
                          <Badge className="bg-emerald-100 text-emerald-800 border-none font-bold text-[10px]">
                            Approved ✓
                          </Badge>
                        ) : (
                          <Button
                            size="sm"
                            className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl h-8 px-3"
                            onClick={() => handleApproveDuplicateLog(log)}
                          >
                            Proceed Anyway
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ── PAPERS TAB ────────────────────────────────────────────────── */}
      {activeTab === 'papers' && (
        <>
      {/* Filter Bar */}
      <div className="bg-white border border-neutral-200 rounded-2xl p-3 md:p-5 shadow-sm">
        <div className="flex items-center gap-2 mb-4">
          <Filter className="w-4 h-4 text-neutral-400" />
          <span className="text-sm font-semibold text-neutral-600 uppercase tracking-wider">Filter Papers</span>
          {(filterSemester !== 'All' || filterSubject !== 'All' || filterType !== 'All') && (
            <button
              onClick={() => { setFilterSemester('All'); setFilterSubject('All'); setFilterType('All'); }}
              className="ml-auto text-xs text-primary hover:underline font-medium"
            >
              Clear all filters
            </button>
          )}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 md:gap-5">

          {/* Semester */}
          <div className="space-y-1.5">
            <label className="flex items-center gap-1.5 text-xs font-semibold text-neutral-500 uppercase tracking-wider">
              <GraduationCap className="w-3.5 h-3.5" /> Semester
            </label>
            <Select value={filterSemester} onValueChange={handleSemesterChange}>
              <SelectTrigger className="bg-neutral-50 border-neutral-200 h-11 text-sm font-medium">
                <SelectValue placeholder="Select Semester" />
              </SelectTrigger>
              <SelectContent className="bg-white">
                <SelectItem value="All">All Semesters</SelectItem>
                {semesters.map(s => <SelectItem key={s} value={s}>Semester {s}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>

          {/* Subject */}
          <div className="space-y-1.5">
            <label className="flex items-center gap-1.5 text-xs font-semibold text-neutral-500 uppercase tracking-wider">
              <BookOpen className="w-3.5 h-3.5" /> Subject
              {filterSemester !== 'All' && (
                <span className="ml-1 text-[10px] bg-primary/10 text-primary px-1.5 py-0.5 rounded-full font-bold">
                  Sem {filterSemester}
                </span>
              )}
            </label>
            <Select value={filterSubject} onValueChange={setFilterSubject}>
              <SelectTrigger className="bg-neutral-50 border-neutral-200 h-11 text-sm font-medium">
                <SelectValue placeholder="Select Subject" />
              </SelectTrigger>
              <SelectContent className="bg-white max-h-[320px]">
                <SelectItem value="All">All Subjects</SelectItem>
                {availableSubjects.map(subject => (
                  <SelectItem key={subject} value={subject}>{subject}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Paper Type */}
          <div className="space-y-1.5">
            <label className="flex items-center gap-1.5 text-xs font-semibold text-neutral-500 uppercase tracking-wider">
              <FileText className="w-3.5 h-3.5" /> Paper Type
            </label>
            <Select value={filterType} onValueChange={(v: any) => setFilterType(v)}>
              <SelectTrigger className="bg-neutral-50 border-neutral-200 h-11 text-sm font-medium">
                <SelectValue placeholder="Paper Type" />
              </SelectTrigger>
              <SelectContent className="bg-white">
                <SelectItem value="All">All Types</SelectItem>
                {(config.paperTypes?.length ? config.paperTypes : [
                  { value: 'MST1', label: 'MST 1' },
                  { value: 'MST2', label: 'MST 2' },
                  { value: 'Final', label: 'Final Examination' },
                ]).map(pt => (
                  <SelectItem key={pt.value} value={pt.value}>🟠 {pt.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-[10px] text-indigo-600 mt-1 leading-tight">
              <strong><em>Specially select the exam pattern for better result</em></strong>
            </p>
          </div>
        </div>
      </div>


      {/* ── Leaderboard ──────────────────────────────────────────────── */}
      {(() => {
        // Build leaderboard: group papers by uploader, count uploads
        const uploaderMap = new Map<string, { name: string; uid: string; count: number; downloadCount: number }>();
        papers.forEach(p => {
          if (!p.uploadedBy || p.isAIGenerated) return;
          const entry = uploaderMap.get(p.uploadedBy);
          // Prefer stored uploaderName, fall back to userNameMap lookup
          const resolvedName = (p as any).uploaderName || userNameMap[p.uploadedBy] || 'Unknown';
          if (entry) {
            entry.count++;
            entry.downloadCount += p.downloadCount ?? 0;
          } else {
            uploaderMap.set(p.uploadedBy, {
              uid:           p.uploadedBy,
              name:          resolvedName,
              count:         1,
              downloadCount: p.downloadCount ?? 0,
            });
          }
        });

        const leaderboard = Array.from(uploaderMap.values())
          .filter(u => u.count > 0)
          .sort((a, b) => b.count - a.count || b.downloadCount - a.downloadCount)
          .slice(0, 10);

        if (leaderboard.length === 0) return null;

        const PERKS = [
          {
            rank: 1,
            label: 'Legend',
            icon: <Crown className="w-5 h-5" />,
            gradient: 'from-yellow-400 to-amber-500',
            bg: 'bg-gradient-to-br from-yellow-50 to-amber-50',
            border: 'border-amber-300',
            text: 'text-amber-700',
            badge: 'bg-amber-100 text-amber-800',
            perks: [
              { icon: <Zap className="w-3.5 h-3.5" />,  label: '50 bonus downloads / month' },
              { icon: <Star className="w-3.5 h-3.5" />, label: '★ Legend badge on all your papers' },
              { icon: <Gift className="w-3.5 h-3.5" />, label: 'Priority payout processing' },
            ],
          },
          {
            rank: 2,
            label: 'Expert',
            icon: <Trophy className="w-5 h-5" />,
            gradient: 'from-slate-300 to-slate-400',
            bg: 'bg-gradient-to-br from-slate-50 to-neutral-50',
            border: 'border-slate-300',
            text: 'text-slate-700',
            badge: 'bg-slate-100 text-slate-700',
            perks: [
              { icon: <Zap className="w-3.5 h-3.5" />,  label: '30 bonus downloads / month' },
              { icon: <Star className="w-3.5 h-3.5" />, label: 'Expert badge on your papers' },
            ],
          },
          {
            rank: 3,
            label: 'Contributor',
            icon: <Medal className="w-5 h-5" />,
            gradient: 'from-[#a0714f] to-[#8B5E3C]',
            bg: 'bg-gradient-to-br from-[#fdf5ee] to-[#f5e6d5]',
            border: 'border-[#c4956a]',
            text: 'text-[#7a4f2d]',
            badge: 'bg-[#f0d8c0] text-[#7a4f2d]',
            perks: [
              { icon: <Zap className="w-3.5 h-3.5" />,  label: '15 bonus downloads / month' },
              { icon: <Award className="w-3.5 h-3.5" />, label: 'Contributor badge on your papers' },
            ],
          },
        ];

        return (
          <div className="rounded-2xl border border-neutral-200 bg-white shadow-sm overflow-hidden">
            {/* Header */}
            <div className="flex items-center justify-between px-5 py-4 border-b border-neutral-100 bg-gradient-to-r from-indigo-50 to-purple-50">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-white rounded-xl shadow-sm">
                  <TrendingUp className="w-4 h-4 text-indigo-600" />
                </div>
                <div>
                  <h3 className="font-bold text-neutral-900 text-sm">Upload Leaderboard</h3>
                  <p className="text-xs text-neutral-500">Top contributors earn exclusive perks every month</p>
                </div>
              </div>
              <Badge className="bg-indigo-100 text-indigo-700 hover:bg-indigo-100 text-xs">
                {leaderboard.length} Contributors
              </Badge>
            </div>

            {/* Top 3 Podium */}
            {leaderboard.length >= 1 && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-4 border-b border-neutral-100">
                {leaderboard.slice(0, 3).map((user, idx) => {
                  const perk = PERKS[idx];
                  const isCurrentUser = user.uid === profile?.uid;
                  return (
                    <div
                      key={user.uid}
                      className={`relative rounded-xl border-2 p-4 ${perk.bg} ${perk.border} ${
                        isCurrentUser ? 'ring-2 ring-indigo-400 ring-offset-1' : ''
                      } ${idx === 0 ? 'sm:order-2' : idx === 1 ? 'sm:order-1' : 'sm:order-3'}`}
                    >
                      {/* Rank badge */}
                      <div className={`absolute -top-3 left-1/2 -translate-x-1/2 w-7 h-7 rounded-full bg-gradient-to-br ${perk.gradient} flex items-center justify-center text-white shadow-md`}>
                        {perk.icon}
                      </div>

                      {isCurrentUser && (
                        <span className="absolute top-2 right-2 text-[9px] font-bold bg-indigo-500 text-white px-1.5 py-0.5 rounded-full">YOU</span>
                      )}

                      <div className="mt-3 text-center">
                        <div className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${perk.badge} mb-2`}>
                          #{idx + 1} {perk.label}
                        </div>
                        <p className="font-bold text-neutral-900 text-sm truncate">{user.name}</p>
                        <p className={`text-2xl font-black mt-1 ${perk.text}`}>{user.count}</p>
                        <p className="text-[10px] text-neutral-400 font-medium">papers uploaded</p>
                      </div>

                      {/* Perks list */}
                      <div className="mt-3 space-y-1">
                        {perk.perks.map((p, i) => (
                          <div key={i} className={`flex items-center gap-1.5 text-[10px] font-medium ${perk.text}`}>
                            {p.icon}
                            <span>{p.label}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Ranks 4–10 */}
            {leaderboard.length > 3 && (
              <div className="divide-y divide-neutral-50">
                {leaderboard.slice(3).map((user, idx) => {
                  const rank = idx + 4;
                  const isCurrentUser = user.uid === profile?.uid;
                  return (
                    <div
                      key={user.uid}
                      className={`flex items-center gap-3 px-5 py-3 hover:bg-neutral-50 transition-colors ${
                        isCurrentUser ? 'bg-indigo-50/50' : ''
                      }`}
                    >
                      <span className="w-6 text-center text-xs font-bold text-neutral-400">#{rank}</span>
                      <div className="w-7 h-7 rounded-full bg-neutral-100 flex items-center justify-center shrink-0">
                        <User className="w-3.5 h-3.5 text-neutral-400" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className={`text-sm font-semibold truncate ${
                          isCurrentUser ? 'text-indigo-700' : 'text-neutral-800'
                        }`}>{user.name} {isCurrentUser && <span className="text-[10px] bg-indigo-100 text-indigo-600 px-1.5 py-0.5 rounded-full font-bold ml-1">YOU</span>}</p>
                        <p className="text-xs text-neutral-400">{user.downloadCount} downloads</p>
                      </div>
                      <div className="text-right shrink-0">
                        <span className="text-sm font-bold text-neutral-700">{user.count}</span>
                        <p className="text-[10px] text-neutral-400">papers</p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Footer CTA */}
            <div className="px-5 py-3 bg-gradient-to-r from-indigo-50/50 to-purple-50/50 border-t border-neutral-100 flex items-center justify-between">
              <p className="text-xs text-neutral-500">
                <strong className="text-indigo-600">Upload more papers</strong> to climb the ranks and unlock exclusive perks!
              </p>
              <Sparkles className="w-4 h-4 text-indigo-400" />
            </div>
          </div>
        );
      })()}

      {profile?.role === 'student' && (
        activeCourse ? (
          // ✅ Known course — show normal info bar
          <div className="flex items-center gap-2 text-sm text-neutral-500 bg-blue-50 p-3 rounded-lg border border-blue-100">
            <GraduationCap className="w-4 h-4 text-blue-600" />
            <span>Showing papers for <strong>{profile.course}</strong>, <strong>Semester {profile.semester}</strong> by default.</span>
            <Button
              variant="ghost"
              size="sm"
              className="ml-auto h-7 text-xs text-blue-600 hover:text-blue-700 hover:bg-blue-100"
              onClick={() => { setFilterSemester('All'); setFilterCourse('All'); }}
            >
              Clear Presets
            </Button>
          </div>
        ) : (
          // ⚠️ Unrecognized course — warn student to update profile
          <div className="flex items-center gap-2 text-sm text-amber-700 bg-amber-50 p-3 rounded-lg border border-amber-200">
            <AlertCircle className="w-4 h-4 text-amber-500 shrink-0" />
            <span>
              Your course <strong>"{profile?.course}"</strong> is not recognized. Subjects cannot be filtered.
              Please update your course in{' '}
              <a href="/settings" className="underline font-semibold text-amber-700 hover:text-amber-900">Settings</a>.
            </span>
          </div>
        )
      )}

      {/* \u2500\u2500 Download credit balance banner \u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500 */}
      {profile && (
        <div className={`flex flex-col sm:flex-row sm:items-center gap-3 p-3 rounded-xl border text-sm ${
          canDownload
            ? 'bg-indigo-50/60 border-indigo-100'
            : 'bg-red-50 border-red-200'
        }`}>
          <div className="flex items-center gap-2 flex-1">
            <Download className={`w-4 h-4 shrink-0 ${canDownload ? 'text-indigo-500' : 'text-red-500'}`} />
            <span className={canDownload ? 'text-indigo-800' : 'text-red-700'}>
              {canDownload
                ? <><strong>{creditsLeft}</strong> downloads remaining this month</>
                : <>No downloads left &mdash; <strong>upload a paper to earn more</strong></>
              }
            </span>
          </div>
          {/* Upload-to-earn chips — hidden on all screen sizes as per user request */}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 md:gap-6">
        {displayedPapers.map((paper) => {
          const isAI    = paper.isAIGenerated ?? false;
          const isImage = !isAI && ((paper as any).isImage ?? false);
          const dlState = downloadState[paper.id] ?? 'idle';
          return (
            <Card key={paper.id} className="border-none shadow-sm hover:shadow-md transition-shadow group">
              <CardHeader className="pb-3">
                <div className="flex justify-between items-start mb-2">
                  <Badge className={paper.type === 'Final'
                    ? 'bg-blue-100 text-blue-700 hover:bg-blue-100'
                    : paper.type === 'MST2'
                    ? 'bg-violet-100 text-violet-700 hover:bg-violet-100'
                    : 'bg-orange-100 text-orange-700 hover:bg-orange-100'}>
                    {/* Show admin-configured label if available, else raw type */}
                    {config.paperTypes?.find(pt => pt.value === paper.type)?.label?.split('(')[0]?.trim() || paper.type}
                  </Badge>
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-bold text-neutral-400">{paper.year}</span>
                    {(profile?.uid === paper.uploadedBy || profile?.role === 'teacher' || profile?.role === 'admin') && (
                      <>
                        {/* Edit Button */}
                        <Button
                          variant="ghost"
                          size="icon"
                          className="w-7 h-7 text-neutral-400 hover:text-violet-600 hover:bg-violet-50 rounded-lg transition-colors shrink-0"
                          onClick={(e) => {
                            e.stopPropagation();
                            setEditForm({
                              subjectName: paper.subjectName,
                              year: paper.year,
                              type: paper.type,
                              semester: paper.semester,
                              courseName: paper.courseName,
                            });
                            setEditError('');
                            setEditingPaper(paper);
                          }}
                          title="Edit paper details"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </Button>
                        {/* Delete Button */}
                        <Button
                          variant="ghost"
                          size="icon"
                          className="w-7 h-7 text-neutral-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors shrink-0"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeletePaper(paper.id);
                          }}
                          title="Delete paper"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      </>
                    )}
                  </div>
                </div>
                <CardTitle className="text-lg font-bold text-neutral-900 group-hover:text-primary transition-colors">
                  {paper.subjectName}
                </CardTitle>
                <CardDescription className="space-y-1">
                  <div className="flex items-center gap-1">
                    <BookOpen className="w-3 h-3" /> {paper.courseName}
                  </div>
                  <div className="flex items-center gap-1">
                    <GraduationCap className="w-3 h-3" /> Semester {paper.semester}
                  </div>
                </CardDescription>
              </CardHeader>
                <CardContent>
                  {/* Download count badge */}
                  {(paper.downloadCount ?? 0) > 0 && (
                    <div className="flex items-center gap-1 mb-2 text-xs text-neutral-400">
                      <Download className="w-3 h-3" />
                      <span>{paper.downloadCount} verified download{paper.downloadCount !== 1 ? 's' : ''}</span>
                      {paper.isAIGenerated && (
                        <Badge className="ml-auto text-[10px] bg-purple-100 text-purple-700 hover:bg-purple-100 py-0">
                          <Sparkles className="w-2.5 h-2.5 mr-1" />AI
                        </Badge>
                      )}
                    </div>
                  )}
                  <Button
                    variant="outline"
                    className="w-full gap-2 border-neutral-200 hover:bg-primary hover:text-white hover:border-primary transition-all"
                    disabled={dlState === 'loading'}
                    onClick={() => handleDownload(paper)}
                  >
                    {dlState === 'loading'
                      ? <><Loader2 className="w-4 h-4 animate-spin" /> Opening…</>
                      : isAI
                        ? <><Eye className="w-4 h-4" /> View Paper</>
                        : <><Download className="w-4 h-4" /> View / Download</>
                    }
                  </Button>
                  {/* Per-card download toast */}
                  {downloadToast?.paperId === paper.id && (
                    <p className={`mt-2 text-xs text-center font-medium ${
                      downloadToast.counted ? 'text-green-600' : 'text-amber-600'
                    }`}>
                      {downloadToast.message}
                    </p>
                  )}
                </CardContent>
            </Card>
          );
        })}

        {!presetsCleared && filteredPapers.length > 10 && (
          <div className="col-span-full flex flex-col items-center justify-center p-6 bg-blue-50/50 border border-dashed border-blue-200 rounded-2xl text-center space-y-2">
            <Info className="w-5 h-5 text-blue-500 shrink-0" />
            <p className="text-sm font-medium text-neutral-600">
              Showing top 10 of {filteredPapers.length} matching papers.
            </p>
            <Button
              variant="outline"
              size="sm"
              className="mt-1 border-blue-200 text-blue-700 bg-white hover:bg-blue-50"
              onClick={() => {
                setFilterSemester('All');
                setFilterCourse('All');
                setFilterSubject('All');
                setFilterType('All');
              }}
            >
              Clear presets to view all {filteredPapers.length} papers
            </Button>
          </div>
        )}

        {displayedPapers.length === 0 && (
          <div className="col-span-full py-20 text-center">
            <div className="inline-flex p-4 bg-neutral-100 rounded-full mb-4">
              <FileText className="w-8 h-8 text-neutral-400" />
            </div>
            <h3 className="text-lg font-semibold text-neutral-900">No papers found</h3>
            <p className="text-neutral-500">Try adjusting your search or filters.</p>
          </div>
        )}
      </div>
      </>
      )}

      {/* ── Duplicate Override Confirmation Dialog (teacher/admin only) ─────────── */}
      {pendingDuplicateOverride && (
        <Dialog open onOpenChange={() => handleCancelDuplicateOverride()}>
          <DialogContent className="sm:max-w-[480px] bg-white">
            <DialogHeader>
              <div className="flex justify-center mb-4">
                <div className="inline-flex p-4 bg-amber-100 rounded-full">
                  <AlertTriangle className="w-10 h-10 text-amber-600" />
                </div>
              </div>
              <DialogTitle className="text-center text-xl text-neutral-900">
                Duplicate Paper Detected
              </DialogTitle>
              <DialogDescription className="text-center text-sm text-neutral-500 mt-1">
                This paper has similar content to an existing paper in the repository.
              </DialogDescription>
            </DialogHeader>

            <div className="px-1 space-y-3 my-2">
              {/* Similarity score badge */}
              <div className="flex items-center justify-between p-3.5 bg-neutral-50 rounded-2xl border border-neutral-100">
                <span className="text-sm font-semibold text-neutral-700">Similarity Score</span>
                <span className={`text-base font-black px-4 py-1 rounded-xl ${
                  (pendingDuplicateOverride.dupResult.similarityScore ?? 0) >= 80
                    ? 'bg-red-100 text-red-700'
                    : 'bg-amber-100 text-amber-700'
                }`}>
                  {pendingDuplicateOverride.dupResult.similarityScore ?? '—'}%
                </span>
              </div>

              {/* Matched paper subject */}
              {pendingDuplicateOverride.dupResult.analysis?.detectedSubject && (
                <div className="p-3.5 bg-blue-50 rounded-2xl border border-blue-100">
                  <p className="text-xs font-bold text-blue-500 uppercase tracking-widest mb-0.5">Matched Subject</p>
                  <p className="text-sm font-semibold text-blue-900">
                    {pendingDuplicateOverride.dupResult.analysis.detectedSubject}
                  </p>
                </div>
              )}

              {/* Warning note */}
              <div className="p-3.5 bg-amber-50 rounded-2xl border border-amber-100 flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 shrink-0 text-amber-500 mt-0.5" />
                <p className="text-xs text-amber-700 leading-relaxed">
                  Some papers are <strong>similar by nature</strong> but have different questioning sense.
                  Only approve if you're certain this is a genuinely distinct paper.
                  This action will be logged for admin review.
                </p>
              </div>
            </div>

            <DialogFooter className="flex gap-2 mt-2">
              <Button
                variant="outline"
                className="flex-1"
                onClick={handleCancelDuplicateOverride}
                disabled={analyzing}
              >
                Cancel Upload
              </Button>
              <Button
                className="flex-1 bg-amber-600 hover:bg-amber-700 text-white shadow-sm"
                onClick={handleProceedAnyway}
                disabled={analyzing}
              >
                {analyzing
                  ? <><Loader2 className="w-4 h-4 animate-spin mr-2" />Saving…</>
                  : 'Proceed Anyway'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {/* ── Success Dialog (shown after any upload, real or silent duplicate) ── */}
      <Dialog open={!!successInfo} onOpenChange={() => setSuccessInfo(null)}>
        <DialogContent className="sm:max-w-[400px] bg-white">
          <DialogHeader>
            <div className="flex justify-center mb-4">
              <div className="inline-flex p-4 bg-green-100 rounded-full">
                <CheckCircle2 className="w-10 h-10 text-green-600" />
              </div>
            </div>
            <DialogTitle className="text-center text-xl">Upload Successful!</DialogTitle>
            <DialogDescription className="text-center text-sm text-neutral-500 mt-1">
              Your question paper has been saved to the repository and is now visible to students.
            </DialogDescription>
          </DialogHeader>
          {/* Credit award callout */}
          {(successInfo?.creditsEarned ?? 0) > 0 && (
            <div className="mx-4 p-3 bg-indigo-50 border border-indigo-100 rounded-xl flex items-center gap-3">
              <div className="p-2 bg-indigo-100 rounded-lg shrink-0">
                <Download className="w-4 h-4 text-indigo-600" />
              </div>
              <div>
                <p className="text-sm font-semibold text-indigo-900">
                  +{successInfo!.creditsEarned} download credit{successInfo!.creditsEarned !== 1 ? 's' : ''} earned!
                </p>
                <p className="text-xs text-indigo-600 mt-0.5">
                  {successInfo!.creditsEarned === 5
                    ? 'Original paper — full reward!'
                    : successInfo!.creditsEarned === 2
                    ? 'Partial match — partial reward'
                    : 'Duplicate contribution — small reward'}
                </p>
              </div>
            </div>
          )}
          <DialogFooter className="mt-4">
            <Button className="w-full" onClick={() => setSuccessInfo(null)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Image Lightbox Modal ──────────────────────────────────────────── */}
      {lightbox && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          onClick={() => setLightbox(null)}
          onKeyDown={e => e.key === 'Escape' && setLightbox(null)}
          role="dialog"
          aria-modal="true"
          aria-label={lightbox.title}
        >
          {/* Stop propagation so clicking the image itself doesn't close */}
          <div
            className="relative max-w-4xl w-full bg-white rounded-2xl shadow-2xl overflow-hidden"
            onClick={e => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between px-5 py-3 border-b border-neutral-100">
              <span className="text-sm font-semibold text-neutral-800 truncate">{lightbox.title}</span>
              <div className="flex items-center gap-2 shrink-0">
                {lightbox.url.startsWith('https://') && (
                  <button
                    className="flex items-center gap-1.5 text-xs font-medium text-primary hover:underline disabled:opacity-50"
                    onClick={e => { e.stopPropagation(); handleSaveImage(lightbox.url, lightbox.title); }}
                    disabled={savingImage}
                  >
                    {savingImage
                      ? <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Saving…</>
                      : <><Download className="w-3.5 h-3.5" /> Save image</>}
                  </button>
                )}
                <button
                  onClick={() => setLightbox(null)}
                  className="p-1.5 rounded-lg hover:bg-neutral-100 text-neutral-500 hover:text-neutral-800 transition-colors"
                  aria-label="Close"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            {/* Image */}
            <div className="max-h-[80vh] overflow-auto bg-neutral-50 flex items-center justify-center p-4">
              <img
                src={lightbox.url}
                alt={lightbox.title}
                className="max-w-full rounded-lg object-contain"
                style={{ maxHeight: '75vh' }}
              />
            </div>
          </div>
        </div>
      )}

      {/* \u2500\u2500 PDF In-App Viewer \u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500 */}
      {pdfViewer && (
        <div
          className="fixed inset-0 z-50 flex flex-col bg-black/90"
          role="dialog"
          aria-modal="true"
        >
          {/* Header \u2014 title truncates, buttons always visible */}
          <div className="flex items-center gap-2 px-3 py-2.5 bg-white border-b border-neutral-200 shrink-0">
            <FileText className="w-4 h-4 text-primary shrink-0" />
            <span className="text-sm font-semibold text-neutral-800 truncate flex-1 min-w-0">
              {pdfViewer.title}
            </span>
            {/* Download button */}
            <a
              href={pdfViewer.url}
              target="_blank"
              rel="noopener noreferrer"
              download
              className="shrink-0 flex items-center gap-1 text-xs font-bold text-white bg-primary hover:bg-primary/90 px-2.5 py-1.5 rounded-lg transition-colors"
              onClick={e => e.stopPropagation()}
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Download</span>
            </a>
            {/* Close button \u2014 large, always visible */}
            <button
              onClick={() => setPdfViewer(null)}
              className="shrink-0 w-9 h-9 flex items-center justify-center rounded-lg bg-neutral-100 hover:bg-red-100 text-neutral-600 hover:text-red-600 transition-colors"
              aria-label="Close"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          {/* PDF via Google Docs viewer \u2014 renders Cloudinary raw PDFs correctly */}
          <iframe
            src={`https://docs.google.com/viewer?url=${encodeURIComponent(pdfViewer.url)}&embedded=true`}
            title={pdfViewer.title}
            className="w-full flex-1 bg-neutral-100"
            style={{ border: 'none' }}
            allow="fullscreen"
          />
        </div>
      )}

      {/* ── AI Paper Viewer ───────────────────────────────────────────────── */}
      {aiPaperViewer && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          onClick={() => setAiPaperViewer(null)}
          role="dialog"
          aria-modal="true"
          aria-label={`${aiPaperViewer.content.subjectName} Question Paper`}
        >
          <div
            className="relative w-full max-w-3xl bg-white rounded-2xl shadow-2xl overflow-hidden flex flex-col"
            style={{ maxHeight: '90vh' }}
            onClick={e => e.stopPropagation()}
          >
            {/* Header toolbar */}
            <div className="flex items-center justify-between px-5 py-3 border-b border-neutral-100 shrink-0 bg-purple-50">
              <div className="flex items-center gap-2">
                <div className="p-1.5 bg-purple-100 rounded-lg">
                  <BrainCircuit className="w-4 h-4 text-purple-600" />
                </div>
                <div>
                  <p className="text-sm font-bold text-neutral-800">{aiPaperViewer.content.subjectName}</p>
                  <p className="text-xs text-neutral-500">{aiPaperViewer.content.type} • Semester {aiPaperViewer.paper.semester} • {aiPaperViewer.paper.year}</p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-1.5 text-xs h-8 border-purple-200 text-purple-700 hover:bg-purple-100"
                  onClick={handlePrintAIPaper}
                >
                  <Printer className="w-3.5 h-3.5" /> Print / Save PDF
                </Button>
                <button
                  onClick={() => setAiPaperViewer(null)}
                  className="p-1.5 rounded-lg hover:bg-neutral-100 text-neutral-500 hover:text-neutral-800 transition-colors"
                  aria-label="Close"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Paper content */}
            <div className="overflow-y-auto flex-1 p-6">
              {/* Paper header — IKGPTU authentic format */}
              <div className="border-b-2 border-neutral-900 pb-5 mb-6">
                <div className="text-center">
                  <p className="text-base font-bold font-serif">IKG Punjab Technical University, Amritsar Campus</p>
                  <p className="text-sm font-bold font-serif mt-1">
                    {(() => {
                      const t = aiPaperViewer.content.type.toUpperCase();
                      if (t === 'MST1') return 'Mid Semester Test-I';
                      if (t === 'MST2') return 'Mid Semester Test-II';
                      if (t === 'MST') return 'Mid Semester Test';
                      return config.paperTypes?.find(pt => pt.value === aiPaperViewer.content.type)?.label || 'Final Examination';
                    })()}
                  </p>
                </div>
                <div className="flex justify-between mt-3 text-sm">
                  <div>
                    <p><span className="font-bold">Subject:</span>{aiPaperViewer.content.subjectName}</p>
                  </div>
                  <div className="text-right">
                    <p><span className="font-bold">Course/Semester:</span> {aiPaperViewer.paper.courseName}/{aiPaperViewer.paper.semester}<sup>th</sup></p>
                  </div>
                </div>
                <div className="flex justify-between mt-1 text-sm">
                  <div>
                    <p><span className="font-bold">Year:</span> {aiPaperViewer.paper.year}</p>
                  </div>
                  <div className="text-right">
                    <p><span className="font-bold">Max Time:</span> {aiPaperViewer.content.timeAllowed === '1.5 Hours' ? '90 Minutes' : aiPaperViewer.content.timeAllowed}</p>
                  </div>
                </div>
              </div>

              {/* Instructions — matching real paper */}
              <div className="mb-5 text-sm font-serif border-b border-neutral-300 pb-4">
                <p className="font-bold mb-1">Instructions:</p>
                {aiPaperViewer.content.type.toUpperCase().startsWith('MST') ? (
                  <>
                    <p><span className="font-bold">Section-A:</span> All questions are compulsory. Each question carries 2 marks.</p>
                    <p><span className="font-bold">Section-B:</span> Attempt any two questions. Each question carries 4 marks.</p>
                    <p><span className="font-bold">Section-C:</span> Attempt any one question. The question carries 8 Marks.</p>
                  </>
                ) : (
                  <>
                    <p><span className="font-bold">Section-A:</span> All questions are compulsory. Each question carries 2 marks.</p>
                    <p><span className="font-bold">Section-B:</span> Attempt any four questions. Each question carries 5 marks.</p>
                    <p><span className="font-bold">Section-C:</span> Attempt any two questions. Each question carries 10 marks.</p>
                  </>
                )}
              </div>

              {/* Sections */}
              <div className="space-y-7 font-serif">
                {aiPaperViewer.content.sections.map((section, si) => (
                  <div key={section.title}>
                    <div className="flex items-baseline gap-3 mb-2">
                      <h4 className="text-base font-bold uppercase underline underline-offset-2">{section.title}</h4>
                      <p className="text-xs text-neutral-500 italic">{section.description}</p>
                    </div>
                    <ol className="space-y-3 ml-2">
                      {section.questions.map((q, qi) => (
                        <li key={q.id} className="flex gap-3 text-sm">
                          <span className="font-bold shrink-0 text-neutral-800 w-6 text-right">{si === 0 ? qi + 1 : `${String.fromCharCode(65 + si)}${qi + 1}`}.</span>
                          <span className="flex-1 text-neutral-800 leading-relaxed whitespace-pre-wrap">{q.text}</span>
                          <span className="shrink-0 font-bold text-xs text-neutral-500 ml-2 whitespace-nowrap">({q.marks} M)</span>
                        </li>
                      ))}
                    </ol>
                  </div>
                ))}
              </div>

              {/* Footer */}
              <div className="mt-8 pt-4 border-t border-neutral-200 text-center text-xs text-neutral-400">
                AI-Generated Paper &mdash; IKGPTU Attendance System Pro
              </div>
            </div>
          </div>
        </div>
      )}
      {/* ── Camera Capture Modal ──────────────────────────────────────────── */}
      {cameraOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/95 p-2 animate-in fade-in duration-200">
          <div className="relative w-full max-w-lg bg-neutral-900 rounded-2xl overflow-hidden shadow-2xl flex flex-col max-h-[92vh] border border-neutral-800">

            {/* Header */}
            <div className="flex items-center justify-between px-4 py-3 bg-neutral-800 border-b border-neutral-700 shrink-0">
              <div className="flex items-center gap-2">
                <Camera className="w-4 h-4 text-indigo-400" />
                <span className="text-sm font-bold text-white">Multi-Page Capture</span>
              </div>
              <button onClick={closeCamera} className="p-1.5 rounded-lg hover:bg-neutral-700 text-neutral-400 hover:text-white transition-colors">
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Tips bar */}
            <div className="px-4 py-2 bg-indigo-900/60 border-b border-indigo-800 text-xs text-indigo-300 flex items-center gap-2 shrink-0">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              Snap photos of each page in order. Make sure text is flat and well-lit.
            </div>

            {/* Content / Preview Area */}
            <div className="flex-1 min-h-[300px] max-h-[60vh] bg-black p-4 overflow-y-auto flex flex-col items-center justify-center">
              {capturedPhotos.length === 0 ? (
                <div className="text-center py-10 space-y-4">
                  <div className="w-20 h-20 rounded-full bg-neutral-800 flex items-center justify-center mx-auto text-neutral-400 border border-neutral-700">
                    <Camera className="w-10 h-10" />
                  </div>
                  <div>
                    <h3 className="text-white font-bold text-base">No pages yet</h3>
                    <p className="text-neutral-400 text-xs mt-1 px-6">
                      Tap "Take Photo" below to capture pages of your question paper using your phone's camera.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-3 w-full animate-in fade-in zoom-in duration-200">
                  {capturedPhotos.map((url, idx) => (
                    <div key={idx} className="relative aspect-[3/4] rounded-lg border border-neutral-700 bg-neutral-800 overflow-hidden shadow-md group">
                      <img src={url} alt={`Page ${idx + 1}`} className="w-full h-full object-cover" />
                      
                      {/* Delete Button */}
                      <button
                        type="button"
                        onClick={() => setCapturedPhotos(prev => prev.filter((_, i) => i !== idx))}
                        className="absolute top-1.5 right-1.5 p-1 rounded-full bg-red-600/90 text-white hover:bg-red-700 transition-colors shadow-md border border-red-500"
                        title="Delete page"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>

                      {/* Page Label */}
                      <span className="absolute bottom-1.5 left-1.5 bg-black/75 text-[10px] font-bold text-white px-2 py-0.5 rounded leading-none border border-neutral-600">
                        Page {idx + 1}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Controls */}
            <div className="px-4 py-4 bg-neutral-800 border-t border-neutral-700 flex items-center justify-between gap-3 shrink-0">
              <Button
                type="button"
                variant="outline"
                className="flex-1 border-neutral-600 text-neutral-300 hover:text-white hover:bg-neutral-700 bg-transparent text-sm h-11"
                onClick={() => {
                  cameraInputRef.current?.click();
                }}
              >
                📷 {capturedPhotos.length === 0 ? 'Take Photo' : 'Take Another Photo'}
              </Button>

              <Button
                type="button"
                disabled={capturedPhotos.length === 0}
                onClick={acceptPhotos}
                className={`flex-1 font-bold text-sm h-11 transition-all ${
                  capturedPhotos.length === 0 
                    ? 'bg-neutral-700 text-neutral-400 cursor-not-allowed border-transparent' 
                    : 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-lg shadow-emerald-950/20'
                }`}
              >
                ✓ Done ({capturedPhotos.length})
              </Button>
            </div>

          </div>
        </div>
      )}

      {/* ── Edit Paper Dialog ── */}
      <Dialog open={!!editingPaper} onOpenChange={(open) => { if (!open) setEditingPaper(null); }}>
        <DialogContent className="max-w-md rounded-3xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base font-black">
              <div className="w-8 h-8 rounded-xl bg-violet-100 flex items-center justify-center">
                <Edit2 className="w-4 h-4 text-violet-600" />
              </div>
              Edit Paper Details
            </DialogTitle>
            <DialogDescription className="text-xs">
              Update the metadata for this question paper. The file itself won't change.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">

            {/* 1. Course */}
            <div className="space-y-1.5">
              <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest font-mono">Course *</label>
              <Select
                value={editForm.courseName}
                onValueChange={v => setEditForm(f => ({ ...f, courseName: v, subjectName: '' }))}
              >
                <SelectTrigger className="rounded-xl border-neutral-200 h-10">
                  <SelectValue placeholder="Select course" />
                </SelectTrigger>
                <SelectContent>
                  {courseNames.map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                  {editForm.courseName && !courseNames.includes(editForm.courseName) && (
                    <SelectItem value={editForm.courseName}>{editForm.courseName}</SelectItem>
                  )}
                </SelectContent>
              </Select>
            </div>

            {/* 2. Semester */}
            <div className="space-y-1.5">
              <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest font-mono">Semester *</label>
              <Select
                value={editForm.semester}
                onValueChange={v => setEditForm(f => ({ ...f, semester: v, subjectName: '' }))}
              >
                <SelectTrigger className="rounded-xl border-neutral-200 h-10">
                  <SelectValue placeholder="Select semester" />
                </SelectTrigger>
                <SelectContent>
                  {Array.from({ length: getSemesterCount(editForm.courseName) || 8 }, (_, i) => (
                    <SelectItem key={i + 1} value={String(i + 1)}>Semester {i + 1}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* 3. Subject — dropdown from course + semester */}
            <div className="space-y-1.5">
              <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest font-mono">Subject *</label>
              {(() => {
                const subjectList = getSubjectsForSemester(editForm.courseName, editForm.semester);
                // Include the current subject if it's not in the list (legacy data)
                const allSubjects = (editForm.subjectName && !subjectList.includes(editForm.subjectName))
                  ? [...subjectList, editForm.subjectName]
                  : subjectList;
                return (
                  <Select
                    value={editForm.subjectName}
                    onValueChange={v => setEditForm(f => ({ ...f, subjectName: v }))}
                    disabled={!editForm.courseName || !editForm.semester}
                  >
                    <SelectTrigger className="rounded-xl border-neutral-200 h-10">
                      <SelectValue placeholder={
                        !editForm.courseName
                          ? 'Select a course first'
                          : !editForm.semester
                          ? 'Select a semester first'
                          : allSubjects.length === 0
                          ? 'No subjects found'
                          : 'Select subject'
                      } />
                    </SelectTrigger>
                    <SelectContent>
                      {allSubjects.map(s => (
                        <SelectItem key={s} value={s}>{s}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                );
              })()}
              {editForm.courseName && editForm.semester && getSubjectsForSemester(editForm.courseName, editForm.semester).length === 0 && (
                <p className="text-[10px] text-amber-500">No subjects registered for this course/semester yet.</p>
              )}
            </div>

            {/* 4. Paper Type */}
            <div className="space-y-1.5">
              <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest font-mono">Paper Type</label>
              <Select value={editForm.type} onValueChange={v => setEditForm(f => ({ ...f, type: v }))}>
                <SelectTrigger className="rounded-xl border-neutral-200 h-10">
                  <SelectValue placeholder="Select type" />
                </SelectTrigger>
                <SelectContent>
                  {(config.paperTypes?.length > 0 ? config.paperTypes : [
                    { value: 'MST1', label: 'MST 1 (Mid Semester Test 1)' },
                    { value: 'MST2', label: 'MST 2 (Mid Semester Test 2)' },
                    { value: 'Final', label: 'Final Examination' },
                  ]).map(pt => (
                    <SelectItem key={pt.value} value={pt.value}>{pt.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* 5. Year */}
            <div className="space-y-1.5">
              <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest font-mono">Year</label>
              <Input
                value={editForm.year}
                onChange={e => setEditForm(f => ({ ...f, year: e.target.value }))}
                placeholder="e.g. 2025"
                className="rounded-xl border-neutral-200 h-10"
              />
            </div>

            {/* Error */}
            {editError && (
              <p className="text-xs text-red-500 flex items-center gap-1">
                <AlertCircle className="w-3 h-3" /> {editError}
              </p>
            )}
          </div>

          <DialogFooter className="gap-2">
            <Button
              variant="outline"
              onClick={() => setEditingPaper(null)}
              className="rounded-xl"
              disabled={editSaving}
            >
              Cancel
            </Button>
            <Button
              onClick={handleEditPaper}
              disabled={editSaving}
              className="rounded-xl bg-violet-600 hover:bg-violet-700 text-white gap-2"
            >
              {editSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              {editSaving ? 'Saving…' : 'Save Changes'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
