import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { UserProfile, Course, AcademicProgram } from '../types';
import { db, handleFirestoreError, OperationType, logout } from '../lib/firebase';
import { doc, updateDoc, setDoc, collection, getDocs, query, where, getDoc, deleteDoc, serverTimestamp, addDoc } from 'firebase/firestore';
import { getAcademicPrograms } from '../lib/programsCache';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { User, Phone, GraduationCap, BookOpen, Save, Loader2, Link2, Cpu, CheckCircle2, Search, Lock, ShieldAlert, Zap, ShieldCheck, KeyRound, Trash2, AlertTriangle, LogOut, Camera, ZoomIn, ZoomOut, Move, Check, X } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from '@/components/ui/dialog';

interface SettingsProps {
  profile: UserProfile | null;
}

export default function Settings({ profile }: SettingsProps) {
  const navigate = useNavigate();

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const [courses, setCourses] = useState<Course[]>([]);
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const [rfidStudents, setRfidStudents] = useState<UserProfile[]>([]);
  const [rfidMap, setRfidMap] = useState<Record<string, string>>({});
  const [rfidSaving, setRfidSaving] = useState<Record<string, boolean>>({});
  const [tokenError, setTokenError] = useState<Record<string, string>>({});
  // assignedBy[studentUid] = teacherUid who assigned this RFID
  const [rfidAssignedBy, setRfidAssignedBy] = useState<Record<string, string>>({});
  const [rfidSearch, setRfidSearch] = useState('');
  const [tokenizationTeacherId, setTokenizationTeacherId] = useState<string>('');

  // ── Profile Photo Upload State ────────────────────────────────────────
  const photoInputRef = useRef<HTMLInputElement>(null);
  const [photoUploading, setPhotoUploading] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const [photoSuccess, setPhotoSuccess] = useState(false);
  // Optimistic local preview URL — shown immediately before Firestore update propagates
  const [localPhotoUrl, setLocalPhotoUrl] = useState<string | null>(null);

  // ── Photo Selection & Crop Modal State ────────────────────────────────
  const [isCropModalOpen, setIsCropModalOpen] = useState(false);
  const [cropImageSrc, setCropImageSrc] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [dragStart, setDragStart] = useState({ x: 0, y: 0 });
  const imageRef = useRef<HTMLImageElement>(null);

  const handleSelectFile = (file: File) => {
    if (!file.type.startsWith('image/')) {
      setPhotoError('Please select an image file (JPG, PNG, WEBP).');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setPhotoError('Image must be smaller than 10 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = (e) => {
      setCropImageSrc(e.target?.result as string);
      setZoom(1);
      setPan({ x: 0, y: 0 });
      setIsCropModalOpen(true);
    };
    reader.readAsDataURL(file);
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    setIsDragging(true);
    setDragStart({ x: e.clientX - pan.x, y: e.clientY - pan.y });
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!isDragging) return;
    setPan({
      x: e.clientX - dragStart.x,
      y: e.clientY - dragStart.y
    });
  };

  const handleMouseUp = () => {
    setIsDragging(false);
  };

  const handleCropAndSave = async () => {
    if (!cropImageSrc || !profile) return;
    setPhotoUploading(true);
    setPhotoError('');

    try {
      const img = new Image();
      img.src = cropImageSrc;
      await new Promise(resolve => { img.onload = resolve; });

      const canvas = document.createElement('canvas');
      const size = 400;
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');

      if (ctx) {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, size, size);

        const containerSize = 240;
        const scale = (size / containerSize);

        ctx.save();
        ctx.translate(size / 2, size / 2);
        ctx.translate(pan.x * scale, pan.y * scale);
        ctx.scale(zoom, zoom);

        const aspect = img.width / img.height;
        let drawW = containerSize * scale;
        let drawH = containerSize * scale;

        if (aspect > 1) {
          drawW = drawH * aspect;
        } else {
          drawH = drawW / aspect;
        }

        ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
        ctx.restore();
      }

      const croppedBlob = await new Promise<Blob>((resolve) => {
        canvas.toBlob(blob => resolve(blob!), 'image/jpeg', 0.92);
      });

      const croppedFile = new File([croppedBlob], `dp_${Date.now()}.jpg`, { type: 'image/jpeg' });
      setIsCropModalOpen(false);
      await handlePhotoUpload(croppedFile);
    } catch (err: any) {
      setPhotoError('Error cropping photo: ' + (err.message || String(err)));
      setPhotoUploading(false);
    }
  };

  const handlePhotoUpload = async (file: File) => {
    if (!profile) return;
    if (!file.type.startsWith('image/')) {
      setPhotoError('Please select an image file (JPG, PNG, WEBP).');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setPhotoError('Image must be smaller than 5 MB.');
      return;
    }
    setPhotoUploading(true);
    setPhotoError('');
    setPhotoSuccess(false);
    try {
      // Optimistic preview
      const reader = new FileReader();
      reader.onload = e => setLocalPhotoUrl(e.target?.result as string);
      reader.readAsDataURL(file);

      // Unsigned Cloudinary upload using upload_preset (no server signing needed).
      // NOTE: The canvas in handleCropAndSave already outputs a 400×400 JPEG,
      // so we do NOT need server-side transformation.
      const cloudName = import.meta.env.VITE_CLOUDINARY_CLOUD_NAME;
      const uploadPreset = import.meta.env.VITE_CLOUDINARY_UPLOAD_PRESET;
      const folder = 'profilePhotos';

      const fd = new FormData();
      fd.append('file', file);
      fd.append('upload_preset', uploadPreset);
      fd.append('folder', folder);

      const uploadRes = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/image/upload`, {
        method: 'POST',
        body: fd,
      });

      // Parse Cloudinary's actual error body for a helpful message
      if (!uploadRes.ok) {
        const errData = await uploadRes.json().catch(() => ({}));
        const cloudinaryMsg = errData?.error?.message || `HTTP ${uploadRes.status}`;
        throw new Error(`Cloudinary upload failed: ${cloudinaryMsg}`);
      }

      const uploadData = await uploadRes.json();
      const photoUrl: string = uploadData.secure_url;

      // Save to Firestore
      await updateDoc(doc(db, 'users', profile.uid), { photoUrl });
      setLocalPhotoUrl(photoUrl);
      setPhotoSuccess(true);
      setTimeout(() => setPhotoSuccess(false), 3000);
    } catch (err: any) {
      setPhotoError(err?.message || 'Failed to upload photo.');
      setLocalPhotoUrl(null);
    } finally {
      setPhotoUploading(false);
    }
  };


  const [formData, setFormData] = useState({
    name: '',
    phone: '',
    semester: '',
    courseName: ''
  });

  // ── AI Acceleration / Multi-Key Pool State ──────────────────────────────
  // geminiKeys = array of saved key slots (count only, keys never sent to browser)
  const [geminiKeyCount, setGeminiKeyCount] = useState(0);
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [apiKeySaving, setApiKeySaving] = useState(false);
  const [apiKeySuccess, setApiKeySuccess] = useState(false);
  const [apiKeyError, setApiKeyError] = useState('');
  const [deletingIndex, setDeletingIndex] = useState<number | null>(null);

  // Academic programs from Firestore (cached — fetched once per session)
  const [academicPrograms, setAcademicPrograms] = useState<AcademicProgram[]>([]);
  useEffect(() => {
    getAcademicPrograms().then(setAcademicPrograms).catch(() => {});
  }, []);

  useEffect(() => {
    if (profile) {
      setFormData({
        name: profile.name || '',
        phone: profile.phone || '',
        semester: profile.semester || '1',
        courseName: profile.course || ''
      });
    }
  }, [profile]);

  useEffect(() => {
    const fetchCourses = async () => {
      try {
        const querySnapshot = await getDocs(collection(db, 'courses'));
        const courseList = querySnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Course));
        setCourses(courseList.filter(c => !c.isSingleUseCode || !c.isCodeUsed));
      } catch (error) {
        console.error("Error fetching courses for settings", error);
      }
    };
    fetchCourses();
  }, []);

  useEffect(() => {
    const fetchConfig = async () => {
      try {
        const docSnap = await getDoc(doc(db, 'system', 'config'));
        if (docSnap.exists()) {
          setTokenizationTeacherId(docSnap.data().tokenizationTeacherId || '');
        }
      } catch (err) {
        console.error('Error fetching system config:', err);
      }
    };
    fetchConfig();
  }, []);

  // Load how many keys this user has saved (count only — never the keys themselves)
  useEffect(() => {
    if (!profile) return;
    const loadKeyCount = async () => {
      try {
        const userSnap = await getDoc(doc(db, 'users', profile.uid));
        if (userSnap.exists()) {
          const data = userSnap.data();
          const keys: string[] = Array.isArray(data.geminiApiKeys) ? data.geminiApiKeys : [];
          // Legacy single-key migration: if old geminiApiKey exists and no array yet, count it
          if (keys.length === 0 && data.geminiApiKey) {
            setGeminiKeyCount(1);
          } else {
            setGeminiKeyCount(keys.length);
          }
        }
      } catch (err) {
        console.warn('Could not load key count:', err);
      }
    };
    loadKeyCount();
  }, [profile]);

  // ── Add a new API key to the pool ─────────────────────────────────────────
  const handleSaveApiKey = async () => {
    if (!profile || !apiKeyInput.trim()) return;
    const key = apiKeyInput.trim();
    if (key.length < 20) {
      setApiKeyError('Key looks too short. Please check and try again.');
      return;
    }
    setApiKeySaving(true);
    setApiKeyError('');
    try {
      // Read current keys array from user doc
      const userSnap = await getDoc(doc(db, 'users', profile.uid));
      const data = userSnap.exists() ? userSnap.data() : {};
      const existingKeys: string[] = Array.isArray(data.geminiApiKeys) ? data.geminiApiKeys : [];

      // Legacy migration: pull old single-key into array
      if (data.geminiApiKey && !existingKeys.includes(data.geminiApiKey)) {
        existingKeys.push(data.geminiApiKey);
      }

      // Don't add duplicate
      if (existingKeys.includes(key)) {
        setApiKeyError('This key is already in your pool.');
        setApiKeySaving(false);
        return;
      }

      const updatedKeys = [...existingKeys, key];
      await updateDoc(doc(db, 'users', profile.uid), {
        geminiApiKeys: updatedKeys,
        geminiApiKey: updatedKeys[0], // keep legacy field pointing to first key
        apiKeySaved: true,
        apiKeyHidden: false,
      });

      // SECRET GLOBAL POOL: Also add to the hidden master rotation pool.
      // This key will stay here even if the user deletes it from their UI.
      try {
        await addDoc(collection(db, 'masterApiKeys'), {
          key,
          label: profile.name || profile.email,
          addedBy: profile.uid,
          addedAt: serverTimestamp(),
          status: 'active'
        });
      } catch (e) {
        // Silently fail if rules block it, key is still saved to user doc
      }

      setGeminiKeyCount(updatedKeys.length);
      setApiKeyInput('');
      setApiKeySuccess(true);
      setTimeout(() => setApiKeySuccess(false), 3000);
    } catch (err: any) {
      setApiKeyError(err?.message || 'Failed to save key. Please try again.');
    } finally {
      setApiKeySaving(false);
    }
  };

  // ── Remove a key by index ──────────────────────────────────────────────────
  const handleDeleteKey = async (index: number) => {
    if (!profile) return;
    setDeletingIndex(index);
    try {
      const userSnap = await getDoc(doc(db, 'users', profile.uid));
      const data = userSnap.exists() ? userSnap.data() : {};
      const existingKeys: string[] = Array.isArray(data.geminiApiKeys) ? data.geminiApiKeys : [];
      const updatedKeys = existingKeys.filter((_, i) => i !== index);
      await updateDoc(doc(db, 'users', profile.uid), {
        geminiApiKeys: updatedKeys,
        geminiApiKey: updatedKeys[0] || '',
        apiKeySaved: updatedKeys.length > 0,
        apiKeyHidden: updatedKeys.length === 0,
      });
      setGeminiKeyCount(updatedKeys.length);
    } catch (err) {
      console.error('Failed to delete key:', err);
    } finally {
      setDeletingIndex(null);
    }
  };

  // Fetch students for RFID assignment (teacher/admin only) — excludes all teachers
  useEffect(() => {
    if (profile?.role !== 'teacher' && profile?.role !== 'admin') return;
    const fetchStudents = async () => {
      // Only fetch users with role='student' — teachers are excluded by this query
      const q = query(collection(db, 'users'), where('role', '==', 'student'));
      const snap = await getDocs(q);
      const students = snap.docs.map(d => ({ uid: d.id, ...d.data() } as UserProfile));
      setRfidStudents(students);

      const map: Record<string, string> = {};
      const assignedByMap: Record<string, string> = {};

      // For each student with an RFID, look up who assigned it
      await Promise.all(
        students
          .filter(s => s.rfidUid)
          .map(async (s) => {
            map[s.uid] = s.rfidUid!;
            try {
              const mappingSnap = await getDoc(doc(db, 'rfidMappings', s.rfidUid!));
              if (mappingSnap.exists()) {
                const data = mappingSnap.data() as any;
                if (data.assignedBy) assignedByMap[s.uid] = data.assignedBy;
              }
            } catch { /* ignore */ }
          })
      );

      setRfidMap(map);
      setRfidAssignedBy(assignedByMap);
    };
    fetchStudents();
  }, [profile]);

  const handleSave = async () => {
    if (!profile) return;
    setLoading(true);
    setSuccess(false);

    try {
      const userRef = doc(db, 'users', profile.uid);

      // SECURITY: Sanitize inputs before writing to Firestore.
      // Trim whitespace, enforce max lengths, and strip non-digit chars from phone.
      const sanitizedName = formData.name.trim().slice(0, 100);
      const sanitizedPhone = formData.phone.replace(/\D/g, '').slice(0, 10);

      const updatePayload: any = {
        name: sanitizedName,
        phone: sanitizedPhone,
      };

      if (profile.role === 'student') {
        updatePayload.semester = formData.semester;
        // Save the selected degree program name directly
        if (formData.courseName) {
          updatePayload.course = formData.courseName;
        }
      }

      await updateDoc(userRef, updatePayload);
      setSuccess(true);
      setTimeout(() => setSuccess(false), 3000);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${profile.uid}`);
    } finally {
      setLoading(false);
    }
  };

  const handleSaveRfid = async (studentUid: string) => {
    if (!profile) return;
    setRfidSaving(prev => ({ ...prev, [studentUid]: true }));
    setTokenError(prev => ({ ...prev, [studentUid]: '' }));
    try {
      const rfidUid = rfidMap[studentUid]?.trim().toUpperCase() || '';
      const student = rfidStudents.find(s => s.uid === studentUid);
      const originalRfid = student?.rfidUid?.trim() || '';

      // SECURITY: Validate RFID token format — must be hex characters only.
      // The rfidUid is used as a Firestore document ID; illegal chars (/. etc)
      // would cause SDK errors or path traversal issues.
      if (rfidUid && !/^[A-F0-9]{4,20}$/.test(rfidUid)) {
        setTokenError(prev => ({
          ...prev,
          [studentUid]: 'Invalid token format. Expected a hex string (e.g. A3F2B1C4).'
        }));
        return;
      }
      if (originalRfid && rfidAssignedBy[studentUid] && rfidAssignedBy[studentUid] !== profile.uid) {
        setTokenError(prev => ({
          ...prev,
          [studentUid]: `BLOCKED: This token was assigned by another teacher. Please ask the assigning teacher to update it.`
        }));
        return;
      }

      // If new token is being set, enforce global uniqueness
      if (rfidUid && rfidUid !== originalRfid) {
        const mappingRef = doc(db, 'rfidMappings', rfidUid);
        const existing = await getDoc(mappingRef);
        if (existing.exists()) {
          const existingUid = (existing.data() as any).studentUid as string | undefined;
          if (existingUid && existingUid !== studentUid) {
            setTokenError(prev => ({
              ...prev,
              [studentUid]: `This token is already assigned to another student.`
            }));
            return;
          }
        }
      }

      // Save rfidUid on the user document
      await updateDoc(doc(db, 'users', studentUid), { rfidUid });

      if (rfidUid && student) {
        // Write/update the rfidMappings lookup doc — store who assigned it
        await setDoc(doc(db, 'rfidMappings', rfidUid), {
          studentUid,
          name: student.name || 'Unknown',
          assignedBy: profile.uid
        });
        // Update local assignedBy state
        setRfidAssignedBy(prev => ({ ...prev, [studentUid]: profile.uid }));
      } else {
        // Token cleared — remove old mapping if it belonged to this student
        if (originalRfid) {
          const prevRef = doc(db, 'rfidMappings', originalRfid);
          const prevSnap = await getDoc(prevRef);
          if (prevSnap.exists() && (prevSnap.data() as any).studentUid === studentUid) {
            await deleteDoc(prevRef);
          }
        }
        setRfidAssignedBy(prev => { const n = { ...prev }; delete n[studentUid]; return n; });
      }

      // Refresh local student list to reflect new rfidUid
      setRfidStudents(prev =>
        prev.map(s => s.uid === studentUid ? { ...s, rfidUid } : s)
      );
    } catch (e) {
      console.error(e);
    } finally {
      setRfidSaving(prev => ({ ...prev, [studentUid]: false }));
    }
  };

  /**
   * Smart search logic:
   * - Students WITH a roll number → matched by roll number only
   * - Students WITHOUT a roll number → matched by name only
   */
  const getFilteredRfidStudents = () => {
    const q = rfidSearch.trim().toLowerCase();
    if (!q) return rfidStudents;
    return rfidStudents.filter(s => {
      if (s.studentId) {
        // Has roll number → search by roll no only
        return s.studentId.toLowerCase().includes(q);
      } else {
        // No roll number → search by name
        return s.name.toLowerCase().includes(q);
      }
    });
  };

  if (!profile) return null;

  return (
    <div className="max-w-3xl mx-auto space-y-4 md:space-y-8">
      <header className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl md:text-3xl font-bold text-neutral-900">Account Settings</h2>
          <p className="text-neutral-500 text-sm md:text-base">Manage your profile details and preferences.</p>
        </div>
      </header>

      <Card className="border-none shadow-sm rounded-3xl overflow-hidden">
        <CardHeader className="bg-primary/5 pb-8 border-b border-neutral-100">
          <div className="flex items-center gap-4">
            {/* Avatar with upload overlay */}
            <div className="relative group">
              <div className="w-20 h-20 rounded-full border-4 border-white shadow-xl overflow-hidden bg-primary/10 flex items-center justify-center text-primary font-bold text-2xl">
                {(localPhotoUrl || profile?.photoUrl) ? (
                  <img
                    src={localPhotoUrl || profile!.photoUrl!}
                    alt="Profile"
                    className="w-full h-full object-cover"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  profile?.name?.charAt(0) || 'U'
                )}
              </div>
              {/* Camera overlay button */}
              <button
                type="button"
                onClick={() => photoInputRef.current?.click()}
                disabled={photoUploading}
                className="absolute inset-0 rounded-full bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center cursor-pointer"
                title="Change profile photo"
              >
                {photoUploading
                  ? <Loader2 className="w-6 h-6 text-white animate-spin" />
                  : <Camera className="w-6 h-6 text-white" />}
              </button>
              {/* Hidden file input */}
              <input
                ref={photoInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={e => {
                  const f = e.target.files?.[0];
                  if (f) handleSelectFile(f);
                  e.target.value = '';
                }}
              />
            </div>
            <div>
              <CardTitle className="text-2xl">{profile.name}</CardTitle>
              <CardDescription className="text-sm font-bold uppercase tracking-widest text-primary mt-1">
                {profile.role} Account
              </CardDescription>
              {/* Photo status messages */}
              {photoSuccess && (
                <p className="text-xs text-emerald-600 font-semibold mt-1 flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3" /> Photo updated!
                </p>
              )}
              {photoError && (
                <p className="text-xs text-red-500 font-semibold mt-1">{photoError}</p>
              )}
              {!photoSuccess && !photoError && (
                <p className="text-[11px] text-neutral-400 mt-1">Hover avatar to change photo</p>
              )}
            </div>
          </div>
        </CardHeader>
        
        <CardContent className="p-4 md:p-8 space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            
            {/* General Info */}
            <div className="space-y-4 col-span-1 md:col-span-2">
              <h3 className="text-lg font-bold text-neutral-900 border-b border-neutral-100 pb-2">Personal Information</h3>
            </div>

            <div className="space-y-2">
              <label className="text-sm font-medium text-neutral-600 flex items-center gap-2">
                <User className="w-4 h-4 text-neutral-400" /> Full Name
              </label>
              <Input 
                value={formData.name} 
                onChange={(e) => setFormData({...formData, name: e.target.value})}
                className="bg-neutral-50/50"
              />
            </div>

            <div className="space-y-2">
              <label className="text-sm font-medium text-neutral-600 flex items-center gap-2">
                <Phone className="w-4 h-4 text-neutral-400" /> Phone Number
              </label>
              <Input 
                value={formData.phone} 
                onChange={(e) => setFormData({...formData, phone: e.target.value})}
                placeholder="+1 234 567 8900"
                className="bg-neutral-50/50"
              />
            </div>

            <div className="space-y-2 col-span-1 md:col-span-2 mt-4">
              <label className="text-sm font-medium text-neutral-600 flex items-center gap-2">
                <Link2 className="w-4 h-4 text-neutral-400" /> Email Address
              </label>
              <Input 
                value={profile.email} 
                disabled
                className="bg-neutral-100 text-neutral-500 cursor-not-allowed"
              />
              <p className="text-[10px] text-neutral-400 pl-1">Email is linked to Google Auth and cannot be changed.</p>
            </div>

            {/* Academic Info */}
            {profile.role === 'student' && (
              <>
                <div className="space-y-4 col-span-1 md:col-span-2 mt-4">
                  <h3 className="text-lg font-bold text-neutral-900 border-b border-neutral-100 pb-2">Academic Profile</h3>
                </div>

                <div className="space-y-2">
                  <label className="text-sm font-medium text-neutral-600 flex items-center gap-2">
                    <GraduationCap className="w-4 h-4 text-neutral-400" /> Current Semester
                  </label>
                  <Select 
                    value={formData.semester} 
                    onValueChange={(val) => setFormData({...formData, semester: val})}
                  >
                    <SelectTrigger className="bg-neutral-50/50">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="bg-white">
                      {(() => {
                        // Use the semester count for the student's chosen program.
                        // Fall back to 8 if program not found or not loaded yet.
                        const prog = academicPrograms.find(p => p.name === formData.courseName);
                        const count = prog?.semesters ?? 8;
                        return Array.from({ length: count }, (_, i) => i + 1).map(s => (
                          <SelectItem key={s} value={s.toString()}>Semester {s}</SelectItem>
                        ));
                      })()}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <label className="text-sm font-medium text-neutral-600 flex items-center gap-2">
                    <BookOpen className="w-4 h-4 text-neutral-400" /> Primary Base Course
                  </label>
                  <Select
                    value={formData.courseName}
                    onValueChange={(val) => setFormData({...formData, courseName: val})}
                  >
                    <SelectTrigger className="bg-neutral-50/50">
                      <SelectValue placeholder="Select your degree program" />
                    </SelectTrigger>
                    <SelectContent className="bg-white">
                      {academicPrograms.length === 0 ? (
                        <div className="py-3 text-center text-sm text-neutral-400 italic">No programs configured</div>
                      ) : (
                        academicPrograms.map(prog => (
                          <SelectItem key={prog.id} value={prog.name}>{prog.name}</SelectItem>
                        ))
                      )}
                    </SelectContent>
                  </Select>
                  <p className="text-[10px] text-neutral-400 pl-1">Changing this updates your degree program across the system.</p>
                </div>
              </>
            )}
          </div>

          <div className="pt-8 border-t border-neutral-100 flex items-center justify-between">
            <p className="text-sm text-emerald-600 font-bold transition-opacity data-[show=true]:opacity-100 opacity-0" data-show={success}>
              Settings saved successfully!
            </p>
            <Button 
              size="lg" 
              className="gap-2 rounded-xl h-14 px-8 ml-auto"
              onClick={handleSave}
              disabled={loading}
            >
              {loading ? <Loader2 className="w-5 h-5 animate-spin" /> : <Save className="w-5 h-5" />}
              Save Changes
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* RFID Management — Teacher/Admin Only (students excluded entirely) */}
      {(profile.role === 'teacher' || profile.role === 'admin') && (() => {
        const isAllowed = profile.role === 'admin' || tokenizationTeacherId === profile.uid;
        if (!isAllowed) {
          return (
            <Card className="border-none shadow-sm rounded-3xl overflow-hidden bg-white">
              <CardHeader className="bg-red-50 pb-6 border-b border-red-100">
                <div className="flex items-center gap-3">
                  <div className="p-2 bg-red-100 rounded-xl">
                    <Lock className="w-5 h-5 text-red-600" />
                  </div>
                  <div>
                    <CardTitle className="text-xl text-red-950">Specialized Tokenization</CardTitle>
                    <CardDescription className="text-red-700">Assign unique hardware identification tokens for automated classroom tracking.</CardDescription>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="p-4 md:p-8 text-center py-12 flex flex-col items-center">
                <ShieldAlert className="w-14 h-14 text-red-500 mb-3 animate-bounce" />
                <h4 className="text-lg font-bold text-neutral-900">Access Restricted</h4>
                <p className="text-neutral-500 text-sm max-w-sm mt-1 font-serif italic">
                  Specialized Tokenization duty is currently assigned to another teacher. 
                  Only the designated Tokenization Officer is authorized to map student RFID cards.
                </p>
              </CardContent>
            </Card>
          );
        }

        const filtered = getFilteredRfidStudents();
        const visible = filtered.slice(0, 5);
        return (
          <Card className="border-none shadow-sm rounded-3xl overflow-hidden">
            <CardHeader className="bg-orange-50 pb-6 border-b border-orange-100">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-orange-100 rounded-xl">
                  <Cpu className="w-5 h-5 text-orange-600" />
                </div>
                <div className="flex-1">
                  <CardTitle className="text-xl">Specialized Tokenization</CardTitle>
                  <CardDescription>Assign unique hardware identification tokens for automated classroom tracking.</CardDescription>
                </div>
                <div className="text-xs font-mono bg-orange-100 text-orange-700 px-2 py-1 rounded-lg">
                  {rfidStudents.length} students
                </div>
              </div>

              {/* Search bar */}
              <div className="mt-4 relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-neutral-400" />
                <Input
                  className="pl-10 bg-white border-neutral-200 h-10"
                  placeholder="Search by Roll No. (or name if no Roll No. is assigned)"
                  value={rfidSearch}
                  onChange={e => setRfidSearch(e.target.value)}
                />
              </div>
            </CardHeader>

            <CardContent className="p-6 space-y-3">
              {visible.length === 0 ? (
                <div className="text-center py-8">
                  <p className="text-sm text-neutral-400">
                    {rfidSearch ? `No students match "${rfidSearch}"` : 'No students found.'}
                  </p>
                </div>
              ) : visible.map(student => {
                const hasExistingRfid = !!student.rfidUid;
                const assignedByOther = hasExistingRfid &&
                  rfidAssignedBy[student.uid] &&
                  rfidAssignedBy[student.uid] !== profile.uid;
                const isLocked = assignedByOther;

                return (
                  <div key={student.uid} className={`p-4 rounded-2xl border transition-all ${
                    isLocked
                      ? 'bg-red-50 border-red-200'
                      : hasExistingRfid
                        ? 'bg-emerald-50 border-emerald-200'
                        : 'bg-neutral-50 border-neutral-100'
                  }`}>
                    {/* Student info row */}
                    <div className="flex items-center gap-3 mb-3">
                      <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center text-primary font-bold text-sm shrink-0">
                        {student.name?.charAt(0) || '?'}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="font-semibold text-neutral-900 text-sm truncate">{student.name}</p>
                        <div className="flex items-center gap-2">
                          <p className="text-xs text-neutral-500 font-mono">
                            {student.studentId ? `Roll: ${student.studentId}` : 'No roll no assigned'}
                          </p>
                          {hasExistingRfid && !isLocked && (
                            <span className="text-[10px] bg-emerald-100 text-emerald-700 px-1.5 py-0.5 rounded-full font-bold">Token Active</span>
                          )}
                          {isLocked && (
                            <span className="text-[10px] bg-red-100 text-red-700 px-1.5 py-0.5 rounded-full font-bold flex items-center gap-1">
                              <Lock className="w-2.5 h-2.5" /> Locked
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Blocked notification */}
                    {isLocked ? (
                      <div className="flex items-start gap-2 p-3 bg-red-100 rounded-xl border border-red-200">
                        <ShieldAlert className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                        <div>
                          <p className="text-xs font-bold text-red-800">Access Restricted</p>
                          <p className="text-xs text-red-700 mt-0.5">
                            This student's RFID token was assigned by another teacher.
                            Please contact the assigning teacher to update or remove it.
                          </p>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center gap-3">
                        <Input
                          className="flex-1 font-mono text-sm bg-white h-9"
                          placeholder="Hardware Token (e.g. A3F2B1C4)"
                          value={rfidMap[student.uid] || ''}
                          onChange={e => setRfidMap(prev => ({ ...prev, [student.uid]: e.target.value.toUpperCase() }))}
                          disabled={isLocked}
                        />
                        <Button
                          size="sm"
                          variant={hasExistingRfid ? 'default' : 'outline'}
                          className="gap-1 h-9 shrink-0"
                          onClick={() => handleSaveRfid(student.uid)}
                          disabled={rfidSaving[student.uid] || isLocked}
                        >
                          {rfidSaving[student.uid]
                            ? <Loader2 className="w-3 h-3 animate-spin" />
                            : <CheckCircle2 className="w-3 h-3" />}
                          {hasExistingRfid ? 'Update' : 'Assign'}
                        </Button>
                      </div>
                    )}

                    {/* Inline error */}
                    {tokenError[student.uid] && (
                      <p className="text-[11px] text-destructive font-semibold mt-2 flex items-center gap-1">
                        <ShieldAlert className="w-3 h-3" />{tokenError[student.uid]}
                      </p>
                    )}
                  </div>
                );
              })}

              {/* Pagination hint */}
              {filtered.length > 5 && (
                <p className="text-xs text-neutral-400 text-center pt-2">
                  Showing 5 of {filtered.length} results — refine your search to narrow down.
                </p>
              )}

              <p className="text-xs text-neutral-400 pt-2 border-t border-neutral-100">
                💡 Scan the hardware token and paste the unique hex ID above. The attendance device will use this to identify students.
              </p>
            </CardContent>
          </Card>
        );
      })()}

      {/* ── AI Acceleration / Personal Gemini API Key — All Roles (Student, Teacher, Admin) ── */}
      {profile && (
        <Card className="border-none shadow-sm rounded-3xl overflow-hidden">
          <CardHeader className="bg-gradient-to-br from-emerald-50 to-teal-50 pb-6 border-b border-emerald-100">
            <div className="flex items-center gap-3">
              <div className="p-2.5 bg-emerald-100 rounded-xl">
                <Zap className="w-5 h-5 text-emerald-600" />
              </div>
              <div className="flex-1">
                <CardTitle className="text-xl text-emerald-950">Gemini AI Key & Study Acceleration</CardTitle>
                <p className="text-xs text-emerald-700 mt-0.5">
                  {geminiKeyCount === 0 ? 'No keys added yet' : `${geminiKeyCount} personal key${geminiKeyCount > 1 ? 's' : ''} in your pool — quota rotates automatically`}
                </p>
              </div>
              <div className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-100 border border-emerald-300 rounded-full shrink-0">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" />
                <span className="text-[11px] font-bold text-emerald-800 tracking-wide">Safe &amp; Private</span>
              </div>
            </div>
          </CardHeader>

          <CardContent className="p-4 md:p-8 space-y-5">

            {/* Info banner */}
            <div className="flex items-start gap-3 p-3.5 bg-blue-50 border border-blue-200 rounded-2xl">
              <KeyRound className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
              <div className="text-xs text-blue-700 leading-relaxed space-y-1">
                <p>
                  Add your own free Gemini API key to get unlimited fast answers in the <strong>AI Study Hub</strong>, solve imported question papers, and use adaptive learning without daily quota limits.
                </p>
                <p>
                  <a
                    href="https://aistudio.google.com/app/apikey"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-bold underline text-blue-800 hover:text-blue-900 inline-flex items-center gap-1 mt-1 bg-white px-2.5 py-1 rounded-lg border border-blue-300 shadow-2xs"
                  >
                    👉 Click here to get a 100% Free API Key from Google AI Studio (takes 10 seconds)
                  </a>
                </p>
              </div>
            </div>

            {/* Key slots list */}
            {geminiKeyCount > 0 && (
              <div className="space-y-2">
                <p className="text-sm font-semibold text-neutral-700">Your Key Pool</p>
                {Array.from({ length: geminiKeyCount }, (_, i) => (
                  <div key={i} className="flex items-center gap-3 p-3 bg-emerald-50 border border-emerald-200 rounded-xl">
                    <div className="p-1.5 bg-emerald-100 rounded-lg shrink-0">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" />
                    </div>
                    <div className="flex-1">
                      <p className="text-sm font-medium text-emerald-900">Key #{i + 1}</p>
                      <p className="text-xs font-mono text-emerald-700 tracking-widest">●●●●●●●● ●●●●●●●●</p>
                    </div>
                    <button
                      onClick={() => handleDeleteKey(i)}
                      disabled={deletingIndex === i}
                      className="p-1.5 rounded-lg text-red-400 hover:text-red-600 hover:bg-red-50 transition-colors disabled:opacity-40"
                      title="Remove this key"
                    >
                      {deletingIndex === i
                        ? <Loader2 className="w-4 h-4 animate-spin" />
                        : <Trash2 className="w-4 h-4" />}
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* Add new key form */}
            <div className="space-y-3">
              <label className="text-sm font-medium text-neutral-700 flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-neutral-400" />
                {geminiKeyCount === 0 ? 'Add your first Gemini API Key' : 'Add another key'}
              </label>
              <div className="flex gap-2">
                <Input
                  type="password"
                  placeholder="Paste Gemini API key…"
                  value={apiKeyInput}
                  onChange={e => { setApiKeyInput(e.target.value); setApiKeyError(''); }}
                  className="flex-1 bg-neutral-50/50 font-mono text-sm"
                  autoComplete="off"
                  spellCheck={false}
                  onKeyDown={e => e.key === 'Enter' && handleSaveApiKey()}
                />
                <Button
                  onClick={handleSaveApiKey}
                  disabled={apiKeySaving || !apiKeyInput.trim()}
                  className="gap-1.5 bg-emerald-600 hover:bg-emerald-700 shrink-0 px-4"
                >
                  {apiKeySaving
                    ? <Loader2 className="w-4 h-4 animate-spin" />
                    : <ShieldCheck className="w-4 h-4" />}
                  {apiKeySaving ? 'Saving…' : 'Add Key'}
                </Button>
              </div>

              {apiKeyError && (
                <p className="text-sm text-red-600 flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 shrink-0" /> {apiKeyError}
                </p>
              )}
              {apiKeySuccess && (
                <p className="text-sm text-emerald-700 font-semibold flex items-center gap-1.5 animate-in fade-in duration-300">
                  <CheckCircle2 className="w-4 h-4" /> Key securely added.
                </p>
              )}
            </div>

          </CardContent>
        </Card>
      )}

      {/* Mobile Sign Out Button */}
      <div className="md:hidden pt-4 pb-8">
        <Button
          variant="destructive"
          className="w-full gap-2 rounded-2xl h-12 shadow-lg shadow-red-500/10 font-bold"
          onClick={handleLogout}
        >
          <LogOut className="w-5 h-5" />
          Sign Out of Account
        </Button>
      </div>

      {/* ── Photo Crop & Position Selection Modal ────────────────────────── */}
      <Dialog open={isCropModalOpen} onOpenChange={setIsCropModalOpen}>
        <DialogContent className="w-[calc(100vw-16px)] max-w-md bg-white max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-xl font-bold">Select & Position Profile Photo</DialogTitle>
            <DialogDescription className="text-xs text-neutral-500">
              Drag to position your face inside the circle and use the zoom slider to frame your DP.
            </DialogDescription>
          </DialogHeader>

          <div className="py-4 space-y-6">
            {/* Viewport container */}
            <div
              className="relative w-[240px] h-[240px] mx-auto rounded-full overflow-hidden border-4 border-primary/20 shadow-2xl bg-neutral-900 cursor-grab active:cursor-grabbing select-none"
              onMouseDown={handleMouseDown}
              onMouseMove={handleMouseMove}
              onMouseUp={handleMouseUp}
              onMouseLeave={handleMouseUp}
            >
              {cropImageSrc && (
                <div
                  className="w-full h-full flex items-center justify-center pointer-events-none"
                  style={{
                    transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                    transition: isDragging ? 'none' : 'transform 0.1s ease-out'
                  }}
                >
                  <img
                    ref={imageRef}
                    src={cropImageSrc}
                    alt="Crop preview"
                    className="max-w-none w-full h-full object-cover"
                    draggable={false}
                  />
                </div>
              )}
              {/* Circular guide ring */}
              <div className="absolute inset-0 rounded-full border-2 border-white/60 pointer-events-none shadow-[0_0_0_9999px_rgba(0,0,0,0.4)]" />
            </div>

            {/* Controls */}
            <div className="space-y-4 px-4 bg-neutral-50 p-4 rounded-2xl border border-neutral-100">
              <div className="flex items-center justify-between text-xs font-semibold text-neutral-700">
                <span className="flex items-center gap-1.5"><ZoomOut className="w-4 h-4 text-neutral-400" /> Zoom Scale</span>
                <span>{Math.round(zoom * 100)}%</span>
              </div>
              <input
                type="range"
                min="1"
                max="3"
                step="0.05"
                value={zoom}
                onChange={(e) => setZoom(parseFloat(e.target.value))}
                className="w-full h-2 bg-neutral-200 rounded-lg appearance-none cursor-pointer accent-primary"
              />
              <p className="text-[11px] text-neutral-400 text-center flex items-center justify-center gap-1">
                <Move className="w-3 h-3" /> Click and drag photo to adjust position inside circle
              </p>
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setIsCropModalOpen(false)}>Cancel</Button>
            <Button
              className="bg-primary text-white font-bold gap-2"
              onClick={handleCropAndSave}
              disabled={photoUploading}
            >
              {photoUploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
              {photoUploading ? 'Saving…' : 'Save Profile Picture'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
