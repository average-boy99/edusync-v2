import React, { useState, useEffect, useRef } from 'react';
import { UserProfile, Course } from '../types';
import { db, storage } from '../lib/firebase';
import {
  collection, query, where, onSnapshot,
  addDoc, deleteDoc, doc,
} from 'firebase/firestore';
import { ref, uploadBytesResumable, getDownloadURL, deleteObject } from 'firebase/storage';
import { handleFirestoreError, OperationType } from '../lib/firebase';
import {
  BookOpen, Upload, Download, Trash2, Eye,
  FileText, Image as ImageIcon, File, X, Plus, ChevronDown,
} from 'lucide-react';
import { format } from 'date-fns';

// ─── Types ────────────────────────────────────────────────────────────────────
interface SyllabusDoc {
  id: string;
  courseId: string;
  uploadedBy: string;
  uploaderName: string;
  title: string;
  description?: string;
  type: 'text' | 'image' | 'pdf';
  textContent?: string;
  fileUrl?: string;
  fileName?: string;
  fileSize?: number;
  createdAt: string;
}

interface SyllabusPageProps {
  profile: UserProfile | null;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
const fmtSize = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const TypeIcon = ({ type }: { type: string }) => {
  if (type === 'image') return <ImageIcon className="w-5 h-5" />;
  if (type === 'pdf')   return <FileText className="w-5 h-5" />;
  return <File className="w-5 h-5" />;
};

const typeColor = (type: string): string => {
  if (type === 'image') return 'text-emerald-600 bg-emerald-50';
  if (type === 'pdf')   return 'text-red-600 bg-red-50';
  return 'text-blue-600 bg-blue-50';
};

// ─── Preview Modal ────────────────────────────────────────────────────────────
function PreviewModal({ item, onClose }: { item: SyllabusDoc; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-[300] flex items-center justify-center p-3 md:p-6">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative bg-white rounded-3xl shadow-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden z-10">
        <div className="flex items-center justify-between px-5 py-4 border-b border-neutral-100 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${typeColor(item.type)}`}>
              <TypeIcon type={item.type} />
            </div>
            <div className="min-w-0">
              <p className="font-bold text-neutral-900 truncate text-sm">{item.title}</p>
              {item.fileName && <p className="text-xs text-neutral-400 font-mono truncate">{item.fileName}</p>}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0 ml-3">
            {item.fileUrl && (
              <a href={item.fileUrl} download={item.fileName || item.title} target="_blank" rel="noreferrer"
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-primary text-white text-xs font-bold hover:bg-primary/90 transition-colors">
                <Download className="w-3.5 h-3.5" /> Download
              </a>
            )}
            <button onClick={onClose} className="w-8 h-8 rounded-xl flex items-center justify-center text-neutral-400 hover:bg-neutral-100 transition-colors">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
        <div className="flex-1 overflow-auto">
          {item.type === 'text' && (
            <div className="p-6 whitespace-pre-wrap text-sm text-neutral-700 leading-relaxed font-mono">
              {item.textContent || '(No content)'}
            </div>
          )}
          {item.type === 'image' && item.fileUrl && (
            <div className="flex items-center justify-center p-4 min-h-[320px]">
              <img src={item.fileUrl} alt={item.title} className="max-w-full max-h-[72vh] rounded-2xl object-contain shadow-sm" />
            </div>
          )}
          {item.type === 'pdf' && item.fileUrl && (
            <iframe src={`${item.fileUrl}#toolbar=1&navpanes=0`} title={item.title} className="w-full h-[72vh] border-0" />
          )}
        </div>
      </div>
    </div>
  );
}

// ─── Upload Form ──────────────────────────────────────────────────────────────
function UploadForm({ courseId, profile, onClose }: { courseId: string; profile: UserProfile; onClose: () => void }) {
  const [title, setTitle]           = useState('');
  const [description, setDesc]      = useState('');
  const [uploadType, setUploadType] = useState<'text' | 'image' | 'pdf'>('pdf');
  const [textContent, setTextContent] = useState('');
  const [file, setFile]             = useState<File | null>(null);
  const [progress, setProgress]     = useState(0);
  const [uploading, setUploading]   = useState(false);
  const [error, setError]           = useState('');
  const fileRef                     = useRef<HTMLInputElement>(null);

  const accept = uploadType === 'image'
    ? 'image/jpeg,image/png,image/webp,image/gif'
    : uploadType === 'pdf' ? 'application/pdf' : '';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) { setError('Title is required.'); return; }
    if (uploadType !== 'text' && !file) { setError('Please select a file.'); return; }
    if (uploadType === 'text' && !textContent.trim()) { setError('Content cannot be empty.'); return; }
    setError(''); setUploading(true);

    try {
      let fileUrl: string | undefined;
      let fileName: string | undefined;
      let fileSize: number | undefined;

      if (uploadType !== 'text' && file) {
        const storageRef = ref(storage, `syllabi/${courseId}/${Date.now()}_${file.name}`);
        await new Promise<void>((resolve, reject) => {
          const task = uploadBytesResumable(storageRef, file);
          task.on('state_changed',
            snap => setProgress(Math.round(snap.bytesTransferred / snap.totalBytes * 100)),
            reject,
            async () => { fileUrl = await getDownloadURL(task.snapshot.ref); resolve(); },
          );
        });
        fileName = file.name;
        fileSize = file.size;
      }

      await addDoc(collection(db, 'syllabi'), {
        courseId, uploadedBy: profile.uid, uploaderName: profile.name,
        title: title.trim(),
        description: description.trim() || null,
        type: uploadType,
        textContent: uploadType === 'text' ? textContent.trim() : null,
        fileUrl: fileUrl ?? null, fileName: fileName ?? null, fileSize: fileSize ?? null,
        createdAt: new Date().toISOString(),
      });
      onClose();
    } catch (err) {
      console.error(err);
      setError('Upload failed. Please try again.');
      setUploading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[300] flex items-center justify-center p-3 md:p-6">
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={!uploading ? onClose : undefined} />
      <div className="relative bg-white rounded-3xl shadow-2xl w-full max-w-lg overflow-hidden z-10">
        <div className="flex items-center justify-between px-6 py-5 border-b border-neutral-100">
          <h3 className="font-bold text-neutral-900 text-lg">Upload Syllabus</h3>
          {!uploading && (
            <button onClick={onClose} className="w-8 h-8 rounded-xl flex items-center justify-center text-neutral-400 hover:bg-neutral-100">
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
        <form onSubmit={handleSubmit} className="p-6 space-y-4 max-h-[80vh] overflow-y-auto">
          <div>
            <label className="block text-xs font-bold text-neutral-600 mb-1.5 uppercase tracking-wide">Title *</label>
            <input value={title} onChange={e => setTitle(e.target.value)}
              placeholder="e.g. Unit 1 — Data Structures"
              className="w-full px-3 py-2.5 rounded-xl border border-neutral-200 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary transition"
              disabled={uploading} />
          </div>
          <div>
            <label className="block text-xs font-bold text-neutral-600 mb-1.5 uppercase tracking-wide">Description (optional)</label>
            <input value={description} onChange={e => setDesc(e.target.value)}
              placeholder="Brief description…"
              className="w-full px-3 py-2.5 rounded-xl border border-neutral-200 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary transition"
              disabled={uploading} />
          </div>
          <div>
            <label className="block text-xs font-bold text-neutral-600 mb-1.5 uppercase tracking-wide">Type *</label>
            <div className="grid grid-cols-3 gap-2">
              {(['pdf', 'image', 'text'] as const).map(t => (
                <button key={t} type="button" disabled={uploading}
                  onClick={() => { setUploadType(t); setFile(null); }}
                  className={`flex flex-col items-center gap-1.5 py-3 rounded-xl border-2 text-xs font-bold transition-all ${
                    uploadType === t ? 'border-primary bg-primary/5 text-primary' : 'border-neutral-200 text-neutral-400 hover:border-neutral-300'
                  }`}>
                  {t === 'pdf' && <FileText className="w-5 h-5" />}
                  {t === 'image' && <ImageIcon className="w-5 h-5" />}
                  {t === 'text' && <File className="w-5 h-5" />}
                  {t.toUpperCase()}
                </button>
              ))}
            </div>
          </div>

          {uploadType === 'text' ? (
            <div>
              <label className="block text-xs font-bold text-neutral-600 mb-1.5 uppercase tracking-wide">Content *</label>
              <textarea value={textContent} onChange={e => setTextContent(e.target.value)} rows={8}
                placeholder="Paste or type the syllabus content here…"
                className="w-full px-3 py-2.5 rounded-xl border border-neutral-200 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary transition resize-none font-mono"
                disabled={uploading} />
            </div>
          ) : (
            <div>
              <label className="block text-xs font-bold text-neutral-600 mb-1.5 uppercase tracking-wide">
                {uploadType === 'pdf' ? 'PDF File' : 'Image File'} *
              </label>
              <input ref={fileRef} type="file" accept={accept} className="hidden"
                onChange={e => setFile(e.target.files?.[0] || null)} disabled={uploading} />
              <button type="button" onClick={() => fileRef.current?.click()} disabled={uploading}
                className="w-full flex flex-col items-center gap-2 px-4 py-6 rounded-xl border-2 border-dashed border-neutral-200 hover:border-primary/40 transition-colors text-neutral-400 hover:text-primary">
                <Upload className="w-7 h-7" />
                <span className="text-sm font-semibold">
                  {file ? file.name : `Click to select ${uploadType === 'pdf' ? 'PDF' : 'image'}`}
                </span>
                {file && <span className="text-xs text-neutral-400">{fmtSize(file.size)}</span>}
              </button>
            </div>
          )}

          {uploading && uploadType !== 'text' && (
            <div>
              <div className="flex justify-between text-xs text-neutral-500 mb-1">
                <span>Uploading…</span><span>{progress}%</span>
              </div>
              <div className="h-2 bg-neutral-100 rounded-full overflow-hidden">
                <div className="h-full bg-primary rounded-full transition-all duration-300" style={{ width: `${progress}%` }} />
              </div>
            </div>
          )}

          {error && <p className="text-xs text-red-500 font-semibold">{error}</p>}

          <button type="submit" disabled={uploading}
            className="w-full py-3 rounded-xl bg-primary text-white font-bold text-sm hover:bg-primary/90 transition-colors disabled:opacity-60 flex items-center justify-center gap-2">
            {uploading
              ? <><div className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" />{uploadType === 'text' ? 'Saving…' : 'Uploading…'}</>
              : <><Upload className="w-4 h-4" /> Upload Syllabus</>}
          </button>
        </form>
      </div>
    </div>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────
export default function SyllabusPage({ profile }: SyllabusPageProps) {
  const [courses, setCourses]           = useState<Course[]>([]);
  const [selectedCourse, setSelectedCourse] = useState<string>('');
  const [syllabi, setSyllabi]           = useState<SyllabusDoc[]>([]);
  const [previewItem, setPreviewItem]   = useState<SyllabusDoc | null>(null);
  const [showUpload, setShowUpload]     = useState(false);
  const [deleting, setDeleting]         = useState<string | null>(null);
  const [loading, setLoading]           = useState(true);

  const isTeacherOrAdmin = profile?.role === 'teacher' || profile?.role === 'admin';

  useEffect(() => {
    if (!profile) return;
    let q: any;
    if (profile.role === 'admin') {
      q = query(collection(db, 'courses'));
    } else if (profile.role === 'teacher') {
      q = query(collection(db, 'courses'), where('teacherId', '==', profile.uid));
    } else {
      if (!profile.courses?.length) { setCourses([]); setLoading(false); return; }
      q = query(collection(db, 'courses'), where('id', 'in', profile.courses));
    }
    const unsub = onSnapshot(q, (snap: any) => {
      const list = snap.docs.map((d: any) => ({ id: d.id, ...d.data() } as Course));
      setCourses(list);
      if (list.length > 0 && !selectedCourse) setSelectedCourse(list[0].id);
      setLoading(false);
    }, (e: any) => handleFirestoreError(e, OperationType.LIST, 'courses'));
    return () => unsub();
  }, [profile]);

  useEffect(() => {
    if (!selectedCourse) { setSyllabi([]); return; }
    const q = query(collection(db, 'syllabi'), where('courseId', '==', selectedCourse));
    const unsub = onSnapshot(q, (snap: any) => {
      const docs = snap.docs.map((d: any) => ({ id: d.id, ...d.data() } as SyllabusDoc));
      docs.sort((a: SyllabusDoc, b: SyllabusDoc) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      setSyllabi(docs);
    }, (e: any) => handleFirestoreError(e, OperationType.LIST, 'syllabi'));
    return () => unsub();
  }, [selectedCourse]);

  const handleDelete = async (item: SyllabusDoc) => {
    if (!window.confirm(`Delete "${item.title}"?`)) return;
    setDeleting(item.id);
    try {
      if (item.fileUrl) {
        try { await deleteObject(ref(storage, item.fileUrl)); } catch { /* file may already be gone */ }
      }
      await deleteDoc(doc(db, 'syllabi', item.id));
    } catch (err) { console.error(err); }
    finally { setDeleting(null); }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-10">
      {/* Header */}
      <header className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-2xl md:text-3xl font-bold text-neutral-900 tracking-tight">Syllabus</h2>
          <p className="text-neutral-500 text-sm mt-1">
            {isTeacherOrAdmin ? 'Upload and manage syllabus files for your classes.' : 'View and download your course syllabi.'}
          </p>
        </div>
        {isTeacherOrAdmin && selectedCourse && (
          <button onClick={() => setShowUpload(true)}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-primary text-white font-bold text-sm hover:bg-primary/90 transition-colors shadow-sm shrink-0">
            <Plus className="w-4 h-4" /> Upload Syllabus
          </button>
        )}
      </header>

      {/* Course selector */}
      {courses.length > 1 && (
        <div className="relative w-full sm:max-w-xs">
          <select value={selectedCourse} onChange={e => setSelectedCourse(e.target.value)}
            className="w-full appearance-none px-4 py-2.5 rounded-xl border border-neutral-200 bg-white text-sm font-semibold text-neutral-700 focus:outline-none focus:ring-2 focus:ring-primary/30 pr-9 cursor-pointer">
            {courses.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-neutral-400 pointer-events-none" />
        </div>
      )}

      {/* Empty states */}
      {courses.length === 0 && (
        <div className="flex flex-col items-center justify-center py-24 text-neutral-400">
          <BookOpen className="w-12 h-12 mb-3 opacity-30" />
          <p className="font-semibold text-neutral-500">No courses found</p>
          <p className="text-sm mt-1">{isTeacherOrAdmin ? 'Create a course first.' : 'You are not enrolled in any course yet.'}</p>
        </div>
      )}

      {courses.length > 0 && syllabi.length === 0 && (
        <div className="flex flex-col items-center justify-center py-24 border-2 border-dashed border-neutral-200 rounded-3xl text-neutral-400">
          <FileText className="w-12 h-12 mb-3 opacity-30" />
          <p className="font-semibold text-neutral-500">No syllabus uploaded yet</p>
          {isTeacherOrAdmin && (
            <button onClick={() => setShowUpload(true)}
              className="mt-4 flex items-center gap-2 px-4 py-2 rounded-xl bg-primary/10 text-primary font-bold text-sm hover:bg-primary/20 transition-colors">
              <Upload className="w-4 h-4" /> Upload First Syllabus
            </button>
          )}
        </div>
      )}

      {/* Syllabus grid */}
      {syllabi.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {syllabi.map(item => (
            <div key={item.id}
              className="bg-white rounded-2xl border border-neutral-100 shadow-sm hover:shadow-md transition-shadow overflow-hidden">
              {/* Card header */}
              <div className="flex items-start gap-3 p-4 pb-2">
                <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${typeColor(item.type)}`}>
                  <TypeIcon type={item.type} />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-bold text-neutral-900 text-sm truncate">{item.title}</p>
                  {item.description && <p className="text-xs text-neutral-400 mt-0.5 line-clamp-2">{item.description}</p>}
                </div>
              </div>
              {/* Meta */}
              <div className="px-4 pb-2 flex items-center gap-2 text-xs text-neutral-400">
                <span className={`px-2 py-0.5 rounded-full font-bold uppercase tracking-wide ${typeColor(item.type)}`}>
                  {item.type}
                </span>
                {item.fileSize ? <span>{fmtSize(item.fileSize)}</span> : null}
                <span className="ml-auto">{format(new Date(item.createdAt), 'd MMM yyyy')}</span>
              </div>
              <div className="px-4 pb-3 text-xs text-neutral-400">
                By <span className="font-semibold text-neutral-600">{item.uploaderName}</span>
              </div>
              {/* Actions */}
              <div className="flex items-center gap-1.5 px-4 pb-4">
                <button onClick={() => setPreviewItem(item)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-neutral-100 hover:bg-neutral-200 text-neutral-700 text-xs font-bold transition-colors">
                  <Eye className="w-3.5 h-3.5" /> Preview
                </button>
                {item.fileUrl && (
                  <a href={item.fileUrl} download={item.fileName || item.title} target="_blank" rel="noreferrer"
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary/10 hover:bg-primary/20 text-primary text-xs font-bold transition-colors">
                    <Download className="w-3.5 h-3.5" /> Download
                  </a>
                )}
                {isTeacherOrAdmin && (item.uploadedBy === profile?.uid || profile?.role === 'admin') && (
                  <button onClick={() => handleDelete(item)} disabled={deleting === item.id}
                    className="ml-auto flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-red-500 hover:bg-red-50 text-xs font-bold transition-colors disabled:opacity-50">
                    {deleting === item.id
                      ? <div className="w-3.5 h-3.5 border-2 border-red-300 border-t-red-500 rounded-full animate-spin" />
                      : <Trash2 className="w-3.5 h-3.5" />}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Modals */}
      {previewItem && <PreviewModal item={previewItem} onClose={() => setPreviewItem(null)} />}
      {showUpload && profile && (
        <UploadForm courseId={selectedCourse} profile={profile} onClose={() => setShowUpload(false)} />
      )}
    </div>
  );
}
