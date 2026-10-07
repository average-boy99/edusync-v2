import React, { useState, useEffect, useCallback, useMemo, useRef, ChangeEvent } from 'react';
import { UserProfile, Course, LibraryBook, BookIssue, LibraryNotification, Batch } from '../types';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  collection, query, where, onSnapshot, getDocs, addDoc, doc, updateDoc,
  deleteDoc, orderBy, getDoc, increment
} from 'firebase/firestore';
import { getCourseStudents } from '../lib/studentsCache';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  BookMarked, Search, Upload, Plus, X, Camera, FileSpreadsheet, Download,
  ChevronDown, ChevronUp, RotateCcw, CheckCircle2, AlertTriangle, Clock,
  BookOpen, Users, Trash2, Edit, Bell, Eye, ArrowRight, RefreshCw, Loader2, Brain,
  Receipt, IndianRupee
} from 'lucide-react';
import { format, differenceInCalendarDays, addDays } from 'date-fns';
import * as XLSX from 'xlsx';
import {
  createLibraryNotification, subscribeToNotifications,
  markNotificationRead, markAllNotificationsRead, checkAndCreateReminders
} from '../lib/libraryNotifications';
import { uploadBookPhoto, extractFromFiles } from '../lib/bookPhotoUpload';
import { extractBookDetails, getBotStats, resetLocalBot, LocalBotResult } from '../lib/localBookBot';

// ─── Helpers ─────────────────────────────────────────────────────────────────

function Toast({ message, type, onClose }: { message: string; type: 'success' | 'error'; onClose: () => void }) {
  useEffect(() => { const t = setTimeout(onClose, 3500); return () => clearTimeout(t); }, [onClose]);
  return (
    <div className={`fixed top-4 right-4 z-[9999] px-4 py-3 rounded-xl shadow-2xl text-sm font-bold flex items-center gap-2 animate-in slide-in-from-right ${type === 'success' ? 'bg-emerald-600 text-white' : 'bg-red-600 text-white'}`}>
      {type === 'success' ? <CheckCircle2 className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
      {message}
      <button onClick={onClose} className="ml-2 opacity-70 hover:opacity-100"><X className="w-3 h-3" /></button>
    </div>
  );
}

function Spinner() {
  return <div className="flex items-center justify-center py-12"><Loader2 className="w-8 h-8 animate-spin text-primary" /></div>;
}

function EmptyState({ icon: Icon, title, subtitle }: { icon: any; title: string; subtitle?: string }) {
  return (
    <div className="flex flex-col items-center justify-center py-16 text-center">
      <div className="w-16 h-16 rounded-2xl bg-neutral-100 flex items-center justify-center mb-4"><Icon className="w-8 h-8 text-neutral-300" /></div>
      <p className="text-sm font-bold text-neutral-500">{title}</p>
      {subtitle && <p className="text-xs text-neutral-400 mt-1">{subtitle}</p>}
    </div>
  );
}

function getDaysLeft(dueDate: string): number {
  return differenceInCalendarDays(new Date(dueDate), new Date());
}

/**
 * Lightweight fuzzy match — returns a numeric score (higher = better match).
 * 0 means no match. Supports partial character sequence matching.
 */
function fuzzyScore(text: string, pattern: string): number {
  if (!pattern) return 1;
  const t = String(text ?? '').toLowerCase();
  const p = String(pattern ?? '').toLowerCase().trim();
  if (!t || !p) return 0;
  if (t.includes(p)) return 100 + (1 / (t.length + 1)); // exact substring gets top score
  let ti = 0, pi = 0, score = 0;
  while (ti < t.length && pi < p.length) {
    if (t[ti] === p[pi]) {
      score++;
      pi++;
    }
    ti++;
  }
  // All pattern chars must be found in order
  if (pi < p.length) return 0;
  // Penalise gap between matches (normalise by text length)
  return (score / p.length) * (score / t.length) * 50;
}

/**
 * Returns items that fuzzy-match the query, sorted by best match first.
 * scorer: (item) => array of strings to match against
 */
function fuzzyFilter<T>(items: T[], query: string, scorer: (item: T) => string[]): T[] {
  if (!query.trim()) return items;
  const THRESHOLD = 0.15;
  return items
    .map(item => ({ item, score: Math.max(...scorer(item).map(s => fuzzyScore(s, query))) }))
    .filter(({ score }) => score >= THRESHOLD)
    .sort((a, b) => b.score - a.score)
    .map(({ item }) => item);
}

function getStatusColor(daysLeft: number): string {
  if (daysLeft <= 0) return 'bg-red-50 border-red-200';
  if (daysLeft <= 2) return 'bg-amber-50 border-amber-200';
  return 'bg-emerald-50 border-emerald-200';
}

function StatusBadge({ status, daysLeft }: { status: BookIssue['status']; daysLeft?: number }) {
  if (status === 'returned') return <Badge className="bg-neutral-100 text-neutral-600 text-[10px]">Returned</Badge>;
  if (status === 'overdue' || (daysLeft !== undefined && daysLeft <= 0))
    return <Badge className="bg-red-100 text-red-700 text-[10px]">Overdue</Badge>;
  if (status === 'reissued') return <Badge className="bg-blue-100 text-blue-700 text-[10px]">Reissued</Badge>;
  if (daysLeft !== undefined && daysLeft <= 2) return <Badge className="bg-amber-100 text-amber-700 text-[10px]">Due Soon</Badge>;
  return <Badge className="bg-emerald-100 text-emerald-700 text-[10px]">Issued</Badge>;
}

// ─── Main Component ──────────────────────────────────────────────────────────

export default function LibraryPage({ profile }: { profile: UserProfile | null }) {
  const isAdmin     = profile?.role === 'admin';
  const isLibrarian = profile?.role === 'librarian';
  const isTeacher   = profile?.role === 'teacher';

  // Admin & librarian: know immediately — no async needed
  // Teacher: check if assigned as Library Officer (null = still loading)
  const [assignedTeacherId, setAssignedTeacherId] = useState<string | null>(
    isTeacher ? null : undefined as any
  );

  useEffect(() => {
    if (!isTeacher) return;
    getDoc(doc(db, 'system', 'config'))
      .then(snap => setAssignedTeacherId(snap.exists() ? (snap.data().libraryTeacherId || '') : ''))
      .catch(() => setAssignedTeacherId(''));
  }, [isTeacher]);

  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);

  if (!profile) return <Spinner />;

  // While checking teacher assignment — show spinner briefly only for teachers
  if (isTeacher && assignedTeacherId === null) return <Spinner />;

  const hasManagementAccess =
    isAdmin || isLibrarian ||
    (isTeacher && !!assignedTeacherId && profile.uid === assignedTeacherId);

  return (
    <div className="p-4 md:p-6 space-y-6 max-w-7xl mx-auto">
      {toast && <Toast {...toast} onClose={() => setToast(null)} />}
      <div className="flex items-center gap-3 mb-2">
        <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center">
          <BookMarked className="w-5 h-5 text-primary" />
        </div>
        <div>
          <h1 className="text-xl font-black text-neutral-900 tracking-tight">Library</h1>
          <p className="text-xs text-neutral-500">
            {hasManagementAccess ? 'Manage books, issues & returns' : 'Browse available books in the library'}
          </p>
        </div>
      </div>
      {hasManagementAccess ? (
        <TeacherView profile={profile} setToast={setToast} />
      ) : (
        <StudentView profile={profile} setToast={setToast} />
      )}
    </div>
  );
}


// ═══════════════════════════════════════════════════════════════════════════════
// TEACHER / ADMIN VIEW  — lazy tab rendering (only active tab's data is fetched)
// ═══════════════════════════════════════════════════════════════════════════════

function TeacherView({ profile, setToast }: { profile: UserProfile; setToast: (t: { message: string; type: 'success' | 'error' } | null) => void }) {
  const [activeTab, setActiveTab] = useState('issue');
  return (
    <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
      <TabsList className="flex w-full overflow-x-auto gap-0.5 px-0.5 py-0.5 h-auto">
        <TabsTrigger value="issue"          className="flex-1 min-w-0 px-2 py-2 text-xs sm:text-sm whitespace-nowrap">📚 <span className="hidden sm:inline">Issue Book</span><span className="sm:hidden"> Issue</span></TabsTrigger>
        <TabsTrigger value="issue_teacher"  className="flex-1 min-w-0 px-2 py-2 text-xs sm:text-sm whitespace-nowrap">👩‍🏫 <span className="hidden sm:inline">Issue to Teacher</span><span className="sm:hidden"> Teacher</span></TabsTrigger>
        <TabsTrigger value="catalog"        className="flex-1 min-w-0 px-2 py-2 text-xs sm:text-sm whitespace-nowrap">📖 <span className="hidden sm:inline">Catalog</span><span className="sm:hidden"> Cat.</span></TabsTrigger>
        <TabsTrigger value="active"         className="flex-1 min-w-0 px-2 py-2 text-xs sm:text-sm whitespace-nowrap">🔄 <span className="hidden sm:inline">Active Issues</span><span className="sm:hidden"> Active</span></TabsTrigger>
        <TabsTrigger value="history"        className="flex-1 min-w-0 px-2 py-2 text-xs sm:text-sm whitespace-nowrap">📊 <span className="hidden sm:inline">History</span><span className="sm:hidden"> Hist.</span></TabsTrigger>
      </TabsList>
      {/* Lazy rendering: only the active tab mounts — prevents all onSnapshot from firing at once */}
      <TabsContent value="issue">         {activeTab === 'issue'         && <IssueBookTab       profile={profile} setToast={setToast} />}</TabsContent>
      <TabsContent value="issue_teacher"> {activeTab === 'issue_teacher' && <IssueToTeacherTab   profile={profile} setToast={setToast} />}</TabsContent>
      <TabsContent value="catalog">       {activeTab === 'catalog'       && <CatalogTab          profile={profile} setToast={setToast} />}</TabsContent>
      <TabsContent value="active">        {activeTab === 'active'        && <ActiveIssuesTab      profile={profile} setToast={setToast} />}</TabsContent>
      <TabsContent value="history">       {activeTab === 'history'       && <HistoryTab           profile={profile} setToast={setToast} />}</TabsContent>
    </Tabs>
  );
}

// ─── ISSUE BOOK TAB ──────────────────────────────────────────────────────────

function IssueBookTab({ profile, setToast }: { profile: UserProfile; setToast: any }) {
  const [batches, setBatches] = useState<Batch[]>([]);
  const [selectedBatchId, setSelectedBatchId] = useState('');
  const [students, setStudents] = useState<UserProfile[]>([]);
  const [selectedStudent, setSelectedStudent] = useState<UserProfile | null>(null);
  const [bookSearch, setBookSearch] = useState('');
  const [books, setBooks] = useState<LibraryBook[]>([]);
  const [selectedBook, setSelectedBook] = useState<LibraryBook | null>(null);
  const [issuing, setIssuing] = useState(false);
  const [step, setStep] = useState(1);
  const [loadingStudents, setLoadingStudents] = useState(false);
  const [studentSearch, setStudentSearch] = useState('');

  // Fetch active batches
  useEffect(() => {
    const unsub = onSnapshot(collection(db, 'batches'), snap => {
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() } as Batch));
      list.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      setBatches(list.filter(b => (b as any).status !== 'archived'));
    });
    return unsub;
  }, []);

  // Fetch students when batch selected
  useEffect(() => {
    if (!selectedBatchId) { setStudents([]); return; }
    const batch = batches.find(b => b.id === selectedBatchId);
    if (!batch || !batch.studentIds?.length) { setStudents([]); return; }
    setLoadingStudents(true);
    // Fetch student profiles for all UIDs in this batch
    const q = query(collection(db, 'users'), where('role', '==', 'student'));
    getDocs(q).then(snap => {
      const batchStudentSet = new Set(batch.studentIds);
      const list = snap.docs
        .map(d => ({ uid: d.id, ...d.data() } as UserProfile))
        .filter(s => batchStudentSet.has(s.uid));
      setStudents(list);
      setLoadingStudents(false);
    }).catch(() => setLoadingStudents(false));
  }, [selectedBatchId, batches]);

  // Fetch available books for search
  useEffect(() => {
    const unsub = onSnapshot(collection(db, 'libraryBooks'), snap => {
      setBooks(snap.docs.map(d => ({ id: d.id, ...d.data() } as LibraryBook)));
    });
    return unsub;
  }, []);

  const filteredBooks = useMemo(() => {
    const available = books.filter(b => b.availableCopies > 0);
    if (!bookSearch.trim()) return available;
    return fuzzyFilter<LibraryBook>(available, bookSearch, (b: LibraryBook) => [
      b.title || '',
      b.sessionNumber || '',
      ...(b.authors || []),
    ]);
  }, [books, bookSearch]);

  // Filter students by search (fuzzy)
  const filteredStudents = useMemo(() => {
    if (!studentSearch.trim()) return students;
    return fuzzyFilter<UserProfile>(students, studentSearch, (s: UserProfile) => [
      s.name,
      s.email,
      s.studentId || '',
    ]);
  }, [students, studentSearch]);

  const selectedBatch = batches.find(b => b.id === selectedBatchId);

  const handleIssue = async () => {
    if (!selectedStudent || !selectedBook || issuing) return;
    setIssuing(true);
    try {
      const dueDate = addDays(new Date(), 15).toISOString();
      const batchName = selectedBatch?.batchName || (selectedBatch as any)?.name || '';
      await addDoc(collection(db, 'bookIssues'), {
        bookId: selectedBook.id,
        bookTitle: selectedBook.title,
        bookAuthors: selectedBook.authors,
        sessionNumber: selectedBook.sessionNumber,
        studentId: selectedStudent.uid,
        studentName: selectedStudent.name,
        studentRollNo: selectedStudent.studentId || '',
        studentEmail: selectedStudent.email || '',
        courseId: selectedBatchId,
        courseName: batchName,
        issuedBy: profile.uid,
        issuedAt: new Date().toISOString(),
        dueDate,
        status: 'issued',
        renewCount: 0,
      });
      const bookRef = doc(db, 'libraryBooks', selectedBook.id);
      await updateDoc(bookRef, { availableCopies: increment(-1) });
      await createLibraryNotification({
        recipientId: selectedStudent.uid,
        recipientEmail: selectedStudent.email || '',
        studentName: selectedStudent.name,
        bookTitle: selectedBook.title,
        bookAuthors: selectedBook.authors,
        dueDate: format(new Date(dueDate), 'dd MMM yyyy'),
        daysLeft: 15,
        type: 'book_issued',
      });
      setToast({ message: `Book issued to ${selectedStudent.name}`, type: 'success' });
      setSelectedStudent(null); setSelectedBook(null); setBookSearch(''); setStep(1);
    } catch (err) {
      console.error(err);
      setToast({ message: 'Failed to issue book', type: 'error' });
    } finally { setIssuing(false); }
  };

  return (
    <div className="space-y-4">
      {/* Step indicators — compact on mobile */}
      <div className="flex items-center gap-1 sm:gap-2 text-xs font-bold overflow-x-auto pb-1">
        {['Batch', 'Student', 'Book', 'Confirm'].map((label, i) => (
          <div key={i} className="flex items-center gap-1 shrink-0">
            <div className={`w-5 h-5 sm:w-6 sm:h-6 rounded-full flex items-center justify-center text-[9px] sm:text-[10px] font-black ${step > i + 1 ? 'bg-emerald-500 text-white' : step === i + 1 ? 'bg-primary text-white' : 'bg-neutral-200 text-neutral-400'}`}>{i + 1}</div>
            <span className={`hidden sm:inline ${step === i + 1 ? 'text-primary' : 'text-neutral-400'}`}>{label}</span>
            {i < 3 && <ArrowRight className="w-2.5 h-2.5 text-neutral-300 mx-0.5" />}
          </div>
        ))}
      </div>

      {/* Step 1: Select Batch */}
      <Card className="border rounded-2xl">
        <CardHeader className="pb-3"><CardTitle className="text-sm">1. Select Batch</CardTitle></CardHeader>
        <CardContent>
          <Select value={selectedBatchId} onValueChange={v => { setSelectedBatchId(v); setSelectedStudent(null); setSelectedBook(null); setStudentSearch(''); setStep(2); }}>
            <SelectTrigger>
              <SelectValue placeholder="Choose a batch...">
                {selectedBatch
                  ? `${selectedBatch.batchName || (selectedBatch as any)?.name} ${selectedBatch.programName ? `(${selectedBatch.programName})` : ''} — Sem ${selectedBatch.semester || (selectedBatch as any)?.currentSemester} (${selectedBatch.studentIds?.length || 0} students)`
                  : 'Choose a batch...'}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {batches.length === 0 ? (
                <SelectItem value="__none" disabled>No batches available</SelectItem>
              ) : batches.map(b => (
                <SelectItem key={b.id} value={b.id}>
                  {b.batchName || (b as any)?.name} {b.programName ? `(${b.programName})` : ''} — Sem {b.semester || (b as any)?.currentSemester} ({b.studentIds?.length || 0} students)
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </CardContent>
      </Card>

      {/* Step 2: Select Student */}
      {selectedBatchId && (
        <Card className="border rounded-2xl">
          <CardHeader className="pb-3">
            <CardTitle className="text-sm">2. Select Student</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {/* Student search */}
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-neutral-400" />
              <Input
                placeholder="Search student by name, email, or roll no..."
                value={studentSearch}
                onChange={e => setStudentSearch(e.target.value)}
                className="pl-9"
              />
            </div>
            {loadingStudents ? <Spinner /> : filteredStudents.length === 0 ? (
              <EmptyState icon={Users} title={students.length === 0 ? "No students in this batch" : "No students match search"} />
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-44 sm:max-h-60 overflow-y-auto">
                {filteredStudents.map(s => (
                  <button key={s.uid} onClick={() => { setSelectedStudent(s); setStep(3); }}
                    className={`flex items-center gap-3 p-3 rounded-xl border text-left transition-all ${selectedStudent?.uid === s.uid ? 'border-primary bg-primary/5 ring-2 ring-primary/20' : 'border-neutral-100 hover:border-primary/30 hover:bg-neutral-50'}`}>
                    <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center text-xs font-black text-primary">{s.name?.charAt(0)}</div>
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-neutral-900 truncate">{s.name}</p>
                      <p className="text-[10px] text-neutral-400 font-mono">{s.studentId || s.email}</p>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Step 3: Search & Select Book */}
      {selectedStudent && (
        <Card className="border rounded-2xl">
          <CardHeader className="pb-3"><CardTitle className="text-sm">3. Search Book</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-neutral-400" />
              <Input placeholder="Search by title, author, or accession number..." value={bookSearch} onChange={e => setBookSearch(e.target.value)} className="pl-9" />
            </div>
            <div className="grid grid-cols-1 gap-2 max-h-60 overflow-y-auto">
              {filteredBooks.length === 0 ? (
                <p className="text-xs text-neutral-400 text-center py-4">No available books found</p>
              ) : filteredBooks.map(b => (
                <button key={b.id} onClick={() => { setSelectedBook(b); setStep(4); }}
                  className={`flex items-center gap-3 p-3 rounded-xl border text-left transition-all ${selectedBook?.id === b.id ? 'border-primary bg-primary/5 ring-2 ring-primary/20' : 'border-neutral-100 hover:border-primary/30'}`}>
                  {b.photos?.[0] ? (
                    <img src={b.photos[0]} className="w-10 h-14 rounded-lg object-cover shrink-0" alt="" />
                  ) : (
                    <div className="w-10 h-14 rounded-lg bg-neutral-100 flex items-center justify-center shrink-0"><BookOpen className="w-4 h-4 text-neutral-300" /></div>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold text-neutral-900 truncate">{b.title}</p>
                    <p className="text-[10px] text-neutral-500">{(b.authors || []).join(', ')}</p>
                    <p className="text-[10px] text-neutral-400 font-mono">#{b.sessionNumber}</p>
                  </div>
                  <Badge className="bg-emerald-100 text-emerald-700 text-[10px] shrink-0">Available</Badge>
                </button>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Step 4: Confirm */}
      {selectedBook && selectedStudent && (
        <Card className="border-2 border-primary/30 rounded-2xl bg-primary/5">
          <CardHeader className="pb-3"><CardTitle className="text-sm text-primary">4. Confirm Issue</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div><span className="text-neutral-400">Student</span><p className="font-bold text-neutral-900">{selectedStudent.name}</p></div>
              <div><span className="text-neutral-400">Roll No</span><p className="font-bold text-neutral-900">{selectedStudent.studentId || 'N/A'}</p></div>
              <div><span className="text-neutral-400">Book</span><p className="font-bold text-neutral-900">{selectedBook.title}</p></div>
              <div><span className="text-neutral-400">Author(s)</span><p className="font-bold text-neutral-900">{selectedBook.authors.join(', ')}</p></div>
              <div><span className="text-neutral-400">Batch</span><p className="font-bold text-neutral-900">{selectedBatch?.batchName || (selectedBatch as any)?.name || '—'}</p></div>
              <div><span className="text-neutral-400">Due Date</span><p className="font-bold text-emerald-700">{format(addDays(new Date(), 15), 'dd MMM yyyy')}</p></div>
            </div>
            <Button onClick={handleIssue} disabled={issuing} className="w-full rounded-xl">
              {issuing ? <><Loader2 className="w-4 h-4 animate-spin mr-2" />Issuing...</> : <><CheckCircle2 className="w-4 h-4 mr-2" />Confirm Issue</>}
            </Button>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

// ─── ISSUE TO TEACHER TAB ────────────────────────────────────────────────────

function IssueToTeacherTab({ profile, setToast }: { profile: UserProfile; setToast: any }) {
  const [teachers, setTeachers] = useState<UserProfile[]>([]);
  const [teacherSearch, setTeacherSearch] = useState('');
  const [selectedTeacher, setSelectedTeacher] = useState<UserProfile | null>(null);
  const [books, setBooks] = useState<LibraryBook[]>([]);
  const [bookSearch, setBookSearch] = useState('');
  const [selectedBook, setSelectedBook] = useState<LibraryBook | null>(null);
  const [dueDays, setDueDays] = useState(30); // default 30 days for teachers
  const [issuing, setIssuing] = useState(false);
  const [loadingTeachers, setLoadingTeachers] = useState(true);
  const [step, setStep] = useState(1);

  // Fetch all approved teachers
  useEffect(() => {
    getDocs(query(collection(db, 'users'), where('role', '==', 'teacher')))
      .then(snap => {
        const list = snap.docs
          .map(d => ({ uid: d.id, ...d.data() } as UserProfile))
          .filter(t => t.teacherStatus !== 'pending' && t.teacherStatus !== 'rejected');
        list.sort((a, b) => a.name.localeCompare(b.name));
        setTeachers(list);
        setLoadingTeachers(false);
      })
      .catch(() => setLoadingTeachers(false));
  }, []);

  // Fetch available books
  useEffect(() => {
    const unsub = onSnapshot(collection(db, 'libraryBooks'), snap => {
      setBooks(snap.docs.map(d => ({ id: d.id, ...d.data() } as LibraryBook)));
    });
    return unsub;
  }, []);

  const filteredTeachers = useMemo(() => {
    if (!teacherSearch.trim()) return teachers;
    return fuzzyFilter<UserProfile>(teachers, teacherSearch, (t: UserProfile) => [
      t.name,
      t.email,
      t.department || '',
      t.stream || '',
    ]);
  }, [teachers, teacherSearch]);

  const filteredBooks = useMemo(() => {
    const available = books.filter(b => b.availableCopies > 0);
    if (!bookSearch.trim()) return available;
    return fuzzyFilter<LibraryBook>(available, bookSearch, (b: LibraryBook) => [
      b.title || '',
      b.sessionNumber || '',
      ...(b.authors || []),
    ]);
  }, [books, bookSearch]);

  const handleIssue = async () => {
    if (!selectedTeacher || !selectedBook || issuing) return;
    setIssuing(true);
    try {
      const dueDate = addDays(new Date(), dueDays).toISOString();
      await addDoc(collection(db, 'bookIssues'), {
        bookId: selectedBook.id,
        bookTitle: selectedBook.title,
        bookAuthors: selectedBook.authors,
        sessionNumber: selectedBook.sessionNumber,
        // Kept for schema compatibility — teacher uid fills both fields
        studentId: selectedTeacher.uid,
        studentName: selectedTeacher.name,
        studentRollNo: '',
        studentEmail: selectedTeacher.email || '',
        courseId: '',
        courseName: '',
        // Teacher-specific fields
        issuedToTeacher: true,
        teacherId: selectedTeacher.uid,
        teacherName: selectedTeacher.name,
        teacherEmail: selectedTeacher.email || '',
        teacherDepartment: selectedTeacher.department || selectedTeacher.stream || '',
        issuedBy: profile.uid,
        issuedAt: new Date().toISOString(),
        dueDate,
        status: 'issued',
        renewCount: 0,
      });
      const bookRef = doc(db, 'libraryBooks', selectedBook.id);
      await updateDoc(bookRef, { availableCopies: increment(-1) });
      // Notify the teacher
      await createLibraryNotification({
        recipientId: selectedTeacher.uid,
        recipientEmail: selectedTeacher.email || '',
        studentName: selectedTeacher.name,
        bookTitle: selectedBook.title,
        bookAuthors: selectedBook.authors,
        dueDate: format(new Date(dueDate), 'dd MMM yyyy'),
        daysLeft: dueDays,
        type: 'book_issued',
      });
      setToast({ message: `Book issued to ${selectedTeacher.name}`, type: 'success' });
      setSelectedTeacher(null);
      setSelectedBook(null);
      setBookSearch('');
      setTeacherSearch('');
      setStep(1);
    } catch (err) {
      console.error(err);
      setToast({ message: 'Failed to issue book to teacher', type: 'error' });
    } finally {
      setIssuing(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Info banner */}
      <div className="flex items-start gap-2.5 px-4 py-3 rounded-2xl bg-indigo-50 border border-indigo-100 text-xs text-indigo-800">
        <span className="text-base leading-none mt-0.5">👩‍🏫</span>
        <p>Issue library books directly to <strong>faculty members</strong>. Teachers get a 30-day default loan period (adjustable below).</p>
      </div>

      {/* Step indicators */}
      <div className="flex items-center gap-1 sm:gap-2 text-xs font-bold overflow-x-auto pb-1">
        {['Teacher', 'Book', 'Confirm'].map((label, i) => (
          <div key={i} className="flex items-center gap-1 shrink-0">
            <div className={`w-5 h-5 sm:w-6 sm:h-6 rounded-full flex items-center justify-center text-[9px] sm:text-[10px] font-black ${step > i + 1 ? 'bg-emerald-500 text-white' : step === i + 1 ? 'bg-indigo-600 text-white' : 'bg-neutral-200 text-neutral-400'}`}>{i + 1}</div>
            <span className={`hidden sm:inline ${step === i + 1 ? 'text-indigo-600' : 'text-neutral-400'}`}>{label}</span>
            {i < 2 && <ArrowRight className="w-2.5 h-2.5 text-neutral-300 mx-0.5" />}
          </div>
        ))}
      </div>

      {/* Step 1: Select Teacher */}
      <Card className="border rounded-2xl">
        <CardHeader className="pb-3"><CardTitle className="text-sm">1. Select Teacher</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-neutral-400" />
            <Input
              placeholder="Search teacher by name, email, or department..."
              value={teacherSearch}
              onChange={e => setTeacherSearch(e.target.value)}
              className="pl-9"
            />
          </div>
          {loadingTeachers ? <Spinner /> : filteredTeachers.length === 0 ? (
            <EmptyState icon={Users} title={teachers.length === 0 ? 'No teachers found' : 'No teachers match search'} />
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-56 overflow-y-auto">
              {filteredTeachers.map(t => (
                <button key={t.uid} onClick={() => { setSelectedTeacher(t); setStep(2); }}
                  className={`flex items-center gap-3 p-3 rounded-xl border text-left transition-all ${selectedTeacher?.uid === t.uid ? 'border-indigo-500 bg-indigo-50 ring-2 ring-indigo-200' : 'border-neutral-100 hover:border-indigo-200 hover:bg-indigo-50/40'}`}>
                  <div className="w-9 h-9 rounded-full bg-indigo-100 flex items-center justify-center text-xs font-black text-indigo-700 shrink-0">
                    {t.name?.charAt(0)}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-neutral-900 truncate">{t.name}</p>
                    <p className="text-[10px] text-neutral-400 truncate">{t.email}</p>
                    {(t.department || t.stream) && (
                      <p className="text-[10px] text-indigo-600 font-medium truncate">{t.department || t.stream}</p>
                    )}
                  </div>
                </button>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Step 2: Select Book */}
      {selectedTeacher && (
        <Card className="border rounded-2xl">
          <CardHeader className="pb-3"><CardTitle className="text-sm">2. Search Book</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-neutral-400" />
              <Input placeholder="Search by title, author, or accession number..." value={bookSearch} onChange={e => setBookSearch(e.target.value)} className="pl-9" />
            </div>
            <div className="grid grid-cols-1 gap-2 max-h-60 overflow-y-auto">
              {filteredBooks.length === 0 ? (
                <p className="text-xs text-neutral-400 text-center py-4">No available books found</p>
              ) : filteredBooks.map(b => (
                <button key={b.id} onClick={() => { setSelectedBook(b); setStep(3); }}
                  className={`flex items-center gap-3 p-3 rounded-xl border text-left transition-all ${selectedBook?.id === b.id ? 'border-indigo-500 bg-indigo-50 ring-2 ring-indigo-200' : 'border-neutral-100 hover:border-indigo-200'}`}>
                  {b.photos?.[0] ? (
                    <img src={b.photos[0]} className="w-10 h-14 rounded-lg object-cover shrink-0" alt="" />
                  ) : (
                    <div className="w-10 h-14 rounded-lg bg-neutral-100 flex items-center justify-center shrink-0"><BookOpen className="w-4 h-4 text-neutral-300" /></div>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold text-neutral-900 truncate">{b.title}</p>
                    <p className="text-[10px] text-neutral-500">{(b.authors || []).join(', ')}</p>
                    <p className="text-[10px] text-neutral-400 font-mono">#{b.sessionNumber}</p>
                  </div>
                  <Badge className="bg-emerald-100 text-emerald-700 text-[10px] shrink-0">Available</Badge>
                </button>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Step 3: Confirm */}
      {selectedBook && selectedTeacher && (
        <Card className="border-2 border-indigo-300 rounded-2xl bg-indigo-50/50">
          <CardHeader className="pb-3"><CardTitle className="text-sm text-indigo-700">3. Confirm Issue to Teacher</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div><span className="text-neutral-400">Teacher</span><p className="font-bold text-neutral-900">{selectedTeacher.name}</p></div>
              <div><span className="text-neutral-400">Email</span><p className="font-bold text-neutral-900 truncate">{selectedTeacher.email}</p></div>
              {(selectedTeacher.department || selectedTeacher.stream) && (
                <div><span className="text-neutral-400">Department</span><p className="font-bold text-neutral-900">{selectedTeacher.department || selectedTeacher.stream}</p></div>
              )}
              <div><span className="text-neutral-400">Book</span><p className="font-bold text-neutral-900">{selectedBook.title}</p></div>
              <div><span className="text-neutral-400">Author(s)</span><p className="font-bold text-neutral-900">{selectedBook.authors.join(', ')}</p></div>
            </div>

            {/* Adjustable loan period */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-neutral-700">Loan Period (days)</label>
              <div className="flex items-center gap-3">
                <input
                  type="range" min={7} max={90} step={1}
                  value={dueDays}
                  onChange={e => setDueDays(Number(e.target.value))}
                  className="flex-1 accent-indigo-600"
                />
                <span className="w-20 text-center text-sm font-black text-indigo-700 bg-indigo-100 rounded-xl py-1">
                  {dueDays} days
                </span>
              </div>
              <p className="text-[10px] text-neutral-400">
                Due date: <strong className="text-emerald-700">{format(addDays(new Date(), dueDays), 'dd MMM yyyy')}</strong>
              </p>
            </div>

            <Button onClick={handleIssue} disabled={issuing} className="w-full rounded-xl bg-indigo-600 hover:bg-indigo-700">
              {issuing ? <><Loader2 className="w-4 h-4 animate-spin mr-2" />Issuing...</> : <><CheckCircle2 className="w-4 h-4 mr-2" />Confirm Issue to Teacher</>}
            </Button>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

// ─── CATALOG TAB ─────────────────────────────────────────────────────────────


function CatalogTab({ profile, setToast }: { profile: UserProfile; setToast: any }) {
  const [books, setBooks] = useState<LibraryBook[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [showAddModal, setShowAddModal] = useState(false);
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [editingBook, setEditingBook] = useState<LibraryBook | null>(null);
  const [botStats, setBotStats] = useState<{ totalLearned: number; localHits: number; geminiCalls: number; hitRate: string } | null>(null);

  useEffect(() => {
    const unsub = onSnapshot(collection(db, 'libraryBooks'), snap => {
      setBooks(snap.docs.map(d => ({ id: d.id, ...d.data() } as LibraryBook)));
      setLoading(false);
    });
    return unsub;
  }, []);

  useEffect(() => { getBotStats().then(setBotStats).catch(() => {}); }, [showAddModal]);

  const filtered = useMemo(() => {
    if (!search.trim()) return books;
    return fuzzyFilter<LibraryBook>(books, search, (b: LibraryBook) => [
      b.title || '',
      b.sessionNumber || '',
      ...(b.authors || []),
    ]);
  }, [books, search]);

  const handleDelete = async (bookId: string) => {
    if (!confirm('Delete this book from the catalog?')) return;
    try { await deleteDoc(doc(db, 'libraryBooks', bookId)); setToast({ message: 'Book deleted', type: 'success' }); }
    catch { setToast({ message: 'Failed to delete', type: 'error' }); }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 flex-wrap">
        <Button onClick={() => { setEditingBook(null); setShowAddModal(true); }} className="rounded-xl"><Plus className="w-4 h-4 mr-1" />Add Book</Button>
        <Button variant="outline" onClick={() => setShowUploadModal(true)} className="rounded-xl"><Upload className="w-4 h-4 mr-1" />Upload Excel</Button>
      </div>
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-neutral-400" />
        <Input placeholder="Search books..." value={search} onChange={e => setSearch(e.target.value)} className="pl-9" />
      </div>
      {loading ? <Spinner /> : filtered.length === 0 ? (
        <EmptyState icon={BookOpen} title="No books in catalog" subtitle="Add books manually or upload an Excel file" />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {filtered.map(b => (
            <Card key={b.id} className="border rounded-2xl hover:shadow-md transition-shadow">
              <CardContent className="p-4">
                <div className="flex gap-3">
                  {b.photos?.[0] ? <img src={b.photos[0]} className="w-12 h-16 rounded-lg object-cover shrink-0" alt="" /> :
                    <div className="w-12 h-16 rounded-lg bg-neutral-100 flex items-center justify-center shrink-0"><BookOpen className="w-5 h-5 text-neutral-300" /></div>}
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold text-neutral-900 truncate">{b.title}</p>
                    <p className="text-[10px] text-neutral-500 truncate">{(b.authors || []).join(', ')}</p>
                    <p className="text-[10px] text-neutral-400 font-mono">#{b.sessionNumber}</p>
                    {(b.almiraNumber || b.shelfNumber) && <p className="text-[10px] text-neutral-400">Almira: {b.almiraNumber || '—'} · Shelf: {b.shelfNumber || '—'}</p>}
                    <Badge className={`mt-1 text-[10px] ${b.availableCopies > 0 ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700'}`}>{b.availableCopies > 0 ? 'Available' : 'Issued'}</Badge>
                  </div>
                </div>
                <div className="flex gap-2 mt-3">
                  <Button variant="outline" size="sm" className="flex-1 rounded-lg text-xs" onClick={() => { setEditingBook(b); setShowAddModal(true); }}><Edit className="w-3 h-3 mr-1" />Edit</Button>
                  <Button variant="outline" size="sm" className="rounded-lg text-xs text-red-600 hover:bg-red-50" onClick={() => handleDelete(b.id)}><Trash2 className="w-3 h-3" /></Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
      {botStats && (
        <div className="flex items-center gap-2 text-[10px] text-neutral-400 pt-2 border-t">
          <Brain className="w-3 h-3" />
          <span>Local bot: <strong>{botStats.totalLearned}</strong> books learned · Hit rate: <strong>{botStats.hitRate}</strong> · <strong>{botStats.localHits}</strong> API calls saved</span>
          <button onClick={() => { resetLocalBot().then(() => getBotStats().then(setBotStats)); }} className="text-red-400 hover:text-red-600 underline ml-auto">Reset</button>
        </div>
      )}
      {showAddModal && <AddBookModal profile={profile} editBook={editingBook} onClose={() => { setShowAddModal(false); setEditingBook(null); }} setToast={setToast} />}
      {showUploadModal && <BulkUploadModal profile={profile} onClose={() => setShowUploadModal(false)} setToast={setToast} />}
    </div>
  );
}

// ─── ADD / EDIT BOOK MODAL ───────────────────────────────────────────────────

function AddBookModal({ profile, editBook, onClose, setToast }: { profile: UserProfile; editBook: LibraryBook | null; onClose: () => void; setToast: any }) {
  const [sessionNumber, setSessionNumber] = useState(editBook?.sessionNumber || '');
  const [title, setTitle] = useState(editBook?.title || '');
  const [authors, setAuthors] = useState<string[]>(editBook?.authors || ['']);
  const [almiraNumber, setAlmiraNumber] = useState(editBook?.almiraNumber || '');
  const [shelfNumber, setShelfNumber] = useState(editBook?.shelfNumber || '');
  const [photos, setPhotos] = useState<string[]>(editBook?.photos || []);
  const [photoFiles, setPhotoFiles] = useState<File[]>([]);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [aiResult, setAiResult] = useState<LocalBotResult | null>(null);
  const [extracting, setExtracting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handlePhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || photos.length >= 4) return;
    setUploading(true);
    try {
      const url = await uploadBookPhoto(file);
      setPhotos(prev => [...prev, url]);
      setPhotoFiles(prev => [...prev, file]);
    } catch { setToast({ message: 'Photo upload failed', type: 'error' }); }
    finally { setUploading(false); if (fileInputRef.current) fileInputRef.current.value = ''; }
  };

  const removePhoto = (idx: number) => {
    setPhotos(prev => prev.filter((_, i) => i !== idx));
    setPhotoFiles(prev => prev.filter((_, i) => i !== idx));
  };

  const handleAutoFill = async (forceGemini = false) => {
    if (photoFiles.length === 0) return;
    setExtracting(true);
    try {
      // If forceGemini, clear the local bot cache for this session first
      if (forceGemini) await resetLocalBot();
      const result = await extractBookDetails(photoFiles, extractFromFiles);
      setAiResult(result);
      if (result.data.title) setTitle(result.data.title);
      if (result.data.authors?.length) setAuthors(result.data.authors);
      if (result.data.sessionNumber) setSessionNumber(result.data.sessionNumber);

      if (result.data.title || result.data.sessionNumber) {
        setToast({
          message: `Auto-filled from ${result.source === 'local' ? 'Local Bot' : 'Gemini AI'} (${result.confidence}%)`,
          type: 'success'
        });
      } else {
        setToast({
          message: 'Could not extract details from photos. Please enter manually or click Re-scan.',
          type: 'error'
        });
      }
    } catch (err: any) {
      console.error('Auto-fill error:', err);
      setToast({ message: 'Auto-fill failed: ' + (err?.message || 'Unknown error'), type: 'error' });
    } finally {
      setExtracting(false);
    }
  };

  // Auto-trigger when photos are added and essential fields are still missing
  useEffect(() => {
    if (photoFiles.length > 0 && (!title || !sessionNumber)) {
      handleAutoFill();
    }
  }, [photoFiles.length]);


  const handleSave = async () => {
    if (!sessionNumber.trim() || !title.trim() || authors.filter(a => a.trim()).length === 0) {
      setToast({ message: 'Accession Number, Title and at least one Author are required', type: 'error' }); return;
    }
    setSaving(true);
    try {
      const uid = profile?.uid || auth.currentUser?.uid || 'anonymous';
      const data = {
        sessionNumber: sessionNumber.trim(),
        title: title.trim(),
        authors: authors.filter(a => a.trim()),
        almiraNumber: almiraNumber.trim() || null,
        shelfNumber: shelfNumber.trim() || null,
        photos: photos || [],
      };
      if (editBook) {
        await updateDoc(doc(db, 'libraryBooks', editBook.id), data);
      } else {
        await addDoc(collection(db, 'libraryBooks'), {
          ...data,
          availableCopies: 1,
          addedBy: uid,
          addedAt: new Date().toISOString()
        });
      }
      setToast({ message: editBook ? 'Book updated' : 'Book added', type: 'success' });
      onClose();
    } catch (err: any) {
      console.error('Failed to save book:', err);
      const errMsg = err?.message || err?.code || 'Failed to save book';
      setToast({ message: `Failed to save: ${errMsg}`, type: 'error' });
    }
    finally { setSaving(false); }
  };

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={onClose} />
      <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto z-10 p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold">{editBook ? 'Edit Book' : 'Add New Book'}</h3>
          <button onClick={onClose} className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-neutral-100"><X className="w-4 h-4" /></button>
        </div>

        {/* Photos */}
        <div>
          <p className="text-xs font-bold text-neutral-600 mb-2">📷 Book Photos (max 4)</p>
          <div className="grid grid-cols-4 gap-2">
            {photos.map((url, i) => (
              <div key={i} className="relative aspect-[3/4] rounded-lg overflow-hidden border">
                <img src={url} className="w-full h-full object-cover" alt="" />
                <button onClick={() => removePhoto(i)} className="absolute top-1 right-1 w-5 h-5 rounded-full bg-red-500 text-white flex items-center justify-center"><X className="w-3 h-3" /></button>
              </div>
            ))}
            {photos.length < 4 && (
              <button onClick={() => fileInputRef.current?.click()} disabled={uploading}
                className="aspect-[3/4] rounded-lg border-2 border-dashed border-neutral-200 flex flex-col items-center justify-center text-neutral-400 hover:border-primary hover:text-primary transition-colors">
                {uploading ? <Loader2 className="w-5 h-5 animate-spin" /> : <><Camera className="w-5 h-5" /><span className="text-[9px] mt-1">Add</span></>}
              </button>
            )}
          </div>
          <input ref={fileInputRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={handlePhotoSelect} />
          {photoFiles.length > 0 && (
            <div className="mt-2 flex gap-2">
              <Button variant="outline" size="sm" onClick={() => handleAutoFill(true)} disabled={extracting} className="rounded-lg text-xs flex-1">
                {extracting ? <><Loader2 className="w-3 h-3 animate-spin mr-1" />Extracting...</> : <><Brain className="w-3 h-3 mr-1" />🤖 Auto-Fill</>}
              </Button>
              {(!title || !sessionNumber) && (
                <Button variant="ghost" size="sm" onClick={() => handleAutoFill(true)} disabled={extracting} className="rounded-lg text-xs text-blue-600 border border-blue-200 hover:bg-blue-50">
                  🔄 Re-scan
                </Button>
              )}
            </div>
          )}
          {aiResult && (aiResult.data?.title || aiResult.data?.sessionNumber) ? (
            <div className={`mt-2 px-3 py-1.5 rounded-lg text-[10px] font-bold flex items-center gap-1 ${aiResult.source === 'local' ? 'bg-emerald-50 text-emerald-700' : 'bg-blue-50 text-blue-700'}`}>
              {aiResult.source === 'local' ? '🟢 Local Match' : '🔵 Gemini AI'} ({aiResult.confidence}% confidence)
              {aiResult.source === 'local' && (!title || !sessionNumber) && <span className="ml-1 text-amber-600">(click Re-scan to use Gemini)</span>}
            </div>
          ) : aiResult && !extracting ? (
            <div className="mt-2 px-3 py-1.5 rounded-lg text-[10px] font-medium bg-amber-50 text-amber-700 flex items-center justify-between">
              <span>⚠️ Could not detect details in photos</span>
              <button onClick={() => handleAutoFill(true)} className="text-[10px] font-bold text-amber-800 underline hover:no-underline">
                Retry
              </button>
            </div>
          ) : null}
        </div>

        {/* Form fields */}
        <div className="space-y-3">
          <div>
            <label className="text-xs font-bold text-neutral-600">Accession Number *</label>
            <Input value={sessionNumber} onChange={e => setSessionNumber(e.target.value)} placeholder="e.g., 2024-0001" />
          </div>
          <div>
            <label className="text-xs font-bold text-neutral-600">Book Title *</label>
            <Input value={title} onChange={e => setTitle(e.target.value)} placeholder="Enter book title" />
          </div>
          <div>
            <label className="text-xs font-bold text-neutral-600">Author(s) *</label>
            {authors.map((a, i) => (
              <div key={i} className="flex gap-2 mt-1">
                <Input value={a} onChange={e => { const n = [...authors]; n[i] = e.target.value; setAuthors(n); }} placeholder={`Author ${i + 1}`} />
                {authors.length > 1 && <Button variant="ghost" size="sm" onClick={() => setAuthors(prev => prev.filter((_, j) => j !== i))}><X className="w-3 h-3" /></Button>}
              </div>
            ))}
            <Button variant="ghost" size="sm" onClick={() => setAuthors(prev => [...prev, ''])} className="mt-1 text-xs text-primary"><Plus className="w-3 h-3 mr-1" />Add Author</Button>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-bold text-neutral-600">Almira No. <span className="text-neutral-400">(optional)</span></label>
              <Input value={almiraNumber} onChange={e => setAlmiraNumber(e.target.value)} placeholder="e.g., A-3" />
            </div>
            <div>
              <label className="text-xs font-bold text-neutral-600">Shelf No. <span className="text-neutral-400">(optional)</span></label>
              <Input value={shelfNumber} onChange={e => setShelfNumber(e.target.value)} placeholder="e.g., 2" />
            </div>
          </div>
        </div>

        <Button onClick={handleSave} disabled={saving} className="w-full rounded-xl">
          {saving ? <><Loader2 className="w-4 h-4 animate-spin mr-2" />Saving...</> : editBook ? 'Update Book' : 'Add Book'}
        </Button>
      </div>
    </div>
  );
}

// ─── BULK UPLOAD MODAL ───────────────────────────────────────────────────────

function BulkUploadModal({ profile, onClose, setToast }: { profile: UserProfile; onClose: () => void; setToast: any }) {
  const [rows, setRows] = useState<any[]>([]);
  const [importing, setImporting] = useState(false);
  const [fileName, setFileName] = useState('');

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = (ev) => {
      const data = new Uint8Array(ev.target?.result as ArrayBuffer);
      const wb = XLSX.read(data, { type: 'array' });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const json = XLSX.utils.sheet_to_json(sheet);
      setRows(json);
    };
    reader.readAsArrayBuffer(file);
  };

  const handleImport = async () => {
    if (rows.length === 0) return;
    setImporting(true);
    let success = 0, errors = 0;
    for (const row of rows) {
      try {
        const title = row['Title'] || row['title'] || row['Book Name'] || '';
        const authorsRaw = row['Authors'] || row['authors'] || row['Author'] || '';
        const authorsArr = typeof authorsRaw === 'string' ? authorsRaw.split(',').map((a: string) => a.trim()).filter(Boolean) : [String(authorsRaw)];
        const sessionNumber = String(row['Accession Number'] || row['accession_number'] || row['Accession No'] || row['Session Number'] || row['session_number'] || row['Session No'] || '');
        if (!title || !sessionNumber) { errors++; continue; }
        await addDoc(collection(db, 'libraryBooks'), {
          sessionNumber, title, authors: authorsArr,
          almiraNumber: row['Almira No'] || row['almira_number'] || null,
          shelfNumber: row['Shelf No'] || row['shelf_number'] || null,
          availableCopies: 1,
          photos: [], addedBy: profile.uid, addedAt: new Date().toISOString(),
        });
        success++;
      } catch { errors++; }
    }
    setToast({ message: `Imported ${success} books${errors ? `, ${errors} errors` : ''}`, type: errors ? 'error' : 'success' });
    setImporting(false);
    if (errors === 0) onClose();
  };

  const downloadTemplate = () => {
    const ws = XLSX.utils.aoa_to_sheet([['Accession Number', 'Title', 'Authors', 'Almira No', 'Shelf No'], ['2024-0001', 'Data Structures', 'Tanenbaum, Lipschutz', 'A-3', '2']]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Books');
    XLSX.writeFile(wb, 'Library_Book_Template.xlsx');
  };

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={onClose} />
      <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[80vh] overflow-y-auto z-10 p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold">Upload Excel / CSV</h3>
          <button onClick={onClose} className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-neutral-100"><X className="w-4 h-4" /></button>
        </div>
        <Button variant="outline" size="sm" onClick={downloadTemplate} className="rounded-lg text-xs"><Download className="w-3 h-3 mr-1" />Download Template</Button>
        <div className="border-2 border-dashed border-neutral-200 rounded-xl p-6 text-center">
          <Upload className="w-8 h-8 text-neutral-300 mx-auto mb-2" />
          <p className="text-xs text-neutral-500 mb-2">{fileName || 'Select .xlsx or .csv file'}</p>
          <input type="file" accept=".xlsx,.csv" onChange={handleFile} className="text-xs" />
        </div>
        {rows.length > 0 && (
          <>
            <p className="text-xs font-bold text-neutral-600">{rows.length} books found</p>
            <div className="max-h-40 overflow-auto border rounded-lg">
              <table className="w-full text-[10px]">
                <thead className="bg-neutral-50 sticky top-0"><tr>
                  {Object.keys(rows[0]).slice(0, 4).map(k => <th key={k} className="px-2 py-1 text-left font-bold">{k}</th>)}
                </tr></thead>
                <tbody>{rows.slice(0, 10).map((r, i) => <tr key={i} className="border-t">
                  {Object.values(r).slice(0, 4).map((v, j) => <td key={j} className="px-2 py-1">{String(v)}</td>)}
                </tr>)}</tbody>
              </table>
            </div>
            <Button onClick={handleImport} disabled={importing} className="w-full rounded-xl">
              {importing ? <><Loader2 className="w-4 h-4 animate-spin mr-2" />Importing...</> : `Import ${rows.length} Books`}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

// ─── RETURN BOOK & FINE CLEARANCE MODAL ──────────────────────────────────────

function ReturnBookModal({
  issue,
  onClose,
  onConfirm,
  loading
}: {
  issue: BookIssue;
  onClose: () => void;
  onConfirm: (issue: BookIssue, fineAmount: number, overdueDays: number, finePaid: boolean) => Promise<void>;
  loading: boolean;
}) {
  const daysLeft = getDaysLeft(issue.dueDate);
  const isOverdue = daysLeft < 0;
  const overdueDays = isOverdue ? Math.abs(daysLeft) : 0;
  const standardFine = overdueDays * 2; // Rule: ₹2 per day overdue

  const [fineAmount, setFineAmount] = useState<number>(standardFine);
  const [finePaid, setFinePaid] = useState<boolean>(true);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onConfirm(issue, Number(fineAmount) || 0, overdueDays, fineAmount > 0 ? finePaid : true);
  };

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={onClose} />
      <div className="relative bg-white rounded-3xl shadow-2xl w-full max-w-md max-h-[92vh] overflow-y-auto z-10 p-6 space-y-4">
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b">
          <div className="flex items-center gap-2.5">
            <div className={`w-9 h-9 rounded-xl flex items-center justify-center ${isOverdue ? 'bg-red-50 text-red-600' : 'bg-emerald-50 text-emerald-600'}`}>
              {isOverdue ? <Receipt className="w-5 h-5" /> : <RotateCcw className="w-5 h-5" />}
            </div>
            <div>
              <h3 className="text-base font-black text-neutral-900">
                {isOverdue ? 'Overdue Return & Fine' : 'Confirm Book Return'}
              </h3>
              <p className="text-[11px] text-neutral-500">
                {isOverdue ? 'Collect late return fee before marking returned' : 'Confirm receipt of returned library book'}
              </p>
            </div>
          </div>
          <button onClick={onClose} className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-neutral-100 text-neutral-400 hover:text-neutral-700">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Book & Student Info */}
        <div className="p-3.5 bg-neutral-50 rounded-2xl border border-neutral-100 space-y-2 text-xs">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="font-bold text-neutral-900 text-sm truncate">{issue.bookTitle}</p>
              <p className="text-[11px] text-neutral-500 truncate">{issue.bookAuthors?.join(', ')}</p>
            </div>
            <Badge className="bg-neutral-200 text-neutral-700 text-[10px] font-mono shrink-0">
              #{issue.sessionNumber}
            </Badge>
          </div>
          <div className="grid grid-cols-2 gap-2 pt-2 border-t border-neutral-200/60 text-[11px]">
            <div>
              <span className="text-neutral-400 block text-[10px]">Student</span>
              <span className="font-bold text-neutral-800">{issue.studentName}</span>
              {issue.studentRollNo && <span className="block text-neutral-400 text-[10px] font-mono">{issue.studentRollNo}</span>}
            </div>
            <div>
              <span className="text-neutral-400 block text-[10px]">Due Date</span>
              <span className={`font-bold ${isOverdue ? 'text-red-600' : 'text-neutral-800'}`}>
                {format(new Date(issue.dueDate), 'dd MMM yyyy')}
              </span>
              <span className="block text-neutral-400 text-[10px]">
                {isOverdue ? `${overdueDays} day(s) overdue` : `${daysLeft} day(s) left`}
              </span>
            </div>
          </div>
        </div>

        {/* Overdue / Fine Calculation Box */}
        {isOverdue ? (
          <div className="p-4 rounded-2xl bg-gradient-to-br from-red-50 to-amber-50/50 border-2 border-red-200 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
                <span className="text-xs font-black text-red-900 uppercase tracking-wide">
                  Overdue Fine Applicable
                </span>
              </div>
              <Badge className="bg-red-600 text-white text-[10px] font-bold">
                {overdueDays} Day{overdueDays > 1 ? 's' : ''} Late
              </Badge>
            </div>

            {/* Calculation breakdown */}
            <div className="p-2.5 rounded-xl bg-white/90 border border-red-100 flex items-center justify-between text-xs">
              <div className="text-neutral-600">
                <span className="font-bold">{overdueDays} extra day{overdueDays > 1 ? 's' : ''}</span> × <span className="font-bold text-neutral-900">₹2.00 / day</span>
              </div>
              <div className="text-sm font-black text-red-700">
                = ₹{standardFine}
              </div>
            </div>

            {/* Total Amount to Collect Display & Input */}
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-neutral-700">
                  Total Fine Amount to Collect:
                </label>
                <span className="text-[10px] text-neutral-500 font-medium">₹2 / day rule</span>
              </div>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-base font-black text-neutral-600">₹</span>
                <Input
                  type="number"
                  min={0}
                  value={fineAmount}
                  onChange={e => setFineAmount(Math.max(0, parseInt(e.target.value) || 0))}
                  className="pl-8 text-base font-black text-neutral-900 h-11 bg-white border-red-300 focus:border-red-500"
                  placeholder="0"
                />
              </div>
              <div className="flex gap-2 text-[10px] pt-1">
                <button
                  type="button"
                  onClick={() => setFineAmount(standardFine)}
                  className="px-2 py-0.5 rounded-md bg-white border border-red-200 text-red-700 font-bold hover:bg-red-50 transition-colors"
                >
                  Standard: ₹{standardFine}
                </button>
                <button
                  type="button"
                  onClick={() => setFineAmount(0)}
                  className="px-2 py-0.5 rounded-md bg-white border border-neutral-200 text-neutral-600 font-bold hover:bg-neutral-50 transition-colors"
                >
                  Waive Fine (₹0)
                </button>
              </div>
            </div>

            {/* Payment Confirmation Checkbox */}
            {fineAmount > 0 && (
              <label className="flex items-center gap-2 pt-2 border-t border-red-200/60 cursor-pointer">
                <input
                  type="checkbox"
                  checked={finePaid}
                  onChange={e => setFinePaid(e.target.checked)}
                  className="w-4 h-4 rounded text-red-600 focus:ring-red-500 cursor-pointer"
                />
                <span className="text-xs font-bold text-neutral-800">
                  Confirm fine amount of ₹{fineAmount} collected from {issue.studentName}
                </span>
              </label>
            )}
          </div>
        ) : (
          <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            <div className="text-xs text-emerald-900">
              <p className="font-bold">Returned on schedule!</p>
              <p className="text-[11px] text-emerald-700">No overdue fine applies (0 extra days). Total charge: ₹0.</p>
            </div>
          </div>
        )}

        {/* Action Buttons */}
        <div className="flex gap-2 pt-2">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={loading}
            className="flex-1 rounded-xl text-xs"
          >
            Cancel
          </Button>
          <Button
            type="button"
            onClick={handleSubmit}
            disabled={loading || (isOverdue && fineAmount > 0 && !finePaid)}
            className={`flex-1 rounded-xl text-xs font-bold ${
              isOverdue && fineAmount > 0 ? 'bg-red-600 hover:bg-red-700 text-white' : ''
            }`}
          >
            {loading ? (
              <><Loader2 className="w-4 h-4 animate-spin mr-1.5" />Processing...</>
            ) : isOverdue && fineAmount > 0 ? (
              <><CheckCircle2 className="w-4 h-4 mr-1.5" />Collect ₹{fineAmount} & Complete Return</>
            ) : (
              <><RotateCcw className="w-4 h-4 mr-1.5" />Confirm Return</>
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}

// ─── ACTIVE ISSUES TAB ───────────────────────────────────────────────────────

function ActiveIssuesTab({ profile, setToast }: { profile: UserProfile; setToast: any }) {
  const [issues, setIssues] = useState<BookIssue[]>([]);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [returningIssue, setReturningIssue] = useState<BookIssue | null>(null);

  useEffect(() => {
    const unsub = onSnapshot(
      query(collection(db, 'bookIssues'), where('status', 'in', ['issued', 'reissued', 'overdue'])),
      snap => { setIssues(snap.docs.map(d => ({ id: d.id, ...d.data() } as BookIssue))); setLoading(false); }
    );
    return unsub;
  }, []);

  // Run reminder check on mount
  useEffect(() => {
    if (profile.role === 'admin') return;
    getDocs(query(collection(db, 'courses'), where('teacherId', '==', profile.uid)))
      .then(snap => { const ids = snap.docs.map(d => d.id); if (ids.length) checkAndCreateReminders(ids); });
  }, [profile.uid, profile.role]);

  const overdueIssues = issues.filter(i => getDaysLeft(i.dueDate) <= 0);
  const overdueCount = overdueIssues.length;
  const totalPendingFine = overdueIssues.reduce((sum, i) => sum + Math.abs(getDaysLeft(i.dueDate)) * 2, 0);

  const handleReissue = async (issue: BookIssue) => {
    setActionLoading(issue.id);
    try {
      const newDue = addDays(new Date(), 15).toISOString();
      await updateDoc(doc(db, 'bookIssues', issue.id), { status: 'reissued', reissuedAt: new Date().toISOString(), reissuedBy: profile.uid, dueDate: newDue });
      await createLibraryNotification({
        recipientId: issue.studentId, recipientEmail: issue.studentEmail || '', studentName: issue.studentName,
        bookTitle: issue.bookTitle, bookAuthors: issue.bookAuthors, dueDate: format(new Date(newDue), 'dd MMM yyyy'), daysLeft: 15, type: 'book_reissued',
      });
      setToast({ message: `Book reissued for ${issue.studentName}`, type: 'success' });
    } catch { setToast({ message: 'Failed to reissue', type: 'error' }); }
    finally { setActionLoading(null); }
  };

  const handleReturnConfirm = async (
    issue: BookIssue,
    fineAmount: number,
    overdueDays: number,
    finePaid: boolean
  ) => {
    setActionLoading(issue.id);
    try {
      await updateDoc(doc(db, 'bookIssues', issue.id), {
        status: 'returned',
        returnedAt: new Date().toISOString(),
        overdueDays,
        fineAmount,
        fineRatePerDay: 2,
        finePaid,
      });
      await updateDoc(doc(db, 'libraryBooks', issue.bookId), { availableCopies: increment(1) });
      await createLibraryNotification({
        recipientId: issue.studentId,
        recipientEmail: issue.studentEmail || '',
        studentName: issue.studentName,
        bookTitle: issue.bookTitle,
        bookAuthors: issue.bookAuthors || [],
        dueDate: issue.dueDate,
        type: 'book_returned',
        fineAmount: fineAmount > 0 ? fineAmount : undefined,
        overdueDays: overdueDays > 0 ? overdueDays : undefined,
      });
      setToast({
        message: `Book returned by ${issue.studentName}${fineAmount > 0 ? ` (Fine collected: ₹${fineAmount})` : ''}`,
        type: 'success'
      });
      setReturningIssue(null);
    } catch {
      setToast({ message: 'Failed to return', type: 'error' });
    } finally {
      setActionLoading(null);
    }
  };

  if (loading) return <Spinner />;

  return (
    <div className="space-y-4">
      {overdueCount > 0 && (
        <div className="bg-red-50 border border-red-200 rounded-2xl p-4 flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-3">
            <AlertTriangle className="w-5 h-5 text-red-600 shrink-0" />
            <div>
              <p className="text-sm font-bold text-red-800">⚠ {overdueCount} book{overdueCount > 1 ? 's are' : ' is'} overdue</p>
              <p className="text-[11px] text-red-600 font-medium">Fine rule: ₹2 per day extra for overdue books</p>
            </div>
          </div>
          <Badge className="bg-red-600 text-white font-bold text-xs px-3 py-1">
            Total Pending Fine: ₹{totalPendingFine}
          </Badge>
        </div>
      )}
      {issues.length === 0 ? (
        <EmptyState icon={BookMarked} title="No active issues" subtitle="Issue books from the Issue tab" />
      ) : (
        <div className="space-y-2">
          {issues.sort((a, b) => getDaysLeft(a.dueDate) - getDaysLeft(b.dueDate)).map(issue => {
            const daysLeft = getDaysLeft(issue.dueDate);
            const isOverdue = daysLeft <= 0;
            const overdueDays = isOverdue ? Math.abs(daysLeft) : 0;
            const currentFine = overdueDays * 2;
            return (
              <Card key={issue.id} className={`border rounded-2xl transition-colors ${getStatusColor(daysLeft)}`}>
                <CardContent className="p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 mb-1">
                        <p className="text-sm font-bold text-neutral-900 truncate">{issue.studentName}</p>
                        <StatusBadge status={issue.status} daysLeft={daysLeft} />
                        {issue.issuedToTeacher && (
                          <Badge className="bg-indigo-100 text-indigo-700 text-[10px]">👩‍🏫 Teacher</Badge>
                        )}
                      </div>
                      <p className="text-xs text-neutral-600">{issue.bookTitle} — <span className="text-neutral-400">{issue.bookAuthors?.join(', ')}</span></p>
                      <div className="flex gap-4 mt-1 text-[10px] text-neutral-400 font-mono flex-wrap">
                        <span>#{issue.sessionNumber}</span>
                        <span>Issued: {format(new Date(issue.issuedAt), 'dd MMM')}</span>
                        <span>Due: {format(new Date(issue.dueDate), 'dd MMM')}</span>
                        <span className={daysLeft <= 0 ? 'text-red-600 font-bold' : daysLeft <= 2 ? 'text-amber-600 font-bold' : ''}>
                          {daysLeft <= 0 ? `${Math.abs(daysLeft)}d overdue` : `${daysLeft}d left`}
                        </span>
                      </div>
                      {isOverdue && (
                        <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
                          <Badge className="bg-red-600 text-white font-bold text-[10px]">
                            Fine: ₹{currentFine}
                          </Badge>
                          <span className="text-[10px] text-red-600 font-semibold">
                            ({overdueDays} extra day{overdueDays > 1 ? 's' : ''} @ ₹2/day)
                          </span>
                        </div>
                      )}
                    </div>
                    <div className="flex gap-1.5 shrink-0">
                      {issue.status === 'issued' && daysLeft > 0 && (
                        <Button variant="outline" size="sm" className="rounded-lg text-xs" disabled={actionLoading === issue.id}
                          onClick={() => handleReissue(issue)}>
                          {actionLoading === issue.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <><RefreshCw className="w-3 h-3 mr-1" />Reissue</>}
                        </Button>
                      )}
                      <Button
                        size="sm"
                        className={`rounded-lg text-xs ${isOverdue ? 'bg-red-600 hover:bg-red-700 text-white font-bold' : ''}`}
                        disabled={actionLoading === issue.id}
                        onClick={() => setReturningIssue(issue)}>
                        {actionLoading === issue.id ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : isOverdue ? (
                          <><Receipt className="w-3 h-3 mr-1" />Return & Fine</>
                        ) : (
                          <><RotateCcw className="w-3 h-3 mr-1" />Return</>
                        )}
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Return Modal */}
      {returningIssue && (
        <ReturnBookModal
          issue={returningIssue}
          onClose={() => setReturningIssue(null)}
          onConfirm={handleReturnConfirm}
          loading={actionLoading === returningIssue.id}
        />
      )}
    </div>
  );
}

// ─── HISTORY TAB ─────────────────────────────────────────────────────────────

function HistoryTab({ profile, setToast }: { profile: UserProfile; setToast: any }) {
  const [issues, setIssues] = useState<BookIssue[]>([]);
  const [books, setBooks] = useState<LibraryBook[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchFilter, setSearchFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  useEffect(() => {
    const unsub1 = onSnapshot(collection(db, 'bookIssues'), snap => {
      setIssues(snap.docs.map(d => ({ id: d.id, ...d.data() } as BookIssue)));
      setLoading(false);
    });
    const unsub2 = onSnapshot(collection(db, 'libraryBooks'), snap => {
      setBooks(snap.docs.map(d => ({ id: d.id, ...d.data() } as LibraryBook)));
    });
    return () => { unsub1(); unsub2(); };
  }, []);

  const filtered = useMemo(() => {
    let result = issues;
    if (statusFilter !== 'all') result = result.filter(i => i.status === statusFilter);
    if (searchFilter.trim()) {
      result = fuzzyFilter<BookIssue>(result, searchFilter, (i: BookIssue) => [i.studentName, i.bookTitle]);
    }
    return result.sort((a, b) => new Date(b.issuedAt).getTime() - new Date(a.issuedAt).getTime());
  }, [issues, statusFilter, searchFilter]);

  const handleExport = () => {
    const catalogData = books.map(b => ({
      'Session No': b.sessionNumber,
      Title: b.title,
      Authors: (b.authors || []).join(', '),
      'Almira No': b.almiraNumber || '',
      'Shelf No': b.shelfNumber || ''
    }));

    const activeData = issues.filter(i => i.status !== 'returned').map(i => {
      const daysLeft = getDaysLeft(i.dueDate);
      const isOverdue = daysLeft < 0;
      const overdueDays = isOverdue ? Math.abs(daysLeft) : 0;
      return {
        Student: i.studentName,
        'Roll No': i.studentRollNo || '',
        Book: i.bookTitle,
        'Session No': i.sessionNumber,
        Status: i.status,
        'Issue Date': format(new Date(i.issuedAt), 'dd/MM/yyyy'),
        'Due Date': format(new Date(i.dueDate), 'dd/MM/yyyy'),
        'Days Left': daysLeft,
        'Overdue Days': overdueDays,
        'Fine Due (₹)': overdueDays * 2
      };
    });

    const histData = issues.map(i => {
      return {
        Student: i.studentName,
        'Roll No': i.studentRollNo || '',
        Book: i.bookTitle,
        Authors: i.bookAuthors?.join(', ') || '',
        'Session No': i.sessionNumber,
        Status: i.status,
        'Issue Date': format(new Date(i.issuedAt), 'dd/MM/yyyy'),
        'Due Date': format(new Date(i.dueDate), 'dd/MM/yyyy'),
        'Returned Date': i.returnedAt ? format(new Date(i.returnedAt), 'dd/MM/yyyy') : '—',
        'Overdue Days': i.overdueDays || 0,
        'Fine Amount (₹)': i.fineAmount || 0,
        'Fine Paid': i.finePaid ? 'Yes' : (i.fineAmount ? 'No' : 'N/A'),
        'Reissued': i.reissuedAt ? 'Yes' : 'No'
      };
    });

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(catalogData), 'Catalog');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(activeData), 'Active Issues');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(histData), 'Full History');
    XLSX.writeFile(wb, `Library_Report_${format(new Date(), 'yyyy-MM-dd')}.xlsx`);
    setToast({ message: 'Excel exported', type: 'success' });
  };

  if (loading) return <Spinner />;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 flex-wrap">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-neutral-400" />
          <Input placeholder="Search student or book..." value={searchFilter} onChange={e => setSearchFilter(e.target.value)} className="pl-9" />
        </div>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Status</SelectItem>
            <SelectItem value="issued">Issued</SelectItem>
            <SelectItem value="reissued">Reissued</SelectItem>
            <SelectItem value="returned">Returned</SelectItem>
            <SelectItem value="overdue">Overdue</SelectItem>
          </SelectContent>
        </Select>
        <Button variant="outline" onClick={handleExport} className="rounded-xl"><Download className="w-4 h-4 mr-1" />Export Excel</Button>
      </div>
      {filtered.length === 0 ? (
        <EmptyState icon={FileSpreadsheet} title="No records found" />
      ) : (
        <div className="space-y-2">
          {filtered.map(issue => {
            const daysLeft = getDaysLeft(issue.dueDate);
            return (
              <Card key={issue.id} className="border rounded-xl">
                <CardContent className="p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-bold text-neutral-900 truncate">{issue.studentName}</p>
                        <StatusBadge status={issue.status} daysLeft={issue.status !== 'returned' ? daysLeft : undefined} />
                        {issue.issuedToTeacher && (
                          <Badge className="bg-indigo-100 text-indigo-700 text-[10px]">👩‍🏫 Teacher</Badge>
                        )}
                        {issue.fineAmount !== undefined && issue.fineAmount > 0 && (
                          <Badge className="bg-red-50 text-red-700 border border-red-200 text-[10px] font-bold">
                            Fine: ₹{issue.fineAmount}
                          </Badge>
                        )}
                      </div>
                      <p className="text-xs text-neutral-500">{issue.bookTitle} · #{issue.sessionNumber}</p>
                      <div className="flex gap-3 text-[10px] text-neutral-400 mt-0.5 flex-wrap">
                        <span>Issued: {format(new Date(issue.issuedAt), 'dd MMM yy')}</span>
                        <span>Due: {format(new Date(issue.dueDate), 'dd MMM yy')}</span>
                        {issue.returnedAt && <span className="text-emerald-600 font-medium">Returned: {format(new Date(issue.returnedAt), 'dd MMM yy')}</span>}
                        {issue.reissuedAt && <span className="text-blue-600 font-medium">Reissued ✓</span>}
                        {issue.overdueDays !== undefined && issue.overdueDays > 0 && (
                          <span className="text-red-500 font-medium">{issue.overdueDays}d overdue</span>
                        )}
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ─── Notifications Panel (collapsible, latest-first, show more) ──────────────

function NotificationsPanel({ notifications, unreadCount, studentId }: {
  notifications: LibraryNotification[];
  unreadCount: number;
  studentId: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const [open, setOpen] = useState(true);

  // Sort latest first
  const sorted = [...notifications].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
  const visible = expanded ? sorted : sorted.slice(0, 1);
  const hiddenCount = sorted.length - 1;

  return (
    <Card className="border rounded-2xl overflow-hidden">
      {/* Header — click to open/close whole panel */}
      <button
        onClick={() => setOpen(o => !o)}
        className="w-full flex items-center justify-between p-4 hover:bg-neutral-50 transition-colors"
      >
        <div className="flex items-center gap-2">
          <Bell className="w-4 h-4 text-amber-500" />
          <span className="text-sm font-bold text-neutral-900">📢 Notifications</span>
          {unreadCount > 0 && (
            <Badge className="bg-red-500 text-white text-[10px]">{unreadCount} unread</Badge>
          )}
        </div>
        {open
          ? <ChevronUp className="w-4 h-4 text-neutral-400" />
          : <ChevronDown className="w-4 h-4 text-neutral-400" />}
      </button>

      {open && (
        <CardContent className="pt-0 space-y-2">
          {/* Mark all read */}
          {unreadCount > 0 && (
            <Button
              variant="ghost" size="sm"
              className="text-xs text-primary -mt-1"
              onClick={() => markAllNotificationsRead(studentId)}
            >
              Mark all as read
            </Button>
          )}

          {/* Notifications list — only `visible` items shown */}
          {visible.map(n => (
            <div
              key={n.id}
              className={`p-3 rounded-xl text-xs ${
                !n.read
                  ? 'bg-amber-50 border border-amber-200'
                  : 'bg-neutral-50 border border-neutral-100'
              }`}
            >
              <p className={!n.read ? 'font-bold text-neutral-900' : 'text-neutral-500'}>
                {n.message}
              </p>
              <div className="flex items-center justify-between mt-1.5">
                <span className="text-[10px] text-neutral-400">
                  {format(new Date(n.createdAt), 'dd MMM yyyy, h:mm a')}
                </span>
                {!n.read && (
                  <button
                    onClick={() => markNotificationRead(n.id)}
                    className="text-[10px] text-primary font-bold hover:underline"
                  >
                    Mark read
                  </button>
                )}
              </div>
            </div>
          ))}

          {/* Show more / Show less toggle */}
          {hiddenCount > 0 && (
            <button
              onClick={() => setExpanded(e => !e)}
              className="w-full flex items-center justify-center gap-1.5 py-2 text-xs font-bold text-primary hover:text-primary/80 hover:bg-primary/5 rounded-xl transition-all"
            >
              {expanded ? (
                <><ChevronUp className="w-3.5 h-3.5" /> Show less</>
              ) : (
                <><ChevronDown className="w-3.5 h-3.5" /> Show {hiddenCount} more message{hiddenCount > 1 ? 's' : ''}</>
              )}
            </button>
          )}
        </CardContent>
      )}
    </Card>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// STUDENT VIEW
// ═══════════════════════════════════════════════════════════════════════════════

function StudentView({ profile, setToast }: { profile: UserProfile; setToast: any }) {
  const [notifications, setNotifications] = useState<LibraryNotification[]>([]);
  const [myIssues, setMyIssues] = useState<BookIssue[]>([]);
  const [allBooks, setAllBooks] = useState<LibraryBook[]>([]);
  const [bookSearch, setBookSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const PAGE_SIZE = 10;
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const sentinelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const unsub1 = subscribeToNotifications(profile.uid, setNotifications);
    const unsub2 = onSnapshot(query(collection(db, 'bookIssues'), where('studentId', '==', profile.uid)), snap => {
      setMyIssues(snap.docs.map(d => ({ id: d.id, ...d.data() } as BookIssue)));
      setLoading(false);
    });
    const unsub3 = onSnapshot(collection(db, 'libraryBooks'), snap => {
      setAllBooks(snap.docs.map(d => ({ id: d.id, ...d.data() } as LibraryBook)));
    });
    return () => { unsub1(); unsub2(); unsub3(); };
  }, [profile.uid]);

  const unreadCount = notifications.filter(n => !n.read).length;
  const currentIssues = myIssues.filter(i => i.status !== 'returned');
  const returnedIssues = myIssues.filter(i => i.status === 'returned').sort((a, b) => new Date(b.returnedAt || 0).getTime() - new Date(a.returnedAt || 0).getTime());

  const filteredBooks = useMemo(() => {
    if (!bookSearch.trim()) return allBooks;
    return fuzzyFilter<LibraryBook>(allBooks, bookSearch, (b: LibraryBook) => [
      b.title || '',
      b.sessionNumber || '',
      b.almiraNumber || '',
      b.shelfNumber || '',
      ...(b.authors || []),
    ]);
  }, [allBooks, bookSearch]);

  // Reset visible count when search changes
  useEffect(() => { setVisibleCount(PAGE_SIZE); }, [bookSearch]);

  const booksToShow = filteredBooks.slice(0, visibleCount);
  const hasMore = visibleCount < filteredBooks.length;

  // Infinite scroll — IntersectionObserver on sentinel div
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setVisibleCount(prev => Math.min(prev + PAGE_SIZE, filteredBooks.length));
        }
      },
      { rootMargin: '200px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [filteredBooks.length]);

  if (loading) return <Spinner />;

  return (
    <div className="space-y-6">
      {/* Notifications */}
      {notifications.length > 0 && (
        <NotificationsPanel
          notifications={notifications}
          unreadCount={unreadCount}
          studentId={profile.uid}
        />
      )}

      {/* My Current Books */}
      <div>
        <h2 className="text-sm font-black text-neutral-900 mb-3 flex items-center gap-2"><BookMarked className="w-4 h-4 text-primary" />My Current Books</h2>
        {currentIssues.length === 0 ? (
          <Card className="border rounded-2xl"><CardContent className="p-6"><EmptyState icon={BookOpen} title="No books currently issued" /></CardContent></Card>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {currentIssues.map(issue => {
              const daysLeft = getDaysLeft(issue.dueDate);
              const isOverdue = daysLeft <= 0;
              const overdueDays = isOverdue ? Math.abs(daysLeft) : 0;
              const currentFine = overdueDays * 2;
              const book = allBooks.find(b => b.id === issue.bookId);

              return (
                <Card key={issue.id} className={`border rounded-2xl ${getStatusColor(daysLeft)}`}>
                  <CardContent className="p-4 space-y-2">
                    <div className="flex items-start justify-between">
                      <div>
                        <p className="text-sm font-bold text-neutral-900">{issue.bookTitle}</p>
                        <p className="text-[10px] text-neutral-500">{issue.bookAuthors?.join(', ')}</p>
                      </div>
                      <StatusBadge status={issue.status} daysLeft={daysLeft} />
                    </div>
                    <div className="flex gap-4 text-[10px] text-neutral-400 font-mono flex-wrap">
                      <span>#{issue.sessionNumber}</span>
                      <span>Due: {format(new Date(issue.dueDate), 'dd MMM')}</span>
                    </div>

                    {/* Almira & Shelf Location */}
                    {(book?.almiraNumber || book?.shelfNumber) && (
                      <div className="text-[11px] text-neutral-700 font-medium flex items-center gap-1.5 bg-white/80 px-2.5 py-1 rounded-xl border border-neutral-200/60 shadow-xs">
                        <span>📍 Location:</span>
                        <span className="font-bold text-neutral-900">Almira: {book.almiraNumber || '—'}</span>
                        <span className="text-neutral-300">·</span>
                        <span className="font-bold text-neutral-900">Shelf: {book.shelfNumber || '—'}</span>
                      </div>
                    )}

                    {isOverdue ? (
                      <div className="p-2.5 rounded-xl bg-red-100/70 border border-red-200 flex items-center justify-between text-xs">
                        <span className="font-bold text-red-700">⚠ Overdue by {overdueDays} day{overdueDays > 1 ? 's' : ''}</span>
                        <span className="font-black text-red-800 bg-red-200/80 px-2.5 py-0.5 rounded-md text-[11px]">
                          Late Fine: ₹{currentFine} (₹2/day)
                        </span>
                      </div>
                    ) : (
                      <div className={`text-xs font-bold ${daysLeft <= 2 ? 'text-amber-600' : 'text-emerald-600'}`}>
                        {daysLeft} day{daysLeft > 1 ? 's' : ''} remaining
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </div>

      {/* Browse All Books */}
      <div>
        <h2 className="text-sm font-black text-neutral-900 mb-3 flex items-center gap-2"><Search className="w-4 h-4 text-primary" />Browse All Books</h2>
        <div className="relative mb-3">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-neutral-400" />
          <Input placeholder="Search by title, author, almira, or shelf number..." value={bookSearch} onChange={e => setBookSearch(e.target.value)} className="pl-9" />
        </div>
        {filteredBooks.length === 0 ? (
          <EmptyState icon={BookOpen} title="No books found" />
        ) : (
          <>
            <p className="text-[11px] text-neutral-400 mb-1">
              Showing {booksToShow.length} of {filteredBooks.length} book{filteredBooks.length !== 1 ? 's' : ''}
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {booksToShow.map(b => (
                <Card key={b.id} className="border rounded-xl hover:shadow-sm transition-shadow">
                  <CardContent className="p-3">
                    <div className="flex gap-3">
                      {b.photos?.[0] ? <img src={b.photos[0]} className="w-12 h-16 rounded-lg object-cover shrink-0" alt="" /> :
                        <div className="w-12 h-16 rounded-lg bg-neutral-100 flex items-center justify-center shrink-0"><BookOpen className="w-5 h-5 text-neutral-300" /></div>}
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-bold text-neutral-900 truncate">{b.title}</p>
                        <p className="text-[10px] text-neutral-500 truncate">{(b.authors || []).join(', ')}</p>
                        <p className="text-[10px] text-neutral-400 font-mono">#{b.sessionNumber}</p>

                        {/* Almira & Shelf Badges */}
                        <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                          {(b.almiraNumber || b.shelfNumber) ? (
                            <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-neutral-100 border border-neutral-200/80 text-[10px] text-neutral-700">
                              <span>📍 Almira: <strong className="text-neutral-900 font-bold">{b.almiraNumber || '—'}</strong></span>
                              <span className="text-neutral-300">·</span>
                              <span>Shelf: <strong className="text-neutral-900 font-bold">{b.shelfNumber || '—'}</strong></span>
                            </div>
                          ) : (
                            <span className="text-[10px] text-neutral-400">Location: —</span>
                          )}
                        </div>

                        <Badge className={`mt-1.5 text-[10px] ${b.availableCopies > 0 ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700'}`}>
                          {b.availableCopies > 0 ? '✅ Available' : '❌ Issued'}
                        </Badge>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
            {/* Sentinel for infinite scroll + manual Load More button */}
            {hasMore && (
              <div ref={sentinelRef} className="flex justify-center pt-4 pb-2">
                <button
                  onClick={() => setVisibleCount(prev => Math.min(prev + PAGE_SIZE, filteredBooks.length))}
                  className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-primary/10 text-primary text-sm font-bold hover:bg-primary/20 transition-colors"
                >
                  <ChevronDown className="w-4 h-4" />
                  Load more ({filteredBooks.length - visibleCount} remaining)
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {/* My History */}
      {returnedIssues.length > 0 && (
        <div>
          <h2 className="text-sm font-black text-neutral-900 mb-3 flex items-center gap-2"><Clock className="w-4 h-4 text-primary" />My History</h2>
          <div className="space-y-2">
            {returnedIssues.map(issue => {
              const book = allBooks.find(b => b.id === issue.bookId);
              return (
                <Card key={issue.id} className="border rounded-xl">
                  <CardContent className="p-3 flex items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold text-neutral-900 truncate">{issue.bookTitle}</p>
                      <p className="text-[10px] text-neutral-500 truncate">{issue.bookAuthors?.join(', ')}</p>
                      {(book?.almiraNumber || book?.shelfNumber) && (
                        <p className="text-[10px] text-neutral-500 mt-0.5">
                          📍 Almira: <strong className="text-neutral-800">{book.almiraNumber || '—'}</strong> · Shelf: <strong className="text-neutral-800">{book.shelfNumber || '—'}</strong>
                        </p>
                      )}
                      <div className="flex gap-3 text-[10px] text-neutral-400 mt-0.5 flex-wrap">
                        <span>Issued: {format(new Date(issue.issuedAt), 'dd MMM yy')}</span>
                        <span>Returned: {format(new Date(issue.returnedAt!), 'dd MMM yy')}</span>
                        {issue.reissuedAt && <span className="text-blue-500 font-medium">Reissued ✓</span>}
                        {issue.fineAmount !== undefined && issue.fineAmount > 0 && (
                          <span className="text-red-600 font-bold">Fine Paid: ₹{issue.fineAmount}</span>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <Badge className="bg-neutral-100 text-neutral-500 text-[10px]">Returned</Badge>
                      {issue.fineAmount !== undefined && issue.fineAmount > 0 && (
                        <Badge className="bg-red-50 text-red-700 border border-red-200 text-[9px] font-bold">
                          ₹{issue.fineAmount} Fine
                        </Badge>
                      )}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
