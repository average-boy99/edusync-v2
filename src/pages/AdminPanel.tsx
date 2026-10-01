import { useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { UserProfile, Course, AcademicProgram, InviteLink, Batch, CourseAssignment, RoomResource, LabAllocation } from '../types';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { collection, doc, query, where, getDocs, setDoc, updateDoc, onSnapshot, deleteDoc, getDoc } from 'firebase/firestore';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import {
  Shield, BookOpen, Users, Plus, Trash2, Edit2, Check, Cpu,
  GraduationCap, UserCheck, Loader2, Link2, Copy, CheckCheck,
  CheckCircle2, UserX, UserPlus, RefreshCw, School, Clock, AlertTriangle,
  ImagePlus, X as XIcon, Calculator, Sliders, Sparkles, Layers,
  Monitor, Projector, FlaskConical, Tv2, Radio, Zap, BookMarked,
  Building2, ChevronDown, ChevronRight, Search, Bell, CheckSquare,
  TrendingUp,
} from 'lucide-react';
import { API } from '../lib/apiRoutes';
import { motion, AnimatePresence } from 'motion/react';
import {
  generateInviteLink, subscribeToInviteLinks,
  generateHodInviteLink, subscribeToHodInviteLinks,
} from '../lib/inviteLinks';
import {
  useInstitutionConfig, saveInstitutionConfig,
  DEFAULT_CONFIG, DEFAULT_EVALUATION_PAPERS, attMarksFromPct,
  type InstitutionConfig, type AttendanceLadderEntry,
} from '../lib/institutionConfig';
import { computePaperAggregate } from '../lib/gradeCalculator';
import EvaluationSchemeWizard from '../components/EvaluationSchemeWizard';
import { ParsedEvaluationScheme } from '../lib/schemeLearner';
import {
  createBatch, addStudentsToBatch, removeStudentFromBatch, deleteBatch,
  assignTeacherToSubject, unassignTeacher,
  claimResources, releaseResources, forceReleaseResource,
} from '../lib/batchService';
import {
  getLabAllocations, addLabAllocation, updateLabAllocation, deleteLabAllocation, getAssignedTeacherIds,
} from '../lib/roleService';
import { generateSmartSubjectCode, parseSubjectNameAndCode } from '../lib/subjectCodeUtils';

// Reliable photo avatar — shows photo if set, falls back to letter initial
function AdminAvatar({ photoUrl, name, size = 'md', shape = 'rounded', fallbackColor = 'bg-primary' }: {
  photoUrl?: string; name?: string;
  size?: 'sm' | 'md';
  shape?: 'rounded' | 'circle';
  fallbackColor?: string;
}) {
  const [imgError, setImgError] = useState(false);
  useEffect(() => { setImgError(false); }, [photoUrl]);
  const initial = name?.charAt(0)?.toUpperCase() || '?';
  const sizeClass = size === 'sm' ? 'w-9 h-9 text-sm' : 'w-11 h-11 text-base';
  const shapeClass = shape === 'circle' ? 'rounded-full' : 'rounded-2xl';
  const showPhoto = !!photoUrl && !imgError;
  return (
    <div className={`${sizeClass} ${shapeClass} overflow-hidden flex items-center justify-center font-black text-white shrink-0 ${showPhoto ? 'bg-neutral-200' : fallbackColor}`}>
      {showPhoto ? (
        <img src={photoUrl} alt={name || ''} referrerPolicy="no-referrer" onError={() => setImgError(true)} className="w-full h-full object-cover" />
      ) : initial}
    </div>
  );
}

interface AdminPanelProps {
  profile: UserProfile | null;
}

export default function AdminPanel({ profile }: AdminPanelProps) {
  const [searchParams] = useSearchParams();
  const [activeTab, setActiveTab] = useState<'programs' | 'teachers' | 'faculty' | 'hodInvites' | 'settings' | 'questionPapers' | 'classes' | 'library' | 'assignRoles'>(() => {
    const t = searchParams.get('tab');
    if (t === 'faculty')      return 'faculty';
    if (t === 'hodInvites')   return 'hodInvites';
    if (t === 'rfid' || t === 'teachers' || t === 'library') return 'assignRoles';
    if (t === 'classes')      return 'classes';
    if (t === 'assignRoles')  return 'assignRoles';
    return 'programs';
  });

  useEffect(() => {
    const t = searchParams.get('tab');
    if (t === 'faculty') {
      setActiveTab('faculty');
    } else if (t === 'rfid' || t === 'teachers' || t === 'library') {
      setActiveTab('assignRoles');
    } else if (t === 'programs') {
      setActiveTab('programs');
    }
  }, [searchParams]);

  // Academic Programs State
  const [programs, setPrograms] = useState<AcademicProgram[]>([]);
  const [selectedProgId, setSelectedProgId] = useState<string>('');
  const [selectedSem, setSelectedSem] = useState<string>('1');

  // Forms for Programs
  const [progNameInput, setProgNameInput] = useState('');
  const [progSemCount, setProgSemCount] = useState('8');
  const [newSubName, setNewSubName] = useState('');
  const [newSubCode, setNewSubCode] = useState('');

  // Editing Academic Programs
  const [editingSubIndex, setEditingSubIndex] = useState<number | null>(null);
  const [editingSubVal, setEditingSubVal] = useState('');

  // Teachers and RFID Config State
  const [teachers, setTeachers] = useState<UserProfile[]>([]);
  const [tokenizationTeacherId, setTokenizationTeacherId] = useState<string>('');
  const [libraryTeacherId, setLibraryTeacherId] = useState<string>('');
  // Class deployment configuration (legacy — replaced by Classes tab flow)
  const [deployTeacherId, setDeployTeacherId] = useState<string>('');
  const [deployingSub, setDeployingSub] = useState<string | null>(null);
  const [deploymentSuccess, setDeploymentSuccess] = useState<string | null>(null);

  // ── Classes Tab State ─────────────────────────────────────────────────────
  const [batches, setBatches] = useState<Batch[]>([]);
  const [selectedBatchId, setSelectedBatchId] = useState<string>('');
  const [assignments, setAssignments] = useState<CourseAssignment[]>([]);
  const [resources, setResources] = useState<RoomResource[]>([]);

  // Batch create form
  const [showCreateBatch, setShowCreateBatch] = useState(false);
  const [newBatchName, setNewBatchName] = useState('');
  const [newBatchProgId, setNewBatchProgId] = useState('');
  const [newBatchSem, setNewBatchSem] = useState('1');
  const [newBatchYear, setNewBatchYear] = useState('2024-2025');
  const [newBatchCapacity, setNewBatchCapacity] = useState('');
  const [creatingBatch, setCreatingBatch] = useState(false);

  // Batch detail / student management
  const [selectedBatchForStudents, setSelectedBatchForStudents] = useState<Batch | null>(null);
  const [batchStudentSearch, setBatchStudentSearch] = useState('');
  const [allStudents, setAllStudents] = useState<UserProfile[]>([]);
  const [studentsLoading, setStudentsLoading] = useState(false);

  // Teacher assignment modal
  const [assignModal, setAssignModal] = useState<{subject: string; subjectCode: string} | null>(null);
  const [assignTeacherId, setAssignTeacherId] = useState('');
  const [assignSessionType, setAssignSessionType] = useState<'lecture'|'lab'|'tutorial'>('lecture');
  const [assignResourceId, setAssignResourceId] = useState('');
  const [assignRoomLabel, setAssignRoomLabel] = useState('');
  const [assigning, setAssigning] = useState(false);

  // Resource management
  const [showAddResource, setShowAddResource] = useState(false);
  const [newResName, setNewResName] = useState('');
  const [newResType, setNewResType] = useState<'projector'|'lab'|'smartboard'|'other'>('projector');
  const [newResLocation, setNewResLocation] = useState('');
  const [savingResource, setSavingResource] = useState(false);



  // Faculty Management State
  const [inviteLinks, setInviteLinks] = useState<InviteLink[]>([]);
  const [generatingLink, setGeneratingLink] = useState(false);
  const [activeInviteUrl, setActiveInviteUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [countdown, setCountdown] = useState<number | null>(null);
  const countdownRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [suspendingUid, setSuspendingUid] = useState<string | null>(null);
  const [deletingUid, setDeletingUid] = useState<string | null>(null);

  // Pending teacher approvals
  const [pendingTeachers, setPendingTeachers] = useState<UserProfile[]>([]);
  const [approvingUid, setApprovingUid] = useState<string | null>(null);
  const [rejectingUid, setRejectingUid] = useState<string | null>(null);

  // HOD Invite State
  const [hodInviteLinks, setHodInviteLinks]       = useState<InviteLink[]>([]);
  const [generatingHodLink, setGeneratingHodLink] = useState(false);
  const [activeHodInviteUrl, setActiveHodInviteUrl] = useState<string | null>(null);
  const [hodCopied, setHodCopied]                 = useState(false);
  const [hodCountdown, setHodCountdown]           = useState<number | null>(null);
  const hodCountdownRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [allHods, setAllHods]                     = useState<UserProfile[]>([]);
  /** Stream selected by the current HOD when generating a new HOD invite link. */
  const [hodInviteSelectedStream, setHodInviteSelectedStream]     = useState<string>('');
  const [hodInviteSelectedProgId, setHodInviteSelectedProgId]     = useState<string>('');

  // ── Lab Allocations State (Assign Roles tab) ─────────────────────────────
  const [labAllocations, setLabAllocations]             = useState<LabAllocation[]>([]);
  const [labAllocationsLoading, setLabAllocationsLoading] = useState(false);
  /** Modal state: null=closed, 'add'=new, LabAllocation=editing */
  const [labModal, setLabModal]                         = useState<null | 'add' | LabAllocation>(null);
  const [labFormName, setLabFormName]                   = useState('');
  const [labFormNumber, setLabFormNumber]               = useState('');
  const [labFormTeacherId, setLabFormTeacherId]         = useState('');
  const [labFormSaving, setLabFormSaving]               = useState(false);

  // Global loading/success states
  const [loading, setLoading] = useState(false);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);

  // ── Institution Settings state ────────────────────────────────────────────
  const liveConfig = useInstitutionConfig();
  const [settingsForm, setSettingsForm] = useState<InstitutionConfig>(DEFAULT_CONFIG);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [settingsSaved, setSettingsSaved] = useState(false);

  // Sync form with live Firestore config when it loads
  useEffect(() => {
    setSettingsForm(liveConfig);
  }, [liveConfig]);

  // ── Simulator state for Live Assessment Scheme Preview ─────────────────
  const [showManualBuilder, setShowManualBuilder] = useState(false);
  const [simScores, setSimScores] = useState<Record<string, number>>({
    paper_1: 22,
    paper_2: 24,
    paper_3: 20,
    paper_4: 25,
  });
  const [simAssign, setSimAssign] = useState<number>(9);
  const [simAttRate, setSimAttRate] = useState<number>(92);

  // ── Logo upload state ─────────────────────────────────────────────────
  const logoFileInputRef = useRef<HTMLInputElement>(null);
  const [logoUploadState, setLogoUploadState] = useState<'idle' | 'uploading' | 'done' | 'error'>('idle');
  const [logoUploadError, setLogoUploadError] = useState<string>('');
  const [logoDragOver, setLogoDragOver] = useState(false);

  const handleLogoFile = async (file: File | null) => {
    if (!file) return;

    // Validate
    const allowedTypes = ['image/png', 'image/jpeg', 'image/svg+xml', 'image/webp'];
    if (!allowedTypes.includes(file.type)) {
      setLogoUploadError('Only PNG, JPG, SVG, or WebP files are accepted.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setLogoUploadError('File is too large. Maximum size is 2 MB.');
      return;
    }

    setLogoUploadError('');
    setLogoUploadState('uploading');

    try {
      const folder       = 'institutionLogos';
      const cloudName    = import.meta.env.VITE_CLOUDINARY_CLOUD_NAME;
      const uploadPreset = import.meta.env.VITE_CLOUDINARY_UPLOAD_PRESET;

      const fd = new FormData();
      fd.append('file',          file, file.name);
      fd.append('upload_preset', uploadPreset);
      fd.append('folder',        folder);

      const upRes = await fetch(
        `https://api.cloudinary.com/v1_1/${cloudName}/image/upload`,
        { method: 'POST', body: fd }
      );
      if (!upRes.ok) {
        const e = await upRes.json().catch(() => ({}));
        throw new Error(e?.error?.message || 'Upload failed.');
      }
      const data = await upRes.json();
      setSettingsForm(f => ({ ...f, logoUrl: data.secure_url as string }));
      setLogoUploadState('done');
    } catch (err: any) {
      setLogoUploadError(err.message || 'Upload failed.');
      setLogoUploadState('error');
    }
  };

  const selectedProg = programs.find(p => p.id === selectedProgId);

  // 1. Fetch Academic Programs dynamically
  // Stream HODs only see their assigned program; Account Directors see all.
  const isStreamHod = !!profile?.stream;
  const hodProgramId = profile?.assignedProgramId;
  useEffect(() => {
    const unsub = onSnapshot(collection(db, 'academicPrograms'), (snap) => {
      let list = snap.docs.map(doc => ({ id: doc.id, ...doc.data() } as AcademicProgram));
      // Stream-scope: if HOD has an assigned program, only show that one
      if (isStreamHod && hodProgramId) {
        list = list.filter(p => p.id === hodProgramId);
      }
      setPrograms(list);
      // Only auto-select the first program when no program is currently selected.
      // Use functional setState to avoid stale closure — reads the latest value.
      if (list.length > 0) {
        setSelectedProgId(prev => prev ? prev : list[0].id);
      }
    }, e => handleFirestoreError(e, OperationType.LIST, 'academicPrograms'));
    return () => unsub();
  }, [isStreamHod, hodProgramId]);

  // 2. Fetch Teachers list & RFID configuration
  useEffect(() => {
    // Query 1: Pending teachers (awaiting HOD approval)
    const qPending = query(
      collection(db, 'users'),
      where('role', '==', 'teacher'),
      where('teacherStatus', '==', 'pending')
    );
    const unsubPending = onSnapshot(qPending, (snap) => {
      setPendingTeachers(snap.docs.map(d => ({ uid: d.id, ...d.data() } as UserProfile)));
    }, (err) => {
      console.error('[AdminPanel] Pending teachers query failed:', err);
      // Fallback: fetch all teachers and filter client-side
      getDocs(query(collection(db, 'users'), where('role', '==', 'teacher'))).then(snap => {
        const all = snap.docs.map(d => ({ uid: d.id, ...d.data() } as UserProfile));
        setPendingTeachers(all.filter(t => t.teacherStatus === 'pending'));
        setTeachers(all.filter(t => t.teacherStatus !== 'pending' && t.teacherStatus !== 'rejected'));
      }).catch(e => console.error('[AdminPanel] Fallback teacher fetch failed:', e));
    });

    // Query 2: Approved teachers (for RFID duty assignment etc.)
    const qApproved = query(
      collection(db, 'users'),
      where('role', '==', 'teacher')
    );
    const unsubTeachers = onSnapshot(qApproved, (snap) => {
      const all = snap.docs.map(d => ({ uid: d.id, ...d.data() } as UserProfile));
      // Approved = not pending and not rejected (includes legacy accounts with no teacherStatus)
      setTeachers(all.filter(t => t.teacherStatus !== 'pending' && t.teacherStatus !== 'rejected'));
    }, (err) => {
      console.error('[AdminPanel] Teachers query failed:', err);
    });

    // Listen for Specialized Tokenization settings config
    const configRef = doc(db, 'system', 'config');
    const unsubConfig = onSnapshot(configRef, (docSnap) => {
      if (docSnap.exists()) {
        setTokenizationTeacherId(docSnap.data().tokenizationTeacherId || '');
        setLibraryTeacherId(docSnap.data().libraryTeacherId || '');
      }
    });

    return () => {
      unsubPending();
      unsubTeachers();
      unsubConfig();
    };
  }, []);

  // ── Classes Tab: subscribe to batches ──────────────────────────────────────
  useEffect(() => {
    const unsub = onSnapshot(collection(db, 'batches'), snap => {
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() } as Batch));
      list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      setBatches(list);
      // Auto-select first batch when none selected
      if (list.length > 0) setSelectedBatchId(prev => prev || list[0].id);
    });
    return () => unsub();
  }, []);

  // ── Classes Tab: subscribe to assignments for selected batch ───────────────
  useEffect(() => {
    if (!selectedBatchId) { setAssignments([]); return; }
    const q = query(collection(db, 'courseAssignments'), where('batchId', '==', selectedBatchId));
    const unsub = onSnapshot(q, snap => {
      setAssignments(snap.docs.map(d => ({ id: d.id, ...d.data() } as CourseAssignment)));
    });
    return () => unsub();
  }, [selectedBatchId]);

  // ── Classes Tab: subscribe to all resources ────────────────────────────────
  useEffect(() => {
    const unsub = onSnapshot(collection(db, 'roomResources'), snap => {
      setResources(snap.docs.map(d => ({ id: d.id, ...d.data() } as RoomResource)));
    });
    return () => unsub();
  }, []);


  // 3. Subscribe to faculty invite links
  useEffect(() => {
    if (!profile?.uid) return;
    const unsub = subscribeToInviteLinks(profile.uid, setInviteLinks);
    return () => unsub();
  }, [profile?.uid]);

  // 4. Subscribe to HOD invite links + load all HOD accounts
  useEffect(() => {
    if (!profile?.uid) return;
    const unsub = subscribeToHodInviteLinks(profile.uid, setHodInviteLinks);
    // Load all HOD accounts for display
    const q = query(collection(db, 'users'), where('role', '==', 'admin'));
    getDocs(q).then(snap => {
      setAllHods(snap.docs.map(d => ({ uid: d.id, ...d.data() } as UserProfile)));
    }).catch(() => {});
    return () => unsub();
  }, [profile?.uid]);

  // Cleanup countdown intervals on unmount
  useEffect(() => () => {
    if (countdownRef.current)    clearInterval(countdownRef.current);
    if (hodCountdownRef.current) clearInterval(hodCountdownRef.current);
  }, []);

  // ── Load lab allocations when Assign Roles tab is active ──────────────────
  useEffect(() => {
    if (activeTab !== 'assignRoles') return;
    setLabAllocationsLoading(true);
    // Scope by HOD stream if available
    getLabAllocations(profile?.stream || undefined)
      .then(setLabAllocations)
      .catch(e => console.error('[labAllocations]', e))
      .finally(() => setLabAllocationsLoading(false));
  }, [activeTab, profile?.stream]);

  // ── Faculty handlers ──────────────────────────────────────────────────────
  const handleGenerateInviteLink = async () => {
    if (!profile?.uid) return;
    setGeneratingLink(true);
    setLinkError(null);
    try {
      const { url } = await generateInviteLink(profile.uid);
      setActiveInviteUrl(url);
      setCopied(false);
      // Start 15-min countdown
      if (countdownRef.current) clearInterval(countdownRef.current);
      setCountdown(900);
      countdownRef.current = setInterval(() => {
        setCountdown(prev => {
          if (prev === null || prev <= 1) {
            clearInterval(countdownRef.current!);
            setActiveInviteUrl(null);
            return null;
          }
          return prev - 1;
        });
      }, 1000);
    } catch (e: any) {
      console.error('Failed to generate invite link:', e);
      setLinkError(`Failed to generate link: ${e?.message || e}`);
    } finally {
      setGeneratingLink(false);
    }
  };

  const handleCopyLink = async () => {
    if (!activeInviteUrl) return;
    await navigator.clipboard.writeText(activeInviteUrl).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  // ── HOD Invite handlers ───────────────────────────────────────────────────
  const handleGenerateHodInviteLink = async () => {
    if (!profile?.uid) return;
    setGeneratingHodLink(true);
    setLinkError(null);
    try {
      const stream    = hodInviteSelectedStream  || undefined;
      const programId = hodInviteSelectedProgId  || undefined;
      const { url } = await generateHodInviteLink(profile.uid, stream, programId);
      setActiveHodInviteUrl(url);
      setHodCopied(false);
      if (hodCountdownRef.current) clearInterval(hodCountdownRef.current);
      setHodCountdown(86400);
      hodCountdownRef.current = setInterval(() => {
        setHodCountdown(prev => {
          if (prev === null || prev <= 1) {
            clearInterval(hodCountdownRef.current!);
            setActiveHodInviteUrl(null);
            return null;
          }
          return prev - 1;
        });
      }, 1000);
    } catch (e: any) {
      console.error('Failed to generate HOD invite link:', e);
      setLinkError(`Failed to generate HOD link: ${e?.message || e}`);
    } finally {
      setGeneratingHodLink(false);
    }
  };

  const handleCopyHodLink = async () => {
    if (!activeHodInviteUrl) return;
    await navigator.clipboard.writeText(activeHodInviteUrl).catch(() => {});
    setHodCopied(true);
    setTimeout(() => setHodCopied(false), 2500);
  };

  const formatHodCountdown = (secs: number) => {
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    const s = secs % 60;
    if (h > 0) return `${h}h ${m.toString().padStart(2,'0')}m`;
    return `${m.toString().padStart(2,'0')}:${s.toString().padStart(2,'0')}`;
  };

  const handleSuspendFaculty = async (uid: string, isSuspended: boolean) => {
    setSuspendingUid(uid);
    try {
      await updateDoc(doc(db, 'users', uid), {
        suspended: !isSuspended,
        suspendedAt: !isSuspended ? new Date().toISOString() : null,
        suspendedBy: !isSuspended ? profile?.uid : null,
      });
      showTemporarySuccess(!isSuspended ? 'Faculty suspended — they are now in view-only mode.' : 'Faculty access restored.');
    } catch (e) {
      console.error(e);
    } finally {
      setSuspendingUid(null);
    }
  };

  const handleDeleteFaculty = async (uid: string, name: string) => {
    if (!window.confirm(`Remove ${name} from faculty? This cannot be undone. They will lose access on their next login.`)) return;
    setDeletingUid(uid);
    try {
      // Change role to 'student' so Firebase auth still works but access is revoked
      await updateDoc(doc(db, 'users', uid), { role: 'student', suspended: false });
      showTemporarySuccess(`${name} has been removed from faculty.`);
    } catch (e) {
      console.error(e);
    } finally {
      setDeletingUid(null);
    }
  };

  // ── Pending Teacher Approval handlers ────────────────────────────────────
  const handleApproveTeacher = async (uid: string, name: string) => {
    if (!profile?.uid) return;
    setApprovingUid(uid);
    try {
      await updateDoc(doc(db, 'users', uid), {
        teacherStatus: 'approved',
        approvedBy: profile.uid,
        approvedAt: new Date().toISOString(),
      });
      showTemporarySuccess(`${name} approved as Faculty! They can now log in.`);
    } catch (e) {
      console.error(e);
    } finally {
      setApprovingUid(null);
    }
  };

  const handleRejectTeacher = async (uid: string, name: string) => {
    if (!window.confirm(`Reject ${name}'s teacher application? They will not be able to access the system as a teacher.`)) return;
    if (!profile?.uid) return;
    setRejectingUid(uid);
    try {
      await updateDoc(doc(db, 'users', uid), {
        teacherStatus: 'rejected',
        rejectedBy: profile.uid,
        rejectedAt: new Date().toISOString(),
      });
      showTemporarySuccess(`${name}'s application has been rejected.`);
    } catch (e) {
      console.error(e);
    } finally {
      setRejectingUid(null);
    }
  };

  const formatCountdown = (secs: number) => {
    const m = Math.floor(secs / 60).toString().padStart(2, '0');
    const s = (secs % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  };



  // --- Program actions ---
  const handleAddProgram = async () => {
    if (!progNameInput.trim()) return;
    setLoading(true);
    try {
      const id = progNameInput.trim().replace(/\s+/g, '-').toUpperCase();
      const newProg: Omit<AcademicProgram, 'id'> = {
        name: progNameInput.trim(),
        semesters: parseInt(progSemCount) || 8,
        subjects: {}
      };

      // Populate empty arrays for each semester
      for (let i = 1; i <= newProg.semesters; i++) {
        newProg.subjects[i.toString()] = [];
      }

      await setDoc(doc(db, 'academicPrograms', id), newProg);
      setProgNameInput('');
      setSelectedProgId(id);
      showTemporarySuccess('Academic Program successfully registered!');
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteProgram = async (progId: string) => {
    if (!window.confirm('Are you sure you want to delete this course program? All catalog subjects will be removed.')) return;
    try {
      await deleteDoc(doc(db, 'academicPrograms', progId));
      if (selectedProgId === progId) {
        setSelectedProgId(programs.find(p => p.id !== progId)?.id || '');
      }
      showTemporarySuccess('Program successfully deleted.');
    } catch (e) {
      console.error(e);
    }
  };

  // --- Subject Actions ---
  const handleAddSubject = async () => {
    if (!selectedProg || !newSubName.trim()) return;
    setLoading(true);
    try {
      const currentSubjects = selectedProg.subjects[selectedSem] || [];
      // Combine name + code representation e.g. "Data Structures (BTCS-DS)"
      const finalCode = newSubCode.trim() 
        ? newSubCode.trim().toUpperCase()
        : generateSmartSubjectCode({
            subjectName: newSubName.trim(),
            programName: selectedProg.name,
            semester: selectedSem,
          });
      const subjectName = `${newSubName.trim()} (${finalCode})`;

      if (currentSubjects.includes(subjectName)) {
        alert('This subject name is already in the list for this semester.');
        setLoading(false);
        return;
      }

      const updatedSubjects = {
        ...selectedProg.subjects,
        [selectedSem]: [...currentSubjects, subjectName]
      };

      await updateDoc(doc(db, 'academicPrograms', selectedProg.id), {
        subjects: updatedSubjects
      });

      setNewSubName('');
      setNewSubCode('');
      showTemporarySuccess('Subject registered under semester ' + selectedSem);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  const handleRemoveSubject = async (subject: string) => {
    if (!selectedProg) return;
    if (!window.confirm(`Are you sure you want to delete "${subject}"?`)) return;
    try {
      const currentSubjects = selectedProg.subjects[selectedSem] || [];
      const updatedSubjects = {
        ...selectedProg.subjects,
        [selectedSem]: currentSubjects.filter(s => s !== subject)
      };

      await updateDoc(doc(db, 'academicPrograms', selectedProg.id), {
        subjects: updatedSubjects
      });
      showTemporarySuccess('Subject successfully deleted.');
    } catch (e) {
      console.error(e);
    }
  };

  const handleStartRenameSubject = (index: number, currentVal: string) => {
    setEditingSubIndex(index);
    setEditingSubVal(currentVal);
  };

  const handleSaveRenameSubject = async (index: number) => {
    if (!selectedProg || !editingSubVal.trim()) return;
    try {
      const currentSubjects = [...(selectedProg.subjects[selectedSem] || [])];
      currentSubjects[index] = editingSubVal.trim();

      const updatedSubjects = {
        ...selectedProg.subjects,
        [selectedSem]: currentSubjects
      };

      await updateDoc(doc(db, 'academicPrograms', selectedProg.id), {
        subjects: updatedSubjects
      });

      setEditingSubIndex(null);
      setEditingSubVal('');
      showTemporarySuccess('Subject renamed successfully.');
    } catch (e) {
      console.error(e);
    }
  };

  // Deploying catalog subject directly as a classroom session course
  const handleDeploySubjectClassroom = async (subject: string) => {
    setDeployingSub(subject);
    setDeploymentSuccess(null);

    try {
      // Generate a classroom join code
      const joinCode = Math.random().toString(36).substring(2, 8).toUpperCase();
      const courseRef = doc(collection(db, 'courses'));

      // Extract subject code from text if available e.g. "Mathematics (MATH101)"
      const codeMatch = subject.match(/\(([^)]+)\)/);
      const calculatedCode = codeMatch ? codeMatch[1] : `SUB-${Math.floor(100 + Math.random() * 900)}`;
      const cleanName = subject.replace(/\s*\([^)]*\)\s*/g, '');

      await setDoc(courseRef, {
        id: courseRef.id,
        name: cleanName,
        code: calculatedCode,
        description: `Academic Subject for ${selectedProg?.name} - Semester ${selectedSem}`,
        teacherId: '',
        semester: selectedSem,
        joinCode: joinCode,
        isSingleUseCode: false,
        isCodeUsed: false,
        createdAt: new Date().toISOString()
      });

      setDeploymentSuccess(subject);
      setDeployTeacherId('');
      setTimeout(() => setDeploymentSuccess(null), 4000);
    } catch (e) {
      console.error('Deployment error:', e);
    } finally {
      setDeployingSub(null);
    }
  };

  // --- Specialized Tokenization Duty Allocation ---
  const handleSaveTokenizationDuty = async () => {
    setLoading(true);
    try {
      await setDoc(doc(db, 'system', 'config'), {
        tokenizationTeacherId: tokenizationTeacherId
      }, { merge: true });
      showTemporarySuccess('Specialized Tokenization Duty updated!');
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  // --- Library Duty Allocation ---
  const handleSaveLibraryDuty = async () => {
    setLoading(true);
    try {
      await setDoc(doc(db, 'system', 'config'), {
        libraryTeacherId: libraryTeacherId
      }, { merge: true });
      showTemporarySuccess('Library Officer assigned successfully!');
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  const showTemporarySuccess = (msg: string) => {
    setSuccessMsg(msg);
    setTimeout(() => setSuccessMsg(null), 3000);
  };

  // ── Lab Allocation Handlers (Assign Roles tab) ────────────────────────

  const openLabModal = (mode: 'add' | LabAllocation) => {
    if (mode === 'add') {
      setLabFormName(''); setLabFormNumber(''); setLabFormTeacherId('');
    } else {
      setLabFormName(mode.labName); setLabFormNumber(mode.labNumber); setLabFormTeacherId(mode.teacherId);
    }
    setLabModal(mode);
  };

  const handleSaveLabAllocation = async () => {
    if (!labFormName.trim() || !labFormNumber.trim() || !labFormTeacherId) return;
    if (!profile?.uid) return;
    setLabFormSaving(true);
    try {
      const teacher = teachers.find(t => t.uid === labFormTeacherId);
      if (!teacher) throw new Error('Teacher not found.');
      if (labModal === 'add') {
        const entry = await addLabAllocation({
          labName:     labFormName.trim(),
          labNumber:   labFormNumber.trim(),
          teacherId:   teacher.uid,
          teacherName: teacher.name,
          stream:      profile.stream || profile.department || '',
          updatedBy:   profile.uid,
        });
        setLabAllocations(prev => [...prev, entry]);
        showTemporarySuccess(`Lab "${entry.labName}" assigned to ${entry.teacherName}.`);
      } else if (labModal && labModal !== 'add') {
        await updateLabAllocation(labModal.id, {
          labName:     labFormName.trim(),
          labNumber:   labFormNumber.trim(),
          teacherId:   teacher.uid,
          teacherName: teacher.name,
          updatedBy:   profile.uid,
        });
        setLabAllocations(prev => prev.map(a => a.id === (labModal as LabAllocation).id
          ? { ...a, labName: labFormName.trim(), labNumber: labFormNumber.trim(), teacherId: teacher.uid, teacherName: teacher.name }
          : a));
        showTemporarySuccess('Lab allocation updated.');
      }
      setLabModal(null);
    } catch (err: any) {
      alert(err.message || 'Failed to save lab allocation.');
    } finally {
      setLabFormSaving(false);
    }
  };

  const handleDeleteLabAllocation = async (id: string, labName: string) => {
    if (!window.confirm(`Remove lab allocation for "${labName}"?`)) return;
    try {
      await deleteLabAllocation(id);
      setLabAllocations(prev => prev.filter(a => a.id !== id));
      showTemporarySuccess('Lab allocation removed.');
    } catch (e) { console.error('[deleteLabAllocation]', e); }
  };

  // ── Classes Tab Handlers ──────────────────────────────────────────────────

  const handleCreateBatch = async () => {
    if (!newBatchName.trim() || !newBatchProgId) return;
    if (!profile?.uid) return;
    setCreatingBatch(true);
    try {
      const prog = programs.find(p => p.id === newBatchProgId);
      await createBatch({
        programId: newBatchProgId,
        programName: prog?.name || newBatchProgId,
        semester: newBatchSem,
        batchName: newBatchName.trim(),
        academicYear: newBatchYear,
        createdBy: profile.uid,
        ...(newBatchCapacity ? { maxCapacity: parseInt(newBatchCapacity) } : {}),
      });
      setShowCreateBatch(false);
      setNewBatchName(''); setNewBatchProgId(''); setNewBatchSem('1');
      setNewBatchYear('2024-2025'); setNewBatchCapacity('');
      showTemporarySuccess('Batch created successfully!');
    } catch (e) { console.error('[createBatch]', e); }
    finally { setCreatingBatch(false); }
  };

  const handlePromoteBatch = async (batch: Batch) => {
    const currentSem = parseInt(batch.semester, 10);
    if (isNaN(currentSem)) {
      alert(`Invalid semester "${batch.semester}" on batch.`);
      return;
    }
    const nextSem = currentSem + 1;
    const confirmMsg = currentSem >= 8
      ? `Batch "${batch.batchName}" is currently at Semester ${batch.semester}. Do you still want to promote it to Semester ${nextSem}?`
      : `Promote "${batch.batchName}" from Semester ${batch.semester} to Semester ${nextSem}?`;

    if (!window.confirm(confirmMsg)) return;

    try {
      await updateDoc(doc(db, 'batches', batch.id), {
        semester: String(nextSem),
      });
      if (selectedBatchForStudents?.id === batch.id) {
        setSelectedBatchForStudents(prev => prev ? { ...prev, semester: String(nextSem) } : null);
      }
      showTemporarySuccess(`Batch "${batch.batchName}" promoted to Semester ${nextSem}!`);
    } catch (e: any) {
      console.error('[promoteBatch]', e);
      alert(`Failed to promote batch: ${e?.message || e}`);
    }
  };

  const handleLoadStudentsForBatch = async (batch: Batch) => {
    setSelectedBatchForStudents(batch);
    setBatchStudentSearch('');
    setStudentsLoading(true);
    try {
      // Stream-scoping: if the HOD has a stream, only load students of that stream.
      // Students select their course on signup (stored as `course` field).
      const hodStream = profile?.stream;
      let q;
      if (hodStream) {
        q = query(
          collection(db, 'users'),
          where('role', '==', 'student'),
          where('course', '==', hodStream),
        );
      } else {
        q = query(collection(db, 'users'), where('role', '==', 'student'));
      }
      const snap = await getDocs(q);
      setAllStudents(snap.docs.map(d => ({ uid: d.id, ...(d.data() as object) } as UserProfile)));
    } catch (e) { console.error('[loadStudents]', e); }
    finally { setStudentsLoading(false); }
  };

  const handleAddStudentToBatch = async (studentUid: string) => {
    if (!selectedBatchForStudents) return;
    try {
      await addStudentsToBatch(selectedBatchForStudents.id, selectedBatchForStudents.batchName, [studentUid]);
      showTemporarySuccess('Student added to batch.');
    } catch (e) { console.error('[addStudentToBatch]', e); }
  };

  const handleRemoveStudentFromBatch = async (studentUid: string) => {
    if (!selectedBatchForStudents) return;
    try {
      await removeStudentFromBatch(selectedBatchForStudents.id, studentUid);
      showTemporarySuccess('Student removed from batch.');
    } catch (e) { console.error('[removeStudentFromBatch]', e); }
  };

  const handleAssignTeacher = async () => {
    if (!assignModal || !assignTeacherId || !selectedBatchId || !profile?.uid) return;
    const selectedBatch = batches.find(b => b.id === selectedBatchId);
    const selectedTeacher = teachers.find(t => t.uid === assignTeacherId);
    if (!selectedBatch || !selectedTeacher) return;
    setAssigning(true);
    try {
      await assignTeacherToSubject({
        adminUid: profile.uid,
        batchId: selectedBatch.id,
        batchName: selectedBatch.batchName,
        programId: selectedBatch.programId,
        semester: selectedBatch.semester,
        subjectName: assignModal.subject,
        subjectCode: assignModal.subjectCode,
        teacherId: selectedTeacher.uid,
        teacherName: selectedTeacher.name,
        sessionType: assignSessionType,
      });
      const subName = assignModal.subject;
      setAssignModal(null); setAssignTeacherId('');
      setAssignSessionType('lecture'); setAssignResourceId(''); setAssignRoomLabel('');
      showTemporarySuccess(`${subName} assigned to ${selectedTeacher.name}. Course created & students enrolled.`);
    } catch (e: any) {
      console.error('[assignTeacher]', e);
      alert(`Assignment failed: ${e.message}`);
    } finally { setAssigning(false); }
  };

  const handleAddResource = async () => {
    if (!newResName.trim() || !newResLocation.trim()) return;
    setSavingResource(true);
    try {
      const ref = doc(collection(db, 'roomResources'));
      await setDoc(ref, {
        id: ref.id, name: newResName.trim(), type: newResType, location: newResLocation.trim(),
        inUseByCourseId: null, inUseByTeacherName: null, inUseByCourseName: null, inUseSince: null,
      });
      setShowAddResource(false); setNewResName(''); setNewResType('projector'); setNewResLocation('');
      showTemporarySuccess('Resource added to inventory.');
    } catch (e) { console.error('[addResource]', e); }
    finally { setSavingResource(false); }
  };

  const handleDeleteResource = async (resourceId: string, name: string) => {
    if (!window.confirm(`Delete resource "${name}"? This cannot be undone.`)) return;
    try {
      await deleteDoc(doc(db, 'roomResources', resourceId));
      showTemporarySuccess('Resource deleted.');
    } catch (e) { console.error('[deleteResource]', e); }
  };

  const handleForceReleaseResource = async (resourceId: string) => {
    try {
      await forceReleaseResource(resourceId);
      showTemporarySuccess('Resource released.');
    } catch (e) { console.error('[forceRelease]', e); }
  };

  const handleApplyWizardScheme = async (parsed: ParsedEvaluationScheme) => {
    const mappedLadder = parsed.attendanceLadder.map(l => ({
      minPct: (l as any).minPercentage ?? l.minPct,
      marks: l.marks,
    }));

    const updated: InstitutionConfig = {
      ...settingsForm,
      maxMarksPerExam: parsed.maxMarksPerExam,
      maxAttendanceMarks: parsed.maxAttendanceMarks,
      maxAssignmentMarks: parsed.maxAssignmentMarks,
      maxTotalInternal: parsed.maxTotalInternal,
      maxFinalMarks: parsed.maxFinalMarks,
      evaluationPapers: parsed.evaluationPapers,
      paperAggregationMethod: parsed.paperAggregationMethod,
      bestPaperCount: parsed.bestPaperCount ?? settingsForm.bestPaperCount,
      attendanceGradingLadder: mappedLadder,
    };

    setSettingsForm(updated);
    setSettingsSaving(true);
    try {
      await saveInstitutionConfig(updated);
      showTemporarySuccess('Academic evaluation scheme applied across all institution modules!');
    } catch (err) {
      console.error('Failed to save scheme from wizard:', err);
    } finally {
      setSettingsSaving(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* Page Header */}
      <header className="flex flex-col md:flex-row md:items-center justify-between gap-6 mb-10">
        <div>
          <h2 className="text-4xl font-extrabold text-neutral-900 tracking-tight flex items-center gap-3">
            {!profile?.stream ? (
              <>
                <Shield className="w-9 h-9 text-amber-500 animate-pulse" />
                <span>Account Director <span className="text-2xl font-normal text-neutral-400">Panel</span></span>
              </>
            ) : (
              <>
                <Shield className="w-9 h-9 text-primary animate-pulse" />
                <span>HOD Control Panel</span>
              </>
            )}
          </h2>
          <p className="text-neutral-500 mt-1">
            {!profile?.stream
              ? 'Manage academic streams, assign HODs to departments, configure institution settings and system-wide policies.'
              : `Department: ${profile.stream || profile.department || ''} — Manage your stream's faculty, batches, labs and role assignments.`
            }
          </p>
          {!profile?.stream && (
            <span className="inline-flex items-center gap-1.5 mt-2 px-3 py-1 rounded-full text-xs font-black bg-amber-100 text-amber-700 border border-amber-200">
              👑 Account Director — Root Authority
            </span>
          )}
          {profile?.stream && (
            <span className="inline-flex items-center gap-1.5 mt-2 px-3 py-1 rounded-full text-xs font-black bg-indigo-100 text-indigo-700 border border-indigo-200">
              🎓 Stream HOD — {profile.stream}
            </span>
          )}
        </div>

        {/* Tab Controls */}
        <div className="flex flex-wrap gap-1 bg-neutral-100 p-1.5 rounded-2xl border border-neutral-200/50 shadow-inner">
          <button
            onClick={() => setActiveTab('programs')}
            className={`px-5 py-2.5 rounded-xl text-xs font-black uppercase tracking-widest font-mono transition-all ${
              activeTab === 'programs'
                ? 'bg-white text-primary shadow-md translate-y-[-1px]'
                : 'text-neutral-500 hover:text-neutral-900'
            }`}
          >
            Courses & Subjects
          </button>
          <button
            onClick={() => setActiveTab('faculty')}
            className={`px-5 py-2.5 rounded-xl text-xs font-black uppercase tracking-widest font-mono transition-all flex items-center gap-1.5 ${
              activeTab === 'faculty'
                ? 'bg-white text-primary shadow-md translate-y-[-1px]'
                : 'text-neutral-500 hover:text-neutral-900'
            }`}
          >
            <School className="w-3 h-3" /> Faculty
            {(teachers.length > 0 || pendingTeachers.length > 0) && (
              <span className={`text-[9px] font-black px-1.5 py-0.5 rounded-full ${
                activeTab === 'faculty' ? 'bg-primary/10 text-primary' : 'bg-neutral-300 text-neutral-600'
              }`}>{teachers.length + pendingTeachers.length}</span>
            )}
            {pendingTeachers.length > 0 && (
              <span className="text-[9px] font-black px-1.5 py-0.5 rounded-full bg-amber-500 text-white animate-pulse">
                {pendingTeachers.length} pending
              </span>
            )}
          </button>
          <button
            onClick={() => setActiveTab('hodInvites')}
            className={`px-5 py-2.5 rounded-xl text-xs font-black uppercase tracking-widest font-mono transition-all flex items-center gap-1.5 ${
              activeTab === 'hodInvites'
                ? 'bg-white text-indigo-600 shadow-md translate-y-[-1px]'
                : 'text-neutral-500 hover:text-neutral-900'
            }`}
          >
            <Shield className="w-3 h-3" />
            {!profile?.stream ? 'Manage HODs' : 'Invite HOD'}
            {!profile?.stream && allHods.length > 0 && (
              <span className="text-[9px] font-black px-1.5 py-0.5 rounded-full bg-amber-500 text-white">
                {allHods.length}
              </span>
            )}
          </button>
          <button
            onClick={() => setActiveTab('assignRoles')}
            className={`px-5 py-2.5 rounded-xl text-xs font-black uppercase tracking-widest font-mono transition-all flex items-center gap-1.5 ${
              activeTab === 'assignRoles'
                ? 'bg-white text-rose-600 shadow-md translate-y-[-1px]'
                : 'text-neutral-500 hover:text-neutral-900'
            }`}
          >
            <UserCheck className="w-3 h-3" /> Assign Role
          </button>
          <button
            onClick={() => setActiveTab('settings')}
            className={`px-5 py-2.5 rounded-xl text-xs font-black uppercase tracking-widest font-mono transition-all flex items-center gap-1.5 ${
              activeTab === 'settings'
                ? 'bg-white text-emerald-600 shadow-md translate-y-[-1px]'
                : 'text-neutral-500 hover:text-neutral-900'
            }`}
          >
            <Cpu className="w-3 h-3" /> Institution
          </button>
          <button
            onClick={() => setActiveTab('classes')}
            className={`px-5 py-2.5 rounded-xl text-xs font-black uppercase tracking-widest font-mono transition-all flex items-center gap-1.5 ${ activeTab === 'classes' ? 'bg-white text-violet-600 shadow-md translate-y-[-1px]' : 'text-neutral-500 hover:text-neutral-900' }`}
          >
            <BookOpen className="w-3 h-3" /> Classes
          </button>
        </div>
      </header>

      {/* Global Toast Success Notification */}
      <AnimatePresence>
        {successMsg && (
          <motion.div
            initial={{ opacity: 0, y: -20, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -20, scale: 0.95 }}
            className="fixed top-6 right-6 z-50 flex items-center gap-3 px-5 py-4 bg-emerald-600 text-white rounded-2xl shadow-2xl border border-emerald-500 font-bold"
          >
            <CheckCircle2 className="w-5 h-5 shrink-0" />
            <span className="text-sm">{successMsg}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* --- CONTENT TABS --- */}
      {activeTab === 'programs' && (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-8">
          
          {/* Column 1: Degree Programs Directory */}
          <div className="xl:col-span-1 space-y-6">
            <Card className="border-none shadow-sm rounded-3xl bg-white">
              <CardHeader className="pb-4">
                <CardTitle className="text-lg font-bold flex items-center gap-2">
                  <GraduationCap className="w-5 h-5 text-primary" /> Degree Courses
                </CardTitle>
                <CardDescription>Register a new major academic degree program.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {/* Form to add program — only Account Directors can add new programs */}
                {!isStreamHod && (
                <div className="space-y-3.5 p-4 bg-neutral-50 rounded-2xl border border-neutral-100">
                  <div className="space-y-1">
                    <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest font-mono pl-1">Course Program Name</label>
                    <Input
                      placeholder="e.g. BTech CSE"
                      value={progNameInput}
                      onChange={(e) => setProgNameInput(e.target.value)}
                      className="bg-white border-neutral-200 rounded-xl"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest font-mono pl-1">Total Semesters</label>
                    <Select value={progSemCount} onValueChange={setProgSemCount}>
                      <SelectTrigger className="bg-white border-neutral-200 rounded-xl">
                        <SelectValue placeholder="Semesters" />
                      </SelectTrigger>
                      <SelectContent className="bg-white rounded-xl">
                        {['2', '4', '6', '8', '10'].map(cnt => (
                          <SelectItem key={cnt} value={cnt}>{cnt} Semesters</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <Button
                    onClick={handleAddProgram}
                    disabled={loading || !progNameInput.trim()}
                    className="w-full rounded-xl gap-2 mt-1 h-11"
                  >
                    {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                    Add Course Program
                  </Button>
                </div>
                )}

                {/* Directory List */}
                <div className="space-y-2 mt-4 max-h-[300px] overflow-y-auto">
                  <p className="text-[10px] font-black text-neutral-400 uppercase tracking-widest font-mono pl-1 mb-2">Registered Programs</p>
                  {programs.length === 0 ? (
                    <p className="text-sm font-serif italic text-neutral-400 text-center py-6">No degree courses recorded.</p>
                  ) : (
                    programs.map(prog => (
                      <div
                        key={prog.id}
                        onClick={() => setSelectedProgId(prog.id)}
                        className={`flex items-center justify-between p-3.5 rounded-2xl border transition-all cursor-pointer ${
                          selectedProgId === prog.id
                            ? 'bg-primary/5 border-primary/20 shadow-sm'
                            : 'bg-neutral-50/50 border-neutral-100 hover:bg-neutral-50'
                        }`}
                      >
                        <div className="flex-1 min-w-0">
                          <p className="font-bold text-neutral-900 text-sm">{prog.name}</p>
                          <p className="text-[10px] font-mono text-neutral-400 mt-0.5 uppercase tracking-wide">
                            {prog.semesters} Semesters · ID: {prog.id}
                          </p>
                        </div>
                        {/* Only Account Directors can delete programs */}
                        {!isStreamHod && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="text-neutral-400 hover:text-destructive hover:bg-destructive/5 rounded-xl shrink-0"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteProgram(prog.id);
                          }}
                        >
                          <Trash2 className="w-4 h-4" />
                        </Button>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Column 2 & 3: Catalog Subjects per Semester */}
          <div className="xl:col-span-2 space-y-6">
            {selectedProg ? (
              <Card className="border-none shadow-sm rounded-3xl bg-white">
                <CardHeader className="border-b border-neutral-100 pb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <CardTitle className="text-xl font-bold tracking-tight flex items-center gap-2">
                      <BookOpen className="w-5 h-5 text-primary" /> {selectedProg.name} Curriculum Catalog
                    </CardTitle>
                    <CardDescription className="font-serif italic">
                      Configure subjects and deploy classrooms for semester classes.
                    </CardDescription>
                  </div>

                  {/* Semester selector dropdown */}
                  <div className="flex items-center gap-2 bg-neutral-50 p-2 rounded-2xl border border-neutral-100 shrink-0">
                    <span className="text-[10px] font-black text-neutral-400 uppercase tracking-widest font-mono pl-1">Semester</span>
                    <Select value={selectedSem} onValueChange={setSelectedSem}>
                      <SelectTrigger className="w-[140px] border-none bg-transparent font-bold text-primary shadow-none">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="bg-white rounded-xl">
                        {Array.from({ length: selectedProg.semesters }, (_, i) => (i + 1).toString()).map(sem => (
                          <SelectItem key={sem} value={sem}>Semester {sem}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </CardHeader>

                <CardContent className="p-8 space-y-6">
                  {/* Form to add subject */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4 p-4 bg-neutral-50 border border-neutral-100 rounded-2xl">
                    <div className="space-y-1">
                      <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest font-mono pl-1">Subject Name</label>
                      <Input
                        placeholder="e.g. Data Structures"
                        value={newSubName}
                        onChange={(e) => setNewSubName(e.target.value)}
                        className="bg-white border-neutral-200 rounded-xl h-11"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="flex items-center justify-between">
                        <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest font-mono pl-1">Subject Code</label>
                        {newSubName.trim() && (
                          <button
                            type="button"
                            onClick={() => {
                              if (!selectedProg) return;
                              const code = generateSmartSubjectCode({
                                subjectName: newSubName,
                                programName: selectedProg.name,
                                semester: selectedSem,
                              });
                              setNewSubCode(code);
                            }}
                            className="text-[10px] font-black text-violet-600 hover:text-violet-800 flex items-center gap-1 font-mono hover:underline"
                          >
                            <Sparkles className="w-2.5 h-2.5" /> Smart Code
                          </button>
                        )}
                      </div>
                      <Input
                        placeholder={
                          newSubName.trim() && selectedProg
                            ? `Auto: ${generateSmartSubjectCode({ subjectName: newSubName, programName: selectedProg.name, semester: selectedSem })}`
                            : 'e.g. CS302 (optional)'
                        }
                        value={newSubCode}
                        onChange={(e) => setNewSubCode(e.target.value)}
                        className="bg-white border-neutral-200 rounded-xl h-11"
                      />
                    </div>
                    <div className="flex items-end">
                      <Button
                        onClick={handleAddSubject}
                        disabled={loading || !newSubName.trim()}
                        className="w-full rounded-xl gap-2 h-11"
                      >
                        <Plus className="w-4 h-4" /> Add Subject to Term
                      </Button>
                    </div>
                  </div>

                  {/* Subjects listing */}
                  <div className="space-y-3">
                    <h4 className="text-xs font-black text-neutral-400 uppercase tracking-widest font-mono pl-1 mb-2">
                      Subjects List ({selectedProg.subjects[selectedSem]?.length || 0})
                    </h4>
                    
                    {(!selectedProg.subjects[selectedSem] || selectedProg.subjects[selectedSem].length === 0) ? (
                      <div className="text-center py-16 bg-neutral-50/50 rounded-2xl border border-dashed border-neutral-200">
                        <p className="text-sm font-serif italic text-neutral-400">No subjects currently assigned to Semester {selectedSem}.</p>
                      </div>
                    ) : (
                      <div className="space-y-3 max-h-[500px] overflow-y-auto pr-2">
                        {selectedProg.subjects[selectedSem].map((subject, index) => {
                          const isEditing = editingSubIndex === index;
                          const isDeploying = deployingSub === subject;
                          const deployIsSuccess = deploymentSuccess === subject;

                          return (
                            <div
                              key={index}
                              className={`p-4 rounded-2xl border flex flex-col md:flex-row md:items-center justify-between gap-4 transition-all ${
                                deployIsSuccess
                                  ? 'bg-emerald-50 border-emerald-200'
                                  : 'bg-white border-neutral-100 hover:border-neutral-200 hover:shadow-sm'
                              }`}
                            >
                              {/* Subject Representation */}
                              <div className="flex-1 min-w-0">
                                {isEditing ? (
                                  <div className="flex items-center gap-2">
                                    <Input
                                      value={editingSubVal}
                                      onChange={(e) => setEditingSubVal(e.target.value)}
                                      className="bg-neutral-50 h-9 text-sm"
                                    />
                                    <Button
                                      size="sm"
                                      className="h-9 w-9 p-0 rounded-xl"
                                      onClick={() => handleSaveRenameSubject(index)}
                                    >
                                      <Check className="w-4 h-4" />
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      className="h-9 px-3 rounded-xl text-neutral-500"
                                      onClick={() => setEditingSubIndex(null)}
                                    >
                                      Cancel
                                    </Button>
                                  </div>
                                ) : (
                                  <p className="font-extrabold text-neutral-800 text-base flex items-center gap-2">
                                    {subject}
                                    {deployIsSuccess && (
                                      <span className="text-[10px] bg-emerald-600 text-white font-black px-2 py-0.5 rounded-full uppercase tracking-wider animate-bounce">
                                        Class Deployed ✓
                                      </span>
                                    )}
                                  </p>
                                )}
                              </div>

                                {/* Operations Controls */}
                              {!isEditing && (
                                <div className="flex flex-wrap items-center gap-2 shrink-0">
                                  <Button
                                    size="sm"
                                    disabled={isDeploying}
                                    onClick={() => handleDeploySubjectClassroom(subject)}
                                    className="h-8 rounded-lg text-[10px] px-4 font-black uppercase tracking-wider"
                                  >
                                    {isDeploying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Deploy'}
                                  </Button>

                                  <div className="flex gap-1">
                                    <Button
                                      variant="ghost"
                                      size="icon"
                                      onClick={() => handleStartRenameSubject(index, subject)}
                                      className="text-neutral-400 hover:text-neutral-600 hover:bg-neutral-50 rounded-xl"
                                    >
                                      <Edit2 className="w-4 h-4" />
                                    </Button>
                                    <Button
                                      variant="ghost"
                                      size="icon"
                                      onClick={() => handleRemoveSubject(subject)}
                                      className="text-neutral-400 hover:text-destructive hover:bg-destructive/5 rounded-xl"
                                    >
                                      <Trash2 className="w-4 h-4" />
                                    </Button>
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>
            ) : (
              <div className="text-center py-24 bg-white rounded-3xl border border-neutral-100 shadow-sm flex flex-col items-center justify-center">
                <BookOpen className="w-16 h-16 text-neutral-200 mb-4" />
                <h3 className="text-lg font-bold text-neutral-900">Select Academic Program</h3>
                <p className="text-neutral-400 text-sm max-w-sm mt-1">
                  Please choose a degree program program from the left column catalog to manage its syllabus subjects.
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'teachers' && (
        /* --- TAB 2: Teacher Allocation & RFID Duties --- */
        <div className="max-w-3xl mx-auto space-y-6">
          <Card className="border-none shadow-sm rounded-3xl overflow-hidden bg-white">
            <CardHeader className="bg-orange-50 pb-8 border-b border-orange-100 flex flex-row items-center gap-4">
              <div className="p-3 bg-orange-100 rounded-2xl">
                <Cpu className="w-6 h-6 text-orange-600" />
              </div>
              <div>
                <CardTitle className="text-2xl font-bold tracking-tight">Specialized RFID Tokenization Duty</CardTitle>
                <CardDescription className="mt-1">
                  Assign exclusive RFID card-binding authorization to a designated faculty member.
                </CardDescription>
              </div>
            </CardHeader>
            <CardContent className="p-8 space-y-6">
              <div className="p-4 bg-orange-50/50 border border-orange-100 rounded-2xl text-xs text-orange-700 leading-relaxed">
                <strong>🔒 Security Policy:</strong> When a faculty member is designated here, all other faculty accounts will be **blocked** from assigning or modifying RFID card bindings in Settings. HOD always retains full tokenization access.
              </div>

              <div className="space-y-4">
                <div className="space-y-2">
                  <label className="text-sm font-bold text-neutral-700 flex items-center gap-2 pl-1">
                    <UserCheck className="w-4 h-4 text-orange-500" /> Designated RFID Officer
                  </label>
                  <Select value={tokenizationTeacherId} onValueChange={setTokenizationTeacherId}>
                    <SelectTrigger className="bg-neutral-50/50 border-neutral-200 h-14 rounded-2xl focus:bg-white text-base">
                      <SelectValue placeholder="Choose a teacher account...">
                        {tokenizationTeacherId && tokenizationTeacherId !== 'none'
                          ? (teachers.find(t => t.uid === tokenizationTeacherId)?.name || 'Loading...')
                          : 'None (Restricted to HOD Only)'}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent className="bg-white rounded-2xl shadow-xl border-neutral-100">
                      <SelectItem value="none">
                        <span className="font-bold text-neutral-500">None (Restricted to HOD Only)</span>
                      </SelectItem>
                      {teachers.map(teacher => (
                        <SelectItem key={teacher.uid} value={teacher.uid}>
                          <span className="font-semibold text-neutral-800">{teacher.name}</span>
                          <span className="text-xs text-neutral-400 font-mono pl-2">({teacher.email})</span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="pt-4 flex justify-end">
                  <Button
                    size="lg"
                    className="h-14 px-8 rounded-2xl font-bold gap-2 text-base shadow-lg shadow-primary/10"
                    onClick={handleSaveTokenizationDuty}
                    disabled={loading}
                  >
                    {loading ? <Loader2 className="w-5 h-5 animate-spin" /> : <Check className="w-5 h-5" />}
                    Confirm Assignment
                  </Button>
                </div>
              </div>

              {/* Status Section */}
              <div className="pt-6 border-t border-neutral-100">
                <h4 className="text-xs font-black text-neutral-400 uppercase tracking-widest font-mono pl-1 mb-3">RFID Duty Status</h4>
                {tokenizationTeacherId && tokenizationTeacherId !== 'none' ? (() => {
                  const assignedTeacher = teachers.find(t => t.uid === tokenizationTeacherId);
                  return (
                    <div className="flex items-center gap-4 p-4 bg-emerald-50/50 border border-emerald-100 rounded-2xl">
                      <div className="w-10 h-10 rounded-full bg-emerald-100 flex items-center justify-center text-emerald-600 font-bold shrink-0">
                        {assignedTeacher?.name?.charAt(0) || 'T'}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="font-bold text-neutral-800 text-sm truncate">{assignedTeacher?.name || 'Assigned Officer'}</p>
                        <p className="text-xs text-emerald-600 font-medium">Currently holds exclusive RFID Specialized Tokenization duty.</p>
                      </div>
                      <Badge className="bg-emerald-600 text-white border-none rounded-lg py-1 px-2.5 shrink-0">Active Officer</Badge>
                    </div>
                  );
                })() : (
                  <div className="flex items-center gap-4 p-4 bg-neutral-50 border border-neutral-200/50 rounded-2xl">
                    <div className="w-10 h-10 rounded-full bg-neutral-200 flex items-center justify-center text-neutral-500 font-bold shrink-0">
                      -
                    </div>
                    <div className="flex-1">
                      <p className="font-bold text-neutral-800 text-sm">No Faculty Assigned</p>
                      <p className="text-xs text-neutral-400 font-medium">Only HOD accounts are authorized to map and assign student RFID cards.</p>
                    </div>
                    <Badge variant="outline" className="text-neutral-500 border-neutral-200 rounded-lg py-1 px-2.5 shrink-0 font-bold uppercase tracking-wider text-[9px] font-mono">Restricted</Badge>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* ── TAB: Assign Role ──────────────────────────────────────────────────── */}
      {activeTab === 'assignRoles' && (
        <div className="max-w-4xl mx-auto space-y-8">

          {/* Header */}
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-rose-100 flex items-center justify-center">
              <UserCheck className="w-5 h-5 text-rose-600" />
            </div>
            <div>
              <h3 className="text-xl font-black text-neutral-900">Institutional & Departmental Role Assignments</h3>
              <p className="text-sm text-neutral-500 mt-0.5">
                {profile?.stream ? (
                  <>Stream: <strong className="text-rose-600">{profile.stream}</strong> — all roles are scoped to your department.</>
                ) : 'Assign faculty to specialized institutional roles.'}
              </p>
            </div>
          </div>

          {/* ── Row 1: Library + RFID cards ─────────────────────────────────── */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">

            {/* Library In-Charge */}
            <Card className="border-none shadow-sm rounded-3xl overflow-hidden bg-white">
              <CardHeader className="bg-amber-50 border-b border-amber-100 pb-5 flex flex-row items-center gap-3">
                <div className="p-2.5 bg-amber-100 rounded-2xl">
                  <BookMarked className="w-5 h-5 text-amber-600" />
                </div>
                <div>
                  <CardTitle className="text-base font-bold text-amber-900">📚 Library In-Charge</CardTitle>
                  <CardDescription className="text-amber-700/70 text-xs mt-0.5">Faculty who manages the Library portal.</CardDescription>
                </div>
              </CardHeader>
              <CardContent className="p-5 space-y-4">
                <div className="space-y-2">
                  <label className="text-xs font-bold text-neutral-600 uppercase tracking-widest font-mono">Assigned Faculty</label>
                  <Select value={libraryTeacherId} onValueChange={setLibraryTeacherId}>
                    <SelectTrigger className="bg-neutral-50 border-neutral-200 h-12 rounded-2xl">
                      <SelectValue placeholder="Select faculty…">
                        {libraryTeacherId && libraryTeacherId !== 'none'
                          ? (teachers.find(t => t.uid === libraryTeacherId)?.name || 'Loading…')
                          : 'None assigned'}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent className="bg-white rounded-2xl shadow-xl border-neutral-100">
                      <SelectItem value="none"><span className="text-neutral-500">None</span></SelectItem>
                      {teachers.filter(t => t.teacherStatus === 'approved' || !t.teacherStatus).map(t => (
                        <SelectItem key={t.uid} value={t.uid}>{t.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <Button
                  onClick={handleSaveLibraryDuty}
                  disabled={loading}
                  className="w-full rounded-xl gap-2 bg-amber-600 hover:bg-amber-700 text-white"
                >
                  {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                  Save Library In-Charge
                </Button>
                {libraryTeacherId && libraryTeacherId !== 'none' && (
                  <div className="flex items-center gap-3 p-3 bg-amber-50/50 border border-amber-100 rounded-xl">
                    <div className="w-8 h-8 rounded-full bg-amber-100 flex items-center justify-center text-amber-700 font-black text-sm shrink-0">
                      {teachers.find(t => t.uid === libraryTeacherId)?.name?.charAt(0) || 'L'}
                    </div>
                    <div>
                      <p className="text-xs font-bold text-neutral-800">{teachers.find(t => t.uid === libraryTeacherId)?.name}</p>
                      <p className="text-[10px] text-amber-600 font-medium">Active Library In-Charge</p>
                    </div>
                    <Badge className="ml-auto bg-amber-600 text-white border-none text-[9px] font-black">ACTIVE</Badge>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* RFID Tokenization Lead */}
            <Card className="border-none shadow-sm rounded-3xl overflow-hidden bg-white">
              <CardHeader className="bg-orange-50 border-b border-orange-100 pb-5 flex flex-row items-center gap-3">
                <div className="p-2.5 bg-orange-100 rounded-2xl">
                  <Radio className="w-5 h-5 text-orange-600" />
                </div>
                <div>
                  <CardTitle className="text-base font-bold text-orange-900">🏷 RFID Tokenization Lead</CardTitle>
                  <CardDescription className="text-orange-700/70 text-xs mt-0.5">Faculty who issues RFID cards to students.</CardDescription>
                </div>
              </CardHeader>
              <CardContent className="p-5 space-y-4">
                <div className="space-y-2">
                  <label className="text-xs font-bold text-neutral-600 uppercase tracking-widest font-mono">Assigned Faculty</label>
                  <Select value={tokenizationTeacherId} onValueChange={setTokenizationTeacherId}>
                    <SelectTrigger className="bg-neutral-50 border-neutral-200 h-12 rounded-2xl">
                      <SelectValue placeholder="Select faculty…">
                        {tokenizationTeacherId && tokenizationTeacherId !== 'none'
                          ? (teachers.find(t => t.uid === tokenizationTeacherId)?.name || 'Loading…')
                          : 'None (HOD only)'}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent className="bg-white rounded-2xl shadow-xl border-neutral-100">
                      <SelectItem value="none"><span className="text-neutral-500">None (HOD only)</span></SelectItem>
                      {teachers.filter(t => t.teacherStatus === 'approved' || !t.teacherStatus).map(t => (
                        <SelectItem key={t.uid} value={t.uid}>{t.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <Button
                  onClick={handleSaveTokenizationDuty}
                  disabled={loading}
                  className="w-full rounded-xl gap-2 bg-orange-600 hover:bg-orange-700 text-white"
                >
                  {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                  Save RFID Lead
                </Button>
                {tokenizationTeacherId && tokenizationTeacherId !== 'none' && (
                  <div className="flex items-center gap-3 p-3 bg-orange-50/50 border border-orange-100 rounded-xl">
                    <div className="w-8 h-8 rounded-full bg-orange-100 flex items-center justify-center text-orange-700 font-black text-sm shrink-0">
                      {teachers.find(t => t.uid === tokenizationTeacherId)?.name?.charAt(0) || 'R'}
                    </div>
                    <div>
                      <p className="text-xs font-bold text-neutral-800">{teachers.find(t => t.uid === tokenizationTeacherId)?.name}</p>
                      <p className="text-[10px] text-orange-600 font-medium">Active RFID Tokenization Lead</p>
                    </div>
                    <Badge className="ml-auto bg-orange-600 text-white border-none text-[9px] font-black">ACTIVE</Badge>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          {/* ── Lab Allocations Table ─────────────────────────────────────────── */}
          <Card className="border-none shadow-sm rounded-3xl overflow-hidden bg-white">
            <CardHeader className="bg-violet-50 border-b border-violet-100 pb-5 flex flex-row items-center gap-3">
              <div className="p-2.5 bg-violet-100 rounded-2xl">
                <FlaskConical className="w-5 h-5 text-violet-600" />
              </div>
              <div className="flex-1">
                <CardTitle className="text-base font-bold text-violet-900">🔬 Department Laboratory Allocations</CardTitle>
                <CardDescription className="text-violet-700/70 text-xs mt-0.5">
                  Assign teachers to specific labs. <strong>One teacher → one lab only.</strong>
                </CardDescription>
              </div>
              <Button
                size="sm"
                onClick={() => openLabModal('add')}
                className="rounded-xl gap-1.5 bg-violet-600 hover:bg-violet-700 text-white text-xs font-black"
              >
                <Plus className="w-3.5 h-3.5" /> Add Lab Allotment
              </Button>
            </CardHeader>
            <CardContent className="p-0">
              {labAllocationsLoading ? (
                <div className="flex items-center justify-center py-12">
                  <Loader2 className="w-6 h-6 animate-spin text-violet-500" />
                </div>
              ) : labAllocations.length === 0 ? (
                <div className="text-center py-16 text-neutral-400">
                  <FlaskConical className="w-10 h-10 mx-auto mb-3 opacity-20" />
                  <p className="font-bold text-sm">No lab allocations yet.</p>
                  <p className="text-xs mt-1">Click <strong className="text-violet-600">+ Add Lab Allotment</strong> to begin.</p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-neutral-100 text-left">
                        <th className="px-5 py-3 text-[10px] font-black text-neutral-400 uppercase tracking-widest font-mono">Lab Name</th>
                        <th className="px-5 py-3 text-[10px] font-black text-neutral-400 uppercase tracking-widest font-mono">Lab / Room No.</th>
                        <th className="px-5 py-3 text-[10px] font-black text-neutral-400 uppercase tracking-widest font-mono">Assigned Teacher</th>
                        <th className="px-5 py-3 text-[10px] font-black text-neutral-400 uppercase tracking-widest font-mono">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {labAllocations.map((alloc, idx) => (
                        <tr key={alloc.id} className={`border-b border-neutral-50 hover:bg-neutral-50/50 transition-colors ${idx % 2 === 0 ? 'bg-white' : 'bg-violet-50/20'}`}>
                          <td className="px-5 py-3.5">
                            <p className="font-bold text-neutral-900">{alloc.labName}</p>
                          </td>
                          <td className="px-5 py-3.5">
                            <span className="text-xs font-mono text-neutral-600 bg-neutral-100 px-2 py-0.5 rounded-full">{alloc.labNumber}</span>
                          </td>
                          <td className="px-5 py-3.5">
                            <div className="flex items-center gap-2">
                              <div className="w-7 h-7 rounded-full bg-violet-100 flex items-center justify-center text-violet-700 font-black text-xs shrink-0">
                                {alloc.teacherName.charAt(0)}
                              </div>
                              <span className="font-semibold text-neutral-800">{alloc.teacherName}</span>
                            </div>
                          </td>
                          <td className="px-5 py-3.5">
                            <div className="flex items-center gap-2">
                              <button
                                onClick={() => openLabModal(alloc)}
                                className="text-xs font-bold px-2.5 py-1.5 rounded-lg text-violet-600 hover:bg-violet-50 border border-violet-200 transition-colors flex items-center gap-1"
                              >
                                <Edit2 className="w-3 h-3" /> Edit
                              </button>
                              <button
                                onClick={() => handleDeleteLabAllocation(alloc.id, alloc.labName)}
                                className="text-xs font-bold px-2.5 py-1.5 rounded-lg text-red-500 hover:bg-red-50 border border-red-200 transition-colors flex items-center gap-1"
                              >
                                <Trash2 className="w-3 h-3" /> Del
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Lab Allocation Modal */}
          <AnimatePresence>
            {labModal !== null && (
              <motion.div
                initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4"
                onClick={e => { if (e.target === e.currentTarget) setLabModal(null); }}
              >
                <motion.div
                  initial={{ scale: 0.95, y: 20 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.95, y: 20 }}
                  className="bg-white rounded-3xl shadow-2xl w-full max-w-md p-6 space-y-5"
                >
                  <div className="flex items-center justify-between">
                    <h3 className="font-black text-neutral-900 text-lg flex items-center gap-2">
                      <FlaskConical className="w-5 h-5 text-violet-600" />
                      {labModal === 'add' ? 'Add Lab Allotment' : 'Edit Lab Allotment'}
                    </h3>
                    <button onClick={() => setLabModal(null)} className="text-neutral-400 hover:text-neutral-700">
                      <XIcon className="w-5 h-5" />
                    </button>
                  </div>

                  {/* Constraint notice */}
                  <div className="p-3 bg-amber-50 border border-amber-100 rounded-xl text-xs text-amber-800 flex items-start gap-2">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
                    <span><strong>1-to-1 Rule:</strong> No teacher can be assigned to two labs simultaneously. Duplicate assignments will be blocked.</span>
                  </div>

                  <div className="space-y-4">
                    <div>
                      <label className="text-xs font-bold text-neutral-600 mb-1.5 block">Lab Name *</label>
                      <Input
                        id="input-lab-name"
                        value={labFormName}
                        onChange={e => setLabFormName(e.target.value)}
                        placeholder="e.g. Computer Networks Lab"
                        className="rounded-xl"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-bold text-neutral-600 mb-1.5 block">Lab / Room Number *</label>
                      <Input
                        id="input-lab-number"
                        value={labFormNumber}
                        onChange={e => setLabFormNumber(e.target.value)}
                        placeholder="e.g. Lab 3 (Room 302)"
                        className="rounded-xl"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-bold text-neutral-600 mb-1.5 block">Assign Teacher *</label>
                      {(() => {
                        const assignedIds = getAssignedTeacherIds(labAllocations, labModal !== 'add' ? (labModal as LabAllocation).id : undefined);
                        return (
                          <select
                            id="select-lab-teacher"
                            value={labFormTeacherId}
                            onChange={e => setLabFormTeacherId(e.target.value)}
                            className="w-full h-11 border border-neutral-200 rounded-xl px-3 text-sm bg-white"
                          >
                            <option value="">Choose teacher…</option>
                            {teachers
                              .filter(t => t.teacherStatus === 'approved' || !t.teacherStatus)
                              .map(t => (
                                <option
                                  key={t.uid}
                                  value={t.uid}
                                  disabled={assignedIds.has(t.uid)}
                                >
                                  {t.name}{assignedIds.has(t.uid) ? ' (already in a lab)' : ''}
                                </option>
                              ))}
                          </select>
                        );
                      })()}
                    </div>
                  </div>

                  <div className="flex gap-3 pt-2">
                    <Button
                      id="btn-save-lab-alloc"
                      onClick={handleSaveLabAllocation}
                      disabled={labFormSaving || !labFormName.trim() || !labFormNumber.trim() || !labFormTeacherId}
                      className="flex-1 rounded-xl gap-2 bg-violet-600 hover:bg-violet-700 text-white"
                    >
                      {labFormSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                      {labModal === 'add' ? 'Save Allotment' : 'Update Allotment'}
                    </Button>
                    <Button variant="outline" onClick={() => setLabModal(null)} className="rounded-xl">Cancel</Button>
                  </div>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>

        </div>
      )}

      {activeTab === 'faculty' && (
        /* ── TAB 3: Faculty Management ─────────────────────────────────── */
        <div className="max-w-3xl mx-auto space-y-6">

          {/* ── Pending Approvals Section ───────────────────────────── */}
          {pendingTeachers.length > 0 && (
            <Card className="border-none shadow-sm rounded-3xl overflow-hidden bg-white">
              <CardHeader className="bg-amber-50 pb-5 border-b border-amber-100 flex flex-row items-center gap-4">
                <div className="p-3 bg-amber-100 rounded-2xl">
                  <UserCheck className="w-6 h-6 text-amber-600" />
                </div>
                <div className="flex-1">
                  <CardTitle className="text-xl font-bold tracking-tight text-amber-900">
                    Pending Teacher Approvals
                  </CardTitle>
                  <CardDescription className="mt-1 text-amber-700/70">
                    These teachers registered and are awaiting your approval to access the system.
                  </CardDescription>
                </div>
                <span className="text-3xl font-black text-amber-200 font-mono">{pendingTeachers.length}</span>
              </CardHeader>
              <CardContent className="p-6 space-y-3">
                {pendingTeachers.map(teacher => {
                  const isApproving = approvingUid === teacher.uid;
                  const isRejecting = rejectingUid === teacher.uid;
                  const isActionLoading = isApproving || isRejecting;
                  return (
                    <motion.div
                      key={teacher.uid}
                      layout
                      initial={{ opacity: 0, y: -8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -8 }}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-2xl border border-amber-200 bg-amber-50/40"
                    >
                      {/* Avatar + Info */}
                      <div className="flex items-center gap-3 flex-1 min-w-0">
                        <AdminAvatar photoUrl={teacher.photoUrl} name={teacher.name} size="md" shape="rounded" fallbackColor="bg-amber-400" />
                        <div className="min-w-0">
                          <p className="font-bold text-neutral-900 text-sm truncate">{teacher.name}</p>
                          <p className="text-xs text-neutral-500 font-mono truncate">{teacher.email}</p>
                          <Badge className="bg-amber-100 text-amber-700 border-none text-[9px] font-black flex items-center gap-1 mt-1 w-fit">
                            <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                            Pending Approval
                          </Badge>
                        </div>
                      </div>

                      {/* Approve / Reject Buttons */}
                      <div className="flex items-center gap-2 shrink-0">
                        <Button
                          size="sm"
                          disabled={isActionLoading}
                          onClick={() => handleApproveTeacher(teacher.uid, teacher.name)}
                          className="rounded-xl gap-1.5 text-xs font-bold h-9 px-4 bg-emerald-600 hover:bg-emerald-700 text-white"
                        >
                          {isApproving
                            ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            : <><UserCheck className="w-3.5 h-3.5" /> Approve</>}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={isActionLoading}
                          onClick={() => handleRejectTeacher(teacher.uid, teacher.name)}
                          className="rounded-xl gap-1.5 text-xs font-bold h-9 px-3 border-red-200 text-red-600 hover:bg-red-50"
                        >
                          {isRejecting
                            ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            : <><UserX className="w-3.5 h-3.5" /> Reject</>}
                        </Button>
                      </div>
                    </motion.div>
                  );
                })}
              </CardContent>
            </Card>
          )}

          {/* Invite Link Generator */}
          <Card className="border-none shadow-sm rounded-3xl overflow-hidden bg-white">
            <CardHeader className="bg-indigo-50 pb-6 border-b border-indigo-100 flex flex-row items-center gap-4">
              <div className="p-3 bg-indigo-100 rounded-2xl">
                <Link2 className="w-6 h-6 text-indigo-600" />
              </div>
              <div>
                <CardTitle className="text-xl font-bold tracking-tight">Faculty Invite Link</CardTitle>
                <CardDescription className="mt-1">
                  Generate a secure link valid for 15 minutes. Share it with the faculty member — they sign up and are automatically registered as Faculty.
                </CardDescription>
              </div>
            </CardHeader>
            <CardContent className="p-8 space-y-5">

              {/* Generate Button */}
              <Button
                onClick={handleGenerateInviteLink}
                disabled={generatingLink}
                className="w-full h-12 rounded-2xl font-bold gap-2 text-sm bg-indigo-600 hover:bg-indigo-700 text-white"
              >
                {generatingLink
                  ? <><Loader2 className="w-4 h-4 animate-spin" /> Generating…</>
                  : <><UserPlus className="w-4 h-4" /> Generate New Invite Link</>}
              </Button>

              {/* Error display */}
              {linkError && (
                <div style={{
                  background: '#fef2f2',
                  border: '2px solid #ef4444',
                  borderRadius: '12px',
                  padding: '14px 16px',
                  color: '#b91c1c',
                  fontSize: '13px',
                  fontWeight: 600,
                  wordBreak: 'break-word',
                }}>
                  ❌ {linkError}
                </div>
              )}

              {/* ── LINK BOX — shows immediately after generate ── */}
              {activeInviteUrl && (
                <div style={{
                  background: '#f0fdf4',
                  border: '2px solid #22c55e',
                  borderRadius: '16px',
                  padding: '20px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '12px',
                }}>
                  {/* Header row */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span style={{ fontSize: '11px', fontWeight: 900, color: '#16a34a', textTransform: 'uppercase', letterSpacing: '0.1em', fontFamily: 'monospace' }}>
                      ✅ Faculty Invite Link Ready
                    </span>
                    {countdown !== null && (
                      <span style={{ fontSize: '13px', fontWeight: 900, color: countdown < 60 ? '#dc2626' : '#15803d', fontFamily: 'monospace' }}>
                        ⏱ {formatCountdown(countdown)}
                      </span>
                    )}
                  </div>

                  {/* The actual link — big, visible, selectable */}
                  <textarea
                    readOnly
                    value={activeInviteUrl}
                    onClick={(e) => (e.target as HTMLTextAreaElement).select()}
                    rows={3}
                    style={{
                      width: '100%',
                      background: '#ffffff',
                      border: '2px solid #86efac',
                      borderRadius: '10px',
                      padding: '10px 12px',
                      fontSize: '12px',
                      fontFamily: 'monospace',
                      color: '#15803d',
                      resize: 'none',
                      wordBreak: 'break-all',
                      outline: 'none',
                      cursor: 'text',
                      lineHeight: '1.6',
                    }}
                  />

                  {/* Buttons */}
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <button
                      onClick={handleCopyLink}
                      style={{
                        flex: 1,
                        padding: '10px 16px',
                        borderRadius: '10px',
                        border: 'none',
                        background: copied ? '#16a34a' : '#22c55e',
                        color: '#fff',
                        fontWeight: 700,
                        fontSize: '13px',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '6px',
                      }}
                    >
                      {copied ? '✓ Copied!' : '📋 Copy Link'}
                    </button>
                    <button
                      onClick={() => window.open(activeInviteUrl, '_blank')}
                      style={{
                        padding: '10px 16px',
                        borderRadius: '10px',
                        border: '2px solid #22c55e',
                        background: '#fff',
                        color: '#16a34a',
                        fontWeight: 700,
                        fontSize: '13px',
                        cursor: 'pointer',
                      }}
                    >
                      🔗 Test
                    </button>
                  </div>
                </div>
              )}

              {/* Recent invite history */}
              {inviteLinks.length > 0 && (
                <div className="pt-4 border-t border-neutral-100">
                  <h4 className="text-[10px] font-black text-neutral-400 uppercase tracking-widest font-mono mb-3">Recent Invites</h4>
                  <div className="space-y-2 max-h-48 overflow-y-auto">
                    {inviteLinks.slice(0, 10).map(link => (
                      <div key={link.id} className="flex items-center justify-between p-3 rounded-xl bg-neutral-50 border border-neutral-100 text-xs gap-3">
                        <span className="font-mono text-neutral-400 truncate flex-1">{link.token.slice(0, 16)}…</span>
                        {link.status === 'used' ? (
                          <Badge className="bg-emerald-100 text-emerald-700 border-none text-[9px] font-black shrink-0">Used by {link.usedByName || 'Faculty'}</Badge>
                        ) : link.status === 'active' ? (
                          <Badge className="bg-indigo-100 text-indigo-700 border-none text-[9px] font-black shrink-0 animate-pulse">Active</Badge>
                        ) : (
                          <Badge variant="outline" className="text-neutral-400 text-[9px] font-black shrink-0">Expired</Badge>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Faculty List */}
          <Card className="border-none shadow-sm rounded-3xl overflow-hidden bg-white">
            <CardHeader className="pb-5 border-b border-neutral-100">
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="text-xl font-bold tracking-tight flex items-center gap-2">
                    <Users className="w-5 h-5 text-primary" /> Registered Faculty
                  </CardTitle>
                  <CardDescription className="mt-1">
                    Manage faculty access. Suspend to make them view-only; delete to permanently revoke faculty role.
                  </CardDescription>
                </div>
                <span className="text-2xl font-black text-neutral-200 font-mono">{teachers.length}</span>
              </div>
            </CardHeader>
            <CardContent className="p-6">
              {teachers.length === 0 ? (
                <div className="text-center py-16 bg-neutral-50/50 rounded-2xl border border-dashed border-neutral-200">
                  <School className="w-12 h-12 text-neutral-200 mx-auto mb-3" />
                  <p className="font-bold text-neutral-400 text-sm">No faculty registered yet</p>
                  <p className="text-xs text-neutral-400 font-serif italic mt-1">Generate an invite link above and share it with your faculty members.</p>
                </div>
              ) : (
                <div className="space-y-3">
                  {teachers.map(teacher => {
                    const isSuspended = teacher.suspended === true;
                    const isActionLoading = suspendingUid === teacher.uid || deletingUid === teacher.uid;
                    return (
                      <motion.div
                        key={teacher.uid}
                        layout
                        className={`flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-2xl border transition-all ${
                          isSuspended
                            ? 'bg-orange-50/50 border-orange-200'
                            : 'bg-white border-neutral-100 hover:border-neutral-200 hover:shadow-sm'
                        }`}
                      >
                        {/* Avatar + Info */}
                        <div className="flex items-center gap-3 flex-1 min-w-0">
                          <AdminAvatar photoUrl={teacher.photoUrl} name={teacher.name} size="md" shape="rounded" fallbackColor={isSuspended ? 'bg-orange-400' : 'bg-primary'} />
                          <div className="min-w-0">
                            <p className="font-bold text-neutral-900 text-sm truncate">{teacher.name}</p>
                            <div className="flex items-center gap-2 flex-wrap">
                              {isSuspended ? (
                                <Badge className="bg-orange-100 text-orange-700 border-none text-[9px] font-black flex items-center gap-1">
                                  <AlertTriangle className="w-2.5 h-2.5" /> Suspended — View Only
                                </Badge>
                              ) : (
                                <Badge className="bg-emerald-100 text-emerald-700 border-none text-[9px] font-black">Active Faculty</Badge>
                              )}
                            </div>
                          </div>
                        </div>

                        {/* Action Buttons */}
                        <div className="flex items-center gap-2 shrink-0">
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={isActionLoading}
                            onClick={() => handleSuspendFaculty(teacher.uid, isSuspended)}
                            className={`rounded-xl gap-1.5 text-xs font-bold h-9 px-3 ${
                              isSuspended
                                ? 'border-emerald-200 text-emerald-700 hover:bg-emerald-50'
                                : 'border-orange-200 text-orange-700 hover:bg-orange-50'
                            }`}
                          >
                            {suspendingUid === teacher.uid
                              ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              : isSuspended
                                ? <><RefreshCw className="w-3.5 h-3.5" /> Resume</>
                                : <><UserX className="w-3.5 h-3.5" /> Suspend</>
                            }
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={isActionLoading}
                            onClick={() => handleDeleteFaculty(teacher.uid, teacher.name)}
                            className="rounded-xl text-neutral-400 hover:text-red-600 hover:bg-red-50 h-9 w-9 p-0"
                          >
                            {deletingUid === teacher.uid
                              ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              : <Trash2 className="w-3.5 h-3.5" />
                            }
                          </Button>
                        </div>
                      </motion.div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* ── TAB: Invite HOD ───────────────────────────────────────────── */}
      {activeTab === 'hodInvites' && (
        <div className="max-w-3xl mx-auto space-y-6">

          {/* Generate Link Card */}
          <Card className="border-none shadow-sm rounded-3xl overflow-hidden bg-white">
            <CardHeader className="bg-indigo-50 pb-6 border-b border-indigo-100 flex flex-row items-center gap-4">
              <div className="p-3 bg-indigo-100 rounded-2xl">
                <Shield className="w-6 h-6 text-indigo-600" />
              </div>
              <div>
                <CardTitle className="text-2xl font-bold tracking-tight text-indigo-900">
                  {!profile?.stream ? 'Appoint a Stream HOD' : 'Invite a New HOD'}
                </CardTitle>
                <CardDescription className="mt-1 text-indigo-600/70">
                  {!profile?.stream
                    ? 'As Account Director, select an academic stream and generate a secure invite link for the new HOD.'
                    : 'Generate a secure 24-hour invite link. Only the person with this link can create an HOD account.'}
                </CardDescription>
              </div>
            </CardHeader>
            <CardContent className="p-8 space-y-6">

              {/* Info banner */}
              <div className="p-4 bg-amber-50 border border-amber-100 rounded-2xl text-xs text-amber-800 leading-relaxed flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                <div>
                  {!profile?.stream ? (
                    <><strong>Account Director Authority:</strong> You are the root authority. Select the target stream below, then generate the invite. The new HOD will be locked to that stream and will only manage students, batches, faculty, and labs within it.</>
                  ) : (
                    <><strong>Chain of Trust:</strong> Only existing HODs can invite new HODs. The Account Director is the root of trust — share this link only with a trusted colleague who will take on HOD responsibilities for a stream.</>
                  )}
                </div>
              </div>

              {/* Stream selector for new HOD */}
              <div className="space-y-2">
                <label className="text-sm font-bold text-neutral-700 flex items-center gap-2 pl-1">
                  <GraduationCap className="w-4 h-4 text-indigo-500" /> Target Academic Stream
                  <span className="text-neutral-400 font-normal text-xs">(optional but recommended)</span>
                </label>
                <select
                  id="select-hod-invite-stream"
                  value={hodInviteSelectedProgId}
                  onChange={e => {
                    const prog = programs.find(p => p.id === e.target.value);
                    setHodInviteSelectedProgId(e.target.value);
                    setHodInviteSelectedStream(prog?.name || '');
                  }}
                  className="w-full h-12 border border-neutral-200 rounded-2xl px-4 text-sm bg-neutral-50 focus:bg-white focus:border-indigo-400 transition-colors"
                >
                  <option value="">— None (stream-agnostic HOD) —</option>
                  {programs.map(p => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
                {hodInviteSelectedStream && (
                  <p className="text-xs text-indigo-600 font-semibold pl-1">
                    ✓ New HOD will be bound to <strong>{hodInviteSelectedStream}</strong> — they will only see students and batches of this stream.
                  </p>
                )}
              </div>

              {/* Generate Button */}
              <Button
                size="lg"
                onClick={handleGenerateHodInviteLink}
                disabled={generatingHodLink}
                className="w-full h-14 rounded-2xl font-bold gap-2 text-base bg-indigo-600 hover:bg-indigo-700 shadow-lg shadow-indigo-600/20"
              >
                {generatingHodLink
                  ? <><Loader2 className="w-5 h-5 animate-spin" /> Generating…</>
                  : <><Link2 className="w-5 h-5" /> Generate HOD Invite Link (24 hrs)</>
                }
              </Button>

              {/* Error display */}
              {linkError && (
                <div style={{
                  background: '#fef2f2',
                  border: '2px solid #ef4444',
                  borderRadius: '12px',
                  padding: '14px 16px',
                  color: '#b91c1c',
                  fontSize: '13px',
                  fontWeight: 600,
                  wordBreak: 'break-word',
                }}>
                  ❌ {linkError}
                </div>
              )}

              {/* ── HOD LINK BOX — shows immediately after generate ── */}
              {activeHodInviteUrl && (
                <div style={{
                  background: '#eff6ff',
                  border: '2px solid #6366f1',
                  borderRadius: '16px',
                  padding: '20px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '12px',
                }}>
                  {/* Header */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span style={{ fontSize: '11px', fontWeight: 900, color: '#4338ca', textTransform: 'uppercase', letterSpacing: '0.1em', fontFamily: 'monospace' }}>
                      🛡 HOD Invite Link Ready
                    </span>
                    {hodCountdown !== null && (
                      <span style={{ fontSize: '13px', fontWeight: 900, color: '#4338ca', fontFamily: 'monospace' }}>
                        ⏱ {formatHodCountdown(hodCountdown)}
                      </span>
                    )}
                  </div>

                  {/* The link — full, visible, selectable */}
                  <textarea
                    readOnly
                    value={activeHodInviteUrl}
                    onClick={(e) => (e.target as HTMLTextAreaElement).select()}
                    rows={3}
                    style={{
                      width: '100%',
                      background: '#ffffff',
                      border: '2px solid #a5b4fc',
                      borderRadius: '10px',
                      padding: '10px 12px',
                      fontSize: '12px',
                      fontFamily: 'monospace',
                      color: '#3730a3',
                      resize: 'none',
                      wordBreak: 'break-all',
                      outline: 'none',
                      cursor: 'text',
                      lineHeight: '1.6',
                    }}
                  />

                  {/* Buttons */}
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <button
                      onClick={handleCopyHodLink}
                      style={{
                        flex: 1,
                        padding: '10px 16px',
                        borderRadius: '10px',
                        border: 'none',
                        background: hodCopied ? '#4338ca' : '#6366f1',
                        color: '#fff',
                        fontWeight: 700,
                        fontSize: '13px',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '6px',
                      }}
                    >
                      {hodCopied ? '✓ Copied!' : '📋 Copy Link'}
                    </button>
                    <button
                      onClick={() => window.open(activeHodInviteUrl, '_blank')}
                      style={{
                        padding: '10px 16px',
                        borderRadius: '10px',
                        border: '2px solid #6366f1',
                        background: '#fff',
                        color: '#4338ca',
                        fontWeight: 700,
                        fontSize: '13px',
                        cursor: 'pointer',
                      }}
                    >
                      🔗 Test
                    </button>
                  </div>
                  <p style={{ fontSize: '11px', color: '#6366f1', margin: 0 }}>
                    ⚠ Share only via a secure channel. Single-use, expires in 24 hours.
                  </p>
                </div>
              )}

            </CardContent>
          </Card>

          {/* Existing HOD accounts */}
          <Card className="border-none shadow-sm rounded-3xl bg-white">
            <CardHeader className="border-b border-neutral-100 pb-5">
              <CardTitle className="text-lg font-bold flex items-center gap-2">
                <Users className="w-5 h-5 text-indigo-600" />
                {!profile?.stream ? 'All HOD Accounts & Streams' : 'HOD Accounts'}
                <Badge className="ml-auto bg-indigo-100 text-indigo-700 border-none font-black text-xs">
                  {allHods.length}
                </Badge>
              </CardTitle>
              <CardDescription>
                {!profile?.stream
                  ? 'Account Director overview — all HODs and their assigned streams.'
                  : 'All accounts with HOD privileges in the system.'}
              </CardDescription>
            </CardHeader>
            <CardContent className="p-6">
              {allHods.length === 0 ? (
                <p className="text-sm italic text-neutral-400 text-center py-8">No HOD accounts found.</p>
              ) : (
                <div className="space-y-3">
                  {allHods.map((hod) => {
                    const isAccountDirector = !hod.stream && !hod.department;
                    const isMe = hod.uid === profile?.uid;
                    return (
                      <div key={hod.uid} className={`flex items-center gap-4 p-4 rounded-2xl border ${
                        isAccountDirector
                          ? 'bg-amber-50 border-amber-200'
                          : 'bg-neutral-50 border-neutral-100'
                      }`}>
                        <AdminAvatar photoUrl={hod.photoUrl} name={hod.name} size="md" shape="circle"
                          fallbackColor={isAccountDirector ? 'bg-amber-500' : 'bg-indigo-500'} />
                        <div className="flex-1 min-w-0">
                          <p className="font-bold text-neutral-900 text-sm truncate">
                            {hod.name}
                            {isMe && (
                              <span className="ml-2 text-[9px] font-black bg-indigo-600 text-white px-2 py-0.5 rounded-full uppercase tracking-wide">You</span>
                            )}
                          </p>
                          <p className="text-xs text-neutral-400 font-mono truncate">{hod.email}</p>
                          {/* Stream / Department badge */}
                          {(hod.stream || hod.department) ? (
                            <p className="text-[10px] text-indigo-700 font-bold mt-0.5 flex items-center gap-1">
                              🎓 {hod.stream || hod.department}
                            </p>
                          ) : (
                            <p className="text-[10px] text-amber-700 font-bold mt-0.5 flex items-center gap-1">
                              👑 Root Authority — All Streams
                            </p>
                          )}
                        </div>
                        <Badge className={`border-none text-[9px] font-black uppercase tracking-wider px-2.5 py-1 shrink-0 ${
                          isAccountDirector
                            ? 'bg-amber-200 text-amber-800'
                            : 'bg-indigo-100 text-indigo-700'
                        }`}>
                          {isAccountDirector ? '👑 Account Director' : '🎓 HOD'}
                        </Badge>
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>

          {/* HOD invite history */}
          <Card className="border-none shadow-sm rounded-3xl bg-white">
            <CardHeader className="border-b border-neutral-100 pb-5">
              <CardTitle className="text-lg font-bold flex items-center gap-2">
                <Clock className="w-5 h-5 text-neutral-400" />
                HOD Appointment History
              </CardTitle>
              <CardDescription>
                {!profile?.stream
                  ? 'All HOD invite links you have generated as Account Director.'
                  : 'HOD invite links you have generated.'}
              </CardDescription>
            </CardHeader>
            <CardContent className="p-6">
              {hodInviteLinks.length === 0 ? (
                <p className="text-sm italic text-neutral-400 text-center py-8">No HOD invites generated yet.</p>
              ) : (
                <div className="space-y-2">
                  {hodInviteLinks.map(link => (
                    <div key={link.id} className="flex items-center gap-3 p-3.5 bg-neutral-50 rounded-2xl border border-neutral-100">
                      <div className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                        link.status === 'active'  ? 'bg-emerald-500 animate-pulse' :
                        link.status === 'used'    ? 'bg-blue-400' :
                        'bg-neutral-300'
                      }`} />
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-mono text-neutral-500 truncate">{link.token.slice(0,18)}…</p>
                        <p className="text-[10px] text-neutral-400 mt-0.5">
                          Created {new Date(link.createdAt).toLocaleString('en-IN', { day:'numeric', month:'short', hour:'2-digit', minute:'2-digit' })}
                        </p>
                        {/* Show which stream this HOD was appointed to */}
                        {link.targetStream && (
                          <p className="text-[10px] text-indigo-600 font-bold mt-0.5">🎓 {link.targetStream}</p>
                        )}
                        {link.status === 'used' && (link as any).usedByName && (
                          <p className="text-[10px] text-blue-600 font-semibold mt-0.5">
                            Used by: {(link as any).usedByName}
                          </p>
                        )}
                      </div>
                      <Badge className={`border-none text-[9px] font-black uppercase tracking-widest px-2.5 py-1 shrink-0 ${
                        link.status === 'active'  ? 'bg-emerald-100 text-emerald-700' :
                        link.status === 'used'    ? 'bg-blue-100 text-blue-700' :
                        'bg-neutral-100 text-neutral-500'
                      }`}>
                        {link.status}
                      </Badge>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

        </div>
      )}

      {/* ── INSTITUTION SETTINGS TAB ─────────────────────────────────────── */}
      {activeTab === 'settings' && (
        <div className="max-w-3xl mx-auto space-y-8">

          {/* Branding */}
          <Card className="border-none shadow-sm rounded-3xl bg-white">
            <CardHeader className="pb-2">
              <CardTitle className="text-base font-bold flex items-center gap-2">
                <School className="w-4 h-4 text-emerald-600" /> Institute Branding
              </CardTitle>
              <CardDescription>Displayed in the sidebar, login page, PWA banners, and profile onboarding.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest font-mono">Institute Short Name</label>
                  <Input
                    value={settingsForm.instituteName}
                    onChange={e => setSettingsForm(f => ({ ...f, instituteName: e.target.value }))}
                    placeholder="e.g. IKGPTU"
                    className="rounded-xl border-neutral-200"
                  />
                  <p className="text-[10px] text-neutral-400">Shown in sidebar header and login page</p>
                </div>
                <div className="space-y-1.5">
                  <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest font-mono">Institute Subtitle</label>
                  <Input
                    value={settingsForm.instituteSubtitle}
                    onChange={e => setSettingsForm(f => ({ ...f, instituteSubtitle: e.target.value }))}
                    placeholder="e.g. Attendance Management System"
                    className="rounded-xl border-neutral-200"
                  />
                  <p className="text-[10px] text-neutral-400">Shown below the institute name</p>
                </div>

              {/* ── Institute Logo ─────────────────────────────────────── */}
              <div className="space-y-3 pt-4 border-t border-neutral-100">
                <div>
                  <p className="text-[10px] font-black text-neutral-400 uppercase tracking-widest font-mono">Institute Logo</p>
                  <p className="text-[10px] text-neutral-400 mt-0.5">Appears in the sidebar, login page, mobile header and PWA install banner.</p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {["✓ PNG, JPG, SVG or WebP", "✓ Square (1:1 ratio)", "✓ Min 128 × 128 px", "✓ Max 2 MB", "✓ Transparent background preferred"].map(s => (
                    <span key={s} className="text-[9px] px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-100 font-bold">{s}</span>
                  ))}
                </div>
                <div className="flex flex-col sm:flex-row gap-5 items-start">
                  <button
                    type="button"
                    onClick={() => logoFileInputRef.current?.click()}
                    onDragOver={e => { e.preventDefault(); setLogoDragOver(true); }}
                    onDragLeave={() => setLogoDragOver(false)}
                    onDrop={e => { e.preventDefault(); setLogoDragOver(false); handleLogoFile(e.dataTransfer.files[0] ?? null); }}
                    className={`flex flex-col items-center justify-center gap-2 w-36 h-36 rounded-2xl border-2 border-dashed transition-all select-none ${
                      logoDragOver                    ? "border-primary bg-primary/5 scale-105 shadow-lg" :
                      logoUploadState === "uploading" ? "border-amber-400 bg-amber-50 cursor-wait" :
                      logoUploadState === "done"      ? "border-emerald-400 bg-emerald-50" :
                      "border-neutral-300 bg-neutral-50 hover:border-primary/60 hover:bg-primary/5 cursor-pointer"
                    }`}
                  >
                    {logoUploadState === "uploading" ? (
                      <Loader2 className="w-8 h-8 text-amber-500 animate-spin" />
                    ) : logoUploadState === "done" ? (
                      <CheckCircle2 className="w-8 h-8 text-emerald-500" />
                    ) : (
                      <ImagePlus className="w-8 h-8 text-neutral-400" />
                    )}
                    <span className="text-[9px] text-neutral-400 text-center leading-tight px-2 font-semibold">
                      {logoUploadState === "uploading" ? "Uploading…" : logoUploadState === "done" ? "Uploaded ✓" : logoDragOver ? "Drop here!" : "Click or drag & drop"}
                    </span>
                    <span className="text-[8px] text-neutral-300 font-mono">PNG / JPG / SVG / WebP</span>
                  </button>
                  <div className="flex-1 space-y-2">
                    <p className="text-[10px] font-black text-neutral-400 uppercase tracking-widest font-mono">Live Preview — before you save</p>
                    <div className="flex items-end gap-5 p-4 rounded-2xl border border-neutral-100 bg-neutral-50">
                      {[{ label: "Sidebar\n(48px)", cls: "w-12 h-12 rounded-xl p-1" }, { label: "Mobile\n(32px)", cls: "w-8 h-8 rounded-lg p-0.5" }, { label: "Login\n(56px)", cls: "w-14 h-14 rounded-xl p-1" }].map(({ label, cls }) => (
                        <div key={label} className="flex flex-col items-center gap-1.5">
                          <img src={settingsForm.logoUrl || "/ptu-logo.png"} alt={label} className={`object-contain border border-neutral-200 bg-white shadow-sm ${cls}`} onError={e => { (e.target as HTMLImageElement).src = "/ptu-logo.png"; }} />
                          <span className="text-[8px] text-neutral-400 font-mono whitespace-pre-line text-center leading-tight">{label}</span>
                        </div>
                      ))}
                    </div>
                    {settingsForm.logoUrl ? (
                      <div className="flex items-center gap-3">
                        <span className="text-[9px] text-emerald-600 font-bold">Custom logo ready — click Save Changes to apply</span>
                        <button onClick={() => { setSettingsForm(f => ({ ...f, logoUrl: "" })); setLogoUploadState("idle"); setLogoUploadError(""); }} className="text-[9px] text-red-400 hover:text-red-600 font-bold flex items-center gap-0.5 transition-colors"><XIcon className="w-2.5 h-2.5" /> Remove</button>
                      </div>
                    ) : (
                      <p className="text-[9px] text-neutral-400">Showing default logo. Upload a file to preview yours at all sizes.</p>
                    )}
                  </div>
                </div>
                {logoUploadError && (
                  <p className="text-[11px] text-red-500 font-semibold flex items-center gap-1.5"><AlertTriangle className="w-3 h-3 shrink-0" /> {logoUploadError}</p>
                )}
                <input ref={logoFileInputRef} type="file" accept="image/png,image/jpeg,image/svg+xml,image/webp" className="hidden" onChange={e => handleLogoFile(e.target.files?.[0] ?? null)} />
              </div>
              </div>
            </CardContent>
          </Card>

          {/* Exam Settings */}
          <Card className="border-none shadow-sm rounded-3xl bg-white">
            <CardHeader className="pb-2">
              <CardTitle className="text-base font-bold flex items-center gap-2">
                <GraduationCap className="w-4 h-4 text-blue-600" /> Exam & Marks Configuration
              </CardTitle>
              <CardDescription>Controls score limits on MSTPage, score cards in Exams, and AI paper generation.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest font-mono">Exam Name (abbreviation)</label>
                  <Input
                    value={settingsForm.examName}
                    onChange={e => setSettingsForm(f => ({ ...f, examName: e.target.value }))}
                    placeholder="e.g. MST, UT, CA"
                    className="rounded-xl border-neutral-200"
                  />
                  <p className="text-[10px] text-neutral-400">Used in sidebar labels, score cards ("MST 1", "MST 2")</p>
                </div>
                <div className="space-y-1.5">
                  <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest font-mono">Max Marks Per Exam</label>
                  <Input
                    type="number" min={1} max={200}
                    value={settingsForm.maxMarksPerExam}
                    onChange={e => setSettingsForm(f => ({ ...f, maxMarksPerExam: Number(e.target.value) }))}
                    className="rounded-xl border-neutral-200"
                  />
                  <p className="text-[10px] text-neutral-400">Ceiling for each test entry (currently {liveConfig.maxMarksPerExam})</p>
                </div>
                <div className="space-y-1.5">
                  <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest font-mono">Max Final Paper Marks</label>
                  <Input
                    type="number" min={1} max={500}
                    value={settingsForm.maxFinalMarks}
                    onChange={e => setSettingsForm(f => ({ ...f, maxFinalMarks: Number(e.target.value) }))}
                    className="rounded-xl border-neutral-200"
                  />
                  <p className="text-[10px] text-neutral-400">Used by the AI paper generator for end-semester papers</p>
                </div>
                <div className="space-y-1.5">
                  <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest font-mono">Max Total Internal Marks</label>
                  <Input
                    type="number" min={1} max={200}
                    value={settingsForm.maxTotalInternal}
                    onChange={e => setSettingsForm(f => ({ ...f, maxTotalInternal: Number(e.target.value) }))}
                    className="rounded-xl border-neutral-200"
                  />
                  <p className="text-[10px] text-neutral-400">"Final (40)" spreadsheet column cap — Att + ExamAvg + Assignment</p>
                </div>
                <div className="space-y-1.5">
                  <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest font-mono">Max Attendance Marks</label>
                  <Input
                    type="number" min={1} max={100}
                    value={settingsForm.maxAttendanceMarks}
                    onChange={e => setSettingsForm(f => ({ ...f, maxAttendanceMarks: Number(e.target.value) }))}
                    className="rounded-xl border-neutral-200"
                  />
                  <p className="text-[10px] text-neutral-400">"Att (6)" spreadsheet column ceiling</p>
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest font-mono">Max Assignment Marks</label>
                    <span className="text-[10px] font-mono font-bold text-purple-700 bg-purple-50 px-2 py-0.5 rounded-full">
                      {settingsForm.maxAssignmentMarks} marks
                    </span>
                  </div>
                  <Input
                    type="number" min={1} max={500}
                    value={settingsForm.maxAssignmentMarks}
                    onChange={e => setSettingsForm(f => ({ ...f, maxAssignmentMarks: Math.max(1, Number(e.target.value)) }))}
                    className="rounded-xl border-neutral-200 font-bold"
                  />
                  <div className="flex flex-wrap gap-1 pt-1">
                    {[10, 20, 30, 40, 50, 100].map(val => (
                      <button
                        key={val}
                        type="button"
                        onClick={() => setSettingsForm(f => ({ ...f, maxAssignmentMarks: val }))}
                        className={`text-[10px] px-2 py-0.5 rounded-md font-bold font-mono transition-all ${
                          settingsForm.maxAssignmentMarks === val
                            ? 'bg-purple-600 text-white shadow-xs'
                            : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200'
                        }`}
                      >
                        {val}
                      </button>
                    ))}
                  </div>
                  <p className="text-[10px] text-neutral-400">Assignment marks ceiling (e.g. 10, 20, 40 or custom)</p>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* ── Conversational Evaluation Scheme Wizard & Walkthrough ───────── */}
          <EvaluationSchemeWizard
            currentConfig={liveConfig}
            onApplyScheme={handleApplyWizardScheme}
            isSaving={settingsSaving}
          />

          {/* Optional toggle for legacy/manual builder */}
          <div className="flex justify-end pt-1 pb-1">
            <button
              type="button"
              onClick={() => setShowManualBuilder(v => !v)}
              className="text-[11px] font-semibold text-neutral-400 hover:text-purple-600 transition-colors flex items-center gap-1.5"
            >
              <Sliders className="w-3 h-3" />
              {showManualBuilder ? 'Hide Advanced Manual Scheme Builder' : 'Show Advanced Manual Scheme Builder (Optional)'}
            </button>
          </div>

          {/* ── Academic Evaluation Scheme Builder (Hidden by default) ──────────── */}
          {showManualBuilder && (
            <Card className="border-none shadow-sm rounded-3xl bg-white overflow-hidden">
            <CardHeader className="pb-3 border-b border-neutral-100 bg-gradient-to-r from-purple-50/50 to-indigo-50/50">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div>
                  <CardTitle className="text-lg font-bold flex items-center gap-2.5 text-neutral-900">
                    <span className="w-8 h-8 rounded-xl bg-purple-600 text-white flex items-center justify-center text-sm shadow-md shadow-purple-200">
                      <Calculator className="w-4 h-4" />
                    </span>
                    Academic Assessment & Evaluation Builder
                  </CardTitle>
                  <CardDescription className="text-xs text-neutral-500 mt-1">
                    Configure papers, exams, and assignment counts. Clear and visual for 4-paper annual systems, continuous evaluation, or semester MSTs.
                  </CardDescription>
                </div>
                <Badge className="bg-purple-100 text-purple-800 text-[10px] font-bold border-none px-3 py-1 self-start md:self-auto">
                  {(settingsForm.evaluationPapers?.length ?? 4)} Papers Configured
                </Badge>
              </div>

              {/* Quick Presets Bar */}
              <div className="mt-3 pt-3 border-t border-purple-100/60 flex flex-wrap items-center gap-2">
                <span className="text-[10px] font-black text-neutral-400 uppercase tracking-widest font-mono mr-1">
                  1-Click Presets:
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="rounded-full text-xs h-7 border-purple-200 bg-white hover:bg-purple-50 hover:text-purple-700 hover:border-purple-300 transition-all gap-1.5"
                  onClick={() => {
                    setSettingsForm(f => ({
                      ...f,
                      evaluationPapers: [
                        { id: 'paper_1', name: 'Paper 1 (Mid-Term 1 / UT-1)', shortCode: 'P1', maxMarks: 25, weight: 1, termLabel: 'Term 1', assignmentCount: 2, assignmentMaxMarks: 10 },
                        { id: 'paper_2', name: 'Paper 2 (Mid-Term 2 / UT-2)', shortCode: 'P2', maxMarks: 25, weight: 1, termLabel: 'Term 2', assignmentCount: 3, assignmentMaxMarks: 10 },
                        { id: 'paper_3', name: 'Paper 3 (Mid-Term 3 / UT-3)', shortCode: 'P3', maxMarks: 25, weight: 1, termLabel: 'Term 3', assignmentCount: 2, assignmentMaxMarks: 10 },
                        { id: 'paper_4', name: 'Paper 4 (Pre-Final / UT-4)', shortCode: 'P4', maxMarks: 25, weight: 1, termLabel: 'Term 4', assignmentCount: 4, assignmentMaxMarks: 10 },
                      ],
                      paperAggregationMethod: 'equal_average',
                      assignmentMode: 'per_paper',
                      maxMarksPerExam: 25,
                      maxTotalInternal: 40,
                      paperTotalWeight: 1,
                      assignmentWeight: 1,
                      attendanceWeight: 1,
                      mst1Weight: 1,
                      mst2Weight: 1,
                    }));
                  }}
                >
                  <Sparkles className="w-3 h-3 text-purple-600" />
                  4-Paper Annual (Recommended)
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="rounded-full text-xs h-7 border-blue-200 bg-white hover:bg-blue-50 hover:text-blue-700 hover:border-blue-300 transition-all gap-1.5"
                  onClick={() => {
                    setSettingsForm(f => ({
                      ...f,
                      evaluationPapers: [
                        { id: 'paper_1', name: 'MST 1 (Mid Semester Test 1)', shortCode: 'MST1', maxMarks: 24, weight: 1, termLabel: 'Mid-Sem 1', assignmentCount: 2, assignmentMaxMarks: 10 },
                        { id: 'paper_2', name: 'MST 2 (Mid Semester Test 2)', shortCode: 'MST2', maxMarks: 24, weight: 1, termLabel: 'Mid-Sem 2', assignmentCount: 2, assignmentMaxMarks: 10 },
                      ],
                      paperAggregationMethod: 'equal_average',
                      assignmentMode: 'course_global',
                      maxMarksPerExam: 24,
                      maxTotalInternal: 40,
                      paperTotalWeight: 1,
                      assignmentWeight: 1,
                      attendanceWeight: 1,
                      mst1Weight: 1,
                      mst2Weight: 1,
                    }));
                  }}
                >
                  <School className="w-3 h-3 text-blue-600" />
                  2-MST Semester (Classic)
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="rounded-full text-xs h-7 border-emerald-200 bg-white hover:bg-emerald-50 hover:text-emerald-700 hover:border-emerald-300 transition-all gap-1.5"
                  onClick={() => {
                    setSettingsForm(f => ({
                      ...f,
                      evaluationPapers: [
                        { id: 'paper_1', name: 'Paper 1 (Unit Test 1)', shortCode: 'P1', maxMarks: 25, weight: 1, termLabel: 'Unit 1', assignmentCount: 2, assignmentMaxMarks: 10 },
                        { id: 'paper_2', name: 'Paper 2 (Unit Test 2)', shortCode: 'P2', maxMarks: 25, weight: 1, termLabel: 'Unit 2', assignmentCount: 2, assignmentMaxMarks: 10 },
                        { id: 'paper_3', name: 'Paper 3 (Unit Test 3)', shortCode: 'P3', maxMarks: 25, weight: 1, termLabel: 'Unit 3', assignmentCount: 2, assignmentMaxMarks: 10 },
                        { id: 'paper_4', name: 'Paper 4 (Unit Test 4)', shortCode: 'P4', maxMarks: 25, weight: 1, termLabel: 'Unit 4', assignmentCount: 2, assignmentMaxMarks: 10 },
                      ],
                      paperAggregationMethod: 'best_n',
                      bestPaperCount: 3,
                      assignmentMode: 'per_paper',
                      maxMarksPerExam: 25,
                      maxTotalInternal: 40,
                      paperTotalWeight: 1,
                      assignmentWeight: 1,
                      attendanceWeight: 1,
                      mst1Weight: 1,
                      mst2Weight: 1,
                    }));
                  }}
                >
                  <GraduationCap className="w-3 h-3 text-emerald-600" />
                  Continuous (Best 3 of 4)
                </Button>
              </div>
            </CardHeader>

            <CardContent className="p-5 md:p-6 space-y-6">
              {/* ── STAGE 1: Examination Papers ── */}
              <div className="space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-bold text-neutral-800 flex items-center gap-2">
                      <Layers className="w-4 h-4 text-purple-600" />
                      Stage 1: Evaluation Papers & Exams ({settingsForm.evaluationPapers?.length || 4} Papers)
                    </h4>
                    <p className="text-[11px] text-neutral-400">
                      Define the papers administered across the academic year or semester.
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <Select
                      value={settingsForm.paperAggregationMethod || 'equal_average'}
                      onValueChange={v => setSettingsForm(f => ({ ...f, paperAggregationMethod: v as any }))}
                    >
                      <SelectTrigger className="h-8 text-xs rounded-xl border-neutral-200 bg-neutral-50 w-[190px]">
                        <SelectValue placeholder="Calculation Rule" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="equal_average">Equal Average (Mean)</SelectItem>
                        <SelectItem value="best_n">Best N of M Papers</SelectItem>
                        <SelectItem value="weighted_average">Weighted Average</SelectItem>
                        <SelectItem value="direct_sum">Direct Sum of Papers</SelectItem>
                      </SelectContent>
                    </Select>

                    {settingsForm.paperAggregationMethod === 'best_n' && (
                      <div className="flex items-center gap-1.5 text-xs text-neutral-600 bg-neutral-100 px-2 py-1 rounded-xl">
                        <span>Best:</span>
                        <Input
                          type="number"
                          min={1}
                          max={settingsForm.evaluationPapers?.length || 4}
                          value={settingsForm.bestPaperCount ?? 3}
                          onChange={e => setSettingsForm(f => ({ ...f, bestPaperCount: Number(e.target.value) }))}
                          className="h-6 w-12 text-center text-xs p-1 rounded-md"
                        />
                      </div>
                    )}

                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={(settingsForm.evaluationPapers?.length ?? 0) >= 6}
                      className="h-8 text-xs rounded-xl gap-1 text-purple-700 border-purple-200 hover:bg-purple-50"
                      onClick={() => {
                        const current = settingsForm.evaluationPapers ?? DEFAULT_EVALUATION_PAPERS;
                        if (current.length >= 6) return;
                        const nextNum = current.length + 1;
                        const newPaper = {
                          id: `paper_${nextNum}`,
                          name: `Paper ${nextNum} (Term ${nextNum})`,
                          shortCode: `P${nextNum}`,
                          maxMarks: 25,
                          weight: 1,
                          termLabel: `Term ${nextNum}`,
                          assignmentCount: 2,
                          assignmentMaxMarks: 10,
                        };
                        setSettingsForm(f => ({
                          ...f,
                          evaluationPapers: [...(f.evaluationPapers ?? DEFAULT_EVALUATION_PAPERS), newPaper],
                        }));
                      }}
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Paper
                    </Button>
                  </div>
                </div>

                {/* Dynamic Paper Cards Grid */}
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
                  {(settingsForm.evaluationPapers ?? DEFAULT_EVALUATION_PAPERS).map((paper, idx) => (
                    <div
                      key={paper.id || idx}
                      className="p-3.5 rounded-2xl border border-neutral-200/80 bg-neutral-50/50 hover:bg-white hover:border-purple-200 transition-all shadow-sm space-y-2.5 relative group"
                    >
                      <div className="flex items-center justify-between">
                        <Badge className="bg-purple-100 text-purple-800 text-[10px] font-black border-none px-2 py-0.5 font-mono">
                          {paper.shortCode || `P${idx + 1}`}
                        </Badge>
                        {(settingsForm.evaluationPapers?.length ?? 0) > 1 && (
                          <button
                            type="button"
                            title="Remove Paper"
                            className="w-6 h-6 rounded-lg text-neutral-400 hover:text-red-600 hover:bg-red-50 flex items-center justify-center transition-colors"
                            onClick={() => {
                              setSettingsForm(f => ({
                                ...f,
                                evaluationPapers: (f.evaluationPapers ?? DEFAULT_EVALUATION_PAPERS).filter((_, i) => i !== idx),
                              }));
                            }}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      <div className="space-y-1">
                        <label className="text-[10px] font-semibold text-neutral-500 uppercase tracking-wider font-mono">
                          Paper Name
                        </label>
                        <Input
                          value={paper.name}
                          placeholder={`Paper ${idx + 1}`}
                          onChange={e => {
                            const val = e.target.value;
                            setSettingsForm(f => ({
                              ...f,
                              evaluationPapers: (f.evaluationPapers ?? DEFAULT_EVALUATION_PAPERS).map((p, i) =>
                                i === idx ? { ...p, name: val } : p
                              ),
                            }));
                          }}
                          className="h-8 text-xs bg-white rounded-xl border-neutral-200"
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div className="space-y-1">
                          <label className="text-[10px] font-semibold text-neutral-500 uppercase tracking-wider font-mono">
                            Max Marks
                          </label>
                          <Input
                            type="number"
                            min={1}
                            max={100}
                            value={paper.maxMarks}
                            onChange={e => {
                              const val = Number(e.target.value);
                              setSettingsForm(f => ({
                                ...f,
                                evaluationPapers: (f.evaluationPapers ?? DEFAULT_EVALUATION_PAPERS).map((p, i) =>
                                  i === idx ? { ...p, maxMarks: val } : p
                                ),
                              }));
                            }}
                            className="h-8 text-xs bg-white rounded-xl border-neutral-200"
                          />
                        </div>

                        <div className="space-y-1">
                          <label className="text-[10px] font-semibold text-neutral-500 uppercase tracking-wider font-mono">
                            Short Code
                          </label>
                          <Input
                            value={paper.shortCode}
                            placeholder={`P${idx + 1}`}
                            onChange={e => {
                              const val = e.target.value;
                              setSettingsForm(f => ({
                                ...f,
                                evaluationPapers: (f.evaluationPapers ?? DEFAULT_EVALUATION_PAPERS).map((p, i) =>
                                  i === idx ? { ...p, shortCode: val } : p
                                ),
                              }));
                            }}
                            className="h-8 text-xs bg-white rounded-xl border-neutral-200 font-mono"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-1.5 pt-1 border-t border-neutral-200/60">
                        <div className="space-y-1">
                          <label className="text-[9px] font-medium text-neutral-400">
                            Assign Count
                          </label>
                          <Input
                            type="number"
                            min={0}
                            max={20}
                            value={paper.assignmentCount ?? 2}
                            onChange={e => {
                              const val = Number(e.target.value);
                              setSettingsForm(f => ({
                                ...f,
                                evaluationPapers: (f.evaluationPapers ?? DEFAULT_EVALUATION_PAPERS).map((p, i) =>
                                  i === idx ? { ...p, assignmentCount: val } : p
                                ),
                              }));
                            }}
                            className="h-7 text-xs bg-white rounded-lg border-neutral-200 text-center"
                          />
                        </div>

                        <div className="space-y-1">
                          <label className="text-[9px] font-medium text-neutral-400">
                            Assign Max
                          </label>
                          <Input
                            type="number"
                            min={1}
                            max={500}
                            value={paper.assignmentMaxMarks ?? settingsForm.maxAssignmentMarks ?? 10}
                            placeholder="e.g. 20, 40"
                            onChange={e => {
                              const val = Math.max(1, Number(e.target.value));
                              setSettingsForm(f => ({
                                ...f,
                                evaluationPapers: (f.evaluationPapers ?? DEFAULT_EVALUATION_PAPERS).map((p, i) =>
                                  i === idx ? { ...p, assignmentMaxMarks: val } : p
                                ),
                              }));
                            }}
                            className="h-7 text-xs bg-white rounded-lg border-neutral-200 text-center font-bold text-purple-700"
                          />
                        </div>

                        <div className="space-y-1">
                          <label className="text-[9px] font-medium text-neutral-400">
                            Term Label
                          </label>
                          <Input
                            value={paper.termLabel ?? `Term ${idx + 1}`}
                            onChange={e => {
                              const val = e.target.value;
                              setSettingsForm(f => ({
                                ...f,
                                evaluationPapers: (f.evaluationPapers ?? DEFAULT_EVALUATION_PAPERS).map((p, i) =>
                                  i === idx ? { ...p, termLabel: val } : p
                                ),
                              }));
                            }}
                            className="h-7 text-xs bg-white rounded-lg border-neutral-200"
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* ── STAGE 2: Assignment Policy & Weights ── */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-4 border-t border-neutral-100">
                <div className="space-y-3 bg-neutral-50/60 p-4 rounded-2xl border border-neutral-100">
                  <h4 className="text-sm font-bold text-neutral-800 flex items-center gap-2">
                    <BookOpen className="w-4 h-4 text-blue-600" />
                    Stage 2: Assignment Policy
                  </h4>
                  <div className="space-y-2">
                    <label
                      className={`flex items-start gap-3 p-2.5 rounded-xl border cursor-pointer transition-all ${
                        settingsForm.assignmentMode === 'per_paper'
                          ? 'bg-purple-50/50 border-purple-200 text-purple-900'
                          : 'bg-white border-neutral-200 text-neutral-700'
                      }`}
                      onClick={() => setSettingsForm(f => ({ ...f, assignmentMode: 'per_paper' }))}
                    >
                      <input
                        type="radio"
                        name="assignMode"
                        checked={settingsForm.assignmentMode === 'per_paper'}
                        onChange={() => setSettingsForm(f => ({ ...f, assignmentMode: 'per_paper' }))}
                        className="mt-0.5 accent-purple-600"
                      />
                      <div>
                        <p className="text-xs font-bold">Per-Paper Assignments (Recommended)</p>
                        <p className="text-[11px] text-neutral-500 mt-0.5">
                          Each paper has distinct assignments (e.g. P1 has 2, P2 has 3). Marks are computed per paper.
                        </p>
                      </div>
                    </label>

                    <label
                      className={`flex items-start gap-3 p-2.5 rounded-xl border cursor-pointer transition-all ${
                        settingsForm.assignmentMode === 'course_global'
                          ? 'bg-purple-50/50 border-purple-200 text-purple-900'
                          : 'bg-white border-neutral-200 text-neutral-700'
                      }`}
                      onClick={() => setSettingsForm(f => ({ ...f, assignmentMode: 'course_global' }))}
                    >
                      <input
                        type="radio"
                        name="assignMode"
                        checked={settingsForm.assignmentMode === 'course_global'}
                        onChange={() => setSettingsForm(f => ({ ...f, assignmentMode: 'course_global' }))}
                        className="mt-0.5 accent-purple-600"
                      />
                      <div>
                        <p className="text-xs font-bold">Course-Wide Unified Pool</p>
                        <p className="text-[11px] text-neutral-500 mt-0.5">
                          All course assignments are pooled and averaged uniformly regardless of paper.
                        </p>
                      </div>
                    </label>
                  </div>

                  {/* Dedicated Assignment Marks Ceiling with Preset Buttons */}
                  <div className="pt-2.5 border-t border-neutral-200/60 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="text-[10px] font-bold text-neutral-600 uppercase tracking-wider font-mono">
                        Assignment Marks Limit
                      </label>
                      <span className="text-xs font-black font-mono text-purple-700 bg-purple-100 px-2 py-0.5 rounded-full">
                        {settingsForm.maxAssignmentMarks} pts ceiling
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Input
                        type="number"
                        min={1}
                        max={500}
                        value={settingsForm.maxAssignmentMarks}
                        onChange={e => setSettingsForm(f => ({ ...f, maxAssignmentMarks: Math.max(1, Number(e.target.value)) }))}
                        className="h-8 text-xs bg-white rounded-xl border-neutral-200 font-bold w-24"
                      />
                      <div className="flex flex-wrap items-center gap-1">
                        {[10, 20, 30, 40, 50, 100].map(val => (
                          <Button
                            key={val}
                            type="button"
                            variant="outline"
                            size="sm"
                            className={`h-8 px-2.5 text-xs rounded-lg font-mono font-bold transition-all ${
                              settingsForm.maxAssignmentMarks === val
                                ? 'bg-purple-600 text-white border-purple-600 hover:bg-purple-700 hover:text-white'
                                : 'bg-white text-neutral-600 hover:bg-neutral-100'
                            }`}
                            onClick={() => setSettingsForm(f => ({ ...f, maxAssignmentMarks: val }))}
                          >
                            {val}
                          </Button>
                        ))}
                      </div>
                    </div>
                    <p className="text-[10px] text-neutral-400">
                      Set to 10, 20, 40, or type any custom value you want for assignment marks ceiling.
                    </p>
                  </div>
                </div>

                <div className="space-y-3 bg-neutral-50/60 p-4 rounded-2xl border border-neutral-100">
                  <h4 className="text-sm font-bold text-neutral-800 flex items-center gap-2">
                    <Sliders className="w-4 h-4 text-emerald-600" />
                    Stage 3: Component Multipliers & Limits
                  </h4>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-[10px] font-semibold text-neutral-500 uppercase tracking-wider font-mono">
                        Exam Multiplier (wp)
                      </label>
                      <Input
                        type="number"
                        min={0}
                        max={10}
                        step={0.5}
                        value={settingsForm.paperTotalWeight ?? 1}
                        onChange={e => setSettingsForm(f => ({ ...f, paperTotalWeight: Number(e.target.value) }))}
                        className="h-8 text-xs bg-white rounded-xl border-neutral-200"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="text-[10px] font-semibold text-neutral-500 uppercase tracking-wider font-mono">
                        Assign Multiplier (wg)
                      </label>
                      <Input
                        type="number"
                        min={0}
                        max={10}
                        step={0.5}
                        value={settingsForm.assignmentWeight ?? 1}
                        onChange={e => setSettingsForm(f => ({ ...f, assignmentWeight: Number(e.target.value) }))}
                        className="h-8 text-xs bg-white rounded-xl border-neutral-200"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="text-[10px] font-semibold text-neutral-500 uppercase tracking-wider font-mono">
                        Attendance Multiplier (wa)
                      </label>
                      <Input
                        type="number"
                        min={0}
                        max={10}
                        step={0.5}
                        value={settingsForm.attendanceWeight ?? 1}
                        onChange={e => setSettingsForm(f => ({ ...f, attendanceWeight: Number(e.target.value) }))}
                        className="h-8 text-xs bg-white rounded-xl border-neutral-200"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="text-[10px] font-semibold text-neutral-500 uppercase tracking-wider font-mono">
                        Max Total Internal
                      </label>
                      <Input
                        type="number"
                        min={10}
                        max={200}
                        value={settingsForm.maxTotalInternal ?? 40}
                        onChange={e => setSettingsForm(f => ({ ...f, maxTotalInternal: Number(e.target.value) }))}
                        className="h-8 text-xs bg-white rounded-xl border-neutral-200"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* ── STAGE 4: LIVE INTERACTIVE GRADE SIMULATOR ── */}
              {(() => {
                const activePapers = settingsForm.evaluationPapers && settingsForm.evaluationPapers.length > 0
                  ? settingsForm.evaluationPapers
                  : DEFAULT_EVALUATION_PAPERS;

                const simAggregate = computePaperAggregate(
                  simScores,
                  activePapers,
                  settingsForm.paperAggregationMethod || 'equal_average',
                  settingsForm.bestPaperCount ?? 3
                );

                const simAttMarks = Math.min(
                  settingsForm.maxAttendanceMarks,
                  attMarksFromPct(simAttRate, settingsForm.attendanceGradingLadder)
                );

                const simRawTotal = (simAggregate.score * (settingsForm.paperTotalWeight ?? 1))
                  + (simAssign * (settingsForm.assignmentWeight ?? 1))
                  + (simAttMarks * (settingsForm.attendanceWeight ?? 1));

                const simTotal = Math.min(
                  settingsForm.maxTotalInternal ?? 40,
                  Math.max(0, Math.round(simRawTotal * 10) / 10)
                );

                return (
                  <div className="pt-4 border-t border-neutral-100">
                    <div className="p-4 md:p-5 rounded-2xl bg-gradient-to-br from-neutral-900 to-neutral-800 text-white shadow-lg space-y-4">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-neutral-700/60 pb-3">
                        <div className="flex items-center gap-2">
                          <span className="w-6 h-6 rounded-lg bg-emerald-500/20 text-emerald-400 flex items-center justify-center text-xs">
                            <Sparkles className="w-3.5 h-3.5" />
                          </span>
                          <div>
                            <h5 className="text-xs font-bold uppercase tracking-wider text-emerald-400">
                              Live Interactive Grade Simulator
                            </h5>
                            <p className="text-[11px] text-neutral-400">
                              See how student marks flow through your rules in real-time. Try changing test values:
                            </p>
                          </div>
                        </div>
                        <Badge className="bg-emerald-500/20 text-emerald-300 border-none text-[10px] font-mono self-start sm:self-auto">
                          Formula Active
                        </Badge>
                      </div>

                      {/* Simulator Controls */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5">
                        {activePapers.map((paper, idx) => (
                          <div key={paper.id || idx} className="bg-neutral-800/80 p-2.5 rounded-xl border border-neutral-700/50 space-y-1">
                            <div className="flex justify-between text-[10px] text-neutral-400">
                              <span className="font-mono">{paper.shortCode}</span>
                              <span>/{paper.maxMarks}</span>
                            </div>
                            <Input
                              type="number"
                              min={0}
                              max={paper.maxMarks}
                              value={simScores[paper.id] ?? 20}
                              onChange={e => {
                                const val = Number(e.target.value);
                                setSimScores(prev => ({ ...prev, [paper.id]: val }));
                              }}
                              className="h-7 text-xs bg-neutral-900 text-white border-neutral-700 rounded-lg p-1 text-center font-bold"
                            />
                          </div>
                        ))}

                        <div className="bg-neutral-800/80 p-2.5 rounded-xl border border-neutral-700/50 space-y-1">
                          <div className="flex justify-between text-[10px] text-neutral-400">
                            <span>Assign</span>
                            <span>/{settingsForm.maxAssignmentMarks}</span>
                          </div>
                          <Input
                            type="number"
                            min={0}
                            max={settingsForm.maxAssignmentMarks}
                            value={simAssign}
                            onChange={e => setSimAssign(Number(e.target.value))}
                            className="h-7 text-xs bg-neutral-900 text-white border-neutral-700 rounded-lg p-1 text-center font-bold"
                          />
                        </div>

                        <div className="bg-neutral-800/80 p-2.5 rounded-xl border border-neutral-700/50 space-y-1">
                          <div className="flex justify-between text-[10px] text-neutral-400">
                            <span>Att. %</span>
                            <span>(Marks)</span>
                          </div>
                          <Input
                            type="number"
                            min={0}
                            max={100}
                            value={simAttRate}
                            onChange={e => setSimAttRate(Number(e.target.value))}
                            className="h-7 text-xs bg-neutral-900 text-white border-neutral-700 rounded-lg p-1 text-center font-bold"
                          />
                        </div>
                      </div>

                      {/* Visual Flowchart Calculation Result */}
                      <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 bg-black/40 rounded-xl border border-neutral-700/70 font-mono text-xs">
                        <div className="flex flex-wrap items-center gap-2 text-neutral-300">
                          <span className="bg-purple-500/20 text-purple-300 px-2 py-0.5 rounded-md border border-purple-500/30">
                            Exams: {simAggregate.score}/{simAggregate.max}
                          </span>
                          <span className="text-neutral-500">+</span>
                          <span className="bg-blue-500/20 text-blue-300 px-2 py-0.5 rounded-md border border-blue-500/30">
                            Assign: {simAssign}
                          </span>
                          <span className="text-neutral-500">+</span>
                          <span className="bg-amber-500/20 text-amber-300 px-2 py-0.5 rounded-md border border-amber-500/30">
                            Att: {simAttMarks}
                          </span>
                          <span className="text-neutral-500">=</span>
                        </div>

                        <div className="flex items-center gap-2">
                          <span className="text-[11px] text-neutral-400">TOTAL INTERNAL:</span>
                          <span className="text-base font-black text-emerald-400 bg-emerald-950/60 px-3 py-1 rounded-lg border border-emerald-500/30">
                            {simTotal} / {settingsForm.maxTotalInternal ?? 40}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })()}
            </CardContent>
          </Card>
          )}



          {/* Attendance Settings */}
          <Card className="border-none shadow-sm rounded-3xl bg-white">
            <CardHeader className="pb-2">
              <CardTitle className="text-base font-bold flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-amber-600" /> Attendance Thresholds
              </CardTitle>
              <CardDescription>Controls the "low attendance" warning colour and the formula that converts attendance % into marks.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="space-y-1.5">
                <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest font-mono">Minimum Attendance % (below = 0 marks &amp; warning)</label>
                <div className="flex items-center gap-3">
                  <Input
                    type="number" min={0} max={100}
                    value={settingsForm.minAttendancePercent}
                    onChange={e => setSettingsForm(f => ({ ...f, minAttendancePercent: Number(e.target.value) }))}
                    className="rounded-xl border-neutral-200 w-32"
                  />
                  <span className="text-sm text-neutral-500">%</span>
                </div>
                <p className="text-[10px] text-neutral-400">Students below this % are shown in red and earn 0 attendance marks</p>
              </div>

              {/* Grading Ladder */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest font-mono">Attendance → Marks Ladder</label>
                  <button
                    onClick={() => setSettingsForm(f => ({
                      ...f,
                      attendanceGradingLadder: [
                        ...f.attendanceGradingLadder,
                        { minPct: 0, marks: 0 },
                      ],
                    }))}
                    className="flex items-center gap-1 text-[10px] font-bold text-primary hover:text-primary/80 transition-colors"
                  >
                    <Plus className="w-3 h-3" /> Add Row
                  </button>
                </div>
                <div className="p-3 bg-neutral-50 rounded-2xl border border-neutral-100 space-y-2">
                  <div className="grid grid-cols-[1fr_1fr_auto] gap-2 px-1">
                    <span className="text-[9px] font-black text-neutral-400 uppercase tracking-widest font-mono">Min Attendance %</span>
                    <span className="text-[9px] font-black text-neutral-400 uppercase tracking-widest font-mono">Marks Awarded</span>
                    <span />
                  </div>
                  {settingsForm.attendanceGradingLadder.map((entry, idx) => (
                    <div key={idx} className="grid grid-cols-[1fr_1fr_auto] gap-2 items-center">
                      <div className="flex items-center gap-1">
                        <Input
                          type="number" min={0} max={100}
                          value={entry.minPct}
                          onChange={e => setSettingsForm(f => ({
                            ...f,
                            attendanceGradingLadder: f.attendanceGradingLadder.map((r, i) =>
                              i === idx ? { ...r, minPct: Number(e.target.value) } : r
                            ),
                          }))}
                          className="rounded-xl border-neutral-200 h-9 text-sm"
                        />
                        <span className="text-xs text-neutral-400">%</span>
                      </div>
                      <Input
                        type="number" min={0} max={100}
                        value={entry.marks}
                        onChange={e => setSettingsForm(f => ({
                          ...f,
                          attendanceGradingLadder: f.attendanceGradingLadder.map((r, i) =>
                            i === idx ? { ...r, marks: Number(e.target.value) } : r
                          ),
                        }))}
                        className="rounded-xl border-neutral-200 h-9 text-sm"
                      />
                      <button
                        onClick={() => setSettingsForm(f => ({
                          ...f,
                          attendanceGradingLadder: f.attendanceGradingLadder.filter((_, i) => i !== idx),
                        }))}
                        className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-red-50 text-neutral-300 hover:text-red-400 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                  {settingsForm.attendanceGradingLadder.length === 0 && (
                    <p className="text-xs text-neutral-400 text-center py-3 italic">No rows. Students below the minimum threshold earn 0 marks.</p>
                  )}
                </div>
                <p className="text-[10px] text-neutral-400">Rows are evaluated top-to-bottom; the first matching row wins. Keep sorted descending by %.</p>
              </div>
            </CardContent>
          </Card>

          {/* Preview */}
          <Card className="border-none shadow-sm rounded-3xl bg-gradient-to-br from-emerald-50 to-teal-50 border border-emerald-100">
            <CardHeader className="pb-2">
              <CardTitle className="text-base font-bold flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" /> Live Preview
              </CardTitle>
              <CardDescription>This is how your settings will appear once saved.</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {[
                  { label: 'Institute Name', value: settingsForm.instituteName || '—' },
                  { label: 'Subtitle', value: settingsForm.instituteSubtitle || '—' },
                  { label: 'Exam Name', value: settingsForm.examName || '—' },
                  { label: 'Max per Exam', value: `${settingsForm.maxMarksPerExam} marks` },
                  { label: 'Total Internal', value: `${settingsForm.maxTotalInternal} marks` },
                  { label: 'Min Attendance', value: `${settingsForm.minAttendancePercent}%` },
                  { label: 'Att Marks Max', value: `${settingsForm.maxAttendanceMarks} marks` },
                  { label: 'Assign. Max', value: `${settingsForm.maxAssignmentMarks} marks` },
                  { label: 'Ladder Rows', value: `${settingsForm.attendanceGradingLadder.length} entries` },
                ].map(item => (
                  <div key={item.label} className="p-3 bg-white/70 rounded-xl border border-emerald-100">
                    <p className="text-[9px] font-black text-emerald-600 uppercase tracking-widest font-mono">{item.label}</p>
                    <p className="text-sm font-bold text-neutral-900 mt-0.5">{item.value}</p>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          {/* Save Button */}
          <div className="flex justify-end gap-3 pb-8">
            <Button
              variant="outline"
              onClick={() => setSettingsForm(liveConfig)}
              className="rounded-xl"
            >
              Reset to Current
            </Button>
            <Button
              onClick={async () => {
                setSettingsSaving(true);
                try {
                  // Sort ladder descending before saving
                  const sorted = [...settingsForm.attendanceGradingLadder].sort((a, b) => b.minPct - a.minPct);
                  await saveInstitutionConfig({ ...settingsForm, attendanceGradingLadder: sorted });
                  setSettingsSaved(true);
                  showTemporarySuccess('Institution settings saved! All users will see changes immediately.');
                  setTimeout(() => setSettingsSaved(false), 3000);
                } catch (e) {
                  console.error('Failed to save institution config:', e);
                } finally {
                  setSettingsSaving(false);
                }
              }}
              disabled={settingsSaving}
              className="rounded-xl gap-2 bg-emerald-600 hover:bg-emerald-700 text-white min-w-[160px]"
            >
              {settingsSaving ? <Loader2 className="w-4 h-4 animate-spin" /> :
               settingsSaved  ? <Check className="w-4 h-4" /> :
               <Check className="w-4 h-4" />}
              {settingsSaving ? 'Saving…' : settingsSaved ? 'Saved!' : 'Save Changes'}
            </Button>
          </div>
        </div>
      )}

      {/* ── QUESTION PAPERS TAB ─ Paper Types Manager ── */}
      {activeTab === 'questionPapers' && (
        <div className="max-w-2xl mx-auto space-y-6 pb-12">

          {/* Header */}
          <div className="flex items-center gap-3 mb-2">
            <div className="w-10 h-10 rounded-2xl bg-violet-100 flex items-center justify-center">
              <BookOpen className="w-5 h-5 text-violet-600" />
            </div>
            <div>
              <h3 className="text-lg font-black text-neutral-900">Paper Types Manager</h3>
              <p className="text-xs text-neutral-500">
                Control the exam categories shown in the Upload Paper modal and filter panel.
                Changes apply instantly for all users.
              </p>
            </div>
          </div>

          {/* Paper Types Card */}
          <Card className="border-none shadow-sm rounded-3xl">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="text-sm font-bold flex items-center gap-2">
                    <BookOpen className="w-4 h-4 text-violet-600" />
                    Exam / Paper Types
                  </CardTitle>
                  <CardDescription className="text-xs mt-0.5">
                    Each type has a <span className="font-bold text-neutral-700">Value</span> (stored in database, no spaces) and a <span className="font-bold text-neutral-700">Label</span> (shown to users).
                  </CardDescription>
                </div>
                <button
                  onClick={() =>
                    setSettingsForm(f => ({
                      ...f,
                      paperTypes: [...f.paperTypes, { value: '', label: '' }],
                    }))
                  }
                  className="flex items-center gap-1.5 text-xs font-bold text-violet-600 hover:text-violet-700 bg-violet-50 hover:bg-violet-100 px-3 py-2 rounded-xl transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" /> Add Type
                </button>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">

              {/* Column Headers */}
              {settingsForm.paperTypes.length > 0 && (
                <div className="grid grid-cols-[1fr_2fr_auto] gap-2 px-1">
                  <span className="text-[9px] font-black text-neutral-400 uppercase tracking-widest font-mono">Value (DB key)</span>
                  <span className="text-[9px] font-black text-neutral-400 uppercase tracking-widest font-mono">Label (shown to users)</span>
                  <span />
                </div>
              )}

              {/* Rows */}
              <AnimatePresence>
                {settingsForm.paperTypes.map((pt, idx) => (
                  <motion.div
                    key={idx}
                    initial={{ opacity: 0, y: -8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -8, height: 0 }}
                    transition={{ duration: 0.18 }}
                    className="grid grid-cols-[1fr_2fr_auto] gap-2 items-center"
                  >
                    {/* Value */}
                    <Input
                      value={pt.value}
                      placeholder="e.g. MST1"
                      onChange={e =>
                        setSettingsForm(f => ({
                          ...f,
                          paperTypes: f.paperTypes.map((p, i) =>
                            i === idx ? { ...p, value: e.target.value.replace(/\s+/g, '') } : p
                          ),
                        }))
                      }
                      className="rounded-xl border-neutral-200 h-9 text-sm font-mono"
                    />
                    {/* Label */}
                    <Input
                      value={pt.label}
                      placeholder="e.g. MST 1 (Mid Semester Test 1)"
                      onChange={e =>
                        setSettingsForm(f => ({
                          ...f,
                          paperTypes: f.paperTypes.map((p, i) =>
                            i === idx ? { ...p, label: e.target.value } : p
                          ),
                        }))
                      }
                      className="rounded-xl border-neutral-200 h-9 text-sm"
                    />
                    {/* Delete */}
                    <button
                      onClick={() =>
                        setSettingsForm(f => ({
                          ...f,
                          paperTypes: f.paperTypes.filter((_, i) => i !== idx),
                        }))
                      }
                      className="w-9 h-9 flex items-center justify-center rounded-xl hover:bg-red-50 text-neutral-300 hover:text-red-400 transition-colors border border-transparent hover:border-red-100"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </motion.div>
                ))}
              </AnimatePresence>

              {settingsForm.paperTypes.length === 0 && (
                <div className="flex flex-col items-center justify-center py-10 text-neutral-400 gap-2">
                  <BookOpen className="w-8 h-8 opacity-30" />
                  <p className="text-sm font-medium">No paper types defined.</p>
                  <p className="text-xs">Click <span className="font-bold text-violet-500">+ Add Type</span> to create one.</p>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Preview Card */}
          {settingsForm.paperTypes.length > 0 && (
            <Card className="border-none shadow-sm rounded-3xl bg-gradient-to-br from-violet-50 to-purple-50 border border-violet-100">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-bold flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-violet-600" /> Live Preview
                </CardTitle>
                <CardDescription className="text-xs">
                  This is how types will appear in the Paper Type dropdown.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="flex flex-wrap gap-2">
                  {settingsForm.paperTypes.map((pt, i) => (
                    <span
                      key={i}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold bg-white border border-violet-200 text-violet-700 shadow-sm"
                    >
                      <span className="w-2 h-2 rounded-full bg-violet-400 inline-block" />
                      {pt.label || pt.value || <span className="italic text-neutral-400">unnamed</span>}
                    </span>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}

          {/* Action Buttons */}
          <div className="flex justify-end gap-3">
            <Button
              variant="outline"
              onClick={() => setSettingsForm(liveConfig)}
              className="rounded-xl"
            >
              Reset to Current
            </Button>
            <Button
              onClick={async () => {
                // Validate: skip empty entries
                const cleaned = settingsForm.paperTypes.filter(pt => pt.value.trim() && pt.label.trim());
                setSettingsSaving(true);
                try {
                  await saveInstitutionConfig({ ...settingsForm, paperTypes: cleaned });
                  setSettingsSaved(true);
                  showTemporarySuccess('Paper types saved! All users will see the changes immediately.');
                  setTimeout(() => setSettingsSaved(false), 3000);
                } catch (e) {
                  console.error('Failed to save paper types:', e);
                } finally {
                  setSettingsSaving(false);
                }
              }}
              disabled={settingsSaving}
              className="rounded-xl gap-2 bg-violet-600 hover:bg-violet-700 text-white min-w-[160px]"
            >
              {settingsSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
              {settingsSaving ? 'Saving…' : settingsSaved ? 'Saved!' : 'Save Changes'}
            </Button>
          </div>

        </div>
      )}

      {/* ── CLASSES TAB ──────────────────────────────────────────────────────── */}
      {activeTab === 'classes' && (
        <div className="space-y-8">

          {/* ── Section 1: Batch Manager ─────────────────────────────────── */}
          <div>
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-xl font-black text-neutral-900 flex items-center gap-2">
                  <Users className="w-5 h-5 text-violet-600" /> Batch Manager
                </h3>
                <p className="text-sm text-neutral-500 mt-0.5">Create cohorts, add students, then assign teachers per subject.</p>
              </div>
              <Button
                id="btn-create-batch"
                onClick={() => setShowCreateBatch(v => !v)}
                className="rounded-xl bg-violet-600 hover:bg-violet-700 text-white gap-2"
              >
                <Plus className="w-4 h-4" /> New Batch
              </Button>
            </div>

            {/* Create Batch form */}
            <AnimatePresence>
              {showCreateBatch && (
                <motion.div
                  initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }}
                  className="bg-violet-50 border border-violet-200 rounded-2xl p-5 mb-5 space-y-3"
                >
                  <h4 className="font-black text-violet-800 text-sm uppercase tracking-widest">Create New Batch</h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-bold text-neutral-600 mb-1 block">Batch Name *</label>
                      <Input id="input-batch-name" value={newBatchName} onChange={e => setNewBatchName(e.target.value)} placeholder="e.g. BTech CSE 2027" className="rounded-xl" />
                    </div>
                    <div>
                      <label className="text-xs font-bold text-neutral-600 mb-1 block">Program *</label>
                      <select id="select-batch-program" value={newBatchProgId} onChange={e => setNewBatchProgId(e.target.value)} className="w-full h-10 border border-neutral-200 rounded-xl px-3 text-sm bg-white">
                        <option value="">Select Program…</option>
                        {programs.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                      </select>
                    </div>
                    <div>
                      <label className="text-xs font-bold text-neutral-600 mb-1 block">Starting Semester</label>
                      <select id="select-batch-sem" value={newBatchSem} onChange={e => setNewBatchSem(e.target.value)} className="w-full h-10 border border-neutral-200 rounded-xl px-3 text-sm bg-white">
                        {['1','2','3','4','5','6','7','8'].map(s => <option key={s} value={s}>Semester {s}</option>)}
                      </select>
                    </div>
                    <div>
                      <label className="text-xs font-bold text-neutral-600 mb-1 block">Academic Year</label>
                      <Input id="input-batch-year" value={newBatchYear} onChange={e => setNewBatchYear(e.target.value)} placeholder="2024-2025" className="rounded-xl" />
                    </div>
                    <div>
                      <label className="text-xs font-bold text-neutral-600 mb-1 block">Max Capacity (optional)</label>
                      <Input id="input-batch-capacity" type="number" value={newBatchCapacity} onChange={e => setNewBatchCapacity(e.target.value)} placeholder="e.g. 60" className="rounded-xl" />
                    </div>
                  </div>
                  <div className="flex gap-2 pt-1">
                    <Button id="btn-confirm-create-batch" onClick={handleCreateBatch} disabled={creatingBatch || !newBatchName.trim() || !newBatchProgId} className="rounded-xl bg-violet-600 hover:bg-violet-700 text-white gap-2">
                      {creatingBatch ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} Create Batch
                    </Button>
                    <Button id="btn-cancel-create-batch" variant="ghost" onClick={() => setShowCreateBatch(false)} className="rounded-xl">Cancel</Button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Batch list */}
            {batches.length === 0 ? (
              <div className="text-center py-12 text-neutral-400 bg-neutral-50 rounded-2xl border border-dashed border-neutral-200">
                <Users className="w-10 h-10 mx-auto mb-3 opacity-30" />
                <p className="font-bold">No batches yet</p>
                <p className="text-sm mt-1">Create your first batch to start assigning teachers and enrolling students.</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {batches.map(batch => (
                  <div
                    key={batch.id}
                    onClick={() => setSelectedBatchId(batch.id)}
                    className={`relative p-4 rounded-2xl border-2 cursor-pointer transition-all hover:shadow-md ${
                      selectedBatchId === batch.id
                        ? 'border-violet-500 bg-violet-50 shadow-md'
                        : 'border-neutral-200 bg-white hover:border-violet-300'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-black text-neutral-900 text-sm">{batch.batchName}</p>
                        <p className="text-xs text-neutral-500 mt-0.5">{batch.programName} · Sem {batch.semester}</p>
                        <p className="text-xs text-neutral-400">{batch.academicYear}</p>
                      </div>
                      <span className="bg-violet-100 text-violet-700 text-xs font-black px-2 py-1 rounded-full shrink-0">
                        {batch.studentIds.length} students
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2 mt-3">
                      <button
                        id={`btn-manage-students-${batch.id}`}
                        onClick={e => { e.stopPropagation(); handleLoadStudentsForBatch(batch); }}
                        className="text-xs font-bold px-3 py-1.5 rounded-lg bg-violet-600 text-white hover:bg-violet-700 flex items-center gap-1"
                      >
                        <UserPlus className="w-3 h-3" /> Students
                      </button>
                      <button
                        id={`btn-promote-batch-${batch.id}`}
                        onClick={e => { e.stopPropagation(); handlePromoteBatch(batch); }}
                        className="text-xs font-bold px-3 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-100 flex items-center gap-1 border border-emerald-200"
                        title="Promote batch to next semester"
                      >
                        <TrendingUp className="w-3 h-3" /> Promote
                      </button>
                      <button
                        id={`btn-delete-batch-${batch.id}`}
                        onClick={e => { e.stopPropagation(); if (window.confirm(`Delete batch "${batch.batchName}"?`)) deleteBatch(batch.id).then(() => showTemporarySuccess('Batch deleted.')); }}
                        className="text-xs font-bold px-3 py-1.5 rounded-lg bg-red-50 text-red-600 hover:bg-red-100 flex items-center gap-1"
                      >
                        <Trash2 className="w-3 h-3" /> Delete
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Student management panel */}
            <AnimatePresence>
              {selectedBatchForStudents && (
                <motion.div
                  initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 10 }}
                  className="mt-6 bg-white border border-neutral-200 rounded-2xl p-5 shadow-sm"
                >
                  <div className="flex items-center justify-between mb-4">
                    <h4 className="font-black text-neutral-900">
                      Manage Students — <span className="text-violet-600">{selectedBatchForStudents.batchName}</span>
                    </h4>
                    <button onClick={() => setSelectedBatchForStudents(null)} className="text-neutral-400 hover:text-neutral-700">
                      <XIcon className="w-5 h-5" />
                    </button>
                  </div>
                  <div className="relative mb-2">
                    <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
                    <Input
                      id="input-student-search"
                      value={batchStudentSearch}
                      onChange={e => setBatchStudentSearch(e.target.value)}
                      placeholder="Search by name, roll no or email…"
                      className="rounded-xl pl-9"
                    />
                  </div>
                  <p className="text-[11px] text-neutral-400 mb-3">
                    Students already assigned to other batches are hidden automatically.
                  </p>
                  {studentsLoading ? (
                    <div className="text-center py-8"><Loader2 className="w-6 h-6 animate-spin mx-auto text-violet-500" /></div>
                  ) : (
                    <div className="max-h-72 overflow-y-auto space-y-2 pr-1">
                      {allStudents
                        .filter(s => {
                          // Hide students who are already enrolled in another batch
                          const inThisBatch = selectedBatchForStudents.studentIds?.includes(s.uid);
                          const inOtherBatch = (s.batchId && s.batchId !== selectedBatchForStudents.id) ||
                            batches.some(b => b.id !== selectedBatchForStudents.id && b.studentIds?.includes(s.uid));
                          if (inOtherBatch && !inThisBatch) return false;

                          const q = batchStudentSearch.toLowerCase().trim();
                          return !q || s.name?.toLowerCase().includes(q) || s.studentId?.toLowerCase().includes(q) || s.email?.toLowerCase().includes(q);
                        })
                        .map(student => {
                          const inBatch = selectedBatchForStudents.studentIds?.includes(student.uid);
                          return (
                            <div key={student.uid} className="flex items-center justify-between p-3 bg-neutral-50 rounded-xl">
                              <div>
                                <p className="text-sm font-bold text-neutral-800">{student.name}</p>
                                <p className="text-xs text-neutral-500">{student.studentId || 'No Roll No'} · {student.email}</p>
                              </div>
                              <button
                                id={`btn-toggle-student-${student.uid}`}
                                onClick={() => inBatch ? handleRemoveStudentFromBatch(student.uid) : handleAddStudentToBatch(student.uid)}
                                className={`text-xs font-bold px-3 py-1.5 rounded-lg transition-colors ${
                                  inBatch
                                    ? 'bg-red-50 text-red-600 hover:bg-red-100'
                                    : 'bg-emerald-50 text-emerald-600 hover:bg-emerald-100'
                                }`}
                              >
                                {inBatch ? 'Remove' : 'Add'}
                              </button>
                            </div>
                          );
                        })
                      }
                    </div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* ── Section 2: Subject Assignments ──────────────────────────── */}
          {selectedBatchId && (
            <div>
              <h3 className="text-xl font-black text-neutral-900 flex items-center gap-2 mb-4">
                <BookOpen className="w-5 h-5 text-violet-600" /> Subject Assignments
                <span className="text-sm font-normal text-neutral-500 ml-2">
                  — {batches.find(b => b.id === selectedBatchId)?.batchName}
                </span>
              </h3>

              {(() => {
                const batch = batches.find(b => b.id === selectedBatchId);
                if (!batch) return null;
                const prog = programs.find(p => p.id === batch.programId);
                const subjects: string[] = prog?.subjects?.[batch.semester] || [];
                if (subjects.length === 0) return (
                  <div className="text-center py-8 text-neutral-400 bg-neutral-50 rounded-2xl border border-dashed border-neutral-200 text-sm">
                    No subjects configured for Semester {batch.semester} in this program. Add them in the Courses &amp; Subjects tab.
                  </div>
                );
                return (
                  <div className="space-y-3">
                    {subjects.map((subject) => {
                      const { cleanName, subjectCode } = parseSubjectNameAndCode(subject, prog?.name, batch.semester);

                      // Match existing assignment strictly by subject name to avoid false code collisions
                      const existingAssignment = assignments.find(a =>
                        a.subjectName.toLowerCase().trim() === cleanName.toLowerCase().trim()
                      );
                      const assignedTeacher = existingAssignment ? teachers.find(t => t.uid === existingAssignment.teacherId) : null;

                      return (
                        <div key={subject} className="flex items-center justify-between p-4 bg-white border border-neutral-200 rounded-2xl hover:border-violet-300 transition-colors">
                          <div>
                            <p className="font-bold text-neutral-900 text-sm">{cleanName}</p>
                            <p className="text-xs text-neutral-500 font-mono mt-0.5">{subjectCode}</p>
                          </div>
                          <div className="flex items-center gap-3">
                            {existingAssignment ? (
                              <>
                                <div className="text-right">
                                  <span className="text-xs font-black px-2 py-1 rounded-full bg-emerald-100 text-emerald-700">
                                    {existingAssignment.sessionType}
                                  </span>
                                  <p className="text-xs text-neutral-600 mt-1 font-medium">{existingAssignment.teacherName}</p>
                                </div>
                                <span className="text-[10px] bg-emerald-500 text-white px-2 py-1 rounded-full font-black">ASSIGNED</span>
                                <button
                                  id={`btn-unassign-${subjectCode}`}
                                  onClick={() => existingAssignment.courseId && unassignTeacher(existingAssignment.id, existingAssignment.courseId).then(() => showTemporarySuccess('Assignment removed.'))}
                                  className="text-xs text-red-400 hover:text-red-600 font-bold px-2 py-1 hover:bg-red-50 rounded-lg"
                                >
                                  Unassign
                                </button>
                              </>
                            ) : (
                              <button
                                id={`btn-assign-${subjectCode}`}
                                onClick={() => { setAssignModal({ subject: cleanName, subjectCode }); setAssignTeacherId(''); }}
                                className="text-sm font-black px-4 py-2 rounded-xl bg-violet-600 text-white hover:bg-violet-700 flex items-center gap-2"
                              >
                                <UserCheck className="w-4 h-4" /> Assign Teacher
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
            </div>
          )}

          {/* Assign Teacher Modal */}
          <AnimatePresence>
            {assignModal && (
              <motion.div
                initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4"
                onClick={e => { if (e.target === e.currentTarget) setAssignModal(null); }}
              >
                <motion.div
                  initial={{ scale: 0.95, y: 20 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.95, y: 20 }}
                  className="bg-white rounded-3xl shadow-2xl w-full max-w-md p-6 space-y-4"
                >
                  <div className="flex items-center justify-between">
                    <h3 className="font-black text-neutral-900 text-lg">Assign Teacher</h3>
                    <button onClick={() => setAssignModal(null)} className="text-neutral-400 hover:text-neutral-700"><XIcon className="w-5 h-5" /></button>
                  </div>
                  <div className="bg-violet-50 rounded-xl p-3">
                    <p className="text-sm font-black text-violet-800">{assignModal.subject}</p>
                    <p className="text-xs text-violet-600 font-mono">{assignModal.subjectCode}</p>
                  </div>
                  <div className="space-y-3">
                    <div>
                      <label className="text-xs font-bold text-neutral-600 mb-1 block">Select Teacher *</label>
                      <select id="select-assign-teacher" value={assignTeacherId} onChange={e => setAssignTeacherId(e.target.value)} className="w-full h-10 border border-neutral-200 rounded-xl px-3 text-sm bg-white">
                        <option value="">Choose teacher…</option>
                        {teachers.filter(t => t.teacherStatus === 'approved' || !t.teacherStatus).map(t => (
                          <option key={t.uid} value={t.uid}>{t.name}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="text-xs font-bold text-neutral-600 mb-1 block">Session Type</label>
                      <div className="flex gap-2">
                        {(['lecture', 'lab', 'tutorial'] as const).map(type => (
                          <button
                            key={type}
                            id={`btn-session-type-${type}`}
                            onClick={() => setAssignSessionType(type)}
                            className={`flex-1 py-2 text-xs font-bold rounded-xl capitalize transition-colors ${
                              assignSessionType === type
                                ? 'bg-violet-600 text-white'
                                : 'bg-neutral-100 text-neutral-600 hover:bg-violet-50'
                            }`}
                          >
                            {type}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div>
                      <label className="text-xs font-bold text-neutral-600 mb-1 block">
                        Pre-assign Resource <span className="font-normal text-neutral-400">(Mode A — auto-claims at session start)</span>
                      </label>
                      <select id="select-assign-resource" value={assignResourceId} onChange={e => setAssignResourceId(e.target.value)} className="w-full h-10 border border-neutral-200 rounded-xl px-3 text-sm bg-white">
                        <option value="">None (teacher picks manually)</option>
                        {resources.map(r => (
                          <option key={r.id} value={r.id}>{r.name} — {r.location}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="text-xs font-bold text-neutral-600 mb-1 block">Room / Label <span className="font-normal text-neutral-400">(optional)</span></label>
                      <Input id="input-assign-room" value={assignRoomLabel} onChange={e => setAssignRoomLabel(e.target.value)} placeholder="e.g. LT-2, Lab Block B" className="rounded-xl" />
                    </div>
                  </div>
                  <div className="flex gap-2 pt-2">
                    <Button
                      id="btn-confirm-assign"
                      onClick={handleAssignTeacher}
                      disabled={assigning || !assignTeacherId}
                      className="flex-1 rounded-xl bg-violet-600 hover:bg-violet-700 text-white gap-2"
                    >
                      {assigning ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserCheck className="w-4 h-4" />}
                      {assigning ? 'Assigning…' : 'Assign & Enroll Students'}
                    </Button>
                    <Button id="btn-cancel-assign" variant="ghost" onClick={() => setAssignModal(null)} className="rounded-xl">Cancel</Button>
                  </div>
                  <p className="text-xs text-neutral-400 text-center">
                    This will create the classroom and enroll all {batches.find(b => b.id === selectedBatchId)?.studentIds.length || 0} batch students automatically.
                  </p>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>

        </div>
      )}

      {activeTab === 'library' && (
        /* ── TAB: Library Officer Assignment ─────────────────────────── */
        <div className="max-w-3xl mx-auto space-y-6">
          <Card className="border-none shadow-sm rounded-3xl overflow-hidden bg-white">
            <CardHeader className="bg-emerald-50 pb-8 border-b border-emerald-100 flex flex-row items-center gap-4">
              <div className="p-3 bg-emerald-100 rounded-2xl">
                <BookMarked className="w-6 h-6 text-emerald-600" />
              </div>
              <div>
                <CardTitle className="text-2xl font-bold tracking-tight">Library Officer Assignment</CardTitle>
                <CardDescription className="mt-1">
                  Assign a teacher to manage the library catalog, issue books, and handle returns.
                </CardDescription>
              </div>
            </CardHeader>
            <CardContent className="p-8 space-y-6">
              <div className="p-4 bg-emerald-50/50 border border-emerald-100 rounded-2xl text-xs text-emerald-700 leading-relaxed">
                <strong>📚 Access Policy:</strong> Only the assigned Library Officer (and HOD/Admin) can access the Library management panel. All other teachers will not see the Library tab. Students always retain browse access.
              </div>

              <div className="space-y-4">
                <div className="space-y-2">
                  <label className="text-sm font-bold text-neutral-700 flex items-center gap-2 pl-1">
                    <BookMarked className="w-4 h-4 text-emerald-500" /> Library Officer
                  </label>
                  <Select value={libraryTeacherId} onValueChange={setLibraryTeacherId}>
                    <SelectTrigger className="bg-neutral-50/50 border-neutral-200 h-14 rounded-2xl focus:bg-white text-base">
                      <SelectValue placeholder="Choose a teacher to manage the library...">
                        {libraryTeacherId && libraryTeacherId !== 'none'
                          ? (teachers.find(t => t.uid === libraryTeacherId)?.name || 'Loading...')
                          : 'None (No dedicated officer — all teachers see library)'}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent className="bg-white rounded-2xl shadow-xl border-neutral-100">
                      <SelectItem value="none">
                        <span className="font-bold text-neutral-500">None (All teachers see library)</span>
                      </SelectItem>
                      {teachers.map(teacher => (
                        <SelectItem key={teacher.uid} value={teacher.uid}>
                          <span className="font-semibold text-neutral-800">{teacher.name}</span>
                          <span className="text-xs text-neutral-400 font-mono pl-2">({teacher.email})</span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="pt-4 flex justify-end">
                  <Button
                    size="lg"
                    className="h-14 px-8 rounded-2xl font-bold gap-2 text-base shadow-lg shadow-emerald-500/10 bg-emerald-600 hover:bg-emerald-700"
                    onClick={handleSaveLibraryDuty}
                    disabled={loading}
                  >
                    {loading ? <Loader2 className="w-5 h-5 animate-spin" /> : <Check className="w-5 h-5" />}
                    Save Assignment
                  </Button>
                </div>
              </div>

              {/* Status Section */}
              <div className="pt-6 border-t border-neutral-100">
                <h4 className="text-xs font-black text-neutral-400 uppercase tracking-widest font-mono pl-1 mb-3">Library Officer Status</h4>
                {libraryTeacherId && libraryTeacherId !== 'none' ? (() => {
                  const assignedTeacher = teachers.find(t => t.uid === libraryTeacherId);
                  return (
                    <div className="flex items-center gap-4 p-4 bg-emerald-50/50 border border-emerald-100 rounded-2xl">
                      <div className="w-10 h-10 rounded-full bg-emerald-100 flex items-center justify-center text-emerald-600 font-bold shrink-0">
                        {assignedTeacher?.name?.charAt(0) || 'T'}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="font-bold text-neutral-800 text-sm truncate">{assignedTeacher?.name || 'Loading teacher info...'}</p>
                        <p className="text-xs text-emerald-600 font-medium">Assigned as Library Officer — has full library management access.</p>
                      </div>
                      <Badge className="bg-emerald-600 text-white border-none rounded-lg py-1 px-2.5 shrink-0">Active Officer</Badge>
                    </div>
                  );
                })() : (
                  <div className="flex items-center gap-4 p-4 bg-neutral-50 border border-neutral-200/50 rounded-2xl">
                    <div className="w-10 h-10 rounded-full bg-neutral-200 flex items-center justify-center text-neutral-500 font-bold shrink-0">-</div>
                    <div className="flex-1">
                      <p className="font-bold text-neutral-800 text-sm">No Library Officer Assigned</p>
                      <p className="text-xs text-neutral-400 font-medium">All teachers can currently access the Library panel.</p>
                    </div>
                    <Badge variant="outline" className="text-neutral-500 border-neutral-200 rounded-lg py-1 px-2.5 shrink-0 font-bold uppercase tracking-wider text-[9px] font-mono">Open</Badge>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      )}

    </div>
  );
}

