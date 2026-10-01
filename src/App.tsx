/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, User } from 'firebase/auth';
import { doc, onSnapshot, setDoc } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType, verifyFirestoreConnection } from './lib/firebase';
import { UserProfile } from './types';
import { InstitutionConfigProvider, useInstitutionConfig } from './lib/institutionConfig';
import { usePWAInstall } from './hooks/usePWAInstall';

// Login is loaded eagerly — it's the first thing the user sees.
import Login from './pages/Login';
import ForgotPassword from './pages/ForgotPassword';

// All other pages are lazy-loaded to dramatically reduce the initial JS bundle.
// Classrooms.tsx alone weighs 141KB — lazy loading keeps the login bundle tiny.
const Dashboard       = lazy(() => import('./pages/Dashboard'));
const Attendance      = lazy(() => import('./pages/Attendance'));
const Exams           = lazy(() => import('./pages/Exams'));
const QuestionPapers  = lazy(() => import('./pages/QuestionPapers'));
const Classrooms      = lazy(() => import('./pages/Classrooms'));
const CompleteProfile = lazy(() => import('./pages/CompleteProfile'));
const Settings        = lazy(() => import('./pages/Settings'));
const Layout          = lazy(() => import('./components/Layout'));
const AdminPanel      = lazy(() => import('./pages/AdminPanel'));
const NotFound        = lazy(() => import('./pages/NotFound'));
const AssignmentPage  = lazy(() => import('./pages/AssignmentPage'));
const MSTPage         = lazy(() => import('./pages/MSTPage'));
const SyllabusPage    = lazy(() => import('./pages/SyllabusPage'));
const ResourcesPage   = lazy(() => import('./pages/ResourcesPage'));
const ExcelEditor     = lazy(() => import('./pages/ExcelEditor'));
const LibraryPage     = lazy(() => import('./pages/LibraryPage'));
const AIPage          = lazy(() => import('./pages/AIPage'));

/** Full-screen spinner shown while lazy chunks are loading. */
function PageSpinner() {
  return (
    <div className="flex items-center justify-center min-h-screen bg-neutral-50">
      <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-primary" />
    </div>
  );
}

/** Full-screen pending approval screen shown to teachers awaiting HOD approval. */
function PendingApprovalScreen({ profile }: { profile: UserProfile }) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-blue-50 via-white to-indigo-50 p-4">
      <div className="w-full max-w-md">
        <div className="bg-white rounded-3xl shadow-2xl overflow-hidden border-none">
          <div className="h-2 bg-gradient-to-r from-blue-500 via-indigo-500 to-purple-500" />
          <div className="p-8 text-center space-y-6">
            {/* Animated clock icon */}
            <div className="flex justify-center">
              <div className="w-20 h-20 rounded-full bg-amber-50 border-4 border-amber-200 flex items-center justify-center">
                <svg className="w-10 h-10 text-amber-500 animate-spin" style={{ animationDuration: '3s' }} fill="none" viewBox="0 0 24 24">
                  <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2" strokeOpacity="0.2" />
                  <path d="M12 6v6l4 2" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                </svg>
              </div>
            </div>

            <div className="space-y-2">
              <h2 className="text-2xl font-black text-neutral-900 tracking-tight">Awaiting HOD Approval</h2>
              <p className="text-neutral-500 text-sm leading-relaxed">
                Your teacher account is <strong className="text-amber-600">pending approval</strong>. The HOD will review your registration and grant access.
              </p>
            </div>

            {/* Profile info card */}
            <div className="p-4 bg-blue-50 rounded-2xl border border-blue-100 text-left space-y-1">
              <p className="text-[10px] font-black text-blue-400 uppercase tracking-widest font-mono">Registered As</p>
              <p className="font-bold text-neutral-900">{profile.name}</p>
              <p className="text-xs text-neutral-500 font-mono">{profile.email}</p>
              <p className="text-xs font-semibold text-blue-600 mt-1 flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse inline-block" />
                Role: Teacher · Status: Pending
              </p>
            </div>

            {/* Info banner */}
            <div className="p-3.5 bg-indigo-50 rounded-2xl border border-indigo-100 text-xs text-indigo-700 leading-relaxed text-left">
              <strong>What happens next?</strong> The HOD will see your request in their Control Panel under the <strong>Faculty</strong> tab. Once approved, you will automatically gain full teacher access.
            </div>

            {/* Sign out */}
            <button
              onClick={() => signOut(auth)}
              className="w-full py-3 rounded-xl border-2 border-neutral-200 text-sm font-bold text-neutral-500 hover:text-neutral-900 hover:border-neutral-300 transition-all"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Full-screen rejection screen shown to teachers whose application was rejected. */
function RejectedScreen({ profile }: { profile: UserProfile }) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-red-50 via-white to-rose-50 p-4">
      <div className="w-full max-w-md">
        <div className="bg-white rounded-3xl shadow-2xl overflow-hidden border-none">
          <div className="h-2 bg-gradient-to-r from-red-400 via-rose-500 to-pink-500" />
          <div className="p-8 text-center space-y-6">
            {/* X icon */}
            <div className="flex justify-center">
              <div className="w-20 h-20 rounded-full bg-red-50 border-4 border-red-200 flex items-center justify-center">
                <svg className="w-10 h-10 text-red-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <circle cx="12" cy="12" r="10" strokeOpacity="0.3" />
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15 9l-6 6M9 9l6 6" />
                </svg>
              </div>
            </div>

            <div className="space-y-2">
              <h2 className="text-2xl font-black text-neutral-900 tracking-tight">Application Rejected</h2>
              <p className="text-neutral-500 text-sm leading-relaxed">
                Your teacher registration request was <strong className="text-red-600">rejected by the HOD</strong>. You cannot access the system with this account.
              </p>
            </div>

            {/* Profile info card */}
            <div className="p-4 bg-red-50 rounded-2xl border border-red-100 text-left space-y-1">
              <p className="text-[10px] font-black text-red-400 uppercase tracking-widest font-mono">Rejected Account</p>
              <p className="font-bold text-neutral-900">{profile.name}</p>
              <p className="text-xs text-neutral-500 font-mono">{profile.email}</p>
              <p className="text-xs font-semibold text-red-600 mt-1 flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-red-500 inline-block" />
                Role: Teacher · Status: Rejected
              </p>
            </div>

            {/* Info banner */}
            <div className="p-3.5 bg-amber-50 rounded-2xl border border-amber-100 text-xs text-amber-800 leading-relaxed text-left">
              <strong>Need help?</strong> Contact your HOD directly for clarification. If this was a mistake, ask them to approve your account from the Faculty tab in their Control Panel.
            </div>

            {/* Sign out */}
            <button
              onClick={() => signOut(auth)}
              className="w-full py-3 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-bold transition-all"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { showBanner, showIOSBanner, promptInstall, snooze } = usePWAInstall();
  const config = useInstitutionConfig();

  // ── PWA Install Banner (Android / Chrome / Edge) ─────────────────────────
  // Shown whenever the browser fires beforeinstallprompt — regardless of login
  // state. Banner persists until user accepts. "Not now" snoozes for 3 days.
  const PWABanner = showBanner ? (
    <div className="fixed bottom-0 left-0 right-0 z-[9999] flex items-center justify-between gap-3 px-4 py-3 bg-indigo-600 text-white shadow-2xl md:bottom-4 md:left-1/2 md:-translate-x-1/2 md:w-auto md:min-w-[400px] md:rounded-2xl md:px-5 animate-in slide-in-from-bottom duration-300">
      <div className="flex items-center gap-3 flex-1 min-w-0">
        <img src="/ptu-logo.png" className="w-10 h-10 rounded-xl shrink-0 shadow-md" alt={`${config.instituteName} ${config.instituteSubtitle}`} />
        <div className="min-w-0">
          <p className="text-sm font-bold leading-tight">Install {config.instituteName} {config.instituteSubtitle} App</p>
          <p className="text-xs text-indigo-200 truncate">Get faster access — works offline too</p>
        </div>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <button
          onClick={snooze}
          className="px-3 py-1.5 text-xs font-semibold text-indigo-200 hover:text-white rounded-lg hover:bg-indigo-700 transition-colors"
          aria-label="Remind me later"
        >
          Later
        </button>
        <button
          onClick={() => promptInstall()}
          className="px-4 py-1.5 text-xs font-bold bg-white text-indigo-600 rounded-lg hover:bg-indigo-50 transition-colors shadow-sm flex items-center gap-1.5"
          aria-label="Install app"
        >
          <span>Install</span>
          <span>✓</span>
        </button>
      </div>
    </div>
  ) : null;

  // ── iOS Safari Install Banner ─────────────────────────────────────────────
  // iOS Safari doesn't support beforeinstallprompt — show manual instructions.
  const IOSBanner = showIOSBanner ? (
    <div className="fixed bottom-0 left-0 right-0 z-[9999] flex items-start justify-between gap-3 px-4 py-4 bg-indigo-600 text-white shadow-2xl md:bottom-4 md:left-1/2 md:-translate-x-1/2 md:w-auto md:min-w-[400px] md:rounded-2xl md:px-5 animate-in slide-in-from-bottom duration-300">
      <div className="flex items-start gap-3 flex-1 min-w-0">
        <img src="/ptu-logo.png" className="w-10 h-10 rounded-xl shrink-0 shadow-md mt-0.5" alt={`${config.instituteName} ${config.instituteSubtitle}`} />
        <div className="min-w-0">
          <p className="text-sm font-bold leading-tight">Install {config.instituteName} {config.instituteSubtitle} on iPhone</p>
          <p className="text-xs text-indigo-200 mt-1 leading-relaxed">
            Tap the <span className="font-bold text-white">Share</span> button{' '}
            <span className="text-base">⬆</span> at the bottom of Safari, then tap{' '}
            <span className="font-bold text-white">"Add to Home Screen"</span>
          </p>
        </div>
      </div>
      <button
        onClick={snooze}
        className="shrink-0 p-1.5 rounded-lg hover:bg-indigo-700 transition-colors text-indigo-200 hover:text-white"
        aria-label="Dismiss"
      >
        ✕
      </button>
    </div>
  ) : null;

  useEffect(() => {
    let unsubscribeProfile: (() => void) | null = null;

    // Safety timeout: if Firebase hasn't called onAuthStateChanged within 300ms,
    // show the login page immediately instead of a blank spinner.
    timeoutRef.current = setTimeout(() => setAuthLoading(false), 300);

    const unsubscribeAuth = onAuthStateChanged(auth, async (firebaseUser) => {
      // Auth resolved — cancel the safety timeout.
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }

      // Clean up previous profile listener if any.
      if (unsubscribeProfile) {
        unsubscribeProfile();
        unsubscribeProfile = null;
      }

      if (firebaseUser) {
        setUser(firebaseUser);
        // Run the Firestore connection test lazily AFTER auth, not at app startup.
        verifyFirestoreConnection();

        const userRef = doc(db, 'users', firebaseUser.uid);

        // Use onSnapshot for real-time profile updates.
        unsubscribeProfile = onSnapshot(userRef, async (docSnap) => {
          if (docSnap.exists()) {
            setProfile(docSnap.data() as UserProfile);
            setAuthLoading(false);
          } else {
            // New user initialization.
            try {
              // Only auto-initialize in App.tsx if the user signed in via Google (provider is google.com)
              // For email/password accounts, the profile is created directly with correct role in Login.tsx
              const isGoogleUser = firebaseUser.providerData.some(p => p.providerId === 'google.com');
              
              if (isGoogleUser) {
                const newProfile: UserProfile = {
                  uid: firebaseUser.uid,
                  name: firebaseUser.displayName || 'New User',
                  email: firebaseUser.email || '',
                  photoUrl: firebaseUser.photoURL || '',
                  role: 'student',
                  semester: '1',
                  isProfileComplete: false,
                };

                // Optimistic UI: update state before the network round-trip.
                setProfile(newProfile);
                setAuthLoading(false);

                setDoc(userRef, newProfile).catch((error) => {
                  handleFirestoreError(error, OperationType.CREATE, `users/${firebaseUser.uid}`);
                });
              } else {
                // Non-Google auth — shouldn't happen with Google-only login, but safe fallback.
                setAuthLoading(false);
              }
            } catch (error) {
              handleFirestoreError(error, OperationType.CREATE, `users/${firebaseUser.uid}`);
              setAuthLoading(false);
            }
          }
        }, (error) => {
          handleFirestoreError(error, OperationType.GET, `users/${firebaseUser.uid}`);
          setAuthLoading(false);
        });
      } else {
        setUser(null);
        setProfile(null);
        setAuthLoading(false);
      }
    });

    return () => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
      unsubscribeAuth();
      if (unsubscribeProfile) unsubscribeProfile();
    };
  }, []);

  // Only block rendering during the initial 300ms auth check.
  // After that, show the login page immediately — onAuthStateChanged will
  // redirect to dashboard once it resolves.
  if (authLoading) {
    return <PageSpinner />;
  }

  const isProfileComplete = profile?.isProfileComplete === true;
  // Only students with incomplete profiles need the onboarding wizard.
  const needsOnboarding = user && profile !== null && !isProfileComplete;
  // Profile is still loading from Firestore (null = not yet fetched).
  const profileLoading = user && profile === null;
  // Teachers awaiting HOD approval — blocked from dashboard.
  const isPendingTeacher  = user && profile !== null && profile.role === 'teacher' && profile.teacherStatus === 'pending';
  // Teachers whose application was rejected — fully blocked.
  const isRejectedTeacher = user && profile !== null && profile.role === 'teacher' && profile.teacherStatus === 'rejected';

  return (
    <InstitutionConfigProvider>
    <Router>
      {/* PWA install banners — shown regardless of auth state */}
      {PWABanner}
      {IOSBanner}
      {/* Suspense catches lazy chunk fetches; PageSpinner is the fallback. */}
      <Suspense fallback={<PageSpinner />}>
        <Routes>
          <Route path="/login" element={!user ? <Login /> : <Navigate to="/" />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />

          <Route
            path="/complete-profile"
            element={needsOnboarding ? <CompleteProfile profile={profile} /> : <Navigate to="/" />}
          />

          <Route
            path="/"
            element={
              !user ? (
                <Navigate to="/login" />
              ) : profileLoading ? (
                <PageSpinner />
              ) : isRejectedTeacher ? (
                // Rejected teacher — hard block, cannot access anything
                <RejectedScreen profile={profile!} />
              ) : isPendingTeacher ? (
                // Pending teacher — awaiting HOD approval
                <PendingApprovalScreen profile={profile!} />
              ) : needsOnboarding ? (
                <Navigate to="/complete-profile" />
              ) : (
                <Layout profile={profile} />
              )
            }
          >
            <Route index element={profile?.role === 'admin' ? <AdminPanel profile={profile} /> : <Dashboard profile={profile} />} />
            <Route path="classrooms" element={<Classrooms profile={profile} />} />
            <Route
              path="attendance"
              element={profile?.role !== 'student' ? <Attendance profile={profile} /> : <Navigate to="/" />}
            />
            <Route path="exams" element={<Exams profile={profile} />} />
            <Route path="papers" element={<QuestionPapers profile={profile} />} />
            <Route path="admin" element={profile?.role === 'admin' ? <AdminPanel profile={profile} /> : <Navigate to="/" />} />
            <Route path="settings" element={<Settings profile={profile} />} />
            <Route path="assignment" element={<AssignmentPage profile={profile} />} />
            <Route
              path="mst"
              element={profile?.role !== 'student' ? <MSTPage profile={profile} /> : <Navigate to="/" />}
            />
            <Route path="syllabus" element={<Navigate to="/resources" replace />} />
            <Route path="resources" element={<ResourcesPage profile={profile} />} />
            <Route
              path="excel"
              element={profile?.role !== 'student' ? <ExcelEditor profile={profile} /> : <Navigate to="/" />}
            />
            <Route path="library" element={<LibraryPage profile={profile} />} />
            <Route path="ai" element={<AIPage profile={profile} />} />
          </Route>

          {/* Catch-all: any unknown URL renders the 404 page */}
          <Route path="*" element={<NotFound />} />
        </Routes>
      </Suspense>
    </Router>
    </InstitutionConfigProvider>
  );
}

