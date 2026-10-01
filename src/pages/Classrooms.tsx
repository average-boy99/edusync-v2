import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { enforceRateLimit, RATE_LIMITS } from '../lib/rateLimiter';
import { lazy, Suspense } from 'react';
import { validateUpload } from '../lib/uploadValidator';
import { API } from '../lib/apiRoutes';
import { UserProfile, Course, AttendanceSession, AttendanceRecord, Assignment, Exam, Score, InternalGrade, AssignmentSubmission, AcademicProgram, RoomResource } from '../types';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { collection, query, where, onSnapshot, addDoc, doc, updateDoc, arrayUnion, arrayRemove, getDocs, limit, setDoc, Timestamp, orderBy, deleteDoc, documentId } from 'firebase/firestore';

import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter, DialogDescription } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { BookOpen, Plus, Users, GraduationCap, Search, Check, Copy, Link as LinkIcon, LogIn, X, X as XIcon, Calendar, FileText, MapPin, Loader2, AlertCircle, Table as TableIcon, ChevronLeft, Edit, LogOut, ChevronRight, CalendarCheck, TrendingUp, Camera, Upload, Download, Crown, Trophy, Medal, Bell, CheckCircle } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { cn } from '@/lib/utils';
import * as XLSX from 'xlsx';
import { useInstitutionConfig, attMarksFromPct, DEFAULT_EVALUATION_PAPERS } from '../lib/institutionConfig';
import { calculateStudentGrade, extractStudentPaperScores, computePaperAggregate } from '../lib/gradeCalculator';
import { getCourseStudents, prefetchCourseStudents, invalidateCourseStudentsCache } from '../lib/studentsCache';
import { getAcademicPrograms } from '../lib/programsCache';
import { claimResources, releaseResources } from '../lib/batchService';
// SpreadsheetModal is lazy-loaded — it's 105KB and only needed when faculty opens it
const SpreadsheetModal = lazy(() => import('../components/SpreadsheetModal'));

// Haversine formula to calculate distance between two points in meters
const calculateDistance = (lat1: number, lon1: number, lat2: number, lon2: number) => {
  const R = 6371e3; // Earth's radius in meters
  const phi1 = lat1 * Math.PI / 180;
  const phi2 = lat2 * Math.PI / 180;
  const deltaPhi = (lat2 - lat1) * Math.PI / 180;
  const deltaLambda = (lon2 - lon1) * Math.PI / 180;

  const a = Math.sin(deltaPhi / 2) * Math.sin(deltaPhi / 2) +
    Math.cos(phi1) * Math.cos(phi2) *
    Math.sin(deltaLambda / 2) * Math.sin(deltaLambda / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return R * c;
};

interface ClassroomsProps {
  profile: UserProfile | null;
}

/** Displays a student's name + roll no + copyable phone number in the report. */
function RollRow({ name, score, rollNo, phone }: { name: string; score: number; rollNo: string; phone?: string; key?: any }) {
  const [copied, setCopied] = useState(false);
  const displayPhone = phone || '—';
  const handleCopy = () => {
    if (!phone) return;
    navigator.clipboard.writeText(phone);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div className="flex items-center justify-between px-3 py-2.5 bg-white rounded-xl border border-neutral-100 shadow-sm gap-3">
      {/* Left: name + roll + score */}
      <div className="min-w-0">
        <span className="text-sm font-medium text-neutral-700 truncate block">{name}</span>
        <div className="flex items-center gap-2 mt-0.5">
          <span className="text-[10px] text-neutral-400">Roll: <span className="font-mono font-semibold text-neutral-600">{rollNo}</span></span>
          <span className="text-[10px] text-neutral-300">·</span>
          <span className="text-[10px] text-neutral-400">Score: {score}</span>
        </div>
      </div>
      {/* Right: copyable phone number */}
      <button
        onClick={handleCopy}
        disabled={!phone}
        title={phone ? 'Click to copy phone number' : 'No phone number'}
        className={`shrink-0 flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border font-mono text-xs font-bold transition-all select-none
          ${copied
            ? 'bg-emerald-500 border-emerald-500 text-white'
            : phone
              ? 'bg-blue-50 border-blue-200 text-blue-700 hover:bg-blue-600 hover:text-white hover:border-blue-600 cursor-copy'
              : 'bg-neutral-50 border-neutral-200 text-neutral-400 cursor-default opacity-60'
          }`}
      >
        {copied ? (
          <><span>✓</span> Copied!</>
        ) : (
          <>{displayPhone}{phone && <span className="opacity-50 ml-0.5">⎘</span>}</>
        )}
      </button>
    </div>
  );
}

// ─── Leaderboard rank colours ───────────────────────────────────────────────
// Rank 1 = Gold / 2 = Silver / 3 = Brown (distinct from gold)
const RANK_STYLES: Record<number, {
  ring: string;
  bg: string;
  icon: React.ReactNode;
  label: string;
  iconBg: string;
}> = {
  1: {
    ring:   'ring-2 ring-amber-400',
    bg:     'bg-gradient-to-r from-amber-50 to-yellow-50',
    icon:   <Crown   className="w-3.5 h-3.5 text-amber-500" />,
    label:  'Legend',
    iconBg: 'bg-amber-100',
  },
  2: {
    ring:   'ring-2 ring-slate-400',
    bg:     'bg-gradient-to-r from-slate-50 to-neutral-50',
    icon:   <Trophy  className="w-3.5 h-3.5 text-slate-500" />,
    label:  'Expert',
    iconBg: 'bg-slate-100',
  },
  3: {
    ring:   'ring-2 ring-[#8B5E3C]',
    bg:     'bg-gradient-to-r from-[#fdf5ee] to-[#f5e6d5]',
    icon:   <Medal   className="w-3.5 h-3.5 text-[#8B5E3C]" />,
    label:  'Contributor',
    iconBg: 'bg-[#f0d8c0]',
  },
};

export default function Classrooms({ profile }: ClassroomsProps) {
  const config = useInstitutionConfig();
  const [courses, setCourses] = useState<Course[]>([]);
  const [allStudents, setAllStudents] = useState<UserProfile[]>([]);
  const [courseStudents, setCourseStudents] = useState<UserProfile[]>([]);
  // Per-course student count map (for the classroom cards - avoids loading all students)
  const [courseStudentCounts, setCourseStudentCounts] = useState<Record<string,number>>({});
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [isJoinModalOpen, setIsJoinModalOpen] = useState(false);
  const [isEnrollModalOpen, setIsEnrollModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [isStudentListModalOpen, setIsStudentListModalOpen] = useState(false);
  const [isAttendanceModalOpen, setIsAttendanceModalOpen] = useState(false);
  const [isAssignmentModalOpen, setIsAssignmentModalOpen] = useState(false);
  const [isReportModalOpen, setIsReportModalOpen] = useState(false);
  const [isSpreadsheetModalOpen, setIsSpreadsheetModalOpen] = useState(false);
  const [selectedCourse, setSelectedCourse] = useState<Course | null>(null);
  const [activeSession, setActiveSession] = useState<AttendanceSession | null>(null);
  const [sessionRecords, setSessionRecords] = useState<AttendanceRecord[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [isLocating, setIsLocating] = useState(false);
  const [locationError, setLocationError] = useState('');
  const [usePin, setUsePin] = useState(false);
  const [sessionPin, setSessionPin] = useState('');
  const [sessionRoom, setSessionRoom] = useState('');
  const [studentPinInput, setStudentPinInput] = useState('');

  const [assignmentForm, setAssignmentForm] = useState({ title: '', description: '', type: 'text' as 'text' | 'pdf', dueDate: '' });
  const [assignmentFile, setAssignmentFile] = useState<File | null>(null);
  const [isViewAssignmentOpen, setIsViewAssignmentOpen] = useState(false);
  const [isEditAssignmentOpen, setIsEditAssignmentOpen] = useState(false);
  const [editAssignmentForm, setEditAssignmentForm] = useState({ title: '', description: '', dueDate: '' });
  const [editAssignmentFile, setEditAssignmentFile] = useState<File | null>(null);

  const [submissions, setSubmissions] = useState<AssignmentSubmission[]>([]);
  const [isSubmitModalOpen, setIsSubmitModalOpen] = useState(false);
  const [isTeacherSubmissionsModalOpen, setIsTeacherSubmissionsModalOpen] = useState(false);
  const [selectedAssignment, setSelectedAssignment] = useState<Assignment | null>(null);
  const [gradingMarks, setGradingMarks] = useState<Record<string, string>>({});
  const [gradingFeedback, setGradingFeedback] = useState<Record<string, string>>({});
  const [isUploading, setIsUploading] = useState(false);
  const [submitSuccess, setSubmitSuccess] = useState(false);
  const [reportDataMap, setReportDataMap] = useState<Record<string, {
    totalStudents: number;
    avgAttendance: number;
    avgScore: number;
    attendanceByStudent: { name: string; rate: number; studentId: string }[];
    scoreByStudent: { name: string; score: number; studentId: string }[];
    internalGrades: InternalGrade[];
  }>>({});
  const reportData = selectedCourse ? reportDataMap[selectedCourse.id] || null : null;

  const [newCourse, setNewCourse] = useState({ name: '', code: '', description: '', semester: '1', subjectName: '', isSingleUseCode: false, maxStudents: 60, isEnrollmentOpen: true, requireRollNo: false });
  const [editCourse, setEditCourse] = useState({ name: '', code: '', description: '', semester: '1', maxStudents: 60, isEnrollmentOpen: true, requireRollNo: false });

  // ── Academic Programs for classroom creation dropdowns ──
  const [classroomPrograms, setClassroomPrograms] = useState<AcademicProgram[]>([]);
  useEffect(() => {
    getAcademicPrograms().then(setClassroomPrograms).catch(() => {});
  }, []);
  const classroomCourseNames = classroomPrograms.map(p => p.name);
  const getClassroomSubjects = (course: string, semester: string): string[] => {
    const prog = classroomPrograms.find(p => p.name === course);
    return prog?.subjects?.[String(semester)] ?? [];
  };
  const getClassroomSemCount = (course: string): number => {
    return classroomPrograms.find(p => p.name === course)?.semesters ?? 8;
  };
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [studentSearch, setStudentSearch] = useState('');
  const [joinError, setJoinError] = useState('');
  // Leaderboard rank map: uid → rank (1/2/3 for top 3)
  const [rankMap, setRankMap] = useState<Record<string, number>>({});

  // ── HOD Admin course notification ──────────────────────────────────────────
  const [showAdminCourseNotif, setShowAdminCourseNotif] = useState(false);
  useEffect(() => {
    if (profile?.hasNewAdminCourse) setShowAdminCourseNotif(true);
  }, [profile?.hasNewAdminCourse]);
  const dismissAdminCourseNotif = async () => {
    setShowAdminCourseNotif(false);
    if (profile?.uid) {
      try { await updateDoc(doc(db, 'users', profile.uid), { hasNewAdminCourse: false }); } catch {}
    }
  };

  // ── Resource state (for session start picker) ──────────────────────────────
  const [availableResources, setAvailableResources] = useState<RoomResource[]>([]);
  const [selectedResourceIds, setSelectedResourceIds] = useState<string[]>([]);
  const [sessionRoomLabel, setSessionRoomLabel] = useState('');
  useEffect(() => {
    const unsub = onSnapshot(collection(db, 'roomResources'), snap => {
      setAvailableResources(snap.docs.map(d => ({ id: d.id, ...d.data() } as RoomResource)));
    });
    return () => unsub();
  }, []);

  // When a course with a pre-assigned resource is selected, pre-fill (Mode A)
  useEffect(() => {
    if (!selectedCourse?.adminCreated) {
      setSelectedResourceIds([]);
      setSessionRoomLabel('');
      return;
    }
    // Fetch the courseAssignment to get pre-linked resource
    import('../lib/firebase').then(({ db }) => {
      import('firebase/firestore').then(({ collection, query, where, getDocs }) => {
        if (!selectedCourse.assignmentId) return;
        getDocs(query(collection(db, 'courseAssignments'), where('courseId', '==', selectedCourse.id))).then(snap => {
          if (!snap.empty) {
            const asgn = snap.docs[0].data();
            if (asgn.resourceId) setSelectedResourceIds([asgn.resourceId]);
            if (asgn.roomLabel) setSessionRoomLabel(asgn.roomLabel);
          }
        }).catch(() => {});
      });
    });
  }, [selectedCourse?.id]);

  const isTeacher = profile?.role === 'teacher' || profile?.role === 'admin';
  const isStudent = profile?.role === 'student';

  // ── Handle sidebar action params (?action=assignment|mst1|mst2&course=ID) ──
  const [searchParams, setSearchParams] = useSearchParams();
  useEffect(() => {
    const action   = searchParams.get('action');
    const courseId = searchParams.get('course');
    if (!action || !courseId || courses.length === 0) return;
    const target = courses.find(c => c.id === courseId);
    if (!target) return;
    setSelectedCourse(target);
    if (action === 'assignment') {
      setIsAssignmentModalOpen(true);
    } else if (action === 'mst1' || action === 'mst2') {
      setIsSpreadsheetModalOpen(true);
    }
    // Clear params so refresh doesn't re-open the modal
    setSearchParams({}, { replace: true });
  }, [searchParams, courses]);

  useEffect(() => {
    let q;
    if (profile?.role === 'admin') {
      q = query(collection(db, 'courses'));
    } else if (profile?.role === 'teacher') {
      q = query(collection(db, 'courses'), where('teacherId', '==', profile?.uid));
    } else {
      // For students, only show courses they are enrolled in
      if (profile?.courses && profile.courses.length > 0) {
        // Firestore requires documentId() sentinel to filter by document ID
        q = query(collection(db, 'courses'), where(documentId(), 'in', profile.courses.slice(0, 10)));
      } else {
        setCourses([]);
        return;
      }
    }

    const unsubscribe = onSnapshot(q, (snapshot) => {
      setCourses(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Course)));
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, 'courses');
    });

    // NOTE: allStudents is no longer loaded institution-wide via onSnapshot.
    // Students are fetched per-course on demand via studentsCache.ts (getCourseStudents).
    // This eliminates the largest unnecessary read in the app.

    // Build rank map from question papers
    const buildRankMap = async () => {
      // Limit reads: only fetch human-uploaded papers (not AI-generated),
      // capped at 200 docs — enough to accurately rank top-3 teachers.
      const pq = query(
        collection(db, 'questionPapers'),
        where('isAIGenerated', '==', false),
        limit(200)
      );
      const psnap = await getDocs(pq);
      const counts: Record<string, number> = {};
      psnap.docs.forEach(d => {
        const data = d.data();
        if (data.uploadedBy) {
          counts[data.uploadedBy] = (counts[data.uploadedBy] || 0) + 1;
        }
      });
      const sorted = Object.entries(counts)
        .sort(([, a], [, b]) => b - a)
        .slice(0, 3);
      const map: Record<string, number> = {};
      sorted.forEach(([uid], idx) => { map[uid] = idx + 1; });
      setRankMap(map);
    };
    buildRankMap();

    return () => {
      unsubscribe();
    };
  }, [profile]);

  // Listen for active attendance session when a course is selected
  useEffect(() => {
    if (!selectedCourse) {
      setActiveSession(null);
      return;
    }

    const q = query(
      collection(db, 'attendanceSessions'),
      where('courseId', '==', selectedCourse.id),
      where('isActive', '==', true),
      limit(1)
    );

    const unsubscribeSession = onSnapshot(q, (snapshot) => {
      if (!snapshot.empty) {
        const sessionData = snapshot.docs[0].data();
        const session = {
          id: snapshot.docs[0].id,
          ...sessionData,
          startTime: sessionData.startTime instanceof Timestamp ? sessionData.startTime.toDate().toISOString() : sessionData.startTime
        } as AttendanceSession;
        setActiveSession(session);
      } else {
        setActiveSession(null);
      }
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, 'attendanceSessions');
    });

    return () => unsubscribeSession();
  }, [selectedCourse]);

  // Listen for attendance records for the active session
  useEffect(() => {
    if (!selectedCourse || !activeSession || !profile) {
      setSessionRecords([]);
      return;
    }

    // Convert ISO string back to Timestamp for query if needed, 
    // but we can also use the raw data from activeSession if we store it.
    // However, since we listen to activeSession, we can just use its data.

    // Normalize startTime to ISO string
    const startTimeStr = activeSession.startTime instanceof Object && 'toDate' in (activeSession.startTime as any)
      ? (activeSession.startTime as any).toDate().toISOString()
      : String(activeSession.startTime);

    // IMPORTANT:
    // - Token/hardware attendance records may not include sessionId.
    // - Querying by multiple where() clauses can require composite indexes and silently fail in UI.
    // So we subscribe to course attendance and filter client-side using the session time window.
    const rq = query(
      collection(db, 'attendance'),
      where('courseId', '==', selectedCourse.id)
    );

    const unsubscribeRecords = onSnapshot(rq, (rSnap) => {
      const all = rSnap.docs.map(d => {
        const data = d.data();
        return {
          id: d.id,
          ...data,
          date: data.date instanceof Timestamp ? data.date.toDate().toISOString() : data.date
        } as AttendanceRecord;
      });
      const startMs = new Date(startTimeStr).getTime() - 2 * 60 * 1000; // tolerate small skew
      const endMs = Date.now() + 10 * 60 * 1000; // tolerate small skew/future timestamps
      const inWindow = all.filter(r => {
        const t = new Date(r.date).getTime();
        if (!Number.isFinite(t)) return false;
        return t >= startMs && t <= endMs;
      });
      setSessionRecords(isTeacher ? inWindow : inWindow.filter(r => r.studentId === profile.uid));
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, 'attendance');
    });

    return () => unsubscribeRecords();
  }, [selectedCourse, activeSession, profile, isTeacher]);

  // Listen for assignments when a course is selected
  useEffect(() => {
    if (!selectedCourse) {
      setAssignments([]);
      return;
    }

    // NOTE: No orderBy here — combining where+orderBy on different fields requires a
    // composite Firestore index which may not exist. Sort client-side instead.
    const q = query(
      collection(db, 'assignments'),
      where('courseId', '==', selectedCourse.id)
    );

    const unsubscribeAssignments = onSnapshot(q, (snapshot) => {
      const list = snapshot.docs.map(doc => {
        const data = doc.data();
        return {
          id: doc.id,
          ...data,
          createdAt: data.createdAt instanceof Timestamp ? data.createdAt.toDate().toISOString() : data.createdAt
        } as Assignment;
      });
      // Sort newest first on the client
      list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      setAssignments(list);
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, 'assignments');
    });

    const qSubs = query(
      collection(db, 'assignmentSubmissions'),
      where('courseId', '==', selectedCourse.id)
    );
    const unsubscribeSubmissions = onSnapshot(qSubs, (snapshot) => {
      setSubmissions(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as AssignmentSubmission)));
    });

    return () => {
      unsubscribeAssignments();
      unsubscribeSubmissions();
    };
  }, [selectedCourse]);

  const generateJoinCode = () => {
    return Math.random().toString(36).substring(2, 8).toUpperCase();
  };

  // Background preload trick for teacher performance
  useEffect(() => {
    if (!profile || profile.role !== 'teacher' || courses.length === 0) return;
    courses.forEach((course) => {
      if (!reportDataMap[course.id]) {
        generateClassReport(course, true, true);
      }
    });
  }, [courses, profile]);

  // Auto-load report data for students when they open a classroom
  // so their internal marks, attendance %, and performance stats are visible immediately.
  // Always force-regenerate (isBackgroundPreload=true bypasses cache) to ensure fresh grades.
  // Load students for the selected course into courseStudents state (feeds the Student Directory)
  useEffect(() => {
    if (!selectedCourse) { setCourseStudents([]); return; }
    getCourseStudents(selectedCourse.id).then(setCourseStudents).catch(() => setCourseStudents([]));
  }, [selectedCourse]);

  // Load student counts for ALL courses (feeds the card "X / Y" enrollment display)
  useEffect(() => {
    if (!courses.length) return;
    courses.forEach(course => {
      getCourseStudents(course.id)
        .then(students => setCourseStudentCounts(prev => ({ ...prev, [course.id]: students.length })))
        .catch(() => {});
    });
  }, [courses]);

  useEffect(() => {
    if (!profile || profile.role !== 'student' || !selectedCourse) return;
    // Prefetch students (no-op if already cached)
    prefetchCourseStudents(selectedCourse.id);
    generateClassReport(selectedCourse, true, true);
  }, [selectedCourse, profile]);

  const handleCreateCourse = async () => {
    if (!newCourse.name || !newCourse.code) return;
    try {
      const courseRef = doc(collection(db, 'courses'));
      await setDoc(courseRef, {
        ...newCourse,
        maxStudents: Number(newCourse.maxStudents) || 60,
        isEnrollmentOpen: newCourse.isEnrollmentOpen !== false,
        requireRollNo: newCourse.requireRollNo === true,
        teacherId: profile?.uid,
        id: courseRef.id,
        joinCode: generateJoinCode(),
        isCodeUsed: false,
        createdAt: new Date().toISOString()
      });
      setIsCreateModalOpen(false);
      setNewCourse({ name: '', code: '', description: '', semester: '1', subjectName: '', isSingleUseCode: false, maxStudents: 60, isEnrollmentOpen: true, requireRollNo: false });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'courses');
    }
  };

  const handleUpdateCourse = async () => {
    if (!selectedCourse || !editCourse.name || !editCourse.code) return;
    try {
      const courseRef = doc(db, 'courses', selectedCourse.id);
      const updateData = {
        name: editCourse.name,
        code: editCourse.code,
        description: editCourse.description,
        semester: editCourse.semester,
        maxStudents: Number(editCourse.maxStudents) || 60,
        isEnrollmentOpen: editCourse.isEnrollmentOpen !== false,
        requireRollNo: editCourse.requireRollNo === true
      };

      await updateDoc(courseRef, updateData);

      // Update local state for immediate feedback
      setSelectedCourse({
        ...selectedCourse,
        ...updateData
      });

      setIsEditModalOpen(false);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `courses/${selectedCourse.id}`);
    }
  };

  const handleDeleteCourse = async () => {
    if (!selectedCourse) return;
    try {
      await deleteDoc(doc(db, 'courses', selectedCourse.id));
      setIsDeleteModalOpen(false);
      setIsStudentListModalOpen(false);
      setSelectedCourse(null);
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `courses/${selectedCourse.id}`);
    }
  };

  const handleJoinCourse = async () => {
    if (!joinCodeInput || !profile) return;
    setJoinError('');
    try {
      const q = query(collection(db, 'courses'), where('joinCode', '==', joinCodeInput.toUpperCase()), limit(1));
      const snapshot = await getDocs(q);

      if (snapshot.empty) {
        setJoinError('Invalid Class Code. Please check and try again.');
        return;
      }

      const courseData = { id: snapshot.docs[0].id, ...snapshot.docs[0].data() } as Course;

      if (courseData.isSingleUseCode && courseData.isCodeUsed) {
        setJoinError('This join code has already been used and is no longer valid.');
        return;
      }

      // Check if enrollment is open (undefined = legacy class = open by default)
      if (courseData.isEnrollmentOpen === false) {
        setJoinError('Enrollment for this classroom is currently closed by the teacher.');
        return;
      }

      if (profile.courses?.includes(courseData.id)) {
        setJoinError('You are already enrolled in this classroom.');
        return;
      }

      // Check Roll No requirement
      if (courseData.requireRollNo && !profile.studentId) {
        setJoinError('This classroom requires a Roll Number. Please add your Roll No in Settings before joining.');
        return;
      }

      const enrolledCount = allStudents.filter(s => s.courses?.includes(courseData.id)).length;
      const limitCount = courseData.maxStudents ?? 60;
      if (limitCount > 0 && enrolledCount >= limitCount) {
        setJoinError(`Classroom capacity limit reached (${enrolledCount}/${limitCount} enrolled). Contact teacher to increase limit.`);
        return;
      }

      const studentRef = doc(db, 'users', profile.uid);
      await updateDoc(studentRef, {
        courses: arrayUnion(courseData.id)
      });

      if (courseData.isSingleUseCode) {
        const courseRef = doc(db, 'courses', courseData.id);
        await updateDoc(courseRef, { isCodeUsed: true });
      }

      setIsJoinModalOpen(false);
      setJoinCodeInput('');
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${profile.uid}`);
      setJoinError('An error occurred while joining the class.');
    }
  };

  const enrollStudent = async (studentUid: string) => {
    if (!selectedCourse) return;

    // Guard: enrollment must be open
    if (selectedCourse.isEnrollmentOpen === false) {
      alert('Enrollment for this classroom is currently closed. Toggle "Enrollment Open" in classroom settings to admit students.');
      return;
    }

    // Guard: roll no required
    const student = allStudents.find(s => s.uid === studentUid);
    if (selectedCourse.requireRollNo && student && !student.studentId) {
      alert(`Cannot enroll ${student.name}: this classroom requires a Roll Number, but this student has not set one yet.`);
      return;
    }

    // Guard: capacity limit
    const enrolledCount = allStudents.filter(s => s.courses?.includes(selectedCourse.id)).length;
    const limitCount = selectedCourse.maxStudents ?? 60;
    if (limitCount > 0 && enrolledCount >= limitCount) {
      alert(`Cannot enroll: Classroom capacity limit reached (${enrolledCount}/${limitCount} students).\n\nPlease increase the student limit in Edit/Settings to enroll more students.`);
      return;
    }

    // Optimistic UI update so button instantly shows "Enrolled ✓"
    setAllStudents(prev => prev.map(s => {
      if (s.uid === studentUid) {
        const existing = s.courses || [];
        if (!existing.includes(selectedCourse.id)) {
          return { ...s, courses: [...existing, selectedCourse.id] };
        }
      }
      return s;
    }));

    try {
      const studentRef = doc(db, 'users', studentUid);
      await updateDoc(studentRef, {
        courses: arrayUnion(selectedCourse.id)
      });
    } catch (error) {
      // Rollback optimistic update on failure
      setAllStudents(prev => prev.map(s => {
        if (s.uid === studentUid) {
          return { ...s, courses: (s.courses || []).filter(c => c !== selectedCourse.id) };
        }
        return s;
      }));
      console.error('Error enrolling student:', error);
      alert('Failed to enroll student. Please try again.');
    }
  };

  const kickStudent = async (studentUid: string) => {
    if (!selectedCourse) return;
    const student = allStudents.find(s => s.uid === studentUid);
    if (!student) return;
    if (!window.confirm(`Remove ${student.name} from "${selectedCourse.name}"? They can rejoin with the class code.`)) return;

    // Optimistic update
    setAllStudents(prev => prev.map(s => {
      if (s.uid === studentUid) {
        return { ...s, courses: (s.courses || []).filter(c => c !== selectedCourse.id) };
      }
      return s;
    }));

    try {
      const studentRef = doc(db, 'users', studentUid);
      await updateDoc(studentRef, {
        courses: arrayRemove(selectedCourse.id)
      });
    } catch (error) {
      // Rollback on failure
      setAllStudents(prev => prev.map(s => {
        if (s.uid === studentUid) {
          return { ...s, courses: [...(s.courses || []), selectedCourse.id] };
        }
        return s;
      }));
      console.error('Error kicking student:', error);
      alert('Failed to remove student. Please try again.');
    }
  };

  const toggleEnrollment = async (course: Course) => {
    const newState = course.isEnrollmentOpen === false ? true : false;
    try {
      await updateDoc(doc(db, 'courses', course.id), { isEnrollmentOpen: newState });
    } catch (error) {
      console.error('Error toggling enrollment:', error);
    }
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    // You could add a toast here
  };

  const startAttendance = async () => {
    if (!selectedCourse || !profile) return;
    if (usePin && (!sessionPin || sessionPin.length !== 5)) {
      setLocationError('Please set a 5-digit PIN first.');
      return;
    }
    setIsLocating(true);
    setLocationError('');

    navigator.geolocation.getCurrentPosition(
      async (position) => {
        try {
          const sessionRef = doc(collection(db, 'attendanceSessions'));
          // Auto-generate a 5-digit numeric Room ID for the RFID device
          const autoRoomId = String(Math.floor(10000 + Math.random() * 90000));
          await setDoc(sessionRef, {
            id: sessionRef.id,
            courseId: selectedCourse.id,
            courseName: selectedCourse.name,   // ← stored so ESP8266 can show it on OLED directly
            teacherId: profile.uid,
            startTime: Timestamp.now(),
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
            radius: 50,
            isActive: true,
            usePin,
            pin: sessionPin,
            roomId: autoRoomId,
            // ── Resource fields (Mode A auto-claim + Mode B manual) ──────────────
            resourceIds: selectedResourceIds.length > 0 ? selectedResourceIds : null,
            roomLabel: sessionRoomLabel || null,
          });
          setSessionRoom(autoRoomId);
          // Claim selected resources so the Admin Resource Board shows them as In Use
          if (selectedResourceIds.length > 0) {
            await claimResources({
              resourceIds: selectedResourceIds,
              courseId: selectedCourse.id,
              teacherName: profile.name || profile.email || 'Teacher',
              courseName: selectedCourse.name,
            }).catch(err => console.warn('[claimResources]', err));
          }
          setIsLocating(false);
        } catch (error) {
          handleFirestoreError(error, OperationType.CREATE, 'attendanceSessions');
          setIsLocating(false);
        }
      },
      (error) => {
        setLocationError('Failed to get your location. Please enable GPS.');
        setIsLocating(false);
      },
      { enableHighAccuracy: true }
    );
  };


  const endAttendance = async () => {
    if (!activeSession) return;
    try {
      await updateDoc(doc(db, 'attendanceSessions', activeSession.id), {
        isActive: false,
        endTime: Timestamp.now()
      });
      // Release any resources claimed at session start
      if (activeSession.resourceIds && activeSession.resourceIds.length > 0) {
        await releaseResources(activeSession.resourceIds).catch(err => console.warn('[releaseResources]', err));
      }
      setIsAttendanceModalOpen(false);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `attendanceSessions/${activeSession.id}`);
    }
  };


  const markAttendance = async () => {
    if (!activeSession || !profile || !selectedCourse) return;

    if (activeSession.usePin && studentPinInput !== activeSession.pin) {
      setLocationError('Incorrect PIN. Please ask your teacher for the code.');
      return;
    }

    setIsLocating(true);
    setLocationError('');

    navigator.geolocation.getCurrentPosition(
      async (position) => {
        const distance = calculateDistance(
          position.coords.latitude,
          position.coords.longitude,
          activeSession.latitude,
          activeSession.longitude
        );

        if (distance > activeSession.radius) {
          setLocationError(`You are out of range (${Math.round(distance)}m away). You must be within ${activeSession.radius}m.`);
          setIsLocating(false);
          return;
        }

        try {
          // Deterministic per-session doc id avoids duplicates / glitches
          const recordId = `${selectedCourse.id}_${activeSession.id}_${profile.uid}`;
          const recordRef = doc(db, 'attendance', recordId);
          await setDoc(recordRef, {
            id: recordId,
            studentId: profile.uid,
            courseId: selectedCourse.id,
            date: Timestamp.now(),
            status: 'present',
            sessionId: activeSession.id,
            source: 'classroom_session'
          });
          setIsLocating(false);
        } catch (error) {
          handleFirestoreError(error, OperationType.CREATE, 'attendance');
          setIsLocating(false);
        }
      },
      (error) => {
        setLocationError('Failed to get your location. Please enable GPS.');
        setIsLocating(false);
      },
      { enableHighAccuracy: true }
    );
  };

  // Upload file to Cloudinary for assignment attachments (teacher uploads)
  const uploadAssignmentToCloudinary = async (file: File): Promise<{ url: string; name: string }> => {
    const cloudName = import.meta.env.VITE_CLOUDINARY_CLOUD_NAME;
    const uploadPreset = import.meta.env.VITE_CLOUDINARY_UPLOAD_PRESET;

    if (!cloudName || cloudName === 'your_cloud_name_here') {
      throw new Error('Cloudinary is not configured. Please set VITE_CLOUDINARY_CLOUD_NAME in .env.local');
    }

    enforceRateLimit(RATE_LIMITS.cloudinary);

    const folder = 'ikgptu attendance system/assignments';

    const formData = new FormData();
    formData.append('file', file);
    formData.append('upload_preset', uploadPreset);
    formData.append('folder', folder);

    const res = await fetch(
      API.external.cloudinaryUpload(cloudName),
      { method: 'POST', body: formData }
    );

    if (!res.ok) {
      const err = await res.json();
      throw new Error(err?.error?.message || 'Cloudinary upload failed');
    }

    const data = await res.json();
    return { url: data.secure_url, name: file.name };
  };

  const handlePostAssignment = async () => {
    if (!selectedCourse || !profile || !assignmentForm.title) return;
    setIsUploading(true);

    try {
      let fileUrl = '';
      let fileName = '';

      if (assignmentForm.type === 'pdf' && assignmentFile) {
        const result = await uploadAssignmentToCloudinary(assignmentFile);
        fileUrl = result.url;
        fileName = result.name;
      }

      const assignmentRef = doc(collection(db, 'assignments'));
      await setDoc(assignmentRef, {
        id: assignmentRef.id,
        courseId: selectedCourse.id,
        teacherId: profile.uid,
        title: assignmentForm.title,
        description: assignmentForm.description,
        type: assignmentForm.type,
        fileUrl,
        fileName,
        dueDate: assignmentForm.dueDate || null,
        createdAt: Timestamp.now()
      });

      setIsAssignmentModalOpen(false);
      setAssignmentForm({ title: '', description: '', type: 'text', dueDate: '' });
      setAssignmentFile(null);
    } catch (error) {
      console.error('Error posting assignment:', error);
    } finally {
      setIsUploading(false);
    }
  };

  const deleteAssignment = async (id: string) => {
    if (!window.confirm('Are you sure you want to delete this assignment?')) return;
    try {
      await deleteDoc(doc(db, 'assignments', id));
    } catch (error) {
      console.error('Error deleting assignment:', error);
    }
  };

  // Download helper — uses Cloudinary fl_attachment for Cloudinary URLs, fetch+blob for others
  const downloadFile = (url: string, filename: string) => {
    if (url.includes('cloudinary.com') && url.includes('/upload/')) {
      // Cloudinary native download via fl_attachment transformation
      const downloadUrl = url.replace('/upload/', '/upload/fl_attachment/');
      window.open(downloadUrl, '_blank');
    } else {
      // Firebase Storage or other URLs — fetch blob and trigger download
      fetch(url)
        .then(res => res.blob())
        .then(blob => {
          const blobUrl = window.URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = blobUrl;
          link.download = filename || 'assignment.pdf';
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
          window.URL.revokeObjectURL(blobUrl);
        })
        .catch(() => window.open(url, '_blank'));
    }
  };

  const handleEditAssignment = async () => {
    if (!selectedAssignment || !editAssignmentForm.title) return;
    setIsUploading(true);
    try {
      let updatePayload: any = {
        title: editAssignmentForm.title,
        description: editAssignmentForm.description,
        dueDate: editAssignmentForm.dueDate || null,
      };

      // If a new PDF file was selected, upload to Cloudinary and replace the URL
      if (editAssignmentFile) {
        const result = await uploadAssignmentToCloudinary(editAssignmentFile);
        updatePayload.fileUrl = result.url;
        updatePayload.fileName = result.name;
        updatePayload.type = 'pdf';
      }

      await updateDoc(doc(db, 'assignments', selectedAssignment.id), updatePayload);
      setIsEditAssignmentOpen(false);
      setEditAssignmentFile(null);
    } catch (error) {
      console.error('Error editing assignment:', error);
    } finally {
      setIsUploading(false);
    }
  };

  const [submitError, setSubmitError] = useState('');
  const [submissionFile, setSubmissionFile] = useState<File | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);

  const uploadToCloudinary = async (file: File): Promise<{ url: string; name: string }> => {
    const cloudName = import.meta.env.VITE_CLOUDINARY_CLOUD_NAME;
    const uploadPreset = import.meta.env.VITE_CLOUDINARY_UPLOAD_PRESET;

    if (!cloudName || cloudName === 'your_cloud_name_here') {
      throw new Error('Cloudinary is not configured. Please set VITE_CLOUDINARY_CLOUD_NAME in .env.local');
    }

    // ── Rate limit: max 10 uploads per 60 s (prevents upload spam / billing abuse) ──
    enforceRateLimit(RATE_LIMITS.cloudinary);

    const folder = 'ikgptu attendance system/submissions';

    // Simulate progress since fetch doesn't report upload progress
    const progressInterval = setInterval(() => {
      setUploadProgress(p => Math.min(p + 8, 85));
    }, 300);

    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('upload_preset', uploadPreset);
      formData.append('folder', folder);

      const res = await fetch(
        API.external.cloudinaryUpload(cloudName),
        { method: 'POST', body: formData }
      );
      clearInterval(progressInterval);
      setUploadProgress(100);

      if (!res.ok) {
        const err = await res.json();
        throw new Error(err?.error?.message || 'Cloudinary upload failed');
      }

      const data = await res.json();
      return { url: data.secure_url, name: file.name };
    } catch (e) {
      clearInterval(progressInterval);
      setUploadProgress(0);
      throw e;
    }
  };

  const handleSubmitAssignment = async () => {
    if (!selectedCourse || !selectedAssignment || !profile || !submissionFile) return;

    // ── Centralised file validation (MIME + magic bytes + size + filename) ──
    const validation = await validateUpload(submissionFile, 'assignment-submission');
    if (!validation.valid) {
      setSubmitError(validation.error);
      return;
    }

    setIsUploading(true);
    setSubmitError('');
    setUploadProgress(0);
    try {
      const { url, name } = await uploadToCloudinary(submissionFile);

      const subRef = doc(collection(db, 'assignmentSubmissions'));
      await setDoc(subRef, {
        id: subRef.id,
        assignmentId: selectedAssignment.id,
        courseId: selectedCourse.id,
        studentId: profile.uid,
        fileUrl: url,
        fileName: name,
        status: 'submitted',
        submittedAt: new Date().toISOString()
      });

      setIsSubmitModalOpen(false);
      setSubmissionFile(null);
      setUploadProgress(0);
      setSelectedAssignment(null);
      setSubmitError('');
      // Show success toast
      setSubmitSuccess(true);
      setTimeout(() => setSubmitSuccess(false), 4000);
    } catch (error: any) {
      console.error('Error submitting:', error);
      setSubmitError(error?.message || 'Upload failed. Please try again.');
    } finally {
      setIsUploading(false);
    }
  };

  const gradeSubmission = async (submissionId: string) => {
    try {
      // SECURITY: Clamp marks to [0, 100] — Math.max(0, …) already prevents negatives;
      // Math.min(100, …) prevents storing absurdly large values.
      const raw = parseFloat(gradingMarks[submissionId]);
      if (isNaN(raw)) return;
      const maxAllowed = Math.max(100, config.maxAssignmentMarks || 10);
      const marks = Math.min(maxAllowed, Math.max(0, raw));

      const payload: any = {
        status: 'graded',
        marks: marks
      };

      if (gradingFeedback[submissionId] !== undefined) {
        // Trim feedback to 2000 chars max
        payload.feedback = gradingFeedback[submissionId].slice(0, 2000);
      }

      await updateDoc(doc(db, 'assignmentSubmissions', submissionId), payload);
    } catch (error) {
      console.error('Error grading:', error);
    }
  };

  const generateClassReport = async (courseOverride?: Course, skipModalOpen: boolean = false, isBackgroundPreload: boolean = false) => {
    // If courseOverride is an event (from onClick={generateClassReport}), ignore it
    const course = (courseOverride && 'id' in courseOverride) ? courseOverride : selectedCourse;
    if (!course) return;

    // Only open the report modal if it's a teacher/admin and not a preload task
    if (isTeacher && !skipModalOpen && !isBackgroundPreload) {
      setIsReportModalOpen(true);
    }
    
    // If we already preloaded this report, skip the DB calls if just opening report
    if (reportDataMap[course.id] && !isBackgroundPreload) {
       return;
    }

    try {
      // ── Fetch enrolled students from cache (instant on 2nd call) ──────────
      const enrolledStudents = isStudent && profile
        ? [profile]
        : await getCourseStudents(course.id);

      // ── Build all Firestore queries ───────────────────────────────────────
      const attQ = isStudent && profile
        ? query(collection(db, 'attendance'), where('courseId', '==', course.id), where('studentId', '==', profile.uid))
        : query(collection(db, 'attendance'), where('courseId', '==', course.id));

      const sessQ = query(collection(db, 'attendanceSessions'), where('courseId', '==', course.id));
      const examQ = query(collection(db, 'exams'), where('courseId', '==', course.id));
      const gradeQ = isStudent && profile
        ? query(collection(db, 'internalGrades'), where('courseId', '==', course.id), where('studentId', '==', profile.uid))
        : query(collection(db, 'internalGrades'), where('courseId', '==', course.id));
      const subQ = isStudent && profile
        ? query(collection(db, 'assignmentSubmissions'), where('courseId', '==', course.id), where('studentId', '==', profile.uid))
        : query(collection(db, 'assignmentSubmissions'), where('courseId', '==', course.id));

      // ── Fire ALL queries in parallel — 5 round trips become 1 ─────────────
      const [attSnap, sessSnap, examSnap, gradeSnap, subSnap] = await Promise.all([
        getDocs(attQ),
        getDocs(sessQ),
        getDocs(examQ),
        getDocs(gradeQ),
        getDocs(subQ),
      ]);

      // ── Process attendance ────────────────────────────────────────────────
      const allAtt = attSnap.docs.map(d => {
        const data = d.data();
        const dateStr = data.date && typeof data.date === 'object' && 'toDate' in data.date
          ? data.date.toDate().toISOString()
          : data.date || new Date().toISOString();
        return { ...data, date: dateStr } as AttendanceRecord;
      });

      // ── Process sessions ──────────────────────────────────────────────────
      const allSessions = sessSnap.docs.map(d => {
        const data: any = d.data();
        const startIso = data.startTime instanceof Timestamp ? data.startTime.toDate().toISOString() : String(data.startTime);
        const endIso = data.endTime instanceof Timestamp ? data.endTime.toDate().toISOString() : (data.endTime ? String(data.endTime) : undefined);
        return { id: d.id, startTime: startIso, endTime: endIso };
      });
      const lectureSessions = allSessions
        .sort((a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime())
        .slice(-100);

      // ── Process exams + scores ────────────────────────────────────────────
      const exams = examSnap.docs.map(d => ({ id: d.id, ...d.data() } as Exam));
      const examIds = exams.map(e => e.id);

      let allScores: Score[] = [];
      if (examIds.length > 0) {
        const chunks: string[][] = [];
        for (let i = 0; i < examIds.length; i += 10) chunks.push(examIds.slice(i, i + 10));
        const scoreSnaps = await Promise.all(
          chunks.map(chunk => getDocs(
            isStudent && profile
              ? query(collection(db, 'scores'), where('examId', 'in', chunk), where('studentId', '==', profile.uid))
              : query(collection(db, 'scores'), where('examId', 'in', chunk))
          ))
        );
        allScores = scoreSnaps.flatMap(snap => snap.docs.map(d => d.data() as Score));
      }

      // ── Unified ATT% — grid-columns as denominator ───────────────────────
      // Uses gridColumns (built below) as the denominator so that columns with
      // zero records (teacher opened class but didn't mark anyone) still count.
      // This matches exactly what Attendance.tsx getAttPct() does.
      // NOTE: gridColumns is built right after this block; we build it first
      //       so it's available here.

      // Helper: normalise any date value to yyyy-MM-dd string
      const toDateStr = (dateVal: any): string => {
        try {
          if (!dateVal) return '';
          const d = typeof dateVal === 'string' ? new Date(dateVal) : dateVal;
          return d.toISOString().split('T')[0];
        } catch { return ''; }
      };

      // Count max periodIdx+1 per date across ALL records
      const datePeriodCounts: Record<string, number> = {};
      for (const r of allAtt) {
        const ds = toDateStr(r.date);
        if (!ds) continue;
        const pi = typeof (r as any).sessionIdx === 'number' ? (r as any).sessionIdx : 0;
        datePeriodCounts[ds] = Math.max(datePeriodCounts[ds] || 0, pi + 1);
      }

      // Flat sorted list of (dateStr, periodIdx) columns — oldest to newest
      const gridColumns: { dateStr: string; periodIdx: number }[] = [];
      Object.keys(datePeriodCounts).sort().forEach(ds => {
        for (let i = 0; i < datePeriodCounts[ds]; i++) {
          gridColumns.push({ dateStr: ds, periodIdx: i });
        }
      });

      const totalSlots = gridColumns.length || 1;

      const attendanceByStudent = enrolledStudents.map(student => {
        const presentKeys = new Set<string>(
          allAtt
            .filter(r => r.studentId === student.uid && r.status === 'present')
            .map(r => {
              const ds = toDateStr(r.date);
              const pi = typeof (r as any).sessionIdx === 'number' ? (r as any).sessionIdx : 0;
              return ds ? `${ds}__${pi}` : '';
            })
            .filter(Boolean)
        );
        const present = gridColumns.filter(col => presentKeys.has(`${col.dateStr}__${col.periodIdx}`)).length;
        return {
          name: student.name,
          studentId: student.uid,
          rate: Math.min(100, Math.round((present / totalSlots) * 100))
        };
      });



      // ── Grid display data (unified — same source as Attendance.tsx) ────────
      // gridColumns and datePeriodCounts are already built above for ATT% calculation.
      // Re-use them here for the cell presence map.

      // Cell presence map: `studentId__dateStr__periodIdx` → status
      const cellPresenceMap: Record<string, 'present' | 'absent'> = {};
      for (const r of allAtt) {
        const ds = toDateStr(r.date);
        if (!ds) continue;
        const pi = typeof (r as any).sessionIdx === 'number' ? (r as any).sessionIdx : 0;
        const key = `${r.studentId}__${ds}__${pi}`;
        if (r.status === 'present' || r.status === 'absent') {
          cellPresenceMap[key] = r.status;
        }
      }

      // Legacy session-based data — kept for backward compat with batchRecords path
      const sessionBounds = lectureSessions.map(s => {
        const startMs = new Date(s.startTime).getTime();
        let endMs: number;
        if (s.endTime) { endMs = new Date(s.endTime).getTime(); }
        else if ((s as any).isActive) { endMs = Date.now() + 10 * 60 * 1000; }
        else { endMs = startMs + 3 * 60 * 60 * 1000; }
        return { ...s, startMs, endMs };
      });
      const lecturePresence: Record<string, Record<string, true>> = {};
      for (const s of lectureSessions) lecturePresence[s.id] = {};
      for (const r of allAtt) {
        if (r.status !== 'present') continue;
        const sid = (r as any).sessionId;
        if (sid && lecturePresence[sid] !== undefined) {
          lecturePresence[sid][r.studentId] = true;
        } else {
          const t = new Date(r.date).getTime();
          for (const s of sessionBounds) {
            if (t >= s.startMs && t <= s.endMs) { lecturePresence[s.id][r.studentId] = true; break; }
          }
        }
      }
      const sessionDateSlugs = new Set(lectureSessions.map(s => s.startTime.split('T')[0]));
      const batchRecords = allAtt.filter(r => (r as any).source === 'event_batch' && r.status === 'present');
      const extraEventDays = new Set(
        batchRecords.map(r => r.date.split('T')[0]).filter(d => !sessionDateSlugs.has(d))
      );
      const batchDaysByStudent: Record<string, Set<string>> = {};
      for (const r of batchRecords) {
        if (!batchDaysByStudent[r.studentId]) batchDaysByStudent[r.studentId] = new Set();
        batchDaysByStudent[r.studentId].add(r.date.split('T')[0]);
      }

      const scoreByStudent = enrolledStudents.map(student => {
        const studentScores = allScores.filter(s => s.studentId === student.uid);
        const avg = studentScores.length > 0
          ? studentScores.reduce((acc, s) => acc + s.marksObtained, 0) / studentScores.length
          : 0;
        return {
          name: student.name,
          studentId: student.uid,
          score: Math.round(avg)
        };
      });

      // gradeSnap and subSnap were already fetched in the parallel Promise.all above
      const existingGrades = gradeSnap.docs.map(d => d.data() as InternalGrade);
      const allSubmissions = subSnap.docs.map(d => d.data() as AssignmentSubmission);

      // Ensure every student has a grade record in the report data
      const papers = config.evaluationPapers || [];
      const internalGrades = enrolledStudents.map(student => {
        const existing = existingGrades.find(g => g.studentId === student.uid);
        const attRate = attendanceByStudent.find(a => a.studentId === student.uid)?.rate || 0;
        const paperScores = extractStudentPaperScores(existing, papers);

        const calc = calculateStudentGrade({
          paperScores,
          attendanceRate: attRate,
          assignments,
          submissions: allSubmissions,
          studentId: student.uid,
          courseId: course.id,
          config,
        });

        if (existing) {
          return {
            ...existing,
            paperScores,
            attendanceMarks: calc.attendanceMarks,
            assignmentMarks: calc.assignmentMarks,
            totalInternal: calc.totalInternal,
            // Keep legacy fields in sync for backward compatibility
            msg1: paperScores['paper_1'] ?? paperScores['mst_1'] ?? existing.msg1 ?? 0,
            msg2: paperScores['paper_2'] ?? paperScores['mst_2'] ?? existing.msg2 ?? 0,
          };
        }

        return {
          id: `temp_${student.uid}`,
          studentId: student.uid,
          courseId: course.id,
          msg1: paperScores['paper_1'] ?? 0,
          msg2: paperScores['paper_2'] ?? 0,
          paperScores,
          attendanceMarks: calc.attendanceMarks,
          assignmentMarks: calc.assignmentMarks,
          otherInternal: 0,
          totalInternal: calc.totalInternal,
          updatedAt: new Date().toISOString(),
        };
      });

      const avgAttendance = attendanceByStudent.length > 0
        ? attendanceByStudent.reduce((acc, s) => acc + s.rate, 0) / attendanceByStudent.length
        : 0;

      const avgScore = scoreByStudent.length > 0
        ? scoreByStudent.reduce((acc, s) => acc + s.score, 0) / scoreByStudent.length
        : 0;

      // Sort extra event days chronologically for the grid columns
      const extraEventDaysSorted = [...extraEventDays].sort();

      const newReport = {
        totalStudents: enrolledStudents.length,
        avgAttendance: Math.round(avgAttendance),
        avgScore: Math.round(avgScore),
        attendanceByStudent,
        scoreByStudent,
        internalGrades,
        lectureSessions,
        lecturePresence,
        // Event-batch data for the register grid
        extraEventDays: extraEventDaysSorted,
        batchDaysByStudent,
        // Unified grid columns + presence map (synced with Attendance.tsx)
        gridColumns,
        cellPresenceMap,
      };

      setReportDataMap(prev => ({ ...prev, [course.id]: newReport }));
    } catch (error) {
      console.error('Error generating report:', error);
    }
  };

  const handleUpdateInternalGrade = async (studentId: string, field: keyof InternalGrade | string, value: number) => {
    if (!selectedCourse || !reportData) return;

    const currentGrade = reportData.internalGrades.find(g => g.studentId === studentId);
    if (!currentGrade) return;

    // SECURITY: Clamp all grade fields to their documented maximum values before
    // writing to Firestore. Prevents storing arbitrary numeric values (e.g. 9999).
    const clamp = (v: number, min: number, max: number) => Math.min(Math.max(Number.isFinite(v) ? v : 0, min), max);
    const papers = config.evaluationPapers || [];
    const paperScores = extractStudentPaperScores(currentGrade, papers);

    const updatedGrade: InternalGrade = { ...currentGrade };

    const matchingPaper = papers.find(p => p.id === field);
    if (matchingPaper) {
      const safeVal = clamp(value, 0, matchingPaper.maxMarks);
      paperScores[matchingPaper.id] = safeVal;
      updatedGrade.paperScores = { ...paperScores };
      if (matchingPaper.id === 'paper_1' || matchingPaper.id === 'mst_1') updatedGrade.msg1 = safeVal;
      if (matchingPaper.id === 'paper_2' || matchingPaper.id === 'mst_2') updatedGrade.msg2 = safeVal;
    } else if (field === 'msg1') {
      const safeVal = clamp(value, 0, config.maxMarksPerExam);
      updatedGrade.msg1 = safeVal;
      paperScores['paper_1'] = safeVal;
      updatedGrade.paperScores = { ...paperScores };
    } else if (field === 'msg2') {
      const safeVal = clamp(value, 0, config.maxMarksPerExam);
      updatedGrade.msg2 = safeVal;
      paperScores['paper_2'] = safeVal;
      updatedGrade.paperScores = { ...paperScores };
    } else if (field === 'attendanceMarks') {
      updatedGrade.attendanceMarks = clamp(value, 0, config.maxAttendanceMarks);
    } else if (field === 'assignmentMarks') {
      updatedGrade.assignmentMarks = clamp(value, 0, config.maxAssignmentMarks);
    }

    // Recalculate total internal using pure computePaperAggregate engine
    const paperAgg = computePaperAggregate(
      updatedGrade.paperScores || paperScores,
      papers,
      config.paperAggregationMethod || 'equal_average',
      config.bestPaperCount ?? 3
    );

    const attWeight = config.attendanceWeight ?? 1;
    const assignWeight = config.assignmentWeight ?? 1;
    const paperWeight = config.paperTotalWeight ?? 1;

    updatedGrade.totalInternal = clamp(
      Math.round(
        (paperAgg.score * paperWeight) +
        (Number(updatedGrade.assignmentMarks) * assignWeight) +
        (Number(updatedGrade.attendanceMarks) * attWeight)
      ),
      0,
      config.maxTotalInternal
    );
    updatedGrade.updatedAt = new Date().toISOString();

    try {
      const gradeId = updatedGrade.id.startsWith('temp_') ? doc(collection(db, 'internalGrades')).id : updatedGrade.id;
      updatedGrade.id = gradeId;

      await setDoc(doc(db, 'internalGrades', gradeId), updatedGrade);

      setReportDataMap(prev => {
        const existingData = prev[selectedCourse.id] || {};
        return {
          ...prev,
          [selectedCourse.id]: {
            ...existingData,
            internalGrades: (existingData.internalGrades || []).map((g: any) => g.studentId === studentId ? updatedGrade : g)
          }
        };
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `internalGrades/${studentId}`);
    }
  };

  const exportToExcel = () => {
    if (!reportData || !selectedCourse) return;
    const papers = config.evaluationPapers || [];

    const data = reportData.internalGrades.map(grade => {
      const student = allStudents.find(s => s.uid === grade.studentId);
      const att = reportData.attendanceByStudent.find(a => a.studentId === grade.studentId);
      const paperScores = extractStudentPaperScores(grade, papers);

      const row: Record<string, any> = {
        'Roll No': student?.studentId || 'N/A',
        'Student Name': student?.name || 'Unknown',
        'Attendance %': att?.rate || 0,
        [`Attendance Marks (${config.maxAttendanceMarks})`]: grade.attendanceMarks,
      };

      papers.forEach(p => {
        row[`${p.name} (${p.maxMarks})`] = paperScores[p.id] ?? 0;
      });

      row[`Assignments (${config.maxAssignmentMarks})`] = grade.assignmentMarks;
      row[`Total Internal (${config.maxTotalInternal})`] = grade.totalInternal;

      return row;
    });

    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Class Report");
    XLSX.writeFile(wb, `${selectedCourse.name}_Report_${new Date().toLocaleDateString()}.xlsx`);
  };

  const ordinal = (n: number) => {
    const s = ["th", "st", "nd", "rd"];
    const v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  };

  const markLecturePresent = async (studentId: string, sessionId: string, sessionStartIso: string) => {
    if (!selectedCourse || !reportData) return;
    const presence: any = (reportData as any).lecturePresence || {};
    if (presence?.[sessionId]?.[studentId]) return; // no-op (avoid waste writes)

    // Optimistic UI update (instant green + P)
    setReportDataMap(prev => {
      const existing = prev[selectedCourse.id];
      if (!existing) return prev;
      const nextPresence = { ...(existing as any).lecturePresence };
      nextPresence[sessionId] = { ...(nextPresence?.[sessionId] || {}), [studentId]: true };
      return {
        ...prev,
        [selectedCourse.id]: {
          ...existing,
          lecturePresence: nextPresence
        }
      };
    });

    try {
      const docId = `${selectedCourse.id}_${sessionId}_${studentId}`;
      await setDoc(doc(db, 'attendance', docId), {
        id: docId,
        studentId,
        courseId: selectedCourse.id,
        status: 'present',
        date: Timestamp.fromDate(new Date(sessionStartIso)),
        source: 'teacher_override',
        sessionId
      }, { merge: true });
    } catch (e) {
      console.error('Failed to mark lecture present', e);
    }
  };

  // Use live-fetched courseStudents (from getCourseStudents cache) rather than the removed allStudents array
  const enrolledStudents = courseStudents;

  return (
    <div className="min-h-screen bg-[#fbfbfb]">
      {/* ── Suspension Banner (shown to suspended faculty) ───────────────── */}
      {isTeacher && profile?.suspended && (
        <div className="sticky top-0 z-[100] flex items-center gap-3 px-5 py-3 bg-orange-500 text-white shadow-lg">
          <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" /></svg>
          <p className="text-sm font-bold flex-1">Your account has been temporarily suspended by HOD — <span className="font-normal">View-only mode. You cannot create, edit, or delete anything.</span></p>
        </div>
      )}
      {selectedCourse && isStudentListModalOpen ? (

        <div className="fixed inset-0 z-50 bg-[#fbfbfb] flex flex-col animate-in fade-in slide-in-from-bottom-4 duration-300">
          {/* Header */}
          <header className="bg-white border-b border-neutral-100 px-4 md:px-8 py-4 md:py-6 flex flex-col md:flex-row md:items-center justify-between gap-3 shadow-sm">
            <div className="flex items-center gap-3 md:gap-6 min-w-0">
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setIsStudentListModalOpen(false)}
                className="rounded-2xl hover:bg-neutral-50 shrink-0"
              >
                <ChevronLeft className="w-5 h-5 md:w-6 md:h-6" />
              </Button>
              <div className="min-w-0">
                <h2 className="text-lg md:text-2xl font-bold tracking-tight truncate">{selectedCourse.name}</h2>
                <p className="text-[10px] font-mono text-neutral-400 uppercase tracking-widest truncate">{selectedCourse.code} • Semester {selectedCourse.semester}</p>
              </div>
            </div>
            <div className="flex items-center gap-2 ml-10 md:ml-0 flex-wrap">
              {isTeacher && (
                <>
                  <Button
                    variant="outline"
                    size="sm"
                    className="rounded-xl border-neutral-200 font-bold text-[10px] uppercase tracking-widest h-8 md:h-10 px-3 md:px-4"
                    onClick={() => {
                      setIsEnrollModalOpen(true);
                    }}
                  >
                    <Users className="w-3.5 h-3.5 mr-1.5" /> Manage Students
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="rounded-xl border-neutral-200 font-bold text-[10px] uppercase tracking-widest h-8 md:h-10 px-3 md:px-4"
                    onClick={() => {
                      setEditCourse({
                        name: selectedCourse.name,
                        code: selectedCourse.code,
                        description: selectedCourse.description || '',
                        semester: selectedCourse.semester,
                        maxStudents: selectedCourse.maxStudents ?? 60,
                        isEnrollmentOpen: selectedCourse.isEnrollmentOpen !== false,
                        requireRollNo: selectedCourse.requireRollNo === true
                      });
                      setIsEditModalOpen(true);
                    }}
                  >
                    <Edit className="w-3.5 h-3.5 mr-1.5" /> Edit Class
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="rounded-xl border-destructive/20 text-destructive hover:bg-destructive/5 font-bold text-[10px] uppercase tracking-widest h-8 md:h-10 px-3 md:px-4"
                    onClick={() => setIsDeleteModalOpen(true)}
                  >
                    <X className="w-3.5 h-3.5 mr-1.5" /> Delete
                  </Button>
                </>
              )}
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setIsStudentListModalOpen(false)}
                className="rounded-2xl h-8 w-8 md:h-10 md:w-10"
              >
                <X className="w-5 h-5 md:w-6 md:h-6" />
              </Button>
            </div>
          </header>

          <div className="flex-1 overflow-hidden flex">
            {/* Main Content Scroll Area */}
            <div className="flex-1 overflow-y-auto p-4 md:p-10">
              <div className="max-w-[1400px] mx-auto space-y-8 md:space-y-12 pb-32">
                {/* Stats Row */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
                  <div className="bg-white p-8 rounded-[32px] shadow-sm border border-neutral-50">
                    <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-widest font-mono mb-2">Enrollment</p>
                    <h3 className="text-4xl font-bold tracking-tighter">{enrolledStudents.length}</h3>
                    <p className="text-xs text-neutral-500 mt-1 font-serif italic">Active students in this classroom</p>
                  </div>
                  <div className="bg-white p-8 rounded-[32px] shadow-sm border border-neutral-50">
                    <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-widest font-mono mb-2">Resources</p>
                    <h3 className="text-4xl font-bold tracking-tighter">{assignments.length}</h3>
                    <p className="text-xs text-neutral-500 mt-1 font-serif italic">Total materials posted</p>
                  </div>
                  <div className="bg-white p-8 rounded-[32px] shadow-sm border border-neutral-50">
                    <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-widest font-mono mb-2">Attendance</p>
                    <h3 className="text-4xl font-bold tracking-tighter">{reportData?.avgAttendance || 0}%</h3>
                    <p className="text-xs text-neutral-500 mt-1 font-serif italic">Class average engagement</p>
                  </div>
                </div>

                {isStudent && (
                  <section className="space-y-6">
                    <h3 className="text-xl font-bold tracking-tight">My Performance (Internal Marks)</h3>
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
                      {(() => {
                        const myGrade = reportData?.internalGrades.find(g => g.studentId === profile?.uid);
                        const paperScores = extractStudentPaperScores(myGrade, config.evaluationPapers);
                        const items = [
                          { label: 'Attendance', value: myGrade?.attendanceMarks ?? 0, max: config.maxAttendanceMarks },
                          ...(config.evaluationPapers ?? DEFAULT_EVALUATION_PAPERS).map(p => ({
                            label: p.shortCode || p.name,
                            value: paperScores[p.id] ?? 0,
                            max: p.maxMarks,
                          })),
                          { label: 'Assignments', value: myGrade?.assignmentMarks ?? 0, max: config.maxAssignmentMarks },
                          { label: 'Total Internal', value: myGrade?.totalInternal ?? 0, max: config.maxTotalInternal, highlight: true },
                        ];
                        return items.map((item, i) => (
                          <div key={i} className={cn(
                            "p-5 rounded-3xl shadow-sm border border-neutral-100 text-center transition-all",
                            item.highlight ? "bg-primary text-white col-span-2 sm:col-span-1" : "bg-white"
                          )}>
                            <p className={cn("text-[10px] uppercase font-bold mb-1 tracking-widest font-mono truncate", item.highlight ? "text-white/70" : "text-neutral-400")}>
                              {item.label}
                            </p>
                            <p className="text-2xl sm:text-3xl font-bold tracking-tighter">
                              {item.value}{item.max ? <span className={cn("text-xs ml-1 opacity-40")}>/{item.max}</span> : ''}
                            </p>
                          </div>
                        ));
                      })()}
                    </div>
                  </section>
                )}

                <div className="grid grid-cols-1 xl:grid-cols-2 gap-12">
                  {/* Student List Section */}
                  <section className="space-y-6">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xl font-bold tracking-tight">Student Directory</h3>
                      <div className="flex items-center gap-3">
                        <Badge variant="outline" className="rounded-full font-mono text-[10px] uppercase tracking-widest px-3">
                          {enrolledStudents.length} Total
                        </Badge>
                        {isTeacher && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-[10px] font-bold uppercase tracking-widest font-mono"
                            onClick={() => setIsEnrollModalOpen(true)}
                          >
                            <Plus className="w-3 h-3 mr-1" /> Enroll
                          </Button>
                        )}
                      </div>
                    </div>
                    <div className="bg-white rounded-[32px] shadow-sm border border-neutral-50 overflow-hidden">
                      <div className="divide-y divide-neutral-50">
                        {enrolledStudents.map((student) => {
                          const rank = rankMap[student.uid];
                          const rs   = rank ? RANK_STYLES[rank] : null;
                          return (
                            <div
                              key={student.uid}
                              className={cn(
                                'p-6 flex items-center justify-between transition-colors group',
                                rs ? rs.bg : 'hover:bg-neutral-50'
                              )}
                            >
                              <div className="flex items-center gap-4">
                                <div className={cn(
                                  'w-12 h-12 rounded-full border-2 border-white shadow-sm overflow-hidden bg-neutral-100 flex items-center justify-center text-neutral-600 font-bold shrink-0',
                                  rs ? rs.ring : ''
                                )}>
                                  {student.photoUrl ? (
                                    <img src={student.photoUrl} alt="" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                                  ) : (
                                    student.name.charAt(0)
                                  )}
                                </div>
                                <div>
                                  <div className="flex items-center gap-2">
                                    <p className="font-bold text-neutral-900">{student.name}</p>
                                    {rs && (
                                      <span className={cn('inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-bold', rs.iconBg)}>
                                        {rs.icon} {rs.label}
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-xs text-neutral-400 font-mono tracking-tighter">{student.studentId || 'NO-ID'} • {student.email}</p>
                                  {isTeacher && student.phone && (
                                    <p className="text-xs text-primary font-semibold mt-0.5">📞 {student.phone}</p>
                                  )}
                                </div>
                              </div>
                              <Button variant="ghost" size="icon" className="opacity-0 group-hover:opacity-100 transition-opacity rounded-xl">
                                <ChevronRight className="w-5 h-5" />
                              </Button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </section>

                  {/* Assignments Section */}
                  <section id="class-resources-section" className="space-y-6">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xl font-bold tracking-tight">Class Resources</h3>
                      <Button variant="ghost" size="sm" className="text-[10px] font-bold uppercase tracking-widest font-mono">View All</Button>
                    </div>
                    <div className="grid grid-cols-1 gap-4">
                      {assignments.map((assignment) => {
                        const assignmentSubs = submissions.filter(s => s.assignmentId === assignment.id);
                        const mySub = assignmentSubs.find(s => s.studentId === profile?.uid);

                        return (
                          <div key={assignment.id} className="bg-white p-4 md:p-6 rounded-3xl shadow-sm border border-neutral-50 flex flex-col md:flex-row md:items-center gap-3 md:gap-5 hover:border-primary/20 transition-all group">
                            <div className="flex items-center gap-3 md:block">
                              <div className="w-10 h-10 md:w-14 md:h-14 rounded-2xl bg-neutral-50 flex items-center justify-center text-neutral-400 group-hover:bg-primary/5 group-hover:text-primary transition-all shrink-0">
                                {assignment.type === 'pdf' ? <FileText className="w-5 h-5 md:w-7 md:h-7" /> : <BookOpen className="w-5 h-5 md:w-7 md:h-7" />}
                              </div>
                              <div className="min-w-0 md:hidden">
                                <p className="font-bold text-neutral-900 text-sm truncate">{assignment.title}</p>
                                <p className="text-xs text-neutral-500 font-serif italic truncate">{assignment.description}</p>
                              </div>
                            </div>
                            <div className="flex-1 min-w-0 hidden md:block">
                              <p className="font-bold text-neutral-900 mb-0.5">{assignment.title}</p>
                              <p className="text-xs text-neutral-500 font-serif italic truncate">{assignment.description}</p>
                            </div>
                            <div className="flex flex-col items-start md:items-end gap-2">
                              {/* Deadline badge */}
                              {(assignment as any).dueDate && (
                                <span className={cn(
                                  "text-[10px] font-bold px-2 py-0.5 rounded-full",
                                  new Date((assignment as any).dueDate) < new Date()
                                    ? "bg-red-100 text-red-700"
                                    : "bg-amber-100 text-amber-700"
                                )}>
                                  Due: {new Date((assignment as any).dueDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
                                </span>
                              )}
                              <div className="flex items-center gap-2 flex-wrap">
                                {/* View/Open button — shows detail dialog for text, opens PDF for pdf type */}
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="rounded-xl border-neutral-100 hover:bg-neutral-50 font-bold text-[10px] uppercase tracking-widest h-8 md:h-10 px-3 md:px-4"
                                  onClick={() => {
                                    setSelectedAssignment(assignment);
                                    if (assignment.type === 'pdf' && assignment.fileUrl) {
                                      window.open(assignment.fileUrl, '_blank');
                                    } else {
                                      setIsViewAssignmentOpen(true);
                                    }
                                  }}
                                >
                                  View
                                </Button>
                                {/* Download PDF button */}
                                {assignment.type === 'pdf' && assignment.fileUrl && (
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    className="rounded-xl border-neutral-100 hover:bg-emerald-50 hover:text-emerald-700 hover:border-emerald-200 font-bold text-[10px] uppercase tracking-widest h-8 md:h-10 px-3 md:px-4 gap-1.5"
                                    onClick={() => downloadFile(assignment.fileUrl, (assignment as any).fileName || `${assignment.title}.pdf`)}
                                  >
                                    <Download className="w-3.5 h-3.5" /> Download
                                  </Button>
                                )}
                                {isTeacher ? (
                                  <Button
                                    variant="default"
                                    size="sm"
                                    className="rounded-xl h-8 md:h-10 px-3 md:px-4 font-bold text-[10px] uppercase tracking-widest"
                                    onClick={() => {
                                      setSelectedAssignment(assignment);
                                      setIsTeacherSubmissionsModalOpen(true);
                                    }}
                                  >
                                    Grade ({assignmentSubs.length})
                                  </Button>
                                ) : (
                                  mySub ? (
                                    <div className="flex flex-col items-end gap-1">
                                      <Badge className="bg-emerald-50 text-emerald-700 border-none uppercase font-bold text-[10px] tracking-widest px-4 h-10 rounded-xl flex items-center justify-center">
                                        {mySub.status === 'graded' ? `Score: ${mySub.marks}` : 'Submitted'}
                                      </Badge>
                                      {mySub.feedback && (
                                        <p className="text-[10px] text-neutral-500 max-w-[200px] truncate" title={mySub.feedback}>
                                          <span className="font-bold">Note:</span> {mySub.feedback}
                                        </p>
                                      )}
                                    </div>
                                  ) : (
                                    <Button
                                      variant="default"
                                      size="sm"
                                      className="rounded-xl h-10 font-bold text-[10px] uppercase tracking-widest bg-emerald-600 hover:bg-emerald-700"
                                      onClick={() => {
                                        setSelectedAssignment(assignment);
                                        setIsSubmitModalOpen(true);
                                      }}
                                    >
                                      Submit
                                    </Button>
                                  )
                                )}
                                {isTeacher && (
                                  <>
                                    {/* Edit button */}
                                    <Button
                                      variant="ghost"
                                      size="icon"
                                      className="h-8 w-8 md:h-10 md:w-10 text-neutral-400 hover:text-primary hover:bg-primary/5 rounded-xl"
                                      onClick={() => {
                                        setSelectedAssignment(assignment);
                                        setEditAssignmentForm({
                                          title: assignment.title,
                                          description: assignment.description || '',
                                          dueDate: (assignment as any).dueDate || ''
                                        });
                                        setEditAssignmentFile(null);
                                        setIsEditAssignmentOpen(true);
                                      }}
                                    >
                                      <Edit className="w-4 h-4" />
                                    </Button>
                                    {/* Delete button */}
                                    <Button
                                      variant="ghost"
                                      size="icon"
                                      className="h-8 w-8 md:h-10 md:w-10 text-neutral-400 hover:text-destructive hover:bg-destructive/5 rounded-xl"
                                      onClick={() => deleteAssignment(assignment.id)}
                                    >
                                      <X className="w-4 h-4" />
                                    </Button>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>
                        )
                      })}
                      {assignments.length === 0 && (
                        <div className="py-20 text-center bg-white rounded-[32px] border border-dashed border-neutral-200">
                          <p className="text-neutral-400 font-medium">No resources posted yet</p>
                        </div>
                      )}
                    </div>
                  </section>
                </div>
              </div>
            </div>

            {/* Bottom Actions Bar (Floating) */}
            <div className="fixed bottom-6 md:bottom-10 left-1/2 -translate-x-1/2 bg-neutral-900/90 backdrop-blur-xl p-2 md:p-3 rounded-2xl md:rounded-[32px] shadow-2xl border border-white/10 max-w-[calc(100vw-1.5rem)] overflow-x-auto scrollbar-hide">
              <div className="flex items-center gap-2 w-max">
              {isTeacher ? (
                <>
                  <Button
                    className="rounded-xl md:rounded-2xl h-11 md:h-14 px-4 md:px-8 bg-white text-neutral-900 hover:bg-neutral-100 font-bold text-[10px] md:text-xs uppercase tracking-widest gap-2 md:gap-3 whitespace-nowrap"
                    onClick={() => setIsAttendanceModalOpen(true)}
                  >
                    <CalendarCheck className="w-5 h-5" />
                    Take Attendance
                  </Button>
                  <Button
                    variant="ghost"
                    className="rounded-xl md:rounded-2xl h-11 md:h-14 px-4 md:px-8 text-white hover:bg-white/10 font-bold text-[10px] md:text-xs uppercase tracking-widest gap-2 md:gap-3 whitespace-nowrap"
                    onClick={() => setIsAssignmentModalOpen(true)}
                  >
                    <Plus className="w-5 h-5" />
                    Post Assignment
                  </Button>
                  <Button
                    variant="ghost"
                    className="rounded-xl md:rounded-2xl h-11 md:h-14 px-4 md:px-8 text-white hover:bg-white/10 font-bold text-[10px] md:text-xs uppercase tracking-widest gap-2 md:gap-3 whitespace-nowrap"
                    onClick={() => generateClassReport()}
                  >
                    <TrendingUp className="w-5 h-5" />
                    Class Report
                  </Button>
                  <Button
                    variant="ghost"
                    className="rounded-xl md:rounded-2xl h-11 md:h-14 px-4 md:px-8 text-white hover:bg-white/10 font-bold text-[10px] md:text-xs uppercase tracking-widest gap-2 md:gap-3 whitespace-nowrap"
                    onClick={async () => {
                      if (!reportData) await generateClassReport(undefined, true);
                      setIsSpreadsheetModalOpen(true);
                    }}
                  >
                    <TableIcon className="w-5 h-5" />
                    Class Sheet
                  </Button>
                </>
              ) : (
                <>
                  {activeSession && (
                    <Button
                      className="rounded-2xl h-14 px-8 bg-emerald-600 text-white hover:bg-emerald-700 font-bold text-xs uppercase tracking-widest gap-3 border border-emerald-500 shadow-lg shadow-emerald-600/30 whitespace-nowrap"
                      onClick={() => setIsAttendanceModalOpen(true)}
                    >
                      <MapPin className="w-5 h-5 animate-bounce" />
                      Mark Attendance
                    </Button>
                  )}
                  {/* Assignments button — shows pending count */}
                  {(() => {
                    const pending = assignments.filter(a => !submissions.find(s => s.assignmentId === a.id && s.studentId === profile?.uid));
                    return (
                      <Button
                        className={cn(
                          "rounded-2xl h-14 px-8 font-bold text-xs uppercase tracking-widest gap-3 whitespace-nowrap",
                          pending.length > 0
                            ? "bg-orange-500 text-white hover:bg-orange-600 shadow-lg shadow-orange-500/30"
                            : "bg-white text-neutral-900 hover:bg-neutral-100"
                        )}
                        onClick={() => {
                          // Scroll to Class Resources section
                          document.getElementById('class-resources-section')?.scrollIntoView({ behavior: 'smooth' });
                        }}
                      >
                        <FileText className="w-5 h-5" />
                        Assignments
                        {pending.length > 0 && (
                          <span className="bg-white text-orange-600 rounded-full w-5 h-5 flex items-center justify-center text-[10px] font-black">
                            {pending.length}
                          </span>
                        )}
                      </Button>
                    );
                  })()}

                </>
              )}
              </div>
            </div>
          </div>

          {/* Modals */}

          {/* Assignment Modal */}
          <Dialog open={isAssignmentModalOpen} onOpenChange={setIsAssignmentModalOpen}>
            <DialogContent className="w-[calc(100vw-16px)] max-w-xl bg-white max-h-[90vh] overflow-y-auto">
              <DialogHeader>
                <DialogTitle>Post New Assignment</DialogTitle>
                <DialogDescription>
                  Create a text-based task or upload a PDF for your students.
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-5 py-4">
                <div className="space-y-2">
                  <label className="text-sm font-medium">Assignment Title</label>
                  <Input
                    placeholder="e.g. Mid-term Research Paper"
                    value={assignmentForm.title}
                    onChange={(e) => setAssignmentForm({ ...assignmentForm, title: e.target.value })}
                  />
                </div>

                <div className="space-y-2">
                  <label className="text-sm font-medium">Description / Question</label>
                  <textarea
                    className="w-full min-h-[120px] p-3 rounded-xl border border-neutral-200 focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none text-sm transition-all resize-none"
                    placeholder="Type your assignment details or questions here..."
                    value={assignmentForm.description}
                    onChange={(e) => setAssignmentForm({ ...assignmentForm, description: e.target.value })}
                  />
                </div>

                {/* Deadline */}
                <div className="space-y-2">
                  <label className="text-sm font-medium flex items-center gap-2">
                    <Calendar className="w-4 h-4 text-neutral-400" /> Submission Deadline
                    <span className="text-[10px] text-neutral-400 font-normal ml-auto">Optional</span>
                  </label>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <p className="text-[10px] text-neutral-400 uppercase font-mono tracking-widest">Date</p>
                      <Input
                        type="date"
                        value={assignmentForm.dueDate ? assignmentForm.dueDate.split('T')[0] : ''}
                        onChange={(e) => {
                          const time = assignmentForm.dueDate ? assignmentForm.dueDate.split('T')[1] || '23:59' : '23:59';
                          setAssignmentForm({ ...assignmentForm, dueDate: e.target.value ? `${e.target.value}T${time}` : '' });
                        }}
                        className="cursor-pointer h-10"
                      />
                    </div>
                    <div className="space-y-1">
                      <p className="text-[10px] text-neutral-400 uppercase font-mono tracking-widest">Time</p>
                      <Input
                        type="time"
                        value={assignmentForm.dueDate ? assignmentForm.dueDate.split('T')[1]?.slice(0,5) || '23:59' : '23:59'}
                        onChange={(e) => {
                          const date = assignmentForm.dueDate ? assignmentForm.dueDate.split('T')[0] : '';
                          if (date) setAssignmentForm({ ...assignmentForm, dueDate: `${date}T${e.target.value}` });
                        }}
                        disabled={!assignmentForm.dueDate}
                        className="h-10 disabled:opacity-40"
                      />
                    </div>
                  </div>
                  {assignmentForm.dueDate && (
                    <button
                      type="button"
                      className="text-[10px] text-destructive font-bold hover:underline"
                      onClick={() => setAssignmentForm({ ...assignmentForm, dueDate: '' })}
                    >
                      <X className="w-3 h-3 inline-block mr-1 align-middle" /> Clear deadline
                    </button>
                  )}
                </div>

                <div className="space-y-3">
                  <label className="text-sm font-medium">Attachment Type</label>
                  <div className="grid grid-cols-2 gap-3">
                    <Button
                      variant={assignmentForm.type === 'text' ? 'default' : 'outline'}
                      className="gap-2 rounded-xl py-6"
                      onClick={() => setAssignmentForm({ ...assignmentForm, type: 'text' })}
                    >
                      <FileText className="w-4 h-4" /> Text Only
                    </Button>
                    <Button
                      variant={assignmentForm.type === 'pdf' ? 'default' : 'outline'}
                      className="gap-2 rounded-xl py-6"
                      onClick={() => setAssignmentForm({ ...assignmentForm, type: 'pdf' })}
                    >
                      <FileText className="w-4 h-4" /> PDF Upload
                    </Button>
                  </div>
                </div>

                {assignmentForm.type === 'pdf' && (
                  <div className="space-y-2">
                    <label className="text-sm font-medium">Upload PDF File</label>
                    <div className="relative">
                      <Input
                        type="file"
                        accept=".pdf"
                        onChange={(e) => setAssignmentFile(e.target.files?.[0] || null)}
                        className="cursor-pointer"
                      />
                      {assignmentFile && (
                        <p className="text-xs text-emerald-600 mt-1 flex items-center gap-1">
                          <Check className="w-3 h-3" /> {assignmentFile.name} selected
                        </p>
                      )}
                    </div>
                  </div>
                )}
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setIsAssignmentModalOpen(false)}>Cancel</Button>
                <Button
                  onClick={handlePostAssignment}
                  disabled={isUploading || !assignmentForm.title}
                  className="gap-2"
                >
                  {isUploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                  Post Assignment
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          {/* Assignment Detail View — for text assignments */}
          <Dialog open={isViewAssignmentOpen} onOpenChange={setIsViewAssignmentOpen}>
            <DialogContent className="w-[calc(100vw-16px)] max-w-2xl bg-white max-h-[90vh] overflow-y-auto">
              <DialogHeader>
                <DialogTitle className="text-xl">{selectedAssignment?.title}</DialogTitle>
                <DialogDescription className="flex items-center gap-3 flex-wrap mt-1">
                  <span className="inline-flex items-center gap-1 text-xs font-mono uppercase bg-neutral-100 px-2 py-0.5 rounded-full">
                    {selectedAssignment?.type === 'pdf' ? 'PDF Assignment' : 'Text Assignment'}
                  </span>
                  {(selectedAssignment as any)?.dueDate && (
                    <span className={cn(
                      "inline-flex items-center gap-1 text-xs font-bold px-2 py-0.5 rounded-full",
                      new Date((selectedAssignment as any).dueDate) < new Date()
                        ? "bg-red-100 text-red-700"
                        : "bg-amber-100 text-amber-700"
                    )}>
                      <Calendar className="w-3 h-3" />
                      Due: {new Date((selectedAssignment as any).dueDate).toLocaleString('en-IN', {
                        day: 'numeric', month: 'short', year: 'numeric',
                        hour: '2-digit', minute: '2-digit'
                      })}
                    </span>
                  )}
                </DialogDescription>
              </DialogHeader>
              <div className="py-4">
                {selectedAssignment?.description ? (
                  <div className="bg-neutral-50 rounded-2xl p-6 border border-neutral-100">
                    <p className="text-sm text-neutral-700 leading-relaxed whitespace-pre-wrap">
                      {selectedAssignment.description}
                    </p>
                  </div>
                ) : (
                  <p className="text-sm text-neutral-400 italic text-center py-8">No description provided.</p>
                )}
                {selectedAssignment?.type === 'pdf' && selectedAssignment?.fileUrl && (
                  <div className="mt-4 flex gap-3">
                    <Button
                      className="flex-1 gap-2 rounded-xl"
                      variant="outline"
                      onClick={() => window.open(selectedAssignment.fileUrl, '_blank')}
                    >
                      <FileText className="w-4 h-4" /> Open PDF
                    </Button>
                    <Button
                      className="flex-1 gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white"
                      onClick={() => downloadFile(selectedAssignment.fileUrl, (selectedAssignment as any).fileName || `${selectedAssignment.title}.pdf`)}
                    >
                      <Download className="w-4 h-4" /> Download PDF
                    </Button>
                  </div>
                )}
              </div>
              {/* Student submission shortcut */}
              {isStudent && selectedAssignment && (() => {
                const mySub = submissions.find(s => s.assignmentId === selectedAssignment.id && s.studentId === profile?.uid);
                return (
                  <DialogFooter>
                    {mySub ? (
                      <div className="flex items-center gap-2 text-emerald-600 font-bold text-sm">
                        <Check className="w-4 h-4" />
                        {mySub.status === 'graded' ? `Graded: ${mySub.marks} marks` : 'Submitted successfully'}
                      </div>
                    ) : (
                      <Button
                        className="gap-2 bg-emerald-600 hover:bg-emerald-700"
                        onClick={() => {
                          setIsViewAssignmentOpen(false);
                          setIsSubmitModalOpen(true);
                        }}
                      >
                        <Upload className="w-4 h-4" /> Submit My Answer
                      </Button>
                    )}
                  </DialogFooter>
                );
              })()}
            </DialogContent>
          </Dialog>

          {/* Edit Assignment Dialog — Teacher Only */}
          <Dialog open={isEditAssignmentOpen} onOpenChange={setIsEditAssignmentOpen}>
            <DialogContent className="w-[calc(100vw-16px)] max-w-xl bg-white max-h-[90vh] overflow-y-auto">
              <DialogHeader>
                <DialogTitle>Edit Assignment</DialogTitle>
                <DialogDescription>Update the title, question, deadline, or attach a new PDF.</DialogDescription>
              </DialogHeader>
              <div className="space-y-5 py-4">
                {/* Title */}
                <div className="space-y-2">
                  <label className="text-sm font-medium">Assignment Title</label>
                  <Input
                    placeholder="e.g. Mid-term Research Paper"
                    value={editAssignmentForm.title}
                    onChange={(e) => setEditAssignmentForm({ ...editAssignmentForm, title: e.target.value })}
                  />
                </div>

                {/* Description */}
                <div className="space-y-2">
                  <label className="text-sm font-medium">Question / Description</label>
                  <textarea
                    className="w-full min-h-[140px] p-3 rounded-xl border border-neutral-200 focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none text-sm transition-all resize-none"
                    placeholder="Type your assignment details or questions here..."
                    value={editAssignmentForm.description}
                    onChange={(e) => setEditAssignmentForm({ ...editAssignmentForm, description: e.target.value })}
                  />
                </div>

                {/* Deadline */}
                <div className="space-y-2">
                  <label className="text-sm font-medium flex items-center gap-2">
                    <Calendar className="w-4 h-4 text-neutral-400" /> Submission Deadline
                    <span className="text-[10px] text-neutral-400 font-normal ml-auto">Optional</span>
                  </label>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <p className="text-[10px] text-neutral-400 uppercase font-mono tracking-widest">Date</p>
                      <Input
                        type="date"
                        value={editAssignmentForm.dueDate ? editAssignmentForm.dueDate.split('T')[0] : ''}
                        onChange={(e) => {
                          const time = editAssignmentForm.dueDate ? editAssignmentForm.dueDate.split('T')[1]?.slice(0,5) || '23:59' : '23:59';
                          setEditAssignmentForm({ ...editAssignmentForm, dueDate: e.target.value ? `${e.target.value}T${time}` : '' });
                        }}
                        className="cursor-pointer h-10"
                      />
                    </div>
                    <div className="space-y-1">
                      <p className="text-[10px] text-neutral-400 uppercase font-mono tracking-widest">Time</p>
                      <Input
                        type="time"
                        value={editAssignmentForm.dueDate ? editAssignmentForm.dueDate.split('T')[1]?.slice(0,5) || '23:59' : '23:59'}
                        onChange={(e) => {
                          const date = editAssignmentForm.dueDate ? editAssignmentForm.dueDate.split('T')[0] : '';
                          if (date) setEditAssignmentForm({ ...editAssignmentForm, dueDate: `${date}T${e.target.value}` });
                        }}
                        disabled={!editAssignmentForm.dueDate}
                        className="h-10 disabled:opacity-40"
                      />
                    </div>
                  </div>
                  {editAssignmentForm.dueDate && (
                    <button
                      type="button"
                      className="text-[10px] text-destructive font-bold hover:underline"
                      onClick={() => setEditAssignmentForm({ ...editAssignmentForm, dueDate: '' })}
                    >
                      <X className="w-3 h-3 inline-block mr-1 align-middle" /> Clear deadline
                    </button>
                  )}
                </div>

                {/* Replace PDF */}
                {selectedAssignment?.type === 'pdf' && (
                  <div className="space-y-2">
                    <label className="text-sm font-medium flex items-center gap-2">
                      <FileText className="w-4 h-4 text-neutral-400" /> Replace PDF Attachment
                    </label>
                    {selectedAssignment.fileUrl && !editAssignmentFile && (
                      <p className="text-xs text-neutral-500 bg-neutral-50 rounded-xl px-3 py-2 border border-neutral-100">
                        Current: <span className="font-mono">{(selectedAssignment as any).fileName || 'attachment.pdf'}</span>
                      </p>
                    )}
                    <Input
                      type="file"
                      accept=".pdf"
                      onChange={(e) => setEditAssignmentFile(e.target.files?.[0] || null)}
                      className="cursor-pointer"
                    />
                    {editAssignmentFile && (
                      <p className="text-xs text-emerald-600 flex items-center gap-1">
                        <Check className="w-3 h-3" /> {editAssignmentFile.name} — will replace existing PDF
                      </p>
                    )}
                  </div>
                )}
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setIsEditAssignmentOpen(false)}>Cancel</Button>
                <Button
                  onClick={handleEditAssignment}
                  disabled={isUploading || !editAssignmentForm.title}
                  className="gap-2"
                >
                  {isUploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                  Save Changes
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          {/* Class Report Modal */}
          <Dialog open={isReportModalOpen} onOpenChange={setIsReportModalOpen}>
            <DialogContent className="max-w-[100vw] sm:max-w-[95vw] w-full h-[100vh] sm:h-[95vh] bg-white overflow-hidden flex flex-col p-4 sm:p-8">
              <div className="flex-1 overflow-y-auto pr-2">
              <DialogHeader>
                <DialogTitle>Class Performance Report</DialogTitle>
                <DialogDescription>
                  Detailed analytics for {selectedCourse?.name}
                </DialogDescription>
              </DialogHeader>

              {!reportData ? (
                <div className="py-20 flex flex-col items-center justify-center gap-4">
                  <Loader2 className="w-8 h-8 animate-spin text-primary" />
                  <p className="text-sm text-neutral-500 font-medium">Generating detailed report...</p>
                </div>
              ) : (
                <div className="space-y-8 py-4">
                  {/* Summary Cards */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <Card className="bg-blue-50 border-blue-100 shadow-none">
                      <CardContent className="pt-6">
                        <div className="flex items-center gap-3">
                          <div className="p-2 bg-blue-500/10 rounded-lg">
                            <Users className="w-5 h-5 text-blue-600" />
                          </div>
                          <div>
                            <p className="text-xs font-bold text-blue-600/60 uppercase">Total Students</p>
                            <p className="text-2xl font-bold text-blue-900">{reportData.totalStudents}</p>
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                    <Card className="bg-emerald-50 border-emerald-100 shadow-none">
                      <CardContent className="pt-6">
                        <div className="flex items-center gap-3">
                          <div className="p-2 bg-emerald-500/10 rounded-lg">
                            <Calendar className="w-5 h-5 text-emerald-600" />
                          </div>
                          <div>
                            <p className="text-xs font-bold text-emerald-600/60 uppercase">Avg Attendance</p>
                            <p className="text-2xl font-bold text-emerald-900">{reportData.avgAttendance}%</p>
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                    <Card className="bg-amber-50 border-amber-100 shadow-none">
                      <CardContent className="pt-6">
                        <div className="flex items-center gap-3">
                          <div className="p-2 bg-amber-500/10 rounded-lg">
                            <GraduationCap className="w-5 h-5 text-amber-600" />
                          </div>
                          <div>
                            <p className="text-xs font-bold text-amber-600/60 uppercase">Avg Score</p>
                            <p className="text-2xl font-bold text-amber-900">{reportData.avgScore}</p>
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  </div>

                  {/* Detailed Lists */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                    <div className="space-y-4">
                      <h4 className="font-bold text-neutral-900 flex items-center gap-2">
                        <MapPin className="w-4 h-4 text-primary" />
                        Attendance by Student
                      </h4>
                      {/* Scrollable box: 4 rows visible (~56px each), scroll for more */}
                      <div className="space-y-2 max-h-[224px] overflow-y-auto pr-1 rounded-xl border border-neutral-100 p-2 bg-neutral-50/50">
                        {reportData.attendanceByStudent.map((s, i) => (
                          <div key={i} className="flex items-center justify-between px-3 py-3 bg-white rounded-xl border border-neutral-100 shadow-sm">
                            <div>
                              <span className="text-sm font-medium text-neutral-700">{s.name}</span>
                              {isTeacher && (s as any).phone && (
                                <span className="text-[10px] text-primary font-semibold ml-2">📞 {(s as any).phone}</span>
                              )}
                            </div>
                            <Badge className={cn(
                              "border-none",
                              s.rate >= config.minAttendancePercent ? "bg-emerald-500" : s.rate >= 50 ? "bg-amber-500" : "bg-destructive"
                            )}>
                              {s.rate}%
                            </Badge>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-4">
                      <h4 className="font-bold text-neutral-900 flex items-center gap-2">
                        <FileText className="w-4 h-4 text-primary" />
                        Average Scores
                      </h4>
                      {/* Scrollable box: 4 rows visible, scroll for more */}
                      <div className="space-y-2 max-h-[224px] overflow-y-auto pr-1 rounded-xl border border-neutral-100 p-2 bg-neutral-50/50">
                        {reportData.scoreByStudent.map((s, i) => {
                          const studentProfile = allStudents.find(st => st.uid === s.studentId);
                          const rollNo = studentProfile?.studentId || '—';
                          const phone = studentProfile?.phoneNumber || (studentProfile as any)?.phone || '';
                          return (
                            <RollRow key={i} name={s.name} score={s.score} rollNo={rollNo} phone={phone} />
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* Gradebook Section */}
                  <div className="space-y-4 pt-8 border-t border-neutral-100">
                    <div className="flex items-center justify-between">
                      <h4 className="font-bold text-neutral-900 flex items-center gap-2">
                        <TableIcon className="w-4 h-4 text-primary" />
                        Attendance Record
                      </h4>
                      <Button variant="outline" size="sm" className="gap-2" onClick={exportToExcel}>
                        <FileText className="w-4 h-4" /> Export to Excel
                      </Button>
                    </div>

                    <div className="overflow-x-auto rounded-xl border border-neutral-200">
                      {(() => {
                        // ── Unified grid: same columns as Attendance.tsx ──────────
                        const gridCols: { dateStr: string; periodIdx: number }[] =
                          (reportData as any).gridColumns ?? [];
                        const cellMap: Record<string, 'present' | 'absent'> =
                          (reportData as any).cellPresenceMap ?? {};

                        // Group columns by date for header
                        const dateGroups: { dateStr: string; count: number }[] = [];
                        gridCols.forEach(col => {
                          const last = dateGroups[dateGroups.length - 1];
                          if (last && last.dateStr === col.dateStr) last.count++;
                          else dateGroups.push({ dateStr: col.dateStr, count: 1 });
                        });

                        const hasMulti = gridCols.some(c => c.periodIdx > 0);

                        return (
                          <table className="w-full text-sm text-left border-collapse">
                            <thead className="bg-neutral-50 text-neutral-500 uppercase text-[10px] font-bold">
                              {/* Row 1 — date group headers */}
                              <tr>
                                <th className="p-4 sticky left-0 z-10 bg-neutral-50 border-b border-neutral-200">Student</th>
                                <th className="p-4 text-center border-r border-neutral-200 bg-neutral-50 border-b border-neutral-200">Att %</th>
                                {dateGroups.map(({ dateStr, count }) => {
                                  const d = new Date(dateStr + 'T12:00:00');
                                  return (
                                    <th
                                      key={dateStr}
                                      colSpan={count}
                                      className="p-2 text-center border-l border-neutral-100 border-b border-neutral-200 min-w-[52px]"
                                    >
                                      <div className="flex flex-col items-center leading-tight">
                                        <span className="text-[9px] text-neutral-400">{d.toLocaleDateString([], { weekday: 'short' }).toUpperCase()}</span>
                                        <span className="text-[10px] font-bold text-neutral-700">{d.toLocaleDateString([], { day: '2-digit', month: 'short' })}</span>
                                      </div>
                                    </th>
                                  );
                                })}
                                <th className="p-4 text-center bg-primary/5 text-primary border-l border-neutral-100 border-b border-neutral-200">Total</th>
                              </tr>
                              {/* Row 2 — period sub-headers (only when multiple periods exist on any date) */}
                              {hasMulti && (
                                <tr className="bg-neutral-50">
                                  <th className="sticky left-0 bg-neutral-50 border-r-2 border-neutral-200" />
                                  <th className="border-r border-neutral-200" />
                                  {gridCols.map((col, i) => (
                                    <th key={i} className="p-1 text-center border-l border-neutral-100 text-[9px] text-neutral-400 font-bold">
                                      P{col.periodIdx + 1}
                                    </th>
                                  ))}
                                  <th className="bg-primary/5" />
                                </tr>
                              )}
                            </thead>
                            <tbody className="divide-y divide-neutral-100">
                              {reportData.internalGrades.map((grade) => {
                                const student = allStudents.find(s => s.uid === grade.studentId);
                                const att = reportData.attendanceByStudent.find(a => a.studentId === grade.studentId);
                                const presentCount = gridCols.filter(col => {
                                  const key = `${grade.studentId}__${col.dateStr}__${col.periodIdx}`;
                                  return cellMap[key] === 'present';
                                }).length;
                                return (
                                  <tr key={grade.id} className="hover:bg-neutral-50/50 transition-colors">
                                    <td className="p-4 sticky left-0 z-10 bg-white border-r-2 border-neutral-200">
                                      <p className="font-bold text-neutral-900 whitespace-nowrap">{student?.name}</p>
                                      <p className="text-[10px] text-neutral-400">{student?.studentId || 'No ID'}</p>
                                    </td>
                                    <td className="p-4 text-center font-mono border-r border-neutral-200 bg-white">{att?.rate ?? '—'}%</td>

                                    {gridCols.map((col, i) => {
                                      const key = `${grade.studentId}__${col.dateStr}__${col.periodIdx}`;
                                      const status = cellMap[key];
                                      return (
                                        <td key={i} className="p-0 text-center border-l border-neutral-100">
                                          <div className="w-full min-h-[44px] flex items-center justify-center min-w-[52px]">
                                            {status === 'present' && (
                                              <span className="w-8 h-8 rounded-xl bg-emerald-100 text-emerald-700 font-black text-xs flex items-center justify-center">P</span>
                                            )}
                                            {status === 'absent' && (
                                              <span className="w-8 h-8 rounded-xl bg-red-100 text-red-600 font-black text-xs flex items-center justify-center">A</span>
                                            )}
                                            {!status && (
                                              <span className="w-8 h-8 rounded-xl bg-neutral-100 text-neutral-300 font-black text-xs flex items-center justify-center">–</span>
                                            )}
                                          </div>
                                        </td>
                                      );
                                    })}

                                    <td className="p-4 text-center font-bold text-primary bg-primary/5 border-l border-neutral-100">
                                      {presentCount}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        );
                      })()}
                    </div>
                  </div>
                </div>
              )}
              </div>
              <DialogFooter>
                <Button onClick={() => setIsReportModalOpen(false)}>Close Report</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          <Suspense fallback={<div className="fixed inset-0 flex items-center justify-center bg-black/20 z-50"><div className="bg-white rounded-2xl p-6 flex items-center gap-3 shadow-xl"><div className="w-5 h-5 border-2 border-primary border-t-transparent rounded-full animate-spin"/><span className="text-sm font-medium text-neutral-600">Loading spreadsheet…</span></div></div>}>
            <SpreadsheetModal
              isOpen={isSpreadsheetModalOpen}
              onClose={() => setIsSpreadsheetModalOpen(false)}
              course={selectedCourse}
              students={courseStudents}
              reportData={reportData}
              onUpdateGrade={handleUpdateInternalGrade}
              assignments={assignments}
              submissions={submissions}
            />
          </Suspense>

          {/* Student Submit Modal — Cloudinary upload */}
          <Dialog open={isSubmitModalOpen} onOpenChange={(open) => {
            if (!isUploading) { setIsSubmitModalOpen(open); if (!open) { setSubmitError(''); setSubmissionFile(null); setUploadProgress(0); } }
          }}>
            <DialogContent className="w-[calc(100vw-16px)] max-w-md bg-white max-h-[90vh] overflow-y-auto">
              <DialogHeader>
                <DialogTitle>Submit Assignment</DialogTitle>
                <DialogDescription className="flex items-center gap-2 flex-wrap">
                  <span className="font-semibold text-neutral-700">{selectedAssignment?.title}</span>
                  {(selectedAssignment as any)?.dueDate && (
                    <span className={cn(
                      "text-[10px] font-bold px-2 py-0.5 rounded-full",
                      new Date((selectedAssignment as any).dueDate) < new Date() ? "bg-red-100 text-red-700" : "bg-amber-100 text-amber-700"
                    )}>
                      Due: {new Date((selectedAssignment as any).dueDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
                    </span>
                  )}
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-4 py-4">
                {/* Drop zone */}
                {!submissionFile ? (
                  <label className="flex flex-col items-center justify-center gap-3 border-2 border-dashed border-neutral-200 rounded-2xl p-10 cursor-pointer hover:border-primary/40 hover:bg-primary/5 transition-all group">
                    <div className="w-14 h-14 rounded-2xl bg-neutral-50 group-hover:bg-primary/10 flex items-center justify-center transition-colors">
                      <Upload className="w-7 h-7 text-neutral-300 group-hover:text-primary transition-colors" />
                    </div>
                    <div className="text-center">
                      <p className="font-bold text-neutral-700 text-sm">Click to upload your file</p>
                      <p className="text-xs text-neutral-400 mt-0.5">PDF, image, or document</p>
                    </div>
                    <input
                      type="file"
                      accept=".pdf,.doc,.docx,.png,.jpg,.jpeg"
                      className="hidden"
                      onChange={(e) => { setSubmissionFile(e.target.files?.[0] || null); setSubmitError(''); }}
                    />
                  </label>
                ) : (
                  <div className="flex items-center gap-4 p-4 bg-emerald-50 border border-emerald-200 rounded-2xl">
                    <div className="w-10 h-10 rounded-xl bg-emerald-100 flex items-center justify-center shrink-0">
                      <FileText className="w-5 h-5 text-emerald-600" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="font-bold text-emerald-900 text-sm truncate">{submissionFile.name}</p>
                      <p className="text-xs text-emerald-600">{(submissionFile.size / 1024).toFixed(0)} KB</p>
                    </div>
                    {!isUploading && (
                      <Button type="button" variant="ghost" size="sm" className="text-emerald-700 h-8 shrink-0" onClick={() => setSubmissionFile(null)}>
                        Remove
                      </Button>
                    )}
                  </div>
                )}

                {/* Progress bar */}
                {isUploading && (
                  <div className="space-y-2">
                    <div className="w-full bg-neutral-100 rounded-full h-2 overflow-hidden">
                      <div
                        className="h-full bg-primary rounded-full transition-all duration-300"
                        style={{ width: `${uploadProgress}%` }}
                      />
                    </div>
                    <p className="text-xs text-neutral-400 text-center">
                      Uploading to Cloudinary… {uploadProgress < 100 ? `${uploadProgress}%` : 'Processing...'}
                    </p>
                  </div>
                )}

                {/* Error */}
                {submitError && (
                  <div className="flex items-start gap-2 p-3 bg-red-50 border border-red-200 rounded-xl">
                    <AlertCircle className="w-4 h-4 text-red-600 mt-0.5 shrink-0" />
                    <p className="text-xs text-red-700 font-medium leading-relaxed">{submitError}</p>
                  </div>
                )}
              </div>

              <DialogFooter>
                <Button variant="outline" disabled={isUploading} onClick={() => { setIsSubmitModalOpen(false); setSubmissionFile(null); setSubmitError(''); setUploadProgress(0); }}>Cancel</Button>
                <Button
                  onClick={handleSubmitAssignment}
                  disabled={isUploading || !submissionFile}
                  className="gap-2 bg-emerald-600 hover:bg-emerald-700"
                >
                  {isUploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                  {isUploading ? `Uploading ${uploadProgress}%` : 'Submit'}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          {/* Teacher Submissions & Grading Modal */}
          <Dialog open={isTeacherSubmissionsModalOpen} onOpenChange={setIsTeacherSubmissionsModalOpen}>
            <DialogContent className="w-[calc(100vw-16px)] max-w-3xl bg-white max-h-[85vh] flex flex-col">
              <DialogHeader>
                <DialogTitle>Grading: {selectedAssignment?.title}</DialogTitle>
                <DialogDescription>Review student submissions and assign marks.</DialogDescription>
              </DialogHeader>
              <div className="flex-1 overflow-y-auto pr-2 space-y-4 py-4">
                 {(() => {
                  const subs = submissions.filter(s => s.assignmentId === selectedAssignment?.id);
                  if (subs.length === 0) return (
                    <div className="py-20 text-center text-neutral-400">No students have submitted yet.</div>
                  );
                  return subs.map(sub => {
                    const student = allStudents.find(s => s.uid === sub.studentId);
                    return (
                      <div key={sub.id} className="p-5 rounded-2xl border border-neutral-100 flex flex-col gap-4 hover:bg-neutral-50/80 transition-all">
                        {/* Header */}
                        <div className="flex items-start justify-between gap-4">
                          <div>
                            <p className="font-bold text-neutral-900">{student?.name || 'Unknown Student'}</p>
                            <p className="text-xs text-neutral-400 font-mono">{student?.studentId || ''} · {new Date(sub.submittedAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</p>
                          </div>
                          <Badge className={cn("text-[10px] font-bold uppercase tracking-widest px-3 border-none", sub.status === 'graded' ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700")}>
                            {sub.status === 'graded' ? `Graded: ${sub.marks}` : 'Pending'}
                          </Badge>
                        </div>

                        {/* Text Answer */}
                        {(sub as any).textAnswer && (
                          <div className="bg-white rounded-xl border border-neutral-100 p-4">
                            <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-widest mb-2">Student's Answer</p>
                            <p className="text-sm text-neutral-700 leading-relaxed whitespace-pre-wrap">{(sub as any).textAnswer}</p>
                          </div>
                        )}

                        {/* Shared Link */}
                        {sub.fileUrl && (
                          <Button variant="outline" size="sm" className="self-start rounded-xl gap-2 text-primary border-primary/20 hover:bg-primary/5" onClick={() => window.open(sub.fileUrl!, '_blank')}>
                            <LinkIcon className="w-4 h-4" /> Open Shared File
                          </Button>
                        )}

                        {/* No content fallback */}
                        {!(sub as any).textAnswer && !sub.fileUrl && (
                          <p className="text-xs text-neutral-400 italic">No content submitted.</p>
                        )}

                        {/* Grade row */}
                        <div className="flex items-center gap-3 pt-1 border-t border-neutral-100">
                          <Input
                            placeholder={sub.feedback ? "Current: " + sub.feedback : "Add feedback..."}
                            className="bg-white border-neutral-200 flex-1 h-9 text-sm"
                            value={gradingFeedback[sub.id] ?? ''}
                            onChange={(e) => setGradingFeedback({ ...gradingFeedback, [sub.id]: e.target.value })}
                          />
                          <div className="flex items-center gap-1.5 bg-white rounded-lg border border-neutral-200 p-1 shrink-0">
                            <Input
                              type="number"
                              className="w-16 h-8 text-center bg-transparent border-none text-sm font-bold"
                              placeholder={sub.marks !== undefined ? String(sub.marks) : "Marks"}
                              value={gradingMarks[sub.id] ?? ''}
                              onChange={(e) => setGradingMarks({ ...gradingMarks, [sub.id]: e.target.value })}
                            />
                            <span className="text-xs font-mono font-bold text-neutral-400">/{config.maxAssignmentMarks || 10}</span>
                            <Button size="sm" className="h-8 rounded-md px-4" onClick={() => gradeSubmission(sub.id)}>
                              Save
                            </Button>
                          </div>
                        </div>
                      </div>
                    )
                  });
                })()}
              </div>
            </DialogContent>
          </Dialog>

          {/* Attendance Modal */}
          <Dialog open={isAttendanceModalOpen} onOpenChange={setIsAttendanceModalOpen}>
            <DialogContent className="w-[calc(100vw-16px)] max-w-4xl bg-white max-h-[90vh] flex flex-col p-0 overflow-hidden">
              <div className="p-6 border-b border-neutral-100 flex items-center justify-between bg-neutral-50/50">
                <div className="flex items-center gap-3">
                  <div className="p-2 bg-primary/10 rounded-lg">
                    <TableIcon className="w-5 h-5 text-primary" />
                  </div>
                  <div>
                    <DialogTitle className="text-xl font-bold">Attendance Sheet</DialogTitle>
                    <DialogDescription>
                      {selectedCourse.name} • {new Date().toLocaleDateString()}
                    </DialogDescription>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {isTeacher && activeSession && (
                    <Badge className="bg-emerald-500 animate-pulse">LIVE SESSION ACTIVE</Badge>
                  )}
                </div>
              </div>

              <div className="flex-1 overflow-auto p-6">
                {isTeacher ? (
                  <div className="space-y-6">
                    {!activeSession ? (
                      <div className="text-center py-12 bg-neutral-50 rounded-3xl border border-dashed border-neutral-200">
                        <MapPin className="w-12 h-12 text-neutral-300 mx-auto mb-4" />
                        <h3 className="text-lg font-bold text-neutral-900">Start Location-Based Attendance</h3>
                        <p className="text-sm text-neutral-500 mb-6 max-w-xs mx-auto">
                          This will capture your current location. Students must be within 50m of you to mark themselves present.
                        </p>

                        <div className="max-w-xs mx-auto mb-6 p-4 bg-white rounded-2xl border border-neutral-200 space-y-4">
                          <div className="flex items-center justify-between">
                            <label className="text-sm font-medium text-neutral-700">Enable Security PIN</label>
                            <input
                              type="checkbox"
                              checked={usePin}
                              onChange={(e) => setUsePin(e.target.checked)}
                              className="w-4 h-4 rounded border-neutral-300 text-primary focus:ring-primary"
                            />
                          </div>
                          {usePin && (
                            <div className="space-y-2">
                              <label className="text-xs text-neutral-400 block text-left">Student Mobile PIN (5 digits)</label>
                              <div className="flex gap-2">
                                <Input
                                  placeholder="e.g. 12345"
                                  maxLength={5}
                                  value={sessionPin}
                                  onChange={(e) => setSessionPin(e.target.value.replace(/\D/g, ''))}
                                  className="text-center font-bold tracking-widest flex-1"
                                />
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  onClick={() => setSessionPin(String(Math.floor(10000 + Math.random() * 90000)))}
                                  className="shrink-0 border-neutral-200 hover:bg-neutral-50"
                                >
                                  Generate
                                </Button>
                              </div>
                              <p className="text-[10px] text-neutral-400 text-left">Students enter this on their phone to mark attendance.</p>
                            </div>
                          )}
                          <div className="space-y-2">
                            <label className="text-xs text-neutral-400 block text-left flex items-center gap-1">
                              🖥️ RFID Room ID <span className="text-emerald-500 font-semibold">(auto-generated)</span>
                            </label>
                            <div className="bg-neutral-50 border border-neutral-200 rounded-lg px-3 py-2 text-center font-mono text-sm text-neutral-500">
                              Will be generated when you start the session
                            </div>
                            <p className="text-[10px] text-neutral-400 text-left">A 5-digit Room ID is auto-generated and shown after session starts. Enter it on the ESP8266 device using the 2 buttons.</p>
                          </div>
                        </div>


                        {/* Resource Picker — Mode A (pre-filled from timetable) + Mode B (manual) */}
                        {isTeacher && availableResources.length > 0 && (
                          <div className="space-y-2">
                            <label className="text-xs text-neutral-400 block text-left flex items-center gap-1">
                              🔌 Claim Resources <span className="text-violet-500 font-semibold">(optional)</span>
                            </label>
                            <div className="space-y-2 max-h-32 overflow-y-auto pr-1">
                              {availableResources.map(res => {
                                const isSelected = selectedResourceIds.includes(res.id);
                                const isInUse = !!res.inUseByCourseId && res.inUseByCourseId !== selectedCourse?.id;
                                return (
                                  <label key={res.id} className={`flex items-center gap-2 p-2 rounded-xl border cursor-pointer transition-colors ${isSelected ? 'border-violet-400 bg-violet-50' : isInUse ? 'border-neutral-200 bg-neutral-50 opacity-50' : 'border-neutral-200 hover:border-violet-300'}`}>
                                    <input
                                      type="checkbox"
                                      disabled={isInUse}
                                      checked={isSelected}
                                      onChange={e => {
                                        if (e.target.checked) setSelectedResourceIds(prev => [...prev, res.id]);
                                        else setSelectedResourceIds(prev => prev.filter(id => id !== res.id));
                                      }}
                                      className="accent-violet-600"
                                    />
                                    <span className="text-xs font-bold text-neutral-800 flex-1">{res.name}</span>
                                    <span className="text-[10px] text-neutral-400">{res.location}</span>
                                    {isInUse && <span className="text-[10px] text-red-500 font-bold">IN USE</span>}
                                    {!isInUse && isSelected && <span className="text-[10px] text-violet-600 font-bold">✓ Selected</span>}
                                  </label>
                                );
                              })}
                            </div>
                            <div className="mt-1">
                              <label className="text-xs text-neutral-400 block text-left mb-1">Room Label (optional)</label>
                              <input
                                type="text"
                                value={sessionRoomLabel}
                                onChange={e => setSessionRoomLabel(e.target.value)}
                                placeholder="e.g. LT-2, Lab Block B"
                                className="w-full text-sm border border-neutral-200 rounded-lg px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-violet-300"
                              />
                            </div>
                          </div>
                        )}
                        <Button
                          onClick={startAttendance}
                          disabled={isLocating}
                          className="gap-2 px-8 py-6 rounded-xl"
                        >
                          {isLocating ? <Loader2 className="w-5 h-5 animate-spin" /> : <Plus className="w-5 h-5" />}
                          Start Session
                        </Button>
                        {locationError && (
                          <p className="text-xs text-destructive mt-4 flex items-center justify-center gap-1">
                            <AlertCircle className="w-3 h-3" /> {locationError}
                          </p>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-4">
                        <div className="flex items-center justify-between bg-emerald-50 p-4 rounded-2xl border border-emerald-100">
                          <div className="space-y-1 text-left">
                            <div className="flex items-center gap-3">
                              <div className="w-3 h-3 bg-emerald-500 rounded-full animate-ping" />
                              <p className="text-sm font-bold text-emerald-900">Session in progress...</p>
                            </div>
                            <p className="text-xs text-emerald-700 space-y-1">
                              <span className="block">
                                🖥️ RFID Room ID:{' '}
                                <span className="font-mono font-bold text-base bg-white px-2 py-0.5 rounded border-2 border-emerald-400 text-emerald-700">
                                  {activeSession.roomId || '—'}
                                </span>
                                <span className="text-[10px] text-emerald-500 ml-1">← Enter this on ESP8266</span>
                              </span>
                              {activeSession.usePin && (
                                <span className="block">
                                  📱 Student PIN:{' '}
                                  <span className="font-mono font-bold bg-white px-1.5 py-0.5 rounded border border-emerald-200">
                                    {activeSession.pin || 'None'}
                                  </span>
                                  <span className="text-[10px] text-emerald-500 ml-1">← Students enter on phone</span>
                                </span>
                              )}
                            </p>
                          </div>
                          <Button variant="destructive" size="sm" onClick={endAttendance}>End Session</Button>
                        </div>

                        {/* Excel-like Table */}
                        <div className="border border-neutral-200 rounded-2xl overflow-x-auto shadow-sm">
                          <table className="w-full text-left border-collapse">
                            <thead className="bg-neutral-50 border-b border-neutral-200">
                              <tr>
                                <th className="p-4 text-xs font-bold text-neutral-500 uppercase tracking-wider">Student Name</th>
                                <th className="p-4 text-xs font-bold text-neutral-500 uppercase tracking-wider">Roll No</th>
                                <th className="p-4 text-xs font-bold text-neutral-500 uppercase tracking-wider">Status</th>
                                <th className="p-4 text-xs font-bold text-neutral-500 uppercase tracking-wider">Time</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-neutral-100">
                              {enrolledStudents.map((student) => {
                                const record = sessionRecords.find(r => r.studentId === student.uid);
                                const rank   = rankMap[student.uid];
                                const rs     = rank ? RANK_STYLES[rank] : null;
                                return (
                                  <tr
                                    key={student.uid}
                                    className={cn(
                                      'transition-colors duration-500',
                                      rs ? rs.bg : record ? 'bg-emerald-50/50' : 'hover:bg-neutral-50/50'
                                    )}
                                  >
                                    <td className="p-4">
                                      <div className="flex items-center gap-3">
                                        <div className={cn(
                                          'w-8 h-8 rounded-full overflow-hidden bg-neutral-100 shrink-0',
                                          rs ? rs.ring : ''
                                        )}>
                                          <img
                                            src={student.photoUrl || `https://api.dicebear.com/7.x/avataaars/svg?seed=${student.uid}`}
                                            alt=""
                                            className="w-full h-full object-cover"
                                            referrerPolicy="no-referrer"
                                          />
                                        </div>
                                        <div>
                                          <div className="flex items-center gap-1.5">
                                            <span className="text-sm font-medium text-neutral-900">{student.name}</span>
                                            {rs && (
                                              <span className={cn('inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[9px] font-bold', rs.iconBg)}>
                                                {rs.icon} {rs.label}
                                              </span>
                                            )}
                                          </div>
                                        </div>
                                      </div>
                                    </td>
                                    <td className="p-4 text-sm text-neutral-500 font-mono">{student.studentId || 'N/A'}</td>
                                    <td className="p-4">
                                      {record ? (
                                        <motion.div initial={{ scale: 0.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: 'spring', stiffness: 400, damping: 10 }}>
                                          <Badge className="bg-emerald-500 text-white border-none shadow-[0_0_15px_rgba(16,185,129,0.4)]">Present</Badge>
                                        </motion.div>
                                      ) : (
                                        <Badge variant="outline" className="text-neutral-400 border-neutral-200">Pending</Badge>
                                      )}
                                    </td>
                                    <td className="p-4 text-xs text-neutral-400">
                                      {record ? new Date(record.date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '-'}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="text-center py-12">
                    {!activeSession ? (
                      <div className="bg-neutral-50 rounded-3xl p-12 border border-dashed border-neutral-200">
                        <Calendar className="w-12 h-12 text-neutral-200 mx-auto mb-4" />
                        <h3 className="text-lg font-bold text-neutral-900">No Active Session</h3>
                        <p className="text-sm text-neutral-500">Wait for your teacher to start the attendance session.</p>
                      </div>
                    ) : (
                      <div className="max-w-md mx-auto space-y-6">
                        <div className="p-8 bg-white rounded-3xl border border-neutral-200 shadow-xl relative overflow-hidden">
                          <div className="absolute top-0 left-0 w-full h-1.5 bg-primary animate-pulse" />
                          <MapPin className="w-12 h-12 text-primary mx-auto mb-4" />
                          <h3 className="text-2xl font-bold text-neutral-900">Verify Presence</h3>
                          <p className="text-sm text-neutral-500 mb-8">
                            You must be within 50 meters of the teacher to mark your attendance.
                          </p>

                          {activeSession.usePin && !sessionRecords.some(r => r.studentId === profile.uid) && (
                            <div className="mb-6 space-y-2 text-left">
                              <label className="text-sm font-medium text-neutral-700">Enter Class PIN</label>
                              <Input
                                placeholder="5-digit code"
                                maxLength={5}
                                value={studentPinInput}
                                onChange={(e) => setStudentPinInput(e.target.value.replace(/\D/g, ''))}
                                className="text-center text-xl font-bold tracking-widest py-6"
                              />
                            </div>
                          )}

                          {sessionRecords.some(r => r.studentId === profile.uid) ? (
                            <motion.div 
                              initial={{ scale: 0.9, opacity: 0 }}
                              animate={{ scale: 1, opacity: 1 }}
                              className="p-8 bg-emerald-50 rounded-3xl border-2 border-emerald-400 shadow-xl shadow-emerald-500/20 flex flex-col items-center gap-3 text-center mt-6 relative overflow-hidden"
                            >
                              <div className="absolute top-0 left-0 w-full h-1.5 bg-emerald-500" />
                              <div className="w-20 h-20 bg-emerald-100 rounded-full flex items-center justify-center mb-2 animate-bounce">
                                <Check className="w-12 h-12 text-emerald-600" />
                              </div>
                              <h4 className="text-2xl font-black text-emerald-900 tracking-tight">Success!</h4>
                              <p className="font-bold text-emerald-800">Your Attendance is Marked.</p>
                              <p className="text-sm text-emerald-600">You may close this window.</p>
                            </motion.div>
                          ) : (
                            <Button
                              onClick={markAttendance}
                              disabled={isLocating}
                              className="w-full py-8 text-lg rounded-2xl shadow-lg shadow-primary/20"
                            >
                              {isLocating ? <Loader2 className="w-6 h-6 animate-spin mr-2" /> : <MapPin className="w-6 h-6 mr-2" />}
                              Mark Me Present
                            </Button>
                          )}

                          {locationError && (
                            <div className="mt-6 p-4 bg-destructive/5 rounded-xl border border-destructive/10">
                              <p className="text-xs text-destructive font-medium flex items-center gap-2">
                                <AlertCircle className="w-4 h-4" /> {locationError}
                              </p>
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </DialogContent>
          </Dialog>

          {/* Nested Enroll Modal */}
          <Dialog open={isEnrollModalOpen} onOpenChange={setIsEnrollModalOpen}>
            <DialogContent className="w-[calc(100vw-16px)] max-w-2xl bg-white max-h-[80vh] flex flex-col">
              <DialogHeader>
                <DialogTitle>Enroll Students in {selectedCourse?.name}</DialogTitle>
              </DialogHeader>
              <div className="p-4 space-y-4 flex-1 overflow-hidden flex flex-col">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-neutral-400" />
                  <Input
                    placeholder="Search students by name or ID..."
                    className="pl-10"
                    value={studentSearch}
                    onChange={(e) => setStudentSearch(e.target.value)}
                  />
                </div>
                <div className="flex-1 overflow-y-auto space-y-2 pr-2">
                  {allStudents
                    .filter(s =>
                      s.role === 'student' &&
                      s.uid !== profile?.uid &&
                      (
                        s.name.toLowerCase().includes(studentSearch.toLowerCase()) ||
                        s.studentId?.includes(studentSearch)
                      )
                    )
                    .map((student) => {
                      const isEnrolled = student.courses?.includes(selectedCourse?.id || '');
                      return (
                        <div key={student.uid} className="flex items-center justify-between p-3 rounded-xl border border-neutral-100 hover:bg-neutral-50 transition-colors">
                          <div>
                            <p className="text-sm font-bold text-neutral-900">{student.name}</p>
                            <p className="text-xs text-neutral-500">{student.email} • ID: {student.studentId || 'N/A'}</p>
                          </div>
                          <Button
                            size="sm"
                            variant={isEnrolled ? "ghost" : "outline"}
                            className={cn(isEnrolled ? "text-emerald-600 bg-emerald-50" : "border-neutral-200")}
                            onClick={() => !isEnrolled && enrollStudent(student.uid)}
                            disabled={isEnrolled}
                          >
                            {isEnrolled ? <><Check className="w-4 h-4 mr-1" /> Enrolled</> : "Enroll"}
                          </Button>
                        </div>
                      )
                    })}
                </div>
              </div>
            </DialogContent>
          </Dialog>
        </div>
      ) : (
        <div className="p-8 space-y-8">

          {/* HOD Course Notification Banner */}
          {isTeacher && showAdminCourseNotif && (
            <div className="flex items-center justify-between gap-4 p-4 bg-violet-50 border border-violet-200 rounded-2xl mb-6">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-violet-100 flex items-center justify-center shrink-0">
                  <Bell className="w-5 h-5 text-violet-600" />
                </div>
                <div>
                  <p className="font-black text-violet-900 text-sm">New HOD-Assigned Course</p>
                  <p className="text-xs text-violet-600 mt-0.5">Your HOD has created a classroom for you with all students pre-enrolled.</p>
                </div>
              </div>
              <button onClick={dismissAdminCourseNotif} className="text-violet-400 hover:text-violet-700 shrink-0">
                <XIcon className="w-5 h-5" />
              </button>
            </div>
          )}
          <header className="flex flex-col md:flex-row md:items-center justify-between gap-6 mb-10">
            <div>
              <h2 className="text-4xl font-bold text-neutral-900 tracking-tight">Classrooms</h2>
              <p className="text-neutral-500 mt-1 font-serif italic">
                {isTeacher ? 'Manage your courses and student enrollments.' : 'Access your enrolled classrooms and subjects.'}
              </p>
            </div>
            <div className="flex items-center gap-4">
              {isStudent && (
                <Dialog open={isJoinModalOpen} onOpenChange={setIsJoinModalOpen}>
                  <DialogTrigger render={<Button className="gap-2 bg-primary text-white shadow-xl shadow-primary/20 rounded-2xl h-12 px-6 hover:scale-105 transition-transform" />}>
                    <LogIn className="w-5 h-5" />
                    <span className="font-bold uppercase tracking-widest text-xs">Join with Code</span>
                  </DialogTrigger>
                  <DialogContent className="w-[calc(100vw-16px)] bg-white max-h-[90vh] overflow-y-auto">
                    <DialogHeader>
                      <DialogTitle>Join a Classroom</DialogTitle>
                    </DialogHeader>
                    <div className="space-y-4 py-4">
                      <p className="text-sm text-neutral-500">Enter the unique 6-digit code shared by your teacher to join their class.</p>
                      <div className="space-y-2">
                        <label className="text-sm font-medium">Class Code</label>
                        <Input
                          placeholder="e.g. AB12CD"
                          value={joinCodeInput}
                          onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
                          className="text-center text-2xl font-bold tracking-widest uppercase"
                          maxLength={6}
                        />
                        {joinError && <p className="text-xs text-destructive font-medium">{joinError}</p>}
                      </div>
                    </div>
                    <DialogFooter>
                      <Button variant="outline" onClick={() => setIsJoinModalOpen(false)}>Cancel</Button>
                      <Button onClick={handleJoinCourse} disabled={joinCodeInput.length < 6}>Join Class</Button>
                    </DialogFooter>
                  </DialogContent>
                </Dialog>
              )}
              {isTeacher && (
                profile?.suspended ? (
                  <Button disabled className="gap-2 bg-neutral-300 text-neutral-500 rounded-2xl h-12 px-6 cursor-not-allowed" title="Account suspended — view only">
                    <Plus className="w-5 h-5" />
                    <span className="font-bold uppercase tracking-widest text-xs">Create New Class</span>
                  </Button>
                ) : (
                <Dialog open={isCreateModalOpen} onOpenChange={setIsCreateModalOpen}>
                  <DialogTrigger render={<Button className="gap-2 bg-primary text-white shadow-xl shadow-primary/20 rounded-2xl h-12 px-6 hover:scale-105 transition-transform" />}>
                    <Plus className="w-5 h-5" />
                    <span className="font-bold uppercase tracking-widest text-xs">Create New Class</span>
                  </DialogTrigger>
                  <DialogContent className="w-[calc(100vw-16px)] max-w-md bg-white max-h-[90vh] overflow-y-auto">
                    <DialogHeader>
                      <DialogTitle>Create a New Classroom</DialogTitle>
                    </DialogHeader>
                    <div className="space-y-4 py-4">
                      {/* 1. Course Name */}
                      <div className="space-y-2">
                        <label className="text-sm font-medium">Course Name</label>
                        <Select
                          value={newCourse.name}
                          onValueChange={(v) => setNewCourse({ ...newCourse, name: v, subjectName: '' })}
                        >
                          <SelectTrigger>
                            <SelectValue placeholder="Select academic program" />
                          </SelectTrigger>
                          <SelectContent>
                            {classroomCourseNames.map(c => (
                              <SelectItem key={c} value={c}>{c}</SelectItem>
                            ))}
                            {newCourse.name && !classroomCourseNames.includes(newCourse.name) && (
                              <SelectItem value={newCourse.name}>{newCourse.name}</SelectItem>
                            )}
                          </SelectContent>
                        </Select>
                      </div>

                      {/* 2. Semester */}
                      <div className="space-y-2">
                        <label className="text-sm font-medium">Semester</label>
                        <Select
                          value={newCourse.semester}
                          onValueChange={(v) => setNewCourse({ ...newCourse, semester: v, subjectName: '' })}
                        >
                          <SelectTrigger>
                            <SelectValue placeholder="Select Semester" />
                          </SelectTrigger>
                          <SelectContent>
                            {Array.from({ length: getClassroomSemCount(newCourse.name) || 8 }, (_, i) => (
                              <SelectItem key={i+1} value={String(i+1)}>Semester {i+1}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>

                      {/* 3. Subject — auto-populated from course + semester */}
                      <div className="space-y-2">
                        <label className="text-sm font-medium">Subject</label>
                        {(() => {
                          const subjectList = getClassroomSubjects(newCourse.name, newCourse.semester);
                          const allSubjects = (newCourse.subjectName && !subjectList.includes(newCourse.subjectName))
                            ? [...subjectList, newCourse.subjectName]
                            : subjectList;
                          return (
                            <Select
                              value={newCourse.subjectName}
                              onValueChange={(v) => setNewCourse({ ...newCourse, subjectName: v })}
                              disabled={!newCourse.name || !newCourse.semester}
                            >
                              <SelectTrigger>
                                <SelectValue placeholder={
                                  !newCourse.name
                                    ? 'Select a course first'
                                    : allSubjects.length === 0
                                    ? 'No subjects found for this semester'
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
                        {newCourse.name && newCourse.semester && getClassroomSubjects(newCourse.name, newCourse.semester).length === 0 && (
                          <p className="text-[10px] text-amber-500">No subjects registered for this course/semester in Admin Panel.</p>
                        )}
                      </div>

                      {/* 4. Course Code */}
                      <div className="space-y-2">
                        <label className="text-sm font-medium">Course Code</label>
                        <Input
                          placeholder="e.g. MATH-301"
                          value={newCourse.code}
                          onChange={(e) => setNewCourse({ ...newCourse, code: e.target.value })}
                        />
                      </div>

                      {/* 5. Description */}
                      <div className="space-y-2">
                        <label className="text-sm font-medium">Description</label>
                        <Input
                          placeholder="e.g. Introduction to Calculus and Linear Algebra"
                          value={newCourse.description}
                          onChange={(e) => setNewCourse({ ...newCourse, description: e.target.value })}
                        />
                      </div>
                      <div className="space-y-2">
                        <label className="text-sm font-medium">Student Capacity Limit (Max Students)</label>
                        <Input
                          type="number"
                          min={1}
                          max={1000}
                          placeholder="e.g. 60"
                          value={newCourse.maxStudents || ''}
                          onChange={(e) => setNewCourse({ ...newCourse, maxStudents: parseInt(e.target.value) || 0 })}
                        />
                        <p className="text-[10px] text-neutral-400">Maximum number of students allowed to join/enroll in this classroom.</p>
                      </div>

                      {/* Enrollment Open/Close toggle */}
                      <div className="flex items-center justify-between rounded-xl border border-neutral-100 p-3 bg-neutral-50">
                        <div>
                          <p className="text-sm font-medium text-neutral-800">Enrollment Open</p>
                          <p className="text-[10px] text-neutral-400 mt-0.5">Allow students to join via class code</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setNewCourse({ ...newCourse, isEnrollmentOpen: !newCourse.isEnrollmentOpen })}
                          className={cn(
                            "relative inline-flex h-6 w-11 items-center rounded-full transition-colors",
                            newCourse.isEnrollmentOpen ? "bg-emerald-500" : "bg-neutral-300"
                          )}
                        >
                          <span className={cn(
                            "inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform",
                            newCourse.isEnrollmentOpen ? "translate-x-6" : "translate-x-1"
                          )} />
                        </button>
                      </div>

                      {/* Roll No Required toggle */}
                      <div className="flex items-center justify-between rounded-xl border border-neutral-100 p-3 bg-neutral-50">
                        <div>
                          <p className="text-sm font-medium text-neutral-800">Require Roll Number</p>
                          <p className="text-[10px] text-neutral-400 mt-0.5">Students must have a Roll No to join or be enrolled</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setNewCourse({ ...newCourse, requireRollNo: !newCourse.requireRollNo })}
                          className={cn(
                            "relative inline-flex h-6 w-11 items-center rounded-full transition-colors",
                            newCourse.requireRollNo ? "bg-primary" : "bg-neutral-300"
                          )}
                        >
                          <span className={cn(
                            "inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform",
                            newCourse.requireRollNo ? "translate-x-6" : "translate-x-1"
                          )} />
                        </button>
                      </div>

                    </div>
                    <DialogFooter>
                      <Button variant="outline" onClick={() => setIsCreateModalOpen(false)}>Cancel</Button>
                      <Button onClick={handleCreateCourse}>Create Classroom</Button>
                    </DialogFooter>
                  </DialogContent>
                </Dialog>
                ) /* end suspended ternary */
              )}

            </div>
          </header>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-8">
            {courses.map((course) => (
              <Card
                key={course.id}
                className={cn(
                  "border-none shadow-sm hover:shadow-xl transition-all duration-300 group overflow-hidden cursor-pointer bg-white rounded-[32px] flex flex-col h-full",
                )}
                onClick={() => {
                  setSelectedCourse(course);
                  setIsStudentListModalOpen(true);
                  // Prefetch students into cache immediately so Attendance/Report open instantly
                  prefetchCourseStudents(course.id);
                  // For teachers/admins, refresh report data on click.
                  // For students, the useEffect handles it after allStudents loads.
                  if (profile?.role !== 'student') {
                    generateClassReport(course, true);
                  }
                }}
              >
                <div className="h-3 bg-primary/10 group-hover:bg-primary transition-colors duration-500" />
                <CardHeader className="p-8 pb-4">
                  <div className="flex justify-between items-start mb-4">
                    <div className="flex items-center gap-2">
                    <Badge className="bg-neutral-100 text-neutral-600 border-none px-3 py-1 rounded-full font-mono text-[10px] uppercase tracking-widest">
                      Semester {course.semester}
                    </Badge>
                    {course.adminCreated && (
                      <Badge className="bg-violet-100 text-violet-700 border-none px-2 py-1 rounded-full text-[10px] font-black uppercase tracking-widest flex items-center gap-1">
                        <span>🏛️</span> HOD Assigned
                      </Badge>
                    )}
                    </div>
                    <div className="w-10 h-10 rounded-2xl bg-neutral-50 flex items-center justify-center text-neutral-300 group-hover:text-primary group-hover:bg-primary/5 transition-all duration-300">
                      <BookOpen className="w-5 h-5" />
                    </div>
                  </div>
                  <CardTitle className="text-2xl font-bold tracking-tight group-hover:text-primary transition-colors">{course.name}</CardTitle>
                  <CardDescription className="font-mono text-[10px] uppercase tracking-widest text-neutral-400 mt-1">{course.code}</CardDescription>
                  {course.description && (
                    <p className="text-sm text-neutral-500 mt-4 line-clamp-2 font-serif italic leading-relaxed">{course.description}</p>
                  )}
                </CardHeader>
                <CardContent className="p-8 pt-0 mt-auto space-y-6">
                  {isTeacher && (
                    <div className="p-5 bg-neutral-50 rounded-3xl border border-neutral-100 group-hover:border-primary/20 transition-colors">
                      <p className="text-[10px] uppercase font-bold text-neutral-400 mb-2 tracking-widest font-mono">Join Code</p>
                      <div className="flex items-center justify-between">
                        <code className="text-2xl font-bold tracking-[0.2em] font-mono text-primary">
                          {course.joinCode}
                        </code>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-10 w-10 rounded-xl hover:bg-white hover:shadow-sm"
                          onClick={(e) => {
                            e.stopPropagation();
                            copyToClipboard(course.joinCode);
                          }}
                        >
                          <Copy className="w-4 h-4" />
                        </Button>
                      </div>
                    </div>
                  )}

                  <div className="flex items-center justify-between py-2">
                    <div className="flex items-center gap-3">
                      <div className="w-8 h-8 rounded-full bg-blue-50 flex items-center justify-center">
                        <Users className="w-4 h-4 text-blue-500" />
                      </div>
                      <span className="text-sm font-medium text-neutral-500">Enrolled Students</span>
                    </div>
                    <div className="text-right flex items-center gap-2">
                      <span className="text-lg font-bold text-neutral-900 font-mono">
                        {courseStudentCounts[course.id] ?? '…'} / {course.maxStudents ?? 60}
                      </span>
                      {(courseStudentCounts[course.id] ?? 0) >= (course.maxStudents ?? 60) && (courseStudentCounts[course.id] !== undefined) && (
                        <Badge className="bg-amber-100 text-amber-800 text-[9px] font-bold border-none">FULL</Badge>
                      )}
                    </div>
                  </div>

                  {isTeacher && (
                    <div className="flex flex-col gap-2">
                      {/* Enrollment toggle */}
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleEnrollment(course);
                        }}
                        className={cn(
                          "w-full h-10 rounded-2xl font-bold text-xs uppercase tracking-widest flex items-center justify-center gap-2 transition-all border",
                          course.isEnrollmentOpen === false
                            ? "bg-red-50 border-red-200 text-red-600 hover:bg-red-100"
                            : "bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100"
                        )}
                      >
                        {course.isEnrollmentOpen === false ? (
                          <><X className="w-3.5 h-3.5" /> Enrollment Closed — Click to Open</>
                        ) : (
                          <><Check className="w-3.5 h-3.5" /> Enrollment Open — Click to Close</>
                        )}
                      </button>
                    </div>
                  )}
                </CardContent>
              </Card>
            ))}

            {courses.length === 0 && (
              <div className="col-span-full py-20 text-center bg-white rounded-2xl border border-dashed border-neutral-200">
                <div className="inline-flex p-4 bg-neutral-50 rounded-full mb-4">
                  <GraduationCap className="w-8 h-8 text-neutral-300" />
                </div>
                <h3 className="text-lg font-semibold text-neutral-900">No Classrooms Found</h3>
                <p className="text-neutral-500 max-w-xs mx-auto">
                  {isTeacher
                    ? "You haven't created any classes yet. Click 'Create New Class' to get started."
                    : "You haven't joined any classes yet. Use a Class Code from your teacher to join."}
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Enroll Students Modal (Teacher Only) */}
      <Dialog open={isEnrollModalOpen} onOpenChange={setIsEnrollModalOpen}>
        <DialogContent className="w-[calc(100vw-16px)] max-w-2xl bg-white max-h-[80vh] flex flex-col">
          <DialogHeader>
            <DialogTitle>Enroll Students in {selectedCourse?.name}</DialogTitle>
            <DialogDescription>
              Capacity Limit: {selectedCourse ? allStudents.filter(s => s.courses?.includes(selectedCourse.id)).length : 0} / {selectedCourse?.maxStudents ?? 60} Students
            </DialogDescription>
          </DialogHeader>

          <div className="p-4 space-y-4 flex-1 overflow-hidden flex flex-col">
            {selectedCourse && allStudents.filter(s => s.courses?.includes(selectedCourse.id)).length >= (selectedCourse.maxStudents ?? 60) && (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-800 text-xs font-medium flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>Classroom capacity limit reached ({allStudents.filter(s => s.courses?.includes(selectedCourse.id)).length}/{selectedCourse.maxStudents ?? 60}). Increase limit in Edit Class settings to enroll more students.</span>
              </div>
            )}

            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-neutral-400" />
              <Input
                placeholder="Search students by name or ID..."
                className="pl-10"
                value={studentSearch}
                onChange={(e) => setStudentSearch(e.target.value)}
              />
            </div>

            <div className="flex-1 overflow-y-auto space-y-2 pr-2">
              {allStudents
                .filter(s =>
                  s.role === 'student' &&
                  s.uid !== profile?.uid &&
                  (
                    s.name.toLowerCase().includes(studentSearch.toLowerCase()) ||
                    s.studentId?.includes(studentSearch)
                  )
                )
                .map((student) => {
                  const isEnrolled = student.courses?.includes(selectedCourse?.id || '');
                  return (
                    <div
                      key={student.uid}
                      className="flex items-center justify-between p-3 rounded-xl border border-neutral-100 hover:bg-neutral-50 transition-colors"
                    >
                      <div>
                        <p className="text-sm font-bold text-neutral-900">{student.name}</p>
                        <p className="text-xs text-neutral-500">{student.email} • Roll: {student.studentId || <span className="text-amber-500">Not set</span>}</p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {isEnrolled ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-red-500 hover:bg-red-50 hover:text-red-700 px-3 h-7 text-xs font-bold border border-red-100 rounded-lg"
                            onClick={() => kickStudent(student.uid)}
                            title={`Remove ${student.name} from class`}
                          >
                            <X className="w-3.5 h-3.5 mr-1" /> Kick
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            className="border-neutral-200 text-xs"
                            onClick={() => enrollStudent(student.uid)}
                          >
                            Enroll
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Edit Classroom Modal */}
      <Dialog open={isEditModalOpen} onOpenChange={setIsEditModalOpen}>
        <DialogContent className="w-[calc(100vw-16px)] bg-white max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Edit Class Settings</DialogTitle>
            <DialogDescription>Update details and student capacity limit for {selectedCourse?.name}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <label className="text-sm font-medium">Course Name</label>
              <Input
                placeholder="e.g. Advanced Mathematics"
                value={editCourse.name}
                onChange={(e) => setEditCourse({ ...editCourse, name: e.target.value })}
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">Course Code</label>
              <Input
                placeholder="e.g. MATH-301"
                value={editCourse.code}
                onChange={(e) => setEditCourse({ ...editCourse, code: e.target.value })}
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">Description</label>
              <Input
                placeholder="e.g. Introduction to Calculus"
                value={editCourse.description}
                onChange={(e) => setEditCourse({ ...editCourse, description: e.target.value })}
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">Semester</label>
              <Select
                value={editCourse.semester}
                onValueChange={(v) => setEditCourse({ ...editCourse, semester: v })}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select Semester" />
                </SelectTrigger>
                <SelectContent>
                  {[1, 2, 3, 4, 5, 6, 7, 8].map(s => (
                    <SelectItem key={s} value={s.toString()}>Semester {s}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">Student Capacity Limit (Max Students)</label>
              <Input
                type="number"
                min={1}
                max={1000}
                placeholder="e.g. 60"
                value={editCourse.maxStudents || ''}
                onChange={(e) => setEditCourse({ ...editCourse, maxStudents: parseInt(e.target.value) || 0 })}
              />
              <p className="text-[10px] text-neutral-400">Increase or decrease the maximum allowed enrolled students.</p>
            </div>

            {/* Enrollment Open/Close toggle */}
            <div className="flex items-center justify-between rounded-xl border border-neutral-100 p-3 bg-neutral-50">
              <div>
                <p className="text-sm font-medium text-neutral-800">Enrollment Open</p>
                <p className="text-[10px] text-neutral-400 mt-0.5">Allow students to join via class code</p>
              </div>
              <button
                type="button"
                onClick={() => setEditCourse({ ...editCourse, isEnrollmentOpen: !editCourse.isEnrollmentOpen })}
                className={cn(
                  "relative inline-flex h-6 w-11 items-center rounded-full transition-colors",
                  editCourse.isEnrollmentOpen ? "bg-emerald-500" : "bg-neutral-300"
                )}
              >
                <span className={cn(
                  "inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform",
                  editCourse.isEnrollmentOpen ? "translate-x-6" : "translate-x-1"
                )} />
              </button>
            </div>

            {/* Roll No Required toggle */}
            <div className="flex items-center justify-between rounded-xl border border-neutral-100 p-3 bg-neutral-50">
              <div>
                <p className="text-sm font-medium text-neutral-800">Require Roll Number</p>
                <p className="text-[10px] text-neutral-400 mt-0.5">Students must have a Roll No to join or be enrolled</p>
              </div>
              <button
                type="button"
                onClick={() => setEditCourse({ ...editCourse, requireRollNo: !editCourse.requireRollNo })}
                className={cn(
                  "relative inline-flex h-6 w-11 items-center rounded-full transition-colors",
                  editCourse.requireRollNo ? "bg-primary" : "bg-neutral-300"
                )}
              >
                <span className={cn(
                  "inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform",
                  editCourse.requireRollNo ? "translate-x-6" : "translate-x-1"
                )} />
              </button>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsEditModalOpen(false)}>Cancel</Button>
            <Button onClick={handleUpdateCourse}>Save Changes</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Classroom Modal */}
      <Dialog open={isDeleteModalOpen} onOpenChange={setIsDeleteModalOpen}>
        <DialogContent className="w-[calc(100vw-16px)] max-w-md bg-white max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-destructive">End Classroom?</DialogTitle>
            <DialogDescription>
              This will permanently delete the classroom <strong>{selectedCourse?.name}</strong> and all associated data. This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setIsDeleteModalOpen(false)}>Cancel</Button>
            <Button variant="destructive" onClick={handleDeleteCourse}>End Classroom</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Success Toast ── */}
      {submitSuccess && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[9999] animate-in slide-in-from-bottom fade-in duration-300">
          <div className="flex items-center gap-3 px-5 py-3.5 bg-emerald-600 text-white rounded-2xl shadow-2xl shadow-emerald-600/30">
            <div className="w-8 h-8 rounded-full bg-white/20 flex items-center justify-center">
              <CheckCircle className="w-5 h-5" />
            </div>
            <div>
              <p className="text-sm font-bold">Assignment Submitted!</p>
              <p className="text-xs text-emerald-100">Your submission has been uploaded successfully.</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
