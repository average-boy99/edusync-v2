import { useState, useRef, useEffect, ChangeEvent } from 'react';
import { doc, updateDoc } from 'firebase/firestore';
import { ref, uploadBytes, getDownloadURL } from 'firebase/storage';
import { getAcademicPrograms } from '../lib/programsCache';
import { db, storage, handleFirestoreError, OperationType } from '../lib/firebase';
import { API } from '../lib/apiRoutes';
import { UserProfile } from '../types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  User, Phone, BookOpen, Hash, Camera,
  CheckCircle2, ArrowRight, ArrowLeft,
  RefreshCw, Loader2, Upload, Sparkles, GraduationCap, School,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { useInstitutionConfig } from '../lib/institutionConfig';

interface CompleteProfileProps {
  profile: UserProfile | null;
}

// ─── Step indicator ──────────────────────────────────────────────────────────
const STEPS = ['Your Info', 'Profile Photo', 'All Set!'];

function StepBar({ current }: { current: number }) {
  return (
    <div className="flex items-center justify-center gap-0 mb-8">
      {STEPS.map((label, i) => (
        <div key={i} className="flex items-center">
          <div className="flex flex-col items-center">
            <div
              className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-bold transition-all duration-300 ${
                i < current
                  ? 'bg-emerald-500 text-white'
                  : i === current
                  ? 'bg-primary text-white shadow-lg shadow-primary/30'
                  : 'bg-neutral-200 text-neutral-400'
              }`}
            >
              {i < current ? <CheckCircle2 className="w-4 h-4" /> : i + 1}
            </div>
            <span
              className={`mt-1 text-[10px] font-semibold uppercase tracking-wider ${
                i === current ? 'text-primary' : i < current ? 'text-emerald-500' : 'text-neutral-400'
              }`}
            >
              {label}
            </span>
          </div>
          {i < STEPS.length - 1 && (
            <div
              className={`w-16 h-0.5 mx-1 mb-4 transition-all duration-500 ${
                i < current ? 'bg-emerald-400' : 'bg-neutral-200'
              }`}
            />
          )}
        </div>
      ))}
    </div>
  );
}

// ─── Main Component ──────────────────────────────────────────────────────────
export default function CompleteProfile({ profile }: CompleteProfileProps) {
  const config = useInstitutionConfig();
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [step, setStep] = useState(0); // 0 = info, 1 = photo, 2 = done
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // ── Form fields ─────────────────────────────────────────────────────────────
  const [name, setName] = useState(profile?.name || '');
  // Role: student (default) or teacher (pending HOD approval)
  const [role, setRole] = useState<'student' | 'teacher'>(
    profile?.role === 'teacher' ? 'teacher' : 'student'
  );
  const [course, setCourse] = useState(profile?.course || '');
  const [rollNo, setRollNo] = useState('');
  const [phone, setPhone] = useState('');
  const [academicPrograms, setAcademicPrograms] = useState<any[]>([]);

  useEffect(() => {
    getAcademicPrograms()
      .then(progs => setAcademicPrograms(progs))
      .catch(() => setAcademicPrograms([]));
  }, []);

  // ── Photo state ─────────────────────────────────────────────────────────────
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [capturedImage, setCapturedImage] = useState<string | null>(null); // data-URL or blob-URL
  const [capturedBlob, setCapturedBlob] = useState<Blob | null>(null);
  const [photoUploadState, setPhotoUploadState] = useState<'idle' | 'uploading' | 'done' | 'error'>('idle');
  const photoUrlRef = useRef<string>('');
  const uploadGenRef = useRef(0);

  // ── Upload photo to Cloudinary (fires as soon as a photo is captured) ────────
  useEffect(() => {
    if (!capturedImage || !profile) {
      photoUrlRef.current = '';
      setPhotoUploadState('idle');
      return;
    }

    const myGen = ++uploadGenRef.current;
    setPhotoUploadState('uploading');

    const runUpload = async () => {
      try {
        // Build a Blob from whichever source we have
        let blob: Blob;
        if (capturedBlob) {
          blob = capturedBlob;
        } else {
          // data-URL → Blob
          const res  = await fetch(capturedImage);
          blob = await res.blob();
        }

        // Unsigned upload to Cloudinary
        const cloudName    = import.meta.env.VITE_CLOUDINARY_CLOUD_NAME;
        const uploadPreset = import.meta.env.VITE_CLOUDINARY_UPLOAD_PRESET;
        const folder       = 'profilePhotos';

        const fd = new FormData();
        fd.append('file',          blob, 'profile.jpg');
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

        if (myGen === uploadGenRef.current) {
          photoUrlRef.current = data.secure_url as string;
          setPhotoUploadState('done');
        }
      } catch (err) {
        if (myGen === uploadGenRef.current) {
          console.error('Photo upload failed:', err);
          setPhotoUploadState('error');
        }
      }
    };

    runUpload();
  }, [capturedImage, profile?.uid]);

  // ── Camera helpers ───────────────────────────────────────────────────────────
  const startCamera = async () => {
    setError('');
    try {
      setIsCameraOpen(true);
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: 480, height: 480 },
      });
      if (videoRef.current) videoRef.current.srcObject = stream;
    } catch {
      setError('Camera access denied. Please allow camera in your browser, or upload a photo instead.');
      setIsCameraOpen(false);
    }
  };

  const stopCamera = () => {
    if (videoRef.current?.srcObject) {
      (videoRef.current.srcObject as MediaStream).getTracks().forEach((t) => t.stop());
      videoRef.current.srcObject = null;
    }
    setIsCameraOpen(false);
  };

  const capturePhoto = () => {
    if (!videoRef.current || !canvasRef.current) return;
    const ctx = canvasRef.current.getContext('2d');
    if (!ctx) return;
    canvasRef.current.width = videoRef.current.videoWidth;
    canvasRef.current.height = videoRef.current.videoHeight;
    // Mirror the image (matches what user sees in the mirrored video)
    ctx.translate(canvasRef.current.width, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(videoRef.current, 0, 0);
    const dataUrl = canvasRef.current.toDataURL('image/jpeg', 0.75);
    setCapturedImage(dataUrl);
    setCapturedBlob(null);
    stopCamera();
  };

  const handleFileUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('Please select an image file.');
      return;
    }
    const blobUrl = URL.createObjectURL(file);
    setCapturedImage(blobUrl);
    setCapturedBlob(file as unknown as Blob);
    setError('');
  };

  // ── Step 0 validation ────────────────────────────────────────────────────────
  const step0Valid =
    name.trim().length >= 2 &&
    phone.replace(/\D/g, '').length === 10 &&
    (role === 'teacher' || !!course);

  // ── Final save ───────────────────────────────────────────────────────────────
  const handleSave = async () => {
    if (!profile) return;
    setError('');
    setSaving(true);
    try {
      // If photo was captured but upload hasn't finished or failed, try Firebase Storage as fallback
      let finalPhotoUrl = photoUrlRef.current || '';

      if (capturedImage && !finalPhotoUrl) {
        try {
          // Build blob from captured image
          let blob: Blob;
          if (capturedBlob) {
            blob = capturedBlob;
          } else {
            const res = await fetch(capturedImage);
            blob = await res.blob();
          }

          // Upload to Firebase Storage as fallback
          const storageRef = ref(storage, `profilePhotos/${profile.uid}_${Date.now()}.jpg`);
          await uploadBytes(storageRef, blob, { contentType: 'image/jpeg' });
          finalPhotoUrl = await getDownloadURL(storageRef);
          photoUrlRef.current = finalPhotoUrl;
          setPhotoUploadState('done');
        } catch (uploadErr) {
          console.error('Firebase Storage fallback also failed:', uploadErr);
          // Continue without photo rather than blocking registration
        }
      }

      const userRef = doc(db, 'users', profile.uid);
      // Teachers who self-register via Google start as 'pending' — HOD must approve
      const teacherStatusField = role === 'teacher'
        ? { teacherStatus: 'pending' as const }
        : {};
      await updateDoc(userRef, {
        name: name.trim().slice(0, 100),
        studentId: rollNo.trim().slice(0, 20),
        course: role === 'student' ? course : '',
        role,
        ...teacherStatusField,
        phoneNumber: phone.replace(/\D/g, '').slice(0, 10),
        photoUrl: finalPhotoUrl,
        isProfileComplete: true,
      });
      setStep(2);
    } catch (err: any) {
      console.error(err);
      handleFirestoreError(err, OperationType.UPDATE, `users/${profile.uid}`);
      setError(err.message || 'Failed to save profile. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  // ── Cleanup blob URLs on unmount ─────────────────────────────────────────────
  useEffect(() => {
    return () => {
      if (capturedImage?.startsWith('blob:')) URL.revokeObjectURL(capturedImage);
      stopCamera();
    };
  }, []);

  // ── Slide animation variants ─────────────────────────────────────────────────
  const variants = {
    enter: (dir: number) => ({ opacity: 0, x: dir > 0 ? 40 : -40 }),
    center: { opacity: 1, x: 0 },
    exit: (dir: number) => ({ opacity: 0, x: dir > 0 ? -40 : 40 }),
  };
  const [direction, setDirection] = useState(1);

  const goNext = () => { setDirection(1); setStep((s) => s + 1); };
  const goBack = () => { setDirection(-1); setStep((s) => s - 1); };

  // ── Render ───────────────────────────────────────────────────────────────────
  return (
    <div className="min-h-screen bg-gradient-to-br from-neutral-100 via-white to-blue-50 flex items-center justify-center p-4">
      <canvas ref={canvasRef} className="hidden" />
      <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handleFileUpload} />

      <div className="w-full max-w-lg">
        {/* Card */}
        <div className="bg-white rounded-3xl shadow-2xl overflow-hidden">
          {/* Top accent bar */}
          <div className="h-1.5 bg-gradient-to-r from-primary via-blue-500 to-indigo-500" />

          <div className="p-8">
            {/* Header */}
            <div className="text-center mb-6">
              <h1 className="text-2xl font-bold text-neutral-900 tracking-tight">Complete Your Profile</h1>
              <p className="text-sm text-neutral-500 mt-1">
                {step === 0 && 'Fill in your details to get started.'}
                {step === 1 && 'Add a profile photo for attendance recognition.'}
                {step === 2 && `Welcome to ${config.instituteName} ${config.instituteSubtitle}!`}
              </p>
            </div>

            {/* Step bar */}
            <StepBar current={step} />

            {/* Animated step content */}
            <AnimatePresence mode="wait" custom={direction}>
              <motion.div
                key={step}
                custom={direction}
                variants={variants}
                initial="enter"
                animate="center"
                exit="exit"
                transition={{ duration: 0.25, ease: 'easeInOut' }}
              >
                {/* ── STEP 0: Personal Info ──────────────────────────────── */}
                {step === 0 && (
                  <div className="space-y-5">

                    {/* Role selector — Student or Teacher */}
                    <div className="space-y-1.5">
                      <label className="text-sm font-semibold flex items-center gap-2 text-neutral-700">
                        I am a…
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setRole('student')}
                          className={`flex flex-col items-center gap-1.5 py-3 px-2 rounded-xl border-2 transition-all text-sm font-bold ${
                            role === 'student'
                              ? 'border-primary bg-primary/5 text-primary'
                              : 'border-neutral-200 text-neutral-500 hover:border-neutral-300'
                          }`}
                        >
                          <GraduationCap className="w-5 h-5" />
                          Student
                        </button>
                        <button
                          type="button"
                          onClick={() => setRole('teacher')}
                          className={`flex flex-col items-center gap-1.5 py-3 px-2 rounded-xl border-2 transition-all text-sm font-bold ${
                            role === 'teacher'
                              ? 'border-blue-500 bg-blue-50 text-blue-600'
                              : 'border-neutral-200 text-neutral-500 hover:border-neutral-300'
                          }`}
                        >
                          <School className="w-5 h-5" />
                          Teacher
                        </button>
                      </div>
                      {role === 'teacher' && (
                        <p className="text-[11px] text-blue-500 font-semibold flex items-center gap-1 pl-1">
                          <span className="w-1.5 h-1.5 rounded-full bg-amber-400 inline-block" />
                          Your account will be <strong>pending HOD approval</strong> before you can access the system.
                        </p>
                      )}
                    </div>

                    {/* Full Name */}
                    <div className="space-y-1.5">
                      <label className="text-sm font-semibold flex items-center gap-2 text-neutral-700">
                        <User className="w-4 h-4 text-primary" /> Full Name
                      </label>
                      <Input
                        id="cp-name"
                        placeholder="e.g. Rajveer Singh"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        className="bg-neutral-50 border-neutral-200 focus:bg-white h-11"
                        autoFocus
                      />
                    </div>

                    {/* Course Selection — students only */}
                    {role === 'student' && (
                    <div className="space-y-1.5">
                      <label className="text-sm font-semibold flex items-center gap-2 text-neutral-700">
                        <BookOpen className="w-4 h-4 text-primary" /> Course
                      </label>
                      <Select value={course} onValueChange={setCourse}>
                        <SelectTrigger id="cp-course" className="bg-neutral-50 border-neutral-200 h-11">
                          <SelectValue placeholder={academicPrograms.length === 0 ? 'Loading courses...' : 'Select course...'} />
                        </SelectTrigger>
                        <SelectContent className="bg-white">
                          {academicPrograms.length === 0 ? (
                            <div className="py-3 text-center text-sm text-neutral-400 italic">
                              No courses configured yet
                            </div>
                          ) : (
                            academicPrograms.map((prog) => (
                              <SelectItem key={prog.id} value={prog.name}>
                                {prog.name}
                              </SelectItem>
                            ))
                          )}
                        </SelectContent>
                      </Select>
                    </div>
                    )}

                    {/* Roll No */}
                    <div className="space-y-1.5">
                      <label className="text-sm font-semibold flex items-center gap-2 text-neutral-700">
                        <Hash className="w-4 h-4 text-primary" /> Roll No
                        <span className="text-neutral-400 font-normal text-xs">(optional)</span>
                      </label>
                      <Input
                        id="cp-rollno"
                        placeholder="e.g. 21BCS101"
                        value={rollNo}
                        onChange={(e) => setRollNo(e.target.value)}
                        className="bg-neutral-50 border-neutral-200 focus:bg-white h-11"
                      />
                    </div>

                    {/* Phone */}
                    <div className="space-y-1.5">
                      <label className="text-sm font-semibold flex items-center gap-2 text-neutral-700">
                        <Phone className="w-4 h-4 text-primary" /> Phone Number
                      </label>
                      <Input
                        id="cp-phone"
                        placeholder="10-digit mobile number"
                        inputMode="numeric"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                        className="bg-neutral-50 border-neutral-200 focus:bg-white h-11"
                      />
                      {phone.length > 0 && phone.length < 10 && (
                        <p className="text-xs text-amber-600 font-medium">{10 - phone.length} more digits needed</p>
                      )}
                    </div>

                    {/* Next button */}
                    <Button
                      id="cp-next-0"
                      className="w-full h-12 text-base font-semibold gap-2 mt-2"
                      onClick={goNext}
                      disabled={!step0Valid}
                    >
                      Next: Add Photo <ArrowRight className="w-4 h-4" />
                    </Button>

                    {/* Inline validation hint — shown near the button, not off-screen */}
                    {!step0Valid && (
                      <p className="text-center text-xs text-neutral-400">
                        {!name.trim() ? 'Enter your name' :
                         phone.replace(/\D/g, '').length !== 10 ? 'Enter a valid 10-digit phone number' :
                         role === 'student' && !course ? 'Select your course' : ''}
                      </p>
                    )}
                  </div>
                )}

                {/* ── STEP 1: Photo ──────────────────────────────────────── */}
                {step === 1 && (
                  <div className="space-y-5">
                    {/* Photo preview / camera */}
                    <div className="flex flex-col items-center gap-3">
                      <div className="relative w-36 h-36 rounded-2xl overflow-hidden border-4 border-primary/15 shadow-lg bg-neutral-100 flex items-center justify-center">
                        {isCameraOpen ? (
                          <video
                            ref={videoRef}
                            autoPlay
                            playsInline
                            className="w-full h-full object-cover scale-x-[-1]"
                          />
                        ) : capturedImage ? (
                          <img
                            src={capturedImage}
                            alt="Profile preview"
                            className="w-full h-full object-cover"
                            referrerPolicy="no-referrer"
                          />
                        ) : (
                          <Camera className="w-14 h-14 text-neutral-300" />
                        )}
                      </div>

                      {/* Upload state badge */}
                      <div className="h-5">
                        {photoUploadState === 'uploading' && (
                          <p className="text-[11px] text-primary font-bold uppercase tracking-widest flex items-center gap-1.5">
                            <Loader2 className="w-3 h-3 animate-spin" /> Uploading…
                          </p>
                        )}
                        {photoUploadState === 'done' && (
                          <p className="text-[11px] text-emerald-600 font-bold uppercase tracking-widest flex items-center gap-1.5">
                            <CheckCircle2 className="w-3 h-3" /> Photo ready!
                          </p>
                        )}
                        {photoUploadState === 'error' && (
                          <p className="text-[11px] text-red-500 font-bold uppercase tracking-widest">Upload failed — will retry on save</p>
                        )}
                      </div>

                      {/* Camera / capture / retake buttons */}
                      {isCameraOpen ? (
                        <div className="flex gap-2">
                          <Button size="sm" variant="ghost" onClick={stopCamera} className="text-neutral-500">
                            Cancel
                          </Button>
                          <Button
                            id="cp-capture"
                            size="sm"
                            className="gap-2 bg-emerald-600 hover:bg-emerald-700"
                            onClick={capturePhoto}
                          >
                            <CheckCircle2 className="w-4 h-4" /> Capture
                          </Button>
                        </div>
                      ) : (
                        <div className="flex flex-wrap gap-2 justify-center">
                          <Button
                            id="cp-open-camera"
                            size="sm"
                            variant={capturedImage ? 'ghost' : 'default'}
                            className="gap-2"
                            onClick={startCamera}
                          >
                            {capturedImage ? <RefreshCw className="w-4 h-4" /> : <Camera className="w-4 h-4" />}
                            {capturedImage ? 'Retake' : 'Open Camera'}
                          </Button>
                          <Button
                            id="cp-upload-photo"
                            size="sm"
                            variant="outline"
                            className="gap-2"
                            onClick={() => fileInputRef.current?.click()}
                          >
                            <Upload className="w-4 h-4" /> Upload Photo
                          </Button>
                        </div>
                      )}
                    </div>

                    {/* Info callout */}
                    <div className="bg-blue-50 border border-blue-100 rounded-xl p-3 text-xs text-blue-700 leading-relaxed">
                      <strong>Why we need a photo:</strong> Your photo is used by the RFID attendance system to
                      verify your identity. You can add or update it later from Settings.
                    </div>

                    {error && (
                      <div className="p-3 bg-red-50 text-red-600 text-xs rounded-lg border border-red-100 font-medium">
                        {error}
                      </div>
                    )}

                    {/* Navigation */}
                    <div className="flex gap-3 pt-2">
                      <Button id="cp-back-1" variant="ghost" className="flex-1 text-neutral-500 gap-1" onClick={goBack}>
                        <ArrowLeft className="w-4 h-4" /> Back
                      </Button>
                      <Button
                        id="cp-complete"
                        className="flex-[2] h-12 text-base font-semibold gap-2"
                        onClick={handleSave}
                        disabled={saving || (!!capturedImage && photoUploadState === 'uploading')}
                      >
                        {saving ? (
                          <><Loader2 className="w-4 h-4 animate-spin" /> Saving…</>
                        ) : (capturedImage && photoUploadState === 'uploading') ? (
                          <><Loader2 className="w-4 h-4 animate-spin" /> Waiting for photo…</>
                        ) : (
                          <><CheckCircle2 className="w-4 h-4" /> {capturedImage ? 'Complete Registration' : 'Skip & Complete'}</>
                        )}
                      </Button>
                    </div>
                    {!capturedImage && (
                      <p className="text-center text-[11px] text-neutral-400">
                        A photo is recommended but not required to proceed.
                      </p>
                    )}
                  </div>
                )}

                {/* ── STEP 2: Success ────────────────────────────────────── */}
                {step === 2 && (
                  <motion.div
                    className="flex flex-col items-center text-center py-4 space-y-4"
                    initial={{ scale: 0.8, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    transition={{ type: 'spring', stiffness: 200, damping: 18 }}
                  >
                    <div className="w-20 h-20 rounded-full bg-emerald-100 flex items-center justify-center">
                      <Sparkles className="w-10 h-10 text-emerald-500" />
                    </div>
                    <div>
                      <h2 className="text-xl font-bold text-neutral-900">You're all set, {name.split(' ')[0]}! 🎉</h2>
                      <p className="text-sm text-neutral-500 mt-1">
                        Your profile has been saved. Redirecting you to the dashboard…
                      </p>
                    </div>
                    <div className="w-full bg-neutral-100 rounded-full h-1.5 overflow-hidden">
                      <motion.div
                        className="h-full bg-emerald-500 rounded-full"
                        initial={{ width: '0%' }}
                        animate={{ width: '100%' }}
                        transition={{ duration: 2, ease: 'linear' }}
                      />
                    </div>
                    <p className="text-xs text-neutral-400">Redirecting automatically…</p>
                  </motion.div>
                )}
              </motion.div>
            </AnimatePresence>
          </div>

          {/* Footer */}
          <div className="px-8 py-3 bg-neutral-50 border-t border-neutral-100 text-center">
            <p className="text-[10px] text-neutral-400 uppercase font-bold tracking-widest">
              {config.instituteName} {config.instituteSubtitle}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
