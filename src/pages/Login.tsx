import React, { useState, useEffect, useRef } from 'react';
import { signInWithGoogle, signInWithEmailAndPassword, createUserWithEmailAndPassword, db, storage, auth } from '../lib/firebase';
import { getAcademicPrograms } from '../lib/programsCache';
import { doc, setDoc } from 'firebase/firestore';
import { ref, uploadBytes, getDownloadURL } from 'firebase/storage';
import {
  validateInviteToken, consumeInviteToken,
  validateHodInviteToken, consumeHodInviteToken,
  getHodCount,
} from '../lib/inviteLinks';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  LogIn, UserPlus, Shield, GraduationCap, School, Info,
  CheckCircle2, AlertTriangle, Clock, Camera, Upload,
  RefreshCw, X, Loader2,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { Link } from 'react-router-dom';
import { useInstitutionConfig } from '../lib/institutionConfig';

export default function Login() {
  const config = useInstitutionConfig();
  const [isSignUp, setIsSignUp]   = useState(false);
  const [loading, setLoading]     = useState(false);
  const [error, setError]         = useState<string | null>(null);

  // ── Invite link state ──────────────────────────────────────────────────────
  const [inviteToken, setInviteToken]         = useState<string | null>(null);
  const [inviteStatus, setInviteStatus]       = useState<'checking'|'valid'|'expired'|'used'|'invalid'|null>(null);
  const [hodInviteToken, setHodInviteToken]   = useState<string | null>(null);
  const [hodInviteStatus, setHodInviteStatus] = useState<'checking'|'valid'|'expired'|'used'|'invalid'|null>(null);
  /** Stream/programId carried on the validated HOD invite link. */
  const [hodInviteStream, setHodInviteStream]       = useState<string | undefined>(undefined);
  const [hodInviteProgramId, setHodInviteProgramId] = useState<string | undefined>(undefined);

  // ── Form fields ────────────────────────────────────────────────────────────
  const [email, setEmail]           = useState('');
  const [password, setPassword]     = useState('');
  const [name, setName]             = useState('');
  const [role, setRole]             = useState<'student'|'teacher'|'admin'>('student');
  const [selectedCourse, setSelectedCourse] = useState('');
  const [department, setDepartment] = useState('');
  const [programs, setPrograms]     = useState<{ id: string; name: string }[]>([]);
  const [hodExists, setHodExists]   = useState(false);

  // ── Camera / Photo state ───────────────────────────────────────────────────
  const videoRef      = useRef<HTMLVideoElement>(null);
  const canvasRef     = useRef<HTMLCanvasElement>(null);
  const fileInputRef  = useRef<HTMLInputElement>(null);
  const [isCameraOpen,   setIsCameraOpen]   = useState(false);
  const [photoPreview,   setPhotoPreview]   = useState<string | null>(null); // data-URL or blob-URL
  const [photoBlob,      setPhotoBlob]      = useState<Blob | null>(null);
  const [photoUploading, setPhotoUploading] = useState(false);

  // ── Load academic programs ────────────────────────────────────────────────
  useEffect(() => {
    getAcademicPrograms()
      .then(progs => setPrograms(progs.map(p => ({ id: p.id, name: p.name }))))
      .catch(() => {});
  }, []);

  // ── Check if HOD exists ───────────────────────────────────────────────────
  useEffect(() => {
    getHodCount().then(count => setHodExists(count > 0)).catch(() => {});
  }, []);

  // ── Detect invite tokens ──────────────────────────────────────────────────
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);

    const teacherToken = params.get('invite');
    if (teacherToken) {
      setInviteStatus('checking');
      validateInviteToken(teacherToken).then(result => {
        if (result === 'expired')      setInviteStatus('expired');
        else if (result === 'used')    setInviteStatus('used');
        else if (result === 'invalid') setInviteStatus('invalid');
        else { setInviteToken(teacherToken); setInviteStatus('valid'); setIsSignUp(true); setRole('teacher'); }
      });
    }

    const hodToken = params.get('hod_invite');
    if (hodToken) {
      setHodInviteStatus('checking');
      validateHodInviteToken(hodToken).then(result => {
        if (result === 'expired')      setHodInviteStatus('expired');
        else if (result === 'used')    setHodInviteStatus('used');
        else if (result === 'invalid') setHodInviteStatus('invalid');
        else {
          setHodInviteToken(hodToken);
          setHodInviteStatus('valid');
          setIsSignUp(true);
          setRole('admin');
          // Bind stream from invite
          setHodInviteStream(result.targetStream);
          setHodInviteProgramId(result.targetProgramId);
          if (result.targetStream) setDepartment(result.targetStream);
        }
      });
    }
  }, []);

  // ── Camera helpers ────────────────────────────────────────────────────────
  const startCamera = async () => {
    setError(null);
    try {
      setIsCameraOpen(true);
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: 400, height: 400 },
      });
      if (videoRef.current) videoRef.current.srcObject = stream;
    } catch {
      setError('Camera access denied. Please allow camera or upload a photo instead.');
      setIsCameraOpen(false);
    }
  };

  const stopCamera = () => {
    if (videoRef.current?.srcObject) {
      (videoRef.current.srcObject as MediaStream).getTracks().forEach(t => t.stop());
      videoRef.current.srcObject = null;
    }
    setIsCameraOpen(false);
  };

  const capturePhoto = () => {
    if (!videoRef.current || !canvasRef.current) return;
    const ctx = canvasRef.current.getContext('2d');
    if (!ctx) return;
    const size = 400;
    canvasRef.current.width  = size;
    canvasRef.current.height = size;
    // Mirror to match what user sees
    ctx.translate(size, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(videoRef.current, 0, 0, size, size);
    canvasRef.current.toBlob(blob => {
      if (!blob) return;
      setPhotoBlob(blob);
      setPhotoPreview(URL.createObjectURL(blob));
      stopCamera();
    }, 'image/jpeg', 0.9);
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) { setError('Please select an image file.'); return; }
    setPhotoBlob(file);
    setPhotoPreview(URL.createObjectURL(file));
    e.target.value = '';
  };

  const clearPhoto = () => {
    if (photoPreview?.startsWith('blob:')) URL.revokeObjectURL(photoPreview);
    setPhotoPreview(null);
    setPhotoBlob(null);
  };

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      stopCamera();
      if (photoPreview?.startsWith('blob:')) URL.revokeObjectURL(photoPreview);
    };
  }, []);

  // ── Upload photo to Cloudinary ────────────────────────────────────────────
  const uploadPhotoToCloudinary = async (): Promise<string> => {
    if (!photoBlob) return '';
    setPhotoUploading(true);
    try {
      const cloudName    = import.meta.env.VITE_CLOUDINARY_CLOUD_NAME;
      const uploadPreset = import.meta.env.VITE_CLOUDINARY_UPLOAD_PRESET;
      const folder       = 'profilePhotos';

      const fd = new FormData();
      fd.append('file', photoBlob, 'profile.jpg');
      fd.append('upload_preset', uploadPreset);
      fd.append('folder',        folder);

      const upRes = await fetch(
        `https://api.cloudinary.com/v1_1/${cloudName}/image/upload`,
        { method: 'POST', body: fd }
      );
      if (!upRes.ok) {
        const e = await upRes.json().catch(() => ({}));
        throw new Error(e?.error?.message || 'Cloudinary upload failed.');
      }
      const data = await upRes.json();
      return data.secure_url as string;
    } finally {
      setPhotoUploading(false);
    }
  };

  // ── Google login ──────────────────────────────────────────────────────────
  const handleGoogleLogin = async () => {
    setLoading(true);
    setError(null);
    try {
      await signInWithGoogle();
    } catch (err: any) {
      setError(err.message || 'Google sign-in failed. Please try again.');
      setLoading(false);
    }
  };

  // ── Email/password submit ─────────────────────────────────────────────────
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    if (!email || !password) { setError('Please fill in all credentials.'); setLoading(false); return; }
    if (isSignUp && !name)   { setError('Please enter your full name.');    setLoading(false); return; }
    if (isSignUp && role === 'admin' && !department.trim()) {
      setError('Please enter your department name.'); setLoading(false); return;
    }

    try {
      if (isSignUp) {
        let finalRole: 'student'|'teacher'|'admin' =
          inviteToken ? 'teacher' : hodInviteToken ? 'admin' : role;

        if (finalRole === 'admin' && !hodInviteToken) {
          const hodCount = await getHodCount();
          if (hodCount > 0) {
            setError('HOD accounts can only be created via an invite link. Ask your HOD to generate one.');
            setLoading(false);
            return;
          }
        }

        // Create Auth account
        let userCredential;
        try {
          userCredential = await createUserWithEmailAndPassword(auth, email, password);
        } catch (authErr: any) {
          if (authErr.code === 'auth/email-already-in-use') setError('Email already registered. Try signing in.');
          else if (authErr.code === 'auth/weak-password')   setError('Password must be at least 6 characters.');
          else                                               setError(authErr.message || 'Failed to create account.');
          setLoading(false);
          return;
        }

        // Upload photo (if any) — try Cloudinary first, Firebase Storage fallback
        let photoUrl = '';
        if (photoBlob) {
          try { photoUrl = await uploadPhotoToCloudinary(); }
          catch (photoErr) {
            console.warn('Cloudinary upload failed, trying Firebase Storage:', photoErr);
            try {
              const storageRef = ref(storage, `profilePhotos/${Date.now()}_${Math.random().toString(36).slice(2)}.jpg`);
              await uploadBytes(storageRef, photoBlob, { contentType: 'image/jpeg' });
              photoUrl = await getDownloadURL(storageRef);
            } catch (fbErr) {
              console.warn('Firebase Storage also failed, continuing without photo:', fbErr);
            }
          }
        }

        // Write Firestore profile
        const fbUser = userCredential.user;
        const isInvitedTeacher = !!inviteToken;
        const teacherStatusField =
          finalRole === 'teacher' && !isInvitedTeacher ? { teacherStatus: 'pending'  as const } :
          finalRole === 'teacher' &&  isInvitedTeacher ? { teacherStatus: 'approved' as const } : {};

        try {
          await setDoc(doc(db, 'users', fbUser.uid), {
            uid:   fbUser.uid,
            name:  name.trim(),
            email: email.trim().toLowerCase(),
            role:  finalRole,
            ...(finalRole === 'student' ? { semester: '1', course: selectedCourse } : {}),
            ...(finalRole === 'admin'   ? {
              department: department.trim(),
              // Stream isolation: bind from invite link
              ...(hodInviteStream    ? { stream: hodInviteStream }               : {}),
              ...(hodInviteProgramId ? { assignedProgramId: hodInviteProgramId } : {}),
            } : {}),
            ...teacherStatusField,
            ...(photoUrl ? { photoUrl } : {}),
            isProfileComplete: true,
            courses: [],
          });

          if (inviteToken)    consumeInviteToken(inviteToken, fbUser.uid, name.trim()).catch(() => {});
          if (hodInviteToken) consumeHodInviteToken(hodInviteToken, fbUser.uid, name.trim()).catch(() => {});

        } catch (dbErr: any) {
          await auth.signOut();
          setError(
            dbErr.code === 'permission-denied'
              ? 'Database permission denied. Contact administrator.'
              : `Profile save failed: ${dbErr.message}`
          );
          setLoading(false);
          return;
        }
      } else {
        try {
          await signInWithEmailAndPassword(auth, email, password);
        } catch (signInErr: any) {
          if (signInErr.code === 'auth/invalid-credential' || signInErr.code === 'auth/wrong-password')
            setError('Incorrect email or password.');
          else if (signInErr.code === 'auth/user-not-found')
            setError('No account found. Sign up first.');
          else
            setError(signInErr.message || 'Sign in failed.');
          setLoading(false);
        }
      }
    } catch (err: any) {
      setError(err.message || 'An unexpected error occurred.');
    } finally {
      setLoading(false);
    }
  };

  // ── Invite banner ─────────────────────────────────────────────────────────
  const InviteBanner = () => {
    if (inviteStatus === 'checking' || hodInviteStatus === 'checking')
      return <div className="mb-4 p-3 bg-blue-50 border border-blue-100 rounded-2xl flex items-center gap-2 text-xs text-blue-700 font-semibold animate-pulse"><Info className="w-3.5 h-3.5 shrink-0" /> Verifying invite link…</div>;
    if (inviteStatus === 'valid')
      return <div className="mb-4 p-3 bg-emerald-50 border border-emerald-200 rounded-2xl flex items-center gap-2 text-xs text-emerald-800 font-semibold"><CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> Teacher invite valid! Create your account below.</div>;
    if (hodInviteStatus === 'valid')
      return <div className="mb-4 p-3 bg-indigo-50 border border-indigo-200 rounded-2xl flex items-center gap-2 text-xs text-indigo-800 font-semibold"><CheckCircle2 className="w-3.5 h-3.5 text-indigo-600" /> HOD invite valid! Create your HOD account below.</div>;
    if (['expired','used','invalid'].includes(inviteStatus!) || ['expired','used','invalid'].includes(hodInviteStatus!))
      return <div className="mb-4 p-3 bg-red-50 border border-red-100 rounded-2xl flex items-center gap-2 text-xs text-red-700 font-semibold"><AlertTriangle className="w-3.5 h-3.5" /> Invite link is {inviteStatus || hodInviteStatus}. Ask your HOD for a new one.</div>;
    return null;
  };

  const isProcessing = loading || photoUploading;

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 via-white to-indigo-50 flex items-center justify-center p-4">
      {/* Hidden canvas for photo capture */}
      <canvas ref={canvasRef} className="hidden" />
      <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handleFileSelect} />

      <motion.div
        className="w-full max-w-md"
        initial={{ opacity: 0, y: 24 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, ease: 'easeOut' }}
      >
        {/* Header */}
        <div className="text-center mb-8">
          <img src={config.logoUrl || '/ptu-logo.png'} alt={config.instituteName} className="w-14 h-14 object-contain mx-auto mb-3 drop-shadow" />
          <h1 className="text-2xl font-black text-neutral-900 tracking-tight">{config.instituteName}</h1>
          <p className="text-xs font-bold text-primary uppercase tracking-widest mt-1">{config.instituteSubtitle}</p>
          <p className="text-sm text-neutral-500 mt-2">
            {isSignUp ? 'Create a new account to join the academic portal.' : 'Sign in to access your dashboard.'}
          </p>
        </div>

        <Card className="border-none shadow-2xl rounded-3xl overflow-hidden">
          <div className="h-1.5 bg-gradient-to-r from-primary via-blue-500 to-indigo-500" />

          <CardContent className="p-8">
            <InviteBanner />

            {/* Sign In / Sign Up tabs */}
            <div className="flex bg-neutral-100 rounded-2xl p-1 mb-6">
              <button onClick={() => { setIsSignUp(false); setError(null); clearPhoto(); stopCamera(); }}
                className={`flex-1 py-2.5 rounded-xl text-sm font-bold transition-all ${!isSignUp ? 'bg-white text-neutral-900 shadow-sm' : 'text-neutral-500 hover:text-neutral-700'}`}>
                <LogIn className="w-4 h-4 inline mr-1.5" />Sign In
              </button>
              <button onClick={() => { setIsSignUp(true); setError(null); }}
                className={`flex-1 py-2.5 rounded-xl text-sm font-bold transition-all ${isSignUp ? 'bg-white text-neutral-900 shadow-sm' : 'text-neutral-500 hover:text-neutral-700'}`}>
                <UserPlus className="w-4 h-4 inline mr-1.5" />Sign Up
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <AnimatePresence mode="wait">
                {isSignUp && (
                  <motion.div
                    key="signup-fields"
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={{ duration: 0.2 }}
                    className="space-y-4 overflow-hidden"
                  >
                    {/* ── Profile Photo ─────────────────────────────────── */}
                    <div className="space-y-2">
                      <label className="text-xs font-black uppercase tracking-widest text-neutral-500">Profile Photo <span className="text-neutral-400 font-normal normal-case">(optional)</span></label>

                      <div className="flex flex-col items-center gap-3">
                        {/* Avatar preview / camera feed */}
                        <div className="relative w-28 h-28">
                          <div className="w-28 h-28 rounded-2xl overflow-hidden border-4 border-neutral-100 shadow-md bg-neutral-100 flex items-center justify-center">
                            {isCameraOpen ? (
                              <video
                                ref={videoRef}
                                autoPlay
                                playsInline
                                className="w-full h-full object-cover scale-x-[-1]"
                              />
                            ) : photoPreview ? (
                              <img src={photoPreview} alt="Preview" className="w-full h-full object-cover" />
                            ) : (
                              <Camera className="w-10 h-10 text-neutral-300" />
                            )}
                          </div>
                          {/* Remove photo button */}
                          {photoPreview && !isCameraOpen && (
                            <button
                              type="button"
                              onClick={clearPhoto}
                              className="absolute -top-2 -right-2 w-6 h-6 rounded-full bg-red-500 text-white flex items-center justify-center shadow-md hover:bg-red-600 transition-colors"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>

                        {/* Camera controls */}
                        {isCameraOpen ? (
                          <div className="flex gap-2">
                            <Button type="button" size="sm" variant="ghost" onClick={stopCamera} className="text-neutral-500 gap-1.5">
                              <X className="w-3.5 h-3.5" /> Cancel
                            </Button>
                            <Button type="button" size="sm" onClick={capturePhoto} className="bg-emerald-600 hover:bg-emerald-700 text-white gap-1.5">
                              <CheckCircle2 className="w-3.5 h-3.5" /> Capture
                            </Button>
                          </div>
                        ) : (
                          <div className="flex gap-2">
                            <Button
                              type="button"
                              size="sm"
                              variant={photoPreview ? 'ghost' : 'outline'}
                              onClick={startCamera}
                              className="gap-1.5 text-xs"
                            >
                              {photoPreview ? <RefreshCw className="w-3.5 h-3.5" /> : <Camera className="w-3.5 h-3.5" />}
                              {photoPreview ? 'Retake' : 'Camera'}
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => fileInputRef.current?.click()}
                              className="gap-1.5 text-xs"
                            >
                              <Upload className="w-3.5 h-3.5" /> Upload
                            </Button>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* ── Full Name ──────────────────────────────────────── */}
                    <div className="space-y-1.5">
                      <label className="text-xs font-black uppercase tracking-widest text-neutral-500">Full Name</label>
                      <Input
                        placeholder="e.g. Rajveer Singh"
                        value={name}
                        onChange={e => setName(e.target.value)}
                        className="h-11 bg-neutral-50 border-neutral-200 focus:bg-white rounded-xl"
                      />
                    </div>

                    {/* ── Role selector ─────────────────────────────────── */}
                    {!inviteToken && !hodInviteToken && (
                      <div className="space-y-1.5">
                        <label className="text-xs font-black uppercase tracking-widest text-neutral-500">I Am A…</label>
                        <Select value={role} onValueChange={(v) => setRole(v as any)}>
                          <SelectTrigger className="h-11 bg-neutral-50 border-neutral-200 rounded-xl">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent className="bg-white rounded-xl shadow-lg border-neutral-100">
                            <SelectItem value="student"><span className="flex items-center gap-2"><GraduationCap className="w-4 h-4 text-emerald-600" /> Student</span></SelectItem>
                            <SelectItem value="teacher"><span className="flex items-center gap-2"><School className="w-4 h-4 text-blue-600" /> Teacher</span></SelectItem>
                            {!hodExists && (
                              <SelectItem value="admin"><span className="flex items-center gap-2"><Shield className="w-4 h-4 text-indigo-600" /> HOD</span></SelectItem>
                            )}
                          </SelectContent>
                        </Select>
                        {role === 'teacher' && (
                          <p className="text-[10px] text-blue-500 pl-1 flex items-center gap-1 mt-1">
                            <Clock className="w-3 h-3" />
                            Account will be <strong>Pending</strong> — HOD must approve before you can log in.
                          </p>
                        )}
                      </div>
                    )}

                    {/* ── Course — student only ──────────────────────────── */}
                    {role === 'student' && !inviteToken && !hodInviteToken && (
                      <div className="space-y-1.5">
                        <label className="text-xs font-black uppercase tracking-widest text-neutral-500">Degree Program</label>
                        <Select value={selectedCourse} onValueChange={setSelectedCourse}>
                          <SelectTrigger className="h-11 bg-neutral-50 border-neutral-200 rounded-xl">
                            <SelectValue placeholder="Select your course…" />
                          </SelectTrigger>
                          <SelectContent className="bg-white rounded-xl">
                            {programs.length === 0
                              ? <div className="py-3 text-center text-sm text-neutral-400 italic">No programs configured</div>
                              : programs.map(p => <SelectItem key={p.id} value={p.name}>{p.name}</SelectItem>)
                            }
                          </SelectContent>
                        </Select>
                      </div>
                    )}

                    {/* ── Department — HOD only (always shown for admin role) ── */}
                    {role === 'admin' && (
                      <div className="space-y-1.5">
                        <label className="text-xs font-black uppercase tracking-widest text-neutral-500">Department</label>
                        <Input
                          placeholder="e.g. Computer Science"
                          value={department}
                          onChange={e => setDepartment(e.target.value)}
                          className="h-11 bg-neutral-50 border-neutral-200 rounded-xl"
                        />
                      </div>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Email */}
              <div className="space-y-1.5">
                <label className="text-xs font-black uppercase tracking-widest text-neutral-500">Email Address / ID</label>
                <Input
                  type="email"
                  placeholder="e.g. user@domain.com"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  className="h-11 bg-neutral-50 border-neutral-200 focus:bg-white rounded-xl"
                  autoComplete="email"
                />
              </div>

              {/* Password */}
              <div className="space-y-1.5">
                <label className="text-xs font-black uppercase tracking-widest text-neutral-500">Password</label>
                <Input
                  type="password"
                  placeholder="••••••••"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  className="h-11 bg-neutral-50 border-neutral-200 focus:bg-white rounded-xl"
                  autoComplete={isSignUp ? 'new-password' : 'current-password'}
                />
              </div>

              {/* Error */}
              {error && (
                <div className="p-3 bg-red-50 border border-red-100 rounded-xl text-xs text-red-600 font-semibold flex items-start gap-2">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" /> {error}
                </div>
              )}

              {/* Submit */}
              <Button type="submit" className="w-full h-12 rounded-xl text-base font-bold gap-2" disabled={isProcessing}>
                {isProcessing ? (
                  <><Loader2 className="w-5 h-5 animate-spin" /> {photoUploading ? 'Uploading photo…' : 'Please wait…'}</>
                ) : isSignUp ? (
                  <><UserPlus className="w-5 h-5" /> Sign Up</>
                ) : (
                  <><LogIn className="w-5 h-5" /> Sign In</>
                )}
              </Button>
            </form>

            {/* Divider */}
            <div className="flex items-center gap-3 my-5">
              <div className="flex-1 h-px bg-neutral-200" />
              <span className="text-xs font-bold text-neutral-400 uppercase tracking-widest">or</span>
              <div className="flex-1 h-px bg-neutral-200" />
            </div>

            {/* Google Sign In */}
            <button
              onClick={handleGoogleLogin}
              disabled={isProcessing}
              className="w-full flex items-center justify-center gap-3 py-3 px-4 rounded-xl border-2 border-neutral-200 bg-white hover:bg-neutral-50 hover:border-neutral-300 active:scale-[0.98] transition-all duration-150 shadow-sm disabled:opacity-60 disabled:cursor-not-allowed"
            >
              <svg className="w-5 h-5" viewBox="0 0 24 24">
                <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
                <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
                <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z"/>
                <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
              </svg>
              <span className="text-sm font-bold text-neutral-700">Sign In with Google</span>
            </button>

            {/* Forgot password */}
            {!isSignUp && (
              <p className="text-center text-xs text-neutral-400 mt-4">
                <Link to="/forgot-password" className="text-primary font-semibold hover:underline">Forgot password?</Link>
              </p>
            )}
          </CardContent>
        </Card>
      </motion.div>
    </div>
  );
}
