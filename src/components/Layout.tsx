import { Outlet, Link, useNavigate, useLocation } from 'react-router-dom';
import { UserProfile, Course } from '../types';
import { logout, db } from '../lib/firebase';
import {
  LayoutDashboard, CalendarCheck, GraduationCap, FileText, LogOut, Menu, X,
  BookOpen, Settings as SettingsIcon, School, Cpu, ChevronDown, ClipboardList,
  Library, ScrollText, ChevronRight, BarChart3, FileSpreadsheet, Shield, BookMarked,
  Bell, Check, AlertCircle, Sparkles, FolderOpen,
} from 'lucide-react';
import { useState, useEffect, useRef } from 'react';
import { collection, query, where, getDocs } from 'firebase/firestore';
import { Button } from '@/components/ui/button';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { cn } from '@/lib/utils';
import { useInstitutionConfig } from '../lib/institutionConfig';
import { subscribeToNotifications, markAllNotificationsRead, markNotificationRead } from '../lib/libraryNotifications';
import { subscribeToAssignmentNotifications, markAllAssignmentNotificationsRead, markAssignmentNotificationRead } from '../lib/assignmentNotifications';
import { LibraryNotification, AssignmentNotification } from '../types';

type CombinedNotification =
  | ({ kind: 'library' } & LibraryNotification)
  | ({ kind: 'assignment' } & AssignmentNotification);

// Reliable avatar: shows photo if available, falls back to letter initial
function UserAvatar({ photoUrl, name, size = 'md' }: { photoUrl?: string; name?: string; size?: 'sm' | 'md' }) {
  const [imgError, setImgError] = useState(false);
  // Reset error state whenever the photoUrl changes (e.g., after Settings upload)
  useEffect(() => { setImgError(false); }, [photoUrl]);

  const initial = name?.charAt(0)?.toUpperCase() || 'U';
  const sizeClass = size === 'sm' ? 'w-9 h-9 text-sm' : 'w-11 h-11 text-base';
  const showPhoto = !!photoUrl && !imgError;
  return (
    <div className={cn(
      'rounded-full overflow-hidden border-2 border-white shadow-sm shrink-0 flex items-center justify-center font-black',
      sizeClass,
      showPhoto ? 'bg-neutral-100' : 'bg-primary text-white'
    )}>
      {showPhoto ? (
        <img
          src={photoUrl}
          alt={name || 'User'}
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className="w-full h-full object-cover"
        />
      ) : (
        <span style={{ lineHeight: 1 }}>{initial}</span>
      )}
    </div>
  );
}

function NotificationDropdown({
  notifications,
  unreadCount,
  onClose,
  onMarkAllRead,
  onMarkRead,
  onNavigate,
}: {
  notifications: CombinedNotification[];
  unreadCount: number;
  onClose: () => void;
  onMarkAllRead: () => void;
  onMarkRead: (item: CombinedNotification) => void;
  onNavigate: (path: string) => void;
}) {
  const [activeFilter, setActiveFilter] = useState<'all' | 'assignments' | 'library'>('all');

  const filtered = notifications.filter(n => {
    if (activeFilter === 'assignments') return n.kind === 'assignment';
    if (activeFilter === 'library') return n.kind === 'library';
    return true;
  });

  return (
    <div className="absolute right-0 top-full mt-2 w-80 sm:w-96 bg-white rounded-2xl shadow-2xl border border-neutral-100 overflow-hidden z-[100] animate-in fade-in slide-in-from-top-2 duration-200">
      <div className="p-3.5 bg-neutral-50 border-b border-neutral-100 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Bell className="w-4 h-4 text-primary" />
          <span className="text-xs font-bold text-neutral-900">Notifications</span>
          {unreadCount > 0 && (
            <span className="text-[10px] font-black px-1.5 py-0.5 rounded-full bg-red-100 text-red-700">
              {unreadCount} new
            </span>
          )}
        </div>
        {unreadCount > 0 && (
          <button
            onClick={onMarkAllRead}
            className="text-[11px] font-bold text-primary hover:underline"
          >
            Mark all read
          </button>
        )}
      </div>

      {/* Filter Tabs */}
      <div className="flex border-b border-neutral-100 bg-neutral-50/50 px-2 pt-1 gap-1 text-[11px] font-bold">
        <button
          onClick={() => setActiveFilter('all')}
          className={cn(
            'px-3 py-1.5 rounded-lg transition-colors',
            activeFilter === 'all' ? 'bg-white text-primary shadow-sm' : 'text-neutral-500 hover:text-neutral-800'
          )}
        >
          All ({notifications.length})
        </button>
        <button
          onClick={() => setActiveFilter('assignments')}
          className={cn(
            'px-3 py-1.5 rounded-lg transition-colors',
            activeFilter === 'assignments' ? 'bg-white text-violet-700 shadow-sm' : 'text-neutral-500 hover:text-neutral-800'
          )}
        >
          Assignments ({notifications.filter(n => n.kind === 'assignment').length})
        </button>
        <button
          onClick={() => setActiveFilter('library')}
          className={cn(
            'px-3 py-1.5 rounded-lg transition-colors',
            activeFilter === 'library' ? 'bg-white text-amber-700 shadow-sm' : 'text-neutral-500 hover:text-neutral-800'
          )}
        >
          Library ({notifications.filter(n => n.kind === 'library').length})
        </button>
      </div>

      <div className="max-h-72 overflow-y-auto divide-y divide-neutral-50">
        {filtered.length === 0 ? (
          <div className="p-8 text-center text-xs text-neutral-400">
            No notifications yet
          </div>
        ) : (
          filtered.slice(0, 10).map(n => {
            const isAssignment = n.kind === 'assignment';
            const isRead = n.read;

            return (
              <div
                key={`${n.kind}_${n.id}`}
                onClick={() => {
                  onMarkRead(n);
                  onClose();
                  if (isAssignment) {
                    onNavigate(`/assignment?course=${n.courseId}&name=${encodeURIComponent(n.courseName)}`);
                  } else {
                    onNavigate('/library');
                  }
                }}
                className={cn(
                  'p-3 hover:bg-neutral-50 cursor-pointer transition-colors flex items-start gap-2.5 text-left',
                  !isRead ? (isAssignment ? 'bg-violet-50/40' : 'bg-amber-50/50') : 'bg-white'
                )}
              >
                <div className={cn(
                  'w-2 h-2 rounded-full mt-1.5 shrink-0',
                  !isRead ? (isAssignment ? 'bg-violet-600' : 'bg-amber-500') : 'bg-transparent'
                )} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className={cn(
                      'text-[9px] font-black px-1.5 py-0.5 rounded-md uppercase tracking-wider',
                      isAssignment ? 'bg-violet-100 text-violet-700' : 'bg-amber-100 text-amber-800'
                    )}>
                      {isAssignment ? 'Assignment' : 'Library'}
                    </span>
                    <p className="text-xs font-bold text-neutral-900 truncate">
                      {isAssignment ? (n as AssignmentNotification).title : (n as LibraryNotification).bookTitle}
                    </p>
                  </div>
                  <p className="text-[11px] text-neutral-600 mt-1 line-clamp-2 leading-relaxed">{n.message}</p>
                  <span className="text-[9px] text-neutral-400 font-mono mt-1 block">
                    {n.createdAt ? new Date(n.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''}
                  </span>
                </div>
              </div>
            );
          })
        )}
      </div>

      <div className="p-2.5 bg-neutral-50 border-t border-neutral-100 flex items-center justify-between text-xs font-bold">
        <button
          onClick={() => {
            onClose();
            onNavigate('/assignment');
          }}
          className="text-violet-600 hover:underline flex items-center gap-1 px-2 py-1"
        >
          View Assignments
          <ChevronRight className="w-3 h-3" />
        </button>
        <button
          onClick={() => {
            onClose();
            onNavigate('/library');
          }}
          className="text-amber-700 hover:underline flex items-center gap-1 px-2 py-1"
        >
          View Library
          <ChevronRight className="w-3 h-3" />
        </button>
      </div>
    </div>
  );
}

interface LayoutProps { profile: UserProfile | null; }

export default function Layout({ profile }: LayoutProps) {
  const config = useInstitutionConfig();
  const navigate = useNavigate();
  const location = useLocation();
  const [isMobileMenuOpen, setIsMobileMenuOpen]   = useState(false);
  const [isClassroomOpen, setIsClassroomOpen]     = useState(true);
  const [isMSTOpen,        setIsMSTOpen]        = useState(false);
  const [isAssignmentOpen, setIsAssignmentOpen] = useState(false);
  const [showSubjectPicker, setShowSubjectPicker] = useState(false);
  const [pickerAction, setPickerAction]           = useState<'assignment-post'|'assignment-marks'|'mst1'|'mst2'>('assignment-post');
  const [teacherCourses, setTeacherCourses]       = useState<Course[]>([]);
  const [libraryNotifications, setLibraryNotifications] = useState<LibraryNotification[]>([]);
  const [assignmentNotifications, setAssignmentNotifications] = useState<AssignmentNotification[]>([]);
  const [isNotifOpen, setIsNotifOpen]             = useState(false);
  const [showLoginToast, setShowLoginToast]       = useState(false);
  const [libraryTeacherId, setLibraryTeacherId]   = useState<string>('');
  const [libraryConfigLoaded, setLibraryConfigLoaded] = useState(false);
  const notifDropdownRef                          = useRef<HTMLDivElement>(null);
  const mobileNotifDropdownRef                    = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (profile?.uid && profile?.role === 'student') {
      const unsub1 = subscribeToNotifications(profile.uid, (notifs) => {
        setLibraryNotifications(notifs);
      });
      const unsub2 = subscribeToAssignmentNotifications(profile.uid, (notifs) => {
        setAssignmentNotifications(notifs);
      });
      return () => {
        unsub1();
        unsub2();
      };
    }
  }, [profile?.uid, profile?.role]);

  const combinedNotifications: CombinedNotification[] = [
    ...assignmentNotifications.map(n => ({ kind: 'assignment' as const, ...n })),
    ...libraryNotifications.map(n => ({ kind: 'library' as const, ...n })),
  ].sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());

  const unreadCount = combinedNotifications.filter(n => !n.read).length;

  const handleMarkAllRead = async () => {
    if (!profile?.uid) return;
    await Promise.all([
      markAllNotificationsRead(profile.uid),
      markAllAssignmentNotificationsRead(profile.uid),
    ]);
  };

  const handleMarkRead = async (item: CombinedNotification) => {
    if (item.kind === 'assignment') {
      await markAssignmentNotificationRead(item.id);
    } else {
      await markNotificationRead(item.id);
    }
  };

  // Show login alert toast once if there are unread notifications
  useEffect(() => {
    if (profile?.role === 'student' && combinedNotifications.some(n => !n.read)) {
      const key = `user_notif_seen_${profile.uid}_${new Date().toDateString()}`;
      if (!sessionStorage.getItem(key)) {
        setShowLoginToast(true);
        sessionStorage.setItem(key, '1');
      }
    }
  }, [profile?.role, profile?.uid, combinedNotifications]);

  // Close notif dropdown on outside click
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      const target = event.target as Node;
      if (
        notifDropdownRef.current && !notifDropdownRef.current.contains(target) &&
        mobileNotifDropdownRef.current && !mobileNotifDropdownRef.current.contains(target)
      ) {
        setIsNotifOpen(false);
      }
    }
    if (isNotifOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      return () => document.removeEventListener('mousedown', handleClickOutside);
    }
  }, [isNotifOpen]);

  useEffect(() => {
    if ((profile?.role === 'teacher' || profile?.role === 'admin') && profile?.uid) {
      const q = profile.role === 'admin'
        ? query(collection(db, 'courses'))
        : query(collection(db, 'courses'), where('teacherId', '==', profile.uid));
      getDocs(q).then(snap => setTeacherCourses(snap.docs.map(d => ({ id: d.id, ...d.data() } as Course))));
    }
  }, [profile?.uid, profile?.role]);

  // Load library officer config from Firestore (system/config)
  useEffect(() => {
    import('../lib/firebase').then(({ db: fireDb }) => {
      import('firebase/firestore').then(({ doc: fbDoc, getDoc: fbGetDoc }) => {
        fbGetDoc(fbDoc(fireDb, 'system', 'config')).then(snap => {
          if (snap.exists()) setLibraryTeacherId(snap.data().libraryTeacherId || '');
          setLibraryConfigLoaded(true);
        }).catch(() => setLibraryConfigLoaded(true));
      });
    });
  }, []);

  useEffect(() => { setIsMobileMenuOpen(false); }, [location.pathname]);
  useEffect(() => {
    document.body.style.overflow = isMobileMenuOpen ? 'hidden' : '';
    return () => { document.body.style.overflow = ''; };
  }, [isMobileMenuOpen]);

  const isClassroomActive = location.pathname === '/classrooms' || location.pathname === '/attendance';
  const isTeacherOrAdmin  = profile?.role === 'teacher' || profile?.role === 'admin';
  const handleLogout = async () => { await logout(); navigate('/login'); };

  const openSubjectPicker = (action: 'assignment-post'|'assignment-marks'|'mst1'|'mst2') => { setPickerAction(action); setShowSubjectPicker(true); };
  const handleSubjectPick = (course: Course) => {
    setShowSubjectPicker(false);
    if (pickerAction === 'assignment-post') {
      navigate(`/assignment?course=${course.id}&name=${encodeURIComponent(course.name)}&tab=post`);
    } else if (pickerAction === 'assignment-marks') {
      navigate(`/assignment?course=${course.id}&name=${encodeURIComponent(course.name)}&tab=marks`);
    } else if (pickerAction === 'mst1') {
      navigate(`/mst?course=${course.id}&mst=1`);
    } else {
      navigate(`/mst?course=${course.id}&mst=2`);
    }
  };

  const examLabel = profile?.role === 'student'
    ? (config.examName ? `${config.examName} Marks` : 'Assessment Marks')
    : 'Event Attendance';

  // Library is visible to ALL roles — students/teachers browse, librarian/admin manage
  const canSeeLibrary = !!profile?.role;

  const topNavItems = [
    { name: 'Admin Panel', path: '/admin', icon: Shield, roles: ['admin'] },
    { name: 'Sheets', path: '/excel', icon: FileSpreadsheet, roles: ['teacher', 'admin'] },
    ...(canSeeLibrary ? [{ name: 'Library', path: '/library', icon: BookMarked }] : []),
    { name: 'AI Study Hub', path: '/ai', icon: Sparkles, roles: ['teacher', 'student', 'admin'] },
    { name: 'Assignments', path: '/assignment', icon: ClipboardList, roles: ['teacher', 'student'] },
    { name: examLabel, path: '/exams', icon: GraduationCap, roles: ['student', 'teacher'] },
    { name: 'Question Papers', path: '/papers', icon: FileText, roles: ['student', 'teacher'] },
    { name: 'Resources', path: '/resources', icon: FolderOpen, roles: ['student', 'teacher', 'admin'] },
    { name: 'Settings', path: '/settings', icon: SettingsIcon },
  ].filter(item => !item.roles || item.roles.includes(profile?.role || ''));

  const bottomExamLabel = config.examName ? config.examName : (profile?.role === 'student' ? 'Marks' : 'Events');

  const bottomNavItems = (() => {
    if (profile?.role === 'student') {
      return [
        { name: 'Home', path: '/', icon: LayoutDashboard },
        { name: 'Classes', path: '/classrooms', icon: BookOpen },
        { name: 'AI Hub', path: '/ai', icon: Sparkles },
        { name: 'Assign', path: '/assignment', icon: ClipboardList },
        { name: 'Library', path: '/library', icon: BookMarked },
        { name: bottomExamLabel, path: '/exams', icon: GraduationCap },
        { name: 'Papers', path: '/papers', icon: FileText },
        { name: 'Resources', path: '/resources', icon: FolderOpen },
        { name: 'Settings', path: '/settings', icon: SettingsIcon },
      ];
    }
    if (profile?.role === 'teacher') {
      return [
        { name: 'Home', path: '/', icon: LayoutDashboard },
        { name: 'Classes', path: '/classrooms', icon: BookOpen },
        { name: 'Attend', path: '/attendance', icon: CalendarCheck },
        { name: 'AI Hub', path: '/ai', icon: Sparkles },
        { name: 'Library', path: '/library', icon: BookMarked },
        { name: 'Assign', path: '/assignment', icon: ClipboardList },
        { name: 'Sheets', path: '/excel', icon: FileSpreadsheet },
        { name: 'Events', path: '/exams', icon: GraduationCap },
        { name: 'Papers', path: '/papers', icon: FileText },
        { name: 'Resources', path: '/resources', icon: FolderOpen },
        { name: 'Settings', path: '/settings', icon: SettingsIcon },
      ];
    }
    if (profile?.role === 'admin') {
      return [
        { name: 'Admin', path: '/admin', icon: Shield },
        { name: 'Faculty', path: '/admin?tab=faculty', icon: School },
        { name: 'Sheets', path: '/excel', icon: FileSpreadsheet },
        { name: 'Classes', path: '/classrooms', icon: BookOpen },
        { name: 'Library', path: '/library', icon: BookMarked },
        { name: 'Attend', path: '/attendance', icon: CalendarCheck },
        { name: 'Resources', path: '/resources', icon: FolderOpen },
        { name: 'RFID Duty', path: '/admin?tab=rfid', icon: Cpu },
        { name: 'Settings', path: '/settings', icon: SettingsIcon },
      ];
    }
    // Fallback (librarian role)
    return [
      { name: 'Home', path: '/', icon: LayoutDashboard },
      { name: 'Library', path: '/library', icon: BookMarked },
      { name: 'Settings', path: '/settings', icon: SettingsIcon },
    ];
  })();

  const isNavActive = (itemPath: string) => {
    const currentFullPath = location.pathname + location.search;
    if (itemPath.includes('?')) {
      return currentFullPath === itemPath;
    }
    if (itemPath === '/') {
      return location.pathname === '/' && (!location.search || location.search === '');
    }
    if (itemPath === '/admin') {
      if (profile?.role === 'admin' && location.pathname === '/' && (!location.search || location.search === '')) return true;
      return location.pathname === '/admin' && (!location.search || location.search === '?tab=overview' || location.search === '?tab=institution');
    }
    return location.pathname.startsWith(itemPath);
  };

  const SubRow = ({ icon: Icon, label, isActive = false, onClick, hasChevron = false, isOpen = false }: { icon:any; label:string; isActive?:boolean; onClick:()=>void; hasChevron?:boolean; isOpen?:boolean; }) => (
    <button onClick={onClick} className={cn('w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm font-semibold transition-all text-left', isActive ? 'bg-primary/10 text-primary' : 'text-neutral-500 hover:bg-neutral-100 hover:text-neutral-800')}>
      <Icon className={cn('w-3.5 h-3.5 shrink-0', isActive ? 'text-primary' : 'text-neutral-400')} />
      <span className="flex-1">{label}</span>
      {hasChevron && <ChevronRight className={cn('w-3.5 h-3.5 transition-transform duration-200', isOpen ? 'rotate-90' : '', isActive ? 'text-primary' : 'text-neutral-300')} />}
    </button>
  );

  const SubLeaf = ({ icon: Icon, label, isActive = false, to, onClick }: { icon:any; label:string; isActive?:boolean; to?:string; onClick?:()=>void; }) => {
    const cls = cn('flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-semibold transition-all', isActive ? 'bg-primary/10 text-primary' : 'text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700');
    if (to) return <Link to={to} onClick={onClick} className={cls}><Icon className={cn('w-3 h-3 shrink-0', isActive ? 'text-primary' : 'text-neutral-300')} />{label}</Link>;
    return <button onClick={onClick} className={cls}><Icon className={cn('w-3 h-3 shrink-0', isActive ? 'text-primary' : 'text-neutral-300')} />{label}</button>;
  };

  const ClassroomSubTree = ({ onClose }: { onClose?: () => void }) => (
    <div className="mt-1 ml-4 pl-3 border-l-2 border-neutral-100 space-y-0.5">
      {profile?.role === 'student' && (
        <SubLeaf icon={ClipboardList} label="Assignments" isActive={location.pathname === '/assignment'} to="/assignment" onClick={onClose} />
      )}
      {isTeacherOrAdmin && (
        <>
          <SubLeaf icon={CalendarCheck} label="Attendance" isActive={location.pathname === '/attendance'} to="/attendance" onClick={onClose} />

          {/* Assignment — expandable like MST */}
          <SubRow
            icon={ClipboardList}
            label="Assignment"
            hasChevron
            isOpen={isAssignmentOpen}
            isActive={location.pathname === '/assignment'}
            onClick={() => setIsAssignmentOpen(o => !o)}
          />
          {isAssignmentOpen && (
            <div className="ml-4 pl-2 border-l-2 border-neutral-100 space-y-0.5">
              <SubLeaf icon={ClipboardList} label="Post Assignment" onClick={() => { onClose?.(); openSubjectPicker('assignment-post'); }} />
              <SubLeaf icon={BarChart3}    label="Student Marks"   onClick={() => { onClose?.(); openSubjectPicker('assignment-marks'); }} />
            </div>
          )}

          <SubRow icon={GraduationCap} label="MST" hasChevron isOpen={isMSTOpen} onClick={() => setIsMSTOpen(o => !o)} />
          {isMSTOpen && (
            <div className="ml-4 pl-2 border-l-2 border-neutral-100 space-y-0.5">
              <SubLeaf icon={GraduationCap} label="MST 1" onClick={() => { onClose?.(); openSubjectPicker('mst1'); }} />
              <SubLeaf icon={GraduationCap} label="MST 2" onClick={() => { onClose?.(); openSubjectPicker('mst2'); }} />
            </div>
          )}
        </>
      )}
      {/* Syllabus is now inside Resources page as a category */}
    </div>
  );


  return (
    <div className="flex h-screen bg-neutral-50 overflow-hidden">

      {showSubjectPicker && (
        <div className="fixed inset-0 z-[200] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={() => setShowSubjectPicker(false)} />
          <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6 z-10">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-base font-bold text-neutral-900">{pickerAction === 'assignment-post' ? 'Post Assignment' : pickerAction === 'assignment-marks' ? 'Student Marks' : pickerAction === 'mst1' ? 'MST 1 Marks' : 'MST 2 Marks'}</h3>
                <p className="text-xs text-neutral-500 mt-0.5">Select a subject to continue</p>
              </div>
              <button onClick={() => setShowSubjectPicker(false)} className="w-8 h-8 rounded-full flex items-center justify-center text-neutral-400 hover:bg-neutral-100"><X className="w-4 h-4" /></button>
            </div>
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {teacherCourses.length === 0 ? (
                <p className="text-sm text-neutral-400 text-center py-8">No courses found. Create a course first.</p>
              ) : teacherCourses.map(course => (
                <button key={course.id} onClick={() => handleSubjectPick(course)} className="w-full flex items-center gap-3 p-3 rounded-xl border border-neutral-100 hover:border-primary/30 hover:bg-primary/5 transition-all text-left group">
                  <div className="w-9 h-9 rounded-xl bg-primary/10 flex items-center justify-center shrink-0"><BookOpen className="w-4 h-4 text-primary" /></div>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-neutral-900 truncate group-hover:text-primary transition-colors">{course.name}</p>
                    <p className="text-[10px] text-neutral-400 font-mono">{course.code || course.id.slice(0,8)} · Sem {course.semester}</p>
                  </div>
                  <ChevronRight className="w-4 h-4 text-neutral-300 group-hover:text-primary ml-auto shrink-0" />
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      <aside className="hidden md:flex md:flex-col w-60 lg:w-72 bg-white border-r border-neutral-200">
        <div className="p-5 lg:p-8"><div className="flex items-center gap-3"><img src={config.logoUrl || '/ptu-logo.png'} alt={`${config.instituteName} Logo`} className="w-10 h-10 lg:w-12 lg:h-12 object-contain" /><div><h1 className="text-lg lg:text-xl font-bold text-primary tracking-tighter leading-none">{config.instituteName}</h1><p className="text-[10px] text-neutral-500 font-medium tracking-tight leading-tight">{config.instituteSubtitle}</p></div></div></div>
        <nav className="flex-1 px-4 lg:px-6 space-y-0.5 overflow-y-auto">
          <p className="text-xs font-black text-neutral-800 uppercase tracking-widest mb-4 px-4 font-sans">Main Menu</p>
          <Link to="/" className={cn('flex items-center gap-3 px-4 py-3.5 rounded-xl text-sm font-bold transition-all duration-200', location.pathname === '/' ? 'bg-primary text-white shadow-lg shadow-primary/20 translate-x-1' : 'text-neutral-700 hover:bg-neutral-100')}>
            <LayoutDashboard className={cn('w-5 h-5', location.pathname === '/' ? 'text-white' : 'text-neutral-500')} />Dashboard
          </Link>
          <div>
            <div className={cn('flex items-center rounded-xl text-sm font-bold transition-all duration-200 overflow-hidden', isClassroomActive ? 'bg-primary text-white shadow-lg shadow-primary/20' : 'text-neutral-700 hover:bg-neutral-100')}>
              <Link to="/classrooms" className="flex items-center gap-3 px-4 py-3.5 flex-1"><BookOpen className={cn('w-5 h-5 shrink-0', isClassroomActive ? 'text-white' : 'text-neutral-500')} />Classroom</Link>
              <button onClick={() => setIsClassroomOpen(o => !o)} className="px-3 py-3.5 hover:opacity-70" aria-label="Toggle"><ChevronDown className={cn('w-4 h-4 transition-transform duration-200', isClassroomOpen ? 'rotate-180' : '', isClassroomActive ? 'text-white' : 'text-neutral-400')} /></button>
            </div>
            <div className={cn('overflow-hidden transition-all duration-300 ease-in-out', isClassroomOpen ? 'max-h-96 opacity-100' : 'max-h-0 opacity-0')}><ClassroomSubTree /></div>
          </div>
          {topNavItems.map(item => {
            const isActive = isNavActive(item.path);
            return (
              <Link
                key={item.path}
                to={item.path}
                className={cn(
                  'flex items-center gap-3 px-4 py-3.5 rounded-xl text-sm font-bold transition-all duration-200',
                  isActive ? 'bg-primary text-white shadow-lg shadow-primary/20 translate-x-1' : 'text-neutral-700 hover:bg-neutral-100'
                )}
              >
                <item.icon className={cn('w-5 h-5', isActive ? 'text-white' : 'text-neutral-500')} />
                {item.name}
              </Link>
            );
          })}
          {profile?.role === 'admin' && (
            <>
              <div className="pt-4 pb-2">
                <p className="text-xs font-black text-indigo-700 uppercase tracking-widest px-4 font-sans">HOD Controls</p>
              </div>
              {[
                { name: 'Faculty', path: '/admin?tab=faculty', icon: School },
                { name: 'RFID Duty', path: '/admin?tab=rfid', icon: Cpu },
              ].map(item => {
                const isActive = isNavActive(item.path);
                return (
                  <Link
                    key={item.path}
                    to={item.path}
                    className={cn(
                      'flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-bold transition-all duration-200',
                      isActive ? 'bg-indigo-600 text-white shadow-lg translate-x-1' : 'text-neutral-700 hover:bg-indigo-50'
                    )}
                  >
                    <item.icon className={cn('w-5 h-5', isActive ? 'text-white' : 'text-indigo-500')} />
                    {item.name}
                  </Link>
                );
              })}
            </>
          )}
        </nav>
        <div className="p-6 border-t border-neutral-100 bg-neutral-50/50">
          <div className="flex items-center gap-3 px-2 py-3 mb-4"><UserAvatar photoUrl={profile?.photoUrl} name={profile?.name} size="md" /><div className="flex-1 min-w-0"><p className="text-sm font-bold text-neutral-900 truncate">{profile?.name}</p><p className="text-[10px] text-neutral-500 uppercase font-mono tracking-tighter">{profile?.role}</p></div></div>
          <Button variant="ghost" className="w-full justify-start text-neutral-500 hover:text-destructive hover:bg-destructive/5 rounded-xl" onClick={handleLogout}><LogOut className="w-5 h-5 mr-3" /><span className="font-medium">Sign Out</span></Button>
        </div>
      </aside>

      <div className="flex flex-col flex-1 overflow-hidden">
        <header className="md:hidden flex items-center justify-between px-4 py-2.5 bg-white border-b border-neutral-200 shrink-0">
          <div className="flex items-center gap-2"><img src={config.logoUrl || '/ptu-logo.png'} alt={`${config.instituteName} Logo`} className="w-8 h-8 object-contain" /><div><h1 className="text-sm font-bold text-primary leading-none">{config.instituteName}</h1><p className="text-[8px] text-neutral-500 font-medium leading-tight">{config.instituteSubtitle}</p></div></div>
          <div className="flex items-center gap-1">
            {profile?.role === 'student' && (
              <div className="relative" ref={mobileNotifDropdownRef}>
                <Button
                  variant="ghost"
                  size="icon"
                  className="relative text-neutral-600 hover:text-neutral-900 h-9 w-9"
                  onClick={() => setIsNotifOpen(prev => !prev)}
                  aria-label="Library notifications"
                >
                  <Bell className="w-5 h-5" />
                  {unreadCount > 0 && (
                    <span className="absolute top-1.5 right-1.5 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-red-600 text-[8px] font-black text-white">
                      {unreadCount > 9 ? '9+' : unreadCount}
                    </span>
                  )}
                </Button>
                {isNotifOpen && (
                  <NotificationDropdown
                    notifications={combinedNotifications}
                    unreadCount={unreadCount}
                    onClose={() => setIsNotifOpen(false)}
                    onMarkAllRead={handleMarkAllRead}
                    onMarkRead={handleMarkRead}
                    onNavigate={(p) => navigate(p)}
                  />
                )}
              </div>
            )}
            <Button variant="ghost" size="icon" onClick={() => setIsMobileMenuOpen(true)}><Menu className="w-6 h-6" /></Button>
          </div>
        </header>

        <div className={cn('fixed inset-0 z-50 md:hidden transition-opacity duration-300', isMobileMenuOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none')}>
          <div className="absolute inset-0 bg-black/40 backdrop-blur-[2px]" onClick={() => setIsMobileMenuOpen(false)} />
          <div className={cn('absolute left-0 top-0 bottom-0 w-[260px] bg-white shadow-2xl flex flex-col transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]', isMobileMenuOpen ? 'translate-x-0' : '-translate-x-full')}>
            <div className="flex items-center justify-between p-4 border-b border-neutral-100"><div className="flex items-center gap-2"><img src={config.logoUrl || '/ptu-logo.png'} alt="Logo" className="w-8 h-8 object-contain" /><div><p className="text-sm font-bold text-primary leading-none">{config.instituteName}</p><p className="text-[8px] text-neutral-400">{config.instituteName} {config.instituteSubtitle}</p></div></div><Button variant="ghost" size="icon" onClick={() => setIsMobileMenuOpen(false)} className="h-9 w-9"><X className="w-5 h-5" /></Button></div>
            <div className="flex items-center gap-3 px-4 py-3 border-b border-neutral-50"><UserAvatar photoUrl={profile?.photoUrl} name={profile?.name} size="sm" /><div className="flex-1 min-w-0"><p className="text-sm font-bold text-neutral-900 truncate">{profile?.name}</p><p className="text-[10px] text-neutral-400 uppercase font-mono">{profile?.role}</p></div></div>
            <nav className="flex-1 px-3 py-3 space-y-1 overflow-y-auto">
              <p className="text-[10px] font-black text-neutral-400 uppercase tracking-widest px-3 py-1 font-mono">Main Menu</p>
              <Link to="/" onClick={() => setIsMobileMenuOpen(false)} className={cn('flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-bold transition-colors', location.pathname === '/' ? 'bg-primary/10 text-primary' : 'text-neutral-700 hover:bg-neutral-50')}><LayoutDashboard className={cn('w-5 h-5', location.pathname === '/' ? 'text-primary' : 'text-neutral-400')} />Dashboard</Link>
              <div>
                <div className={cn('flex items-center rounded-xl text-sm font-bold overflow-hidden', isClassroomActive ? 'bg-primary/10 text-primary' : 'text-neutral-700 hover:bg-neutral-50')}>
                  <Link to="/classrooms" onClick={() => setIsMobileMenuOpen(false)} className="flex items-center gap-3 px-4 py-3 flex-1"><BookOpen className={cn('w-5 h-5', isClassroomActive ? 'text-primary' : 'text-neutral-400')} />Classroom</Link>
                  <button onClick={() => setIsClassroomOpen(o => !o)} className="px-3 py-3 hover:opacity-60" aria-label="Toggle Classrooms Submenu"><ChevronDown className={cn('w-4 h-4 transition-transform duration-200', isClassroomOpen ? 'rotate-180' : '', isClassroomActive ? 'text-primary' : 'text-neutral-400')} /></button>
                </div>
                <div className={cn('overflow-hidden transition-all duration-300', isClassroomOpen ? 'max-h-96 opacity-100' : 'max-h-0 opacity-0')}><ClassroomSubTree onClose={() => setIsMobileMenuOpen(false)} /></div>
              </div>
              {topNavItems.map(item => {
                const isActive = isNavActive(item.path);
                return (
                  <Link
                    key={item.path}
                    to={item.path}
                    onClick={() => setIsMobileMenuOpen(false)}
                    className={cn(
                      'flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-bold transition-colors',
                      isActive ? 'bg-primary/10 text-primary' : 'text-neutral-700 hover:bg-neutral-50'
                    )}
                  >
                    <item.icon className={cn('w-5 h-5', isActive ? 'text-primary' : 'text-neutral-400')} />
                    {item.name}
                  </Link>
                );
              })}
              {profile?.role === 'admin' && (
                <>
                  <div className="pt-4 pb-1">
                    <p className="text-[10px] font-black text-indigo-700 uppercase tracking-widest px-3 font-mono">HOD Controls</p>
                  </div>
                  {[
                    { name: 'Faculty', path: '/admin?tab=faculty', icon: School },
                    { name: 'RFID Duty', path: '/admin?tab=rfid', icon: Cpu },
                  ].map(item => {
                    const isActive = isNavActive(item.path);
                    return (
                      <Link
                        key={item.path}
                        to={item.path}
                        onClick={() => setIsMobileMenuOpen(false)}
                        className={cn(
                          'flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-bold transition-colors',
                          isActive ? 'bg-indigo-50 text-indigo-700 font-bold' : 'text-neutral-700 hover:bg-indigo-50/50'
                        )}
                      >
                        <item.icon className={cn('w-5 h-5', isActive ? 'text-indigo-600' : 'text-indigo-400')} />
                        {item.name}
                      </Link>
                    );
                  })}
                </>
              )}
            </nav>
            <div className="p-3 border-t border-neutral-100"><Button variant="ghost" className="w-full justify-start text-neutral-500 hover:text-destructive rounded-xl h-11" onClick={handleLogout}><LogOut className="w-5 h-5 mr-3" />Sign Out</Button></div>
          </div>
        </div>

        {/* Desktop Top Header Bar with Notification Bell */}
        <header className="hidden md:flex items-center justify-between px-8 py-3 bg-white/80 backdrop-blur-sm border-b border-neutral-200/60 shrink-0">
          <div className="flex items-center gap-2 text-xs text-neutral-500 font-medium">
            <span className="font-bold text-neutral-900 capitalize">{profile?.role} Portal</span>
            <span>•</span>
            <span className="text-neutral-400 font-mono text-[11px]">{new Date().toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}</span>
          </div>
          <div className="flex items-center gap-3">
            {profile?.role === 'student' && (
              <div className="relative" ref={notifDropdownRef}>
                <Button
                  variant="ghost"
                  size="sm"
                  className="relative flex items-center gap-2 text-neutral-600 hover:text-neutral-900 rounded-xl px-3 h-9"
                  onClick={() => setIsNotifOpen(prev => !prev)}
                  aria-label="Library notifications"
                >
                  <Bell className="w-4 h-4" />
                  <span className="text-xs font-semibold">Notifications</span>
                  {unreadCount > 0 && (
                    <span className="flex h-4 min-w-[16px] px-1 items-center justify-center rounded-full bg-red-600 text-[10px] font-black text-white shadow-sm">
                      {unreadCount}
                    </span>
                  )}
                </Button>
                {isNotifOpen && (
                  <NotificationDropdown
                    notifications={combinedNotifications}
                    unreadCount={unreadCount}
                    onClose={() => setIsNotifOpen(false)}
                    onMarkAllRead={handleMarkAllRead}
                    onMarkRead={handleMarkRead}
                    onNavigate={(p) => navigate(p)}
                  />
                )}
              </div>
            )}
          </div>
        </header>

        <main className="flex-1 overflow-y-auto p-3 md:p-8 lg:p-10 pb-20 md:pb-10 bg-[#fbfbfb]"><div className="w-full max-w-[1600px] mx-auto"><Outlet /></div></main>

        {/* Floating Login Alert for Students with unread Notifications */}
        {showLoginToast && unreadCount > 0 && (
          <div className="fixed bottom-20 right-4 md:bottom-6 md:right-6 z-50 max-w-sm bg-neutral-900 text-white p-4 rounded-2xl shadow-2xl border border-neutral-800 animate-in slide-in-from-bottom-4 duration-300">
            <div className="flex items-start gap-3">
              <div className="w-8 h-8 rounded-xl bg-violet-500/20 text-violet-400 flex items-center justify-center shrink-0 mt-0.5">
                <Bell className="w-4 h-4" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-xs font-bold text-white">New Updates</p>
                <p className="text-xs text-neutral-300 mt-0.5 leading-relaxed">
                  You have <strong className="text-violet-400">{unreadCount} unread notification{unreadCount > 1 ? 's' : ''}</strong>. Check your assignments and library updates.
                </p>
                <div className="flex items-center gap-2 mt-3">
                  <button
                    onClick={() => {
                      setShowLoginToast(false);
                      navigate('/assignment');
                    }}
                    className="px-3 py-1.5 rounded-lg bg-primary text-white text-xs font-bold hover:bg-primary/90 transition-colors"
                  >
                    Assignments
                  </button>
                  <button
                    onClick={() => {
                      setShowLoginToast(false);
                      navigate('/library');
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-neutral-800 text-neutral-200 text-xs font-bold hover:bg-neutral-700 transition-colors"
                  >
                    Library
                  </button>
                  <button
                    onClick={() => setShowLoginToast(false)}
                    className="px-2 py-1.5 rounded-lg text-xs font-medium text-neutral-400 hover:text-white transition-colors ml-auto"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Android / Mobile Bottom Navigation Bar */}
        <nav
          className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-lg border-t border-neutral-200/80 mobile-bottom-safe shadow-[0_-4px_24px_rgba(0,0,0,0.06)]"
          aria-label="Mobile Navigation"
        >
          <div
            className="flex items-center h-14 overflow-x-auto scrollbar-hide px-1 gap-0"
            style={{ WebkitOverflowScrolling: 'touch', touchAction: 'pan-x' }}
          >
            {bottomNavItems.map(item => {
              const active = isNavActive(item.path);
              return (
                <Link
                  key={item.path + item.name}
                  to={item.path}
                  className={cn(
                    'flex flex-col items-center justify-center min-w-[56px] flex-1 py-0.5 px-0.5 rounded-xl transition-all duration-150 active:scale-95 select-none touch-manipulation',
                    active ? 'text-primary' : 'text-neutral-500 hover:text-neutral-800'
                  )}
                >
                  <div
                    className={cn(
                      'flex items-center justify-center w-9 h-6 rounded-full transition-all duration-200',
                      active ? 'bg-primary/15 text-primary scale-105 shadow-sm' : 'text-neutral-500'
                    )}
                  >
                    <item.icon className={cn('w-[17px] h-[17px]', active ? 'text-primary stroke-[2.25]' : 'text-neutral-500 stroke-[1.75]')} />
                  </div>
                  <span
                    className={cn(
                      'text-[9px] leading-none font-semibold mt-0.5 tracking-tight truncate max-w-[60px]',
                      active ? 'text-primary font-bold' : 'text-neutral-500'
                    )}
                  >
                    {item.name}
                  </span>
                </Link>
              );
            })}
          </div>
        </nav>
      </div>
    </div>
  );
}
