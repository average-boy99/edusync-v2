import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { UserProfile, Course, AttendanceRecord, InternalGrade, Exam, BookIssue } from '../types';
import { db } from '../lib/firebase';
import { collection, query, where, onSnapshot, Timestamp, doc, getDoc } from 'firebase/firestore';
import { Card, CardContent } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { handleFirestoreError, OperationType } from '../lib/firebase';
import {
  BookOpen, CheckCircle, TrendingUp, Clock, FileText,
  BookMarked, ArrowRight, CalendarCheck, ClipboardList, GraduationCap,
  Library, ScrollText, FileSpreadsheet, Shield, User,
  LayoutDashboard, ChevronRight, Sparkles,
} from 'lucide-react';
import { motion } from 'motion/react';
import { cn } from '@/lib/utils';

interface DashboardProps { profile: UserProfile | null; }
interface Assignment { id: string; title: string; description?: string; courseId: string; type: 'text' | 'pdf'; fileUrl?: string; dueDate?: string; }
interface Submission { id: string; assignmentId: string; studentId: string; status: 'submitted' | 'graded'; }

interface PanelTab { label: string; path: string; badge?: string; badgeColor?: string; }
interface NavPanel {
  id: string; title: string; subtitle: string; icon: any; path: string;
  gradient: string; iconBg: string; iconColor: string;
  roles: ('student' | 'teacher' | 'admin' | 'librarian')[]; tabs?: PanelTab[]; highlight?: boolean;
}

const ALL_PANELS: NavPanel[] = [
  {
    id: 'ai',
    title: 'AI Study Hub',
    subtitle: 'Ask answers, solve paper bank & adaptive learning',
    icon: Sparkles,
    path: '/ai',
    gradient: 'from-purple-500/15 via-indigo-500/10 to-pink-500/10',
    iconBg: 'bg-purple-100',
    iconColor: 'text-purple-600',
    roles: ['student', 'teacher', 'admin'],
    highlight: true,
    tabs: [
      { label: 'Ask & Solve', path: '/ai?tab=ask' },
      { label: 'Paper Bank Solver', path: '/ai?tab=papers' },
      { label: 'Adaptive Learning', path: '/ai?tab=learn' },
    ],
  },
  { id: 'attendance', title: 'Attendance', subtitle: 'Mark and track records', icon: CalendarCheck, path: '/attendance', gradient: 'from-emerald-500/10 to-emerald-600/5', iconBg: 'bg-emerald-100', iconColor: 'text-emerald-600', roles: ['teacher','admin'], tabs: [{ label: 'Mark Attendance', path: '/attendance' }, { label: 'View Records', path: '/attendance?tab=records' }] },
  { id: 'classrooms', title: 'Classrooms', subtitle: 'Active classes and live sessions', icon: BookOpen, path: '/classrooms', gradient: 'from-blue-500/10 to-blue-600/5', iconBg: 'bg-blue-100', iconColor: 'text-blue-600', roles: ['student','teacher','admin'] },
  { id: 'assignment', title: 'Assignments', subtitle: 'Post, submit and grade work', icon: ClipboardList, path: '/assignment', gradient: 'from-violet-500/10 to-violet-600/5', iconBg: 'bg-violet-100', iconColor: 'text-violet-600', roles: ['student','teacher','admin'], tabs: [{ label: 'Post Assignment', path: '/assignment?tab=post' }, { label: 'View Marks', path: '/assignment?tab=marks' }] },
  { id: 'exams', title: 'Events / Exams', subtitle: 'MST, end-term schedules and marks', icon: GraduationCap, path: '/exams', gradient: 'from-orange-500/10 to-orange-600/5', iconBg: 'bg-orange-100', iconColor: 'text-orange-600', roles: ['student','teacher','admin'], tabs: [{ label: 'Event Schedule', path: '/exams' }, { label: 'MST Marks', path: '/exams?tab=mst' }] },
  { id: 'papers', title: 'Question Papers', subtitle: 'Browse, upload and generate papers', icon: FileText, path: '/papers', gradient: 'from-rose-500/10 to-rose-600/5', iconBg: 'bg-rose-100', iconColor: 'text-rose-600', roles: ['student','teacher','admin'], tabs: [{ label: 'Browse Papers', path: '/papers' }, { label: 'Upload Paper', path: '/papers?action=upload' }, { label: 'Leaderboard', path: '/papers?tab=leaderboard' }] },
  { id: 'excel', title: 'Sheets', subtitle: 'Spreadsheets, data and reports', icon: FileSpreadsheet, path: '/excel', gradient: 'from-lime-500/10 to-lime-600/5', iconBg: 'bg-lime-100', iconColor: 'text-lime-700', roles: ['teacher','admin'] },
  { id: 'library', title: 'Library', subtitle: 'Search and browse the book catalog', icon: BookMarked, path: '/library', gradient: 'from-amber-500/10 to-amber-600/5', iconBg: 'bg-amber-100', iconColor: 'text-amber-600', roles: ['student','teacher','admin','librarian'], tabs: [{ label: 'Browse Catalog', path: '/library' }, { label: 'Issue Book', path: '/library?tab=issue' }, { label: 'Active Issues', path: '/library?tab=active' }, { label: 'History', path: '/library?tab=history' }] },
  { id: 'resources', title: 'Resources', subtitle: 'Syllabus, notes, files and study material', icon: Library, path: '/resources', gradient: 'from-sky-500/10 to-sky-600/5', iconBg: 'bg-sky-100', iconColor: 'text-sky-600', roles: ['student','teacher','admin'] },
  { id: 'admin', title: 'Admin Panel', subtitle: 'System settings and management', icon: Shield, path: '/admin', gradient: 'from-primary/10 to-primary/5', iconBg: 'bg-primary/10', iconColor: 'text-primary', roles: ['admin'], tabs: [{ label: 'Courses and Subjects', path: '/admin?tab=programs' }, { label: 'RFID Duty', path: '/admin?tab=teachers' }, { label: 'Faculty', path: '/admin?tab=faculty' }, { label: 'Classes & Batches', path: '/admin?tab=classes' }, { label: 'Library Officer', path: '/admin?tab=library' }] },
  { id: 'settings', title: 'My Profile', subtitle: 'Account, preferences and security', icon: User, path: '/settings', gradient: 'from-neutral-400/10 to-neutral-500/5', iconBg: 'bg-neutral-100', iconColor: 'text-neutral-600', roles: ['student','teacher','admin','librarian'] },
];

export default function Dashboard({ profile }: DashboardProps) {
  const [courses, setCourses] = useState<Course[]>([]);
  const [selectedCourse, setSelectedCourse] = useState<string>('all');
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([]);
  const [scores, setScores] = useState<InternalGrade[]>([]);
  const [exams, setExams] = useState<Exam[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [libraryIssues, setLibraryIssues] = useState<BookIssue[]>([]);
  const [teacherLibraryIssues, setTeacherLibraryIssues] = useState<BookIssue[]>([]);
  const [loading, setLoading] = useState(true);
  const [libraryTeacherId, setLibraryTeacherId] = useState<string>('');

  const isStudent   = profile?.role === 'student';
  const isTeacher   = profile?.role === 'teacher';
  const isAdmin     = profile?.role === 'admin';
  const isLibrarian = profile?.role === 'librarian';
  // Teacher who is assigned as Library Officer in system/config
  const isAssignedLibraryTeacher = isTeacher && !!libraryTeacherId && profile?.uid === libraryTeacherId;

  // Fetch system/config to know which teacher is assigned as Library Officer
  useEffect(() => {
    getDoc(doc(db, 'system', 'config')).then(snap => {
      if (snap.exists()) setLibraryTeacherId(snap.data().libraryTeacherId || '');
    }).catch(() => {});
  }, []);

  // Students: fetch their own issued books for the dashboard widget
  useEffect(() => {
    if (!profile || !isStudent) return;
    const q = query(collection(db,'bookIssues'), where('studentId','==',profile.uid), where('status','in',['issued','reissued','overdue']));
    const unsub = onSnapshot(q, snap => { setLibraryIssues(snap.docs.map(d => ({ id: d.id, ...d.data() } as BookIssue))); }, () => {});
    return () => unsub();
  }, [profile, isStudent]);

  // Librarian / Admin / Assigned Library Teacher: fetch all issues for the badge counter
  useEffect(() => {
    if (!profile || (!isAdmin && !isLibrarian && !isAssignedLibraryTeacher)) return;
    const q = query(collection(db,'bookIssues'), where('status','in',['issued','reissued','overdue']));
    const unsub = onSnapshot(q, snap => { setTeacherLibraryIssues(snap.docs.map(d => ({ id: d.id, ...d.data() } as BookIssue))); }, () => {});
    return () => unsub();
  }, [profile, isAdmin, isLibrarian, isAssignedLibraryTeacher]);

  useEffect(() => {
    if (!profile) return;
    let q: any;
    if (isAdmin) q = query(collection(db,'courses'));
    else if (isTeacher) q = query(collection(db,'courses'), where('teacherId','==',profile.uid));
    else if (profile.courses && profile.courses.length > 0) q = query(collection(db,'courses'), where('id','in',profile.courses));
    else { setCourses([]); setLoading(false); return; }
    const unsub = onSnapshot(q, (snap: any) => { setCourses(snap.docs.map((d: any) => ({ id: d.id, ...d.data() } as Course))); }, (e: any) => handleFirestoreError(e, OperationType.LIST, 'courses'));
    return () => unsub();
  }, [profile]);

  useEffect(() => {
    if (!profile || courses.length === 0) { setAssignments([]); return; }
    const courseIds = courses.map(c => c.id);
    const chunks: string[][] = [];
    for (let i = 0; i < courseIds.length; i += 10) chunks.push(courseIds.slice(i, i+10));
    const allMap = new Map<string,Assignment>();
    const unsubs = chunks.map(chunk => {
      const q = query(collection(db,'assignments'), where('courseId','in',chunk));
      return onSnapshot(q, (snap: any) => { snap.docChanges().forEach((ch: any) => { if (ch.type==='removed') allMap.delete(ch.doc.id); else allMap.set(ch.doc.id, { id: ch.doc.id, ...ch.doc.data() } as Assignment); }); setAssignments(Array.from(allMap.values())); }, (e: any) => handleFirestoreError(e, OperationType.LIST, 'assignments'));
    });
    return () => unsubs.forEach(u => u());
  }, [profile, courses]);

  useEffect(() => {
    if (!profile || !isStudent) { setSubmissions([]); return; }
    const q = query(collection(db,'assignmentSubmissions'), where('studentId','==',profile.uid));
    const unsub = onSnapshot(q, (snap: any) => { setSubmissions(snap.docs.map((d: any) => ({ id: d.id, ...d.data() } as Submission))); }, (e: any) => handleFirestoreError(e, OperationType.LIST, 'assignmentSubmissions'));
    return () => unsub();
  }, [profile, isStudent]);

  useEffect(() => {
    if (!profile) return;
    const courseIds = courses.map(c => c.id);
    if (selectedCourse === 'all') {
      if (isStudent) {
        const u1 = onSnapshot(query(collection(db,'attendance'), where('studentId','==',profile.uid)), (snap: any) => setAttendance(snap.docs.map((d: any) => { const data=d.data(); return { ...data, date: data.date instanceof Timestamp ? data.date.toDate().toISOString() : data.date } as AttendanceRecord; })), (e: any) => handleFirestoreError(e, OperationType.LIST, 'attendance'));
        const u2 = onSnapshot(query(collection(db,'internalGrades'), where('studentId','==',profile.uid)), (snap: any) => setScores(snap.docs.map((d: any) => d.data() as InternalGrade)), (e: any) => handleFirestoreError(e, OperationType.LIST, 'internalGrades'));
        const u3 = onSnapshot(query(collection(db,'exams')), (snap: any) => setExams(snap.docs.map((d: any) => { const data=d.data(); return { id: d.id, ...data, date: data.date instanceof Timestamp ? data.date.toDate().toISOString() : data.date } as Exam; })), (e: any) => handleFirestoreError(e, OperationType.LIST, 'exams'));
        setLoading(false); return () => { u1(); u2(); u3(); };
      } else {
        if (courseIds.length === 0) { setLoading(false); return; }
        const chunks: string[][] = [];
        for (let i = 0; i < courseIds.length; i+=10) chunks.push(courseIds.slice(i,i+10));
        const attMap = new Map<string,AttendanceRecord>(); const scoreMap = new Map<string,InternalGrade>();
        const attUnsubs = chunks.map(chunk => onSnapshot(query(collection(db,'attendance'), where('courseId','in',chunk)), (snap: any) => { snap.docChanges().forEach((c: any) => { if (c.type==='removed') attMap.delete(c.doc.id); else { const data=c.doc.data(); attMap.set(c.doc.id, { ...data, date: data.date instanceof Timestamp ? data.date.toDate().toISOString() : data.date } as AttendanceRecord); } }); setAttendance(Array.from(attMap.values())); }, (e: any) => handleFirestoreError(e, OperationType.LIST, 'attendance')));
        const scoreUnsubs = chunks.map(chunk => onSnapshot(query(collection(db,'internalGrades'), where('courseId','in',chunk)), (snap: any) => { snap.docChanges().forEach((c: any) => { if (c.type==='removed') scoreMap.delete(c.doc.id); else scoreMap.set(c.doc.id, c.doc.data() as InternalGrade); }); setScores(Array.from(scoreMap.values())); }, (e: any) => handleFirestoreError(e, OperationType.LIST, 'internalGrades')));
        const examUnsub = onSnapshot(query(collection(db,'exams')), (snap: any) => setExams(snap.docs.map((d: any) => { const data=d.data(); return { id: d.id, ...data, date: data.date instanceof Timestamp ? data.date.toDate().toISOString() : data.date } as Exam; })), (e: any) => handleFirestoreError(e, OperationType.LIST, 'exams'));
        setLoading(false); return () => { [...attUnsubs,...scoreUnsubs,examUnsub].forEach(u => u()); };
      }
    } else {
      const attQ  = isStudent ? query(collection(db,'attendance'), where('studentId','==',profile.uid), where('courseId','==',selectedCourse)) : query(collection(db,'attendance'), where('courseId','==',selectedCourse));
      const scoreQ = isStudent ? query(collection(db,'internalGrades'), where('studentId','==',profile.uid)) : query(collection(db,'internalGrades'), where('courseId','==',selectedCourse));
      const examQ = query(collection(db,'exams'), where('courseId','==',selectedCourse));
      const u1 = onSnapshot(attQ, (snap: any) => setAttendance(snap.docs.map((d: any) => { const data=d.data(); return { ...data, date: data.date instanceof Timestamp ? data.date.toDate().toISOString() : data.date } as AttendanceRecord; })), (e: any) => handleFirestoreError(e, OperationType.LIST, 'attendance'));
      const u2 = onSnapshot(scoreQ, (snap: any) => setScores(snap.docs.map((d: any) => d.data() as InternalGrade)), (e: any) => handleFirestoreError(e, OperationType.LIST, 'internalGrades'));
      const u3 = onSnapshot(examQ, (snap: any) => setExams(snap.docs.map((d: any) => { const data=d.data(); return { id: d.id, ...data, date: data.date instanceof Timestamp ? data.date.toDate().toISOString() : data.date } as Exam; })), (e: any) => handleFirestoreError(e, OperationType.LIST, 'exams'));
      setLoading(false); return () => { u1(); u2(); u3(); };
    }
  }, [profile, selectedCourse, courses]);

  const now = new Date();
  const uniqueSlots = new Set(attendance.map(a => `${(a as any).courseId ?? ''}_${(a.date ?? '').toString().slice(0,10)}_${(a as any).sessionIdx ?? 0}`));
  const totalClasses = uniqueSlots.size;
  const presentCount = isStudent
    ? new Set(attendance.filter(a => a.status==='present').map(a => `${(a as any).courseId ?? ''}_${(a.date ?? '').toString().slice(0,10)}_${(a as any).sessionIdx ?? 0}`)).size
    : attendance.filter(a => a.status==='present').length;
  const denominator = isStudent ? totalClasses : attendance.length;
  const attendanceRate = denominator > 0 ? Math.round((presentCount/denominator)*100) : 0;

  const relevantScores = selectedCourse === 'all' ? scores : scores.filter(s => s.courseId === selectedCourse);
  const avgScore = relevantScores.length > 0
    ? (relevantScores.reduce((acc,s) => acc+(s.totalInternal||0), 0)/relevantScores.length).toFixed(1)+'/40'
    : '—';

  const visibleAssignments = selectedCourse === 'all' ? assignments : assignments.filter(a => a.courseId === selectedCourse);
  const next7 = new Date(now.getTime()+7*24*60*60*1000);
  const upcomingDeadlines = visibleAssignments.filter(a => a.dueDate && new Date(a.dueDate)>now && new Date(a.dueDate)<=next7).length;
  const upcomingExams = exams.filter(e => new Date(e.date)>now).length;
  const overdueCount = isStudent ? visibleAssignments.filter(a => a.dueDate && new Date(a.dueDate)<now && !submissions.some(s=>s.assignmentId===a.id)).length : 0;
  const studentOverdueCount = libraryIssues.filter(i => new Date(i.dueDate)<now).length;
  const teacherOverdueCount = teacherLibraryIssues.filter(i => new Date(i.dueDate)<now).length;

  const sortedDeadlines = visibleAssignments
    .filter(a => a.dueDate && new Date(a.dueDate)>=now)
    .sort((a,b) => new Date(a.dueDate!).getTime()-new Date(b.dueDate!).getTime())
    .slice(0,4);

  const role = profile?.role as 'student'|'teacher'|'admin'|'librarian'|undefined;
  // visiblePanels: role-based filter + inject Library for teacher and assigned library teacher
  // Student & normal teacher: only 'Search a Book' tab shown
  // Admin / Librarian / Assigned library teacher: full management tabs
  const visiblePanels = ALL_PANELS.filter(p => {
    if (!role) return true;
    if (p.id === 'library' && (isStudent || isTeacher || isAssignedLibraryTeacher)) return true;
    return p.roles.includes(role);
  }).map(p => {
    // Student and normal (non-assigned) teacher: Search only
    if (p.id === 'library' && (isStudent || (isTeacher && !isAssignedLibraryTeacher))) {
      return { ...p, subtitle: 'Search available books in the catalog', tabs: [{ label: 'Search a Book', path: '/library' }] };
    }
    if (p.id === 'assignment' && isStudent) {
      return { ...p, subtitle: 'View tasks, submit work & see marks', tabs: [{ label: 'View Assignments', path: '/assignment' }] };
    }
    return p;
  });

  return (
    <div className="space-y-6 md:space-y-8 pb-8">
      {/* Header */}
      <header className="flex flex-col gap-3">
        <div>
          <h2 className="text-2xl md:text-4xl font-bold text-neutral-900 tracking-tight flex items-center gap-3">
            <LayoutDashboard className="w-7 h-7 md:w-9 md:h-9 text-primary" />
            Dashboard
          </h2>
          <p className="text-neutral-500 mt-1 text-sm">
            Welcome back, <span className="text-primary font-semibold italic">{profile?.name}</span>
            {profile?.role && <span className="ml-2 text-xs uppercase font-mono font-bold text-neutral-300">· {profile.role}</span>}
          </p>
        </div>
        <div className="flex items-center gap-2 bg-white px-2 py-1.5 rounded-2xl border border-neutral-100 shadow-sm max-w-xs">
          <BookOpen className="w-4 h-4 text-neutral-400 shrink-0 ml-1" />
          <Select value={selectedCourse} onValueChange={setSelectedCourse}>
            <SelectTrigger className="border-none focus:ring-0 shadow-none bg-transparent font-semibold text-sm">
              <SelectValue placeholder="All Classrooms">
                {selectedCourse === 'all' ? 'All Classrooms' : courses.find(c=>c.id===selectedCourse)?.name ?? 'All Classrooms'}
              </SelectValue>
            </SelectTrigger>
            <SelectContent className="bg-white border-neutral-100 rounded-xl shadow-xl">
              <SelectItem value="all">All Classrooms</SelectItem>
              {courses.map(c => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </header>

      {/* Stats Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
        <StatCard title="Attendance" value={`${attendanceRate}%`} sub={totalClasses>0?`${totalClasses} sessions`:'No data yet'} icon={CheckCircle} iconBg="bg-emerald-100" iconColor="text-emerald-600" alert={attendanceRate>0&&attendanceRate<75} alertMsg="Below 75%" href="/attendance" />
        <StatCard title="Active Classes" value={courses.length.toString()} sub="Enrolled this semester" icon={BookOpen} iconBg="bg-blue-100" iconColor="text-blue-600" href="/classrooms" />
        <StatCard title="Avg. Internal" value={avgScore} sub={relevantScores.length>0?`${relevantScores.length} assessments`:'No scores yet'} icon={TrendingUp} iconBg="bg-purple-100" iconColor="text-purple-600" href="/exams" />
        <StatCard title="Deadlines" value={(upcomingDeadlines+upcomingExams).toString()} sub={overdueCount>0?`${overdueCount} overdue`:'Next 7 days'} icon={Clock} iconBg={overdueCount>0?'bg-red-100':'bg-orange-100'} iconColor={overdueCount>0?'text-red-600':'text-orange-600'} alert={overdueCount>0} alertMsg={`${overdueCount} overdue`} href="/assignment" />
      </div>

      {/* Quick Access Panels */}
      <section>
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-extrabold text-neutral-500 uppercase tracking-widest flex items-center gap-2">Quick Access</h3>
          <span className="text-xs text-neutral-400 font-bold">{visiblePanels.length} panels</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3 md:gap-4">
          {visiblePanels.map((panel, idx) => {
            const libOverdue = panel.id==='library' && (isAdmin||isLibrarian||isAssignedLibraryTeacher) && teacherOverdueCount>0 ? `${teacherOverdueCount} overdue`
              : panel.id==='library' && isStudent && studentOverdueCount>0 ? `${studentOverdueCount} overdue` : undefined;
            const attWarn = panel.id==='attendance' && attendanceRate>0 && attendanceRate<75 ? 'Low %' : undefined;
            const assignPendingCount = isStudent ? visibleAssignments.filter(a => !submissions.some(s => s.assignmentId === a.id)).length : 0;
            const assignBadge = panel.id === 'assignment' && isStudent && overdueCount > 0 ? `${overdueCount} overdue`
              : panel.id === 'assignment' && isStudent && assignPendingCount > 0 ? `${assignPendingCount} pending` : undefined;
            const badge = libOverdue || attWarn || assignBadge;
            const badgeColor = badge ? (libOverdue || assignBadge?.includes('overdue') ? 'bg-red-100 text-red-700' : assignBadge ? 'bg-violet-100 text-violet-700' : 'bg-amber-100 text-amber-700') : undefined;
            return <PanelCard key={panel.id} panel={panel} idx={idx} extraBadge={badge} extraBadgeColor={badgeColor} />;
          })}
        </div>
      </section>

      {/* Upcoming Deadlines */}
      {sortedDeadlines.length > 0 && (
        <section>
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-xs font-black text-neutral-400 uppercase tracking-widest font-mono flex items-center gap-2">
              <Clock className="w-3 h-3" /> Upcoming Deadlines
            </h3>
            <Link to="/assignment" className="text-xs font-bold text-primary hover:underline flex items-center gap-1">View All <ArrowRight className="w-3 h-3" /></Link>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
            {sortedDeadlines.map(a => {
              const course = courses.find(c => c.id===a.courseId);
              const due = new Date(a.dueDate!);
              const daysLeft = Math.ceil((due.getTime()-now.getTime())/(1000*60*60*24));
              const submitted = isStudent && submissions.some(s => s.assignmentId===a.id);
              return (
                <Link key={a.id} to="/assignment" className={cn('flex items-start gap-3 p-3 rounded-2xl border transition-all hover:shadow-md', submitted?'bg-emerald-50 border-emerald-100':daysLeft<=1?'bg-red-50 border-red-200':daysLeft<=3?'bg-amber-50 border-amber-200':'bg-neutral-50 border-neutral-100')}>
                  <div className={cn('p-2 rounded-xl shrink-0', submitted?'bg-emerald-100':daysLeft<=1?'bg-red-100':'bg-amber-100')}>
                    <FileText className={cn('w-4 h-4', submitted?'text-emerald-600':daysLeft<=1?'text-red-600':'text-amber-600')} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="font-bold text-neutral-900 text-sm truncate">{a.title}</p>
                    <p className="text-xs text-neutral-400 font-mono mt-0.5">{course?.name}</p>
                    <span className={cn('text-xs font-black px-1.5 py-0.5 rounded-full mt-1 inline-block', submitted?'bg-emerald-200 text-emerald-800':daysLeft<=0?'bg-red-200 text-red-800 animate-pulse':daysLeft===1?'bg-amber-200 text-amber-800':'bg-neutral-200 text-neutral-600')}>
                      {submitted?'Done ✓':daysLeft<=0?'Overdue':daysLeft===1?'Tomorrow':`${daysLeft}d left`}
                    </span>
                  </div>
                </Link>
              );
            })}
          </div>
        </section>
      )}

      {/* Library Alert - Student */}
      {isStudent && libraryIssues.length > 0 && (
        <section>
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-xs font-black text-neutral-400 uppercase tracking-widest font-mono flex items-center gap-2">
              <BookMarked className="w-3 h-3" /> My Library Books
              {studentOverdueCount>0 && <span className="text-xs bg-red-100 text-red-700 font-black px-2 py-0.5 rounded-full animate-pulse">{studentOverdueCount} OVERDUE</span>}
            </h3>
            <Link to="/library" className="text-xs font-bold text-primary hover:underline flex items-center gap-1">View All <ArrowRight className="w-3 h-3" /></Link>
          </div>
          <div className="flex gap-3 overflow-x-auto pb-1">
            {libraryIssues.slice(0,3).map(issue => {
              const due = new Date(issue.dueDate); const isPast=due<now;
              const daysLeft = Math.ceil((due.getTime()-now.getTime())/(1000*60*60*24));
              return (
                <Link key={issue.id} to="/library" className={cn('shrink-0 w-44 p-3 rounded-2xl border text-xs transition-all hover:shadow-md', isPast?'bg-red-50 border-red-200':daysLeft<=2?'bg-amber-50 border-amber-200':'bg-neutral-50 border-neutral-100')}>
                  <BookMarked className="w-4 h-4 text-primary mb-1.5" />
                  <p className="font-bold text-neutral-900 truncate">{issue.bookTitle}</p>
                  <p className="text-xs text-neutral-400 font-mono mt-0.5">Due: {due.toLocaleDateString('en-IN',{day:'numeric',month:'short'})}</p>
                  <span className={cn('text-xs font-black px-1.5 py-0.5 rounded-full mt-1 inline-block', isPast?'bg-red-200 text-red-800':daysLeft<=2?'bg-amber-200 text-amber-800':'bg-emerald-100 text-emerald-800')}>
                    {isPast?'Overdue':`${daysLeft}d left`}
                  </span>
                </Link>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}

function StatCard({ title, value, sub, icon: Icon, iconBg, iconColor, alert, alertMsg, href }: { title: string; value: string; sub: string; icon: any; iconBg: string; iconColor: string; alert?: boolean; alertMsg?: string; href: string; }) {
  return (
    <motion.div whileHover={{ y: -3, scale: 1.01 }} whileTap={{ scale: 0.98 }} transition={{ duration: 0.15 }}>
      <Link to={href} className="block h-full">
        <Card className="border border-neutral-100 shadow-sm bg-white overflow-hidden relative group cursor-pointer h-full">
          {alert && <div className="absolute top-0 left-0 right-0 h-0.5 bg-red-500 animate-pulse" />}
          {/* Hover tint overlay */}
          <div className="absolute inset-0 bg-primary/[0.02] opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none" />
          <CardContent className="p-4 md:p-5 flex flex-col justify-between h-full">
            <div className="flex items-start justify-between">
              <div className="min-w-0 flex-1 pr-2">
                <p className="text-xs font-extrabold text-neutral-900 uppercase tracking-widest">{title}</p>
                <h3 className={cn('text-2xl md:text-3xl font-black tracking-tighter mt-1', alert?'text-red-600':'text-neutral-900')}>{value}</h3>
                <p className={cn('text-xs font-bold mt-1 truncate', alert?'text-red-500':'text-neutral-700')}>{alert&&alertMsg?alertMsg:sub}</p>
              </div>
              <div className={cn('p-2.5 md:p-3 rounded-2xl shrink-0 transition-transform group-hover:scale-110 duration-200', iconBg)}>
                <Icon className={cn('w-5 h-5 md:w-6 md:h-6', iconColor)} />
              </div>
            </div>
          </CardContent>
        </Card>
      </Link>
    </motion.div>
  );
}

function PanelCard({ panel, idx, extraBadge, extraBadgeColor }: { key?: string | number; panel: NavPanel; idx: number; extraBadge?: string; extraBadgeColor?: string; }) {
  const Icon = panel.icon;
  const hasTabs = panel.tabs && panel.tabs.length > 0;
  const [expanded, setExpanded] = useState(false);

  return (
    <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, delay: idx*0.04 }}>
      <Card className={cn(
        'border shadow-sm bg-white overflow-hidden transition-all duration-200',
        expanded ? 'border-primary/30 shadow-lg' : 'border-neutral-100 hover:shadow-md hover:-translate-y-0.5'
      )}>
        {/* ── Clickable header ── */}
        <div
          className={cn('block p-4 pb-3 bg-gradient-to-br cursor-pointer select-none', panel.gradient)}
          onClick={() => hasTabs ? setExpanded(prev => !prev) : undefined}
        >
          <div className="flex items-start justify-between">
            <div className="flex items-center gap-3">
              <div className={cn('p-2.5 rounded-2xl shrink-0 transition-transform duration-200', panel.iconBg, expanded && 'scale-110')}>
                <Icon className={cn('w-5 h-5', panel.iconColor)} />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  {/* Title navigates directly */}
                  <Link
                    to={panel.path}
                    onClick={e => e.stopPropagation()}
                    className="font-bold text-neutral-900 text-sm hover:text-primary transition-colors"
                  >
                    {panel.title}
                  </Link>
                  {panel.highlight && <span className="flex items-center gap-0.5 text-xs font-black bg-emerald-100 text-emerald-700 px-1.5 py-0.5 rounded-full"><span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse inline-block mr-0.5" />LIVE</span>}
                  {extraBadge && <span className={cn('text-xs font-black px-1.5 py-0.5 rounded-full', extraBadgeColor||'bg-amber-100 text-amber-700')}>{extraBadge}</span>}
                </div>
                <p className="text-xs text-neutral-600 font-semibold mt-0.5">{panel.subtitle}</p>
              </div>
            </div>
            {/* Arrow — rotates when expanded */}
            <motion.div animate={{ rotate: expanded ? 90 : 0 }} transition={{ duration: 0.2 }}>
              <ArrowRight className={cn('w-4 h-4 transition-colors shrink-0 mt-0.5', expanded ? 'text-primary' : 'text-neutral-300')} />
            </motion.div>
          </div>
        </div>

        {/* ── Expandable tabs — only shown after click ── */}
        <motion.div
          initial={false}
          animate={expanded ? { height: 'auto', opacity: 1 } : { height: 0, opacity: 0 }}
          transition={{ duration: 0.22, ease: 'easeInOut' }}
          style={{ overflow: 'hidden' }}
        >
          {hasTabs
            ? <div className="border-t border-neutral-100 divide-y divide-neutral-50">
                {panel.tabs!.map((tab, ti) => (
                  <Link key={ti} to={tab.path} className="flex items-center justify-between px-4 py-2.5 hover:bg-neutral-50 transition-colors group/tab">
                    <span className="text-xs font-semibold text-neutral-700 group-hover/tab:text-primary transition-colors">{tab.label}</span>
                    <div className="flex items-center gap-2">
                      {tab.badge && <span className={cn('text-xs font-black px-1.5 py-0.5 rounded-full', tab.badgeColor||'bg-neutral-100 text-neutral-500')}>{tab.badge}</span>}
                      <ChevronRight className="w-3.5 h-3.5 text-neutral-300 group-hover/tab:text-primary transition-all" />
                    </div>
                  </Link>
                ))}
              </div>
            : <Link to={panel.path} className="flex items-center justify-between px-4 py-2.5 hover:bg-neutral-50 transition-colors group/tab border-t border-neutral-50">
                <span className="text-xs font-semibold text-neutral-400 group-hover/tab:text-primary transition-colors">Open {panel.title}</span>
                <ChevronRight className="w-3.5 h-3.5 text-neutral-300 group-hover/tab:text-primary transition-colors" />
              </Link>
          }
        </motion.div>
      </Card>
    </motion.div>
  );
}
