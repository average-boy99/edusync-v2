import React, { useState, useEffect, useRef, useMemo } from 'react';
import { UserProfile, Course } from '../types';
import { db } from '../lib/firebase';
import {
  collection, query, where, onSnapshot,
  addDoc, deleteDoc, doc,
} from 'firebase/firestore';
import { handleFirestoreError, OperationType } from '../lib/firebase';
import {
  BookOpen, Upload, Download, Trash2, Eye,
  FileText, Image as ImageIcon, File, X, Plus, ChevronRight,
  Search, ExternalLink, Sparkles, Folder, Layers,
  FileCode, CheckCircle2, Bookmark, ScrollText
} from 'lucide-react';
import { format } from 'date-fns';
import { cn } from '@/lib/utils';

// ─── Types ────────────────────────────────────────────────────────────────────
export interface ResourceDoc {
  id: string;
  courseId: string;
  uploadedBy: string;
  uploaderName: string;
  title: string;
  description?: string;
  category?: 'lecture_notes' | 'lab_manual' | 'reference_book' | 'question_bank' | 'assignment_ref' | 'syllabus' | 'other';
  type: 'pdf' | 'image' | 'text' | 'link';
  textContent?: string;
  fileUrl?: string;
  linkUrl?: string;
  fileName?: string;
  fileSize?: number;
  createdAt: string;
}

interface ResourcesPageProps {
  profile: UserProfile | null;
}

const CATEGORIES: { id: string; label: string; icon: any }[] = [
  { id: 'all', label: 'All Materials', icon: Layers },
  { id: 'syllabus', label: 'Syllabus', icon: ScrollText },
  { id: 'lecture_notes', label: 'Lecture Notes', icon: BookOpen },
  { id: 'lab_manual', label: 'Lab Manuals', icon: FileCode },
  { id: 'reference_book', label: 'Reference Books', icon: Bookmark },
  { id: 'question_bank', label: 'Question Bank', icon: FileText },
  { id: 'assignment_ref', label: 'Assignments', icon: Folder },
];

// ─── Helpers ──────────────────────────────────────────────────────────────────
const fmtSize = (bytes?: number): string => {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const getResourceTheme = (type: string) => {
  switch (type) {
    case 'pdf':
      return {
        bg: 'bg-rose-50',
        text: 'text-rose-600',
        border: 'border-rose-100',
        badge: 'bg-rose-100/70 text-rose-700',
        icon: FileText,
      };
    case 'image':
      return {
        bg: 'bg-emerald-50',
        text: 'text-emerald-600',
        border: 'border-emerald-100',
        badge: 'bg-emerald-100/70 text-emerald-700',
        icon: ImageIcon,
      };
    case 'link':
      return {
        bg: 'bg-amber-50',
        text: 'text-amber-600',
        border: 'border-amber-100',
        badge: 'bg-amber-100/70 text-amber-700',
        icon: ExternalLink,
      };
    default:
      return {
        bg: 'bg-indigo-50',
        text: 'text-indigo-600',
        border: 'border-indigo-100',
        badge: 'bg-indigo-100/70 text-indigo-700',
        icon: File,
      };
  }
};

// ─── Inline Preview Modal ─────────────────────────────────────────────────────
function PreviewModal({ item, onClose }: { item: ResourceDoc; onClose: () => void }) {
  const theme = getResourceTheme(item.type);
  const IconComp = theme.icon;

  return (
    <div className="fixed inset-0 z-[300] flex items-center justify-center p-3 md:p-6 animate-in fade-in duration-200">
      <div className="absolute inset-0 bg-neutral-900/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative bg-white rounded-3xl shadow-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden z-10 border border-neutral-100">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-neutral-100 shrink-0 bg-neutral-50/50">
          <div className="flex items-center gap-3 min-w-0">
            <div className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${theme.bg} ${theme.text}`}>
              <IconComp className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <p className="font-bold text-neutral-900 truncate text-base">{item.title}</p>
              <div className="flex items-center gap-2 text-xs text-neutral-400">
                <span className="capitalize font-semibold">{item.category?.replace('_', ' ') || item.type}</span>
                {item.fileSize ? <span>• {fmtSize(item.fileSize)}</span> : null}
                <span>• Uploaded by {item.uploaderName}</span>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0 ml-4">
            {item.fileUrl && (
              <a
                href={item.fileUrl}
                download={item.fileName || item.title}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-primary text-white text-xs font-bold hover:bg-primary/90 transition-all shadow-sm active:scale-95"
              >
                <Download className="w-3.5 h-3.5" /> Download
              </a>
            )}
            {item.linkUrl && (
              <a
                href={item.linkUrl}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-primary text-white text-xs font-bold hover:bg-primary/90 transition-all shadow-sm active:scale-95"
              >
                <ExternalLink className="w-3.5 h-3.5" /> Open Link
              </a>
            )}
            <button
              onClick={onClose}
              className="w-9 h-9 rounded-xl flex items-center justify-center text-neutral-400 hover:bg-neutral-200/60 hover:text-neutral-700 transition-colors"
              aria-label="Close"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Preview Content */}
        <div className="flex-1 overflow-auto bg-[#fafafa]">
          {item.type === 'text' && (
            <div className="p-6 md:p-8 max-w-3xl mx-auto">
              {item.description && (
                <p className="text-sm text-neutral-500 mb-4 pb-4 border-b border-neutral-200">{item.description}</p>
              )}
              <div className="bg-white p-6 rounded-2xl border border-neutral-200/80 shadow-sm whitespace-pre-wrap text-sm text-neutral-800 leading-relaxed font-mono">
                {item.textContent || '(Empty content)'}
              </div>
            </div>
          )}

          {item.type === 'image' && item.fileUrl && (
            <div className="flex flex-col items-center justify-center p-6 min-h-[400px]">
              <img
                src={item.fileUrl}
                alt={item.title}
                className="max-w-full max-h-[72vh] rounded-2xl object-contain shadow-md bg-white border border-neutral-200"
              />
              {item.description && (
                <p className="text-sm text-neutral-600 mt-4 text-center max-w-xl font-semibold">{item.description}</p>
              )}
            </div>
          )}

          {item.type === 'pdf' && item.fileUrl && (
            <div className="w-full h-[75vh] flex flex-col">
              <iframe
                src={`${item.fileUrl}#toolbar=1&navpanes=0`}
                title={item.title}
                className="w-full h-full border-0"
              />
            </div>
          )}

          {item.type === 'link' && item.linkUrl && (
            <div className="flex flex-col items-center justify-center p-12 text-center">
              <div className="w-16 h-16 rounded-3xl bg-amber-50 text-amber-600 flex items-center justify-center mb-4">
                <ExternalLink className="w-8 h-8" />
              </div>
              <h4 className="text-lg font-bold text-neutral-900 mb-2">{item.title}</h4>
              <p className="text-sm text-neutral-500 max-w-md mb-6">{item.description || item.linkUrl}</p>
              <a
                href={item.linkUrl}
                target="_blank"
                rel="noreferrer"
                className="px-6 py-3 bg-primary text-white font-bold text-sm rounded-2xl hover:bg-primary/90 transition shadow-md inline-flex items-center gap-2"
              >
                Launch External Resource <ExternalLink className="w-4 h-4" />
              </a>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ─── Teacher Upload Modal ─────────────────────────────────────────────────────
function UploadResourceModal({
  courseId,
  courseName,
  profile,
  onClose,
}: {
  courseId: string;
  courseName: string;
  profile: UserProfile;
  onClose: () => void;
}) {
  const [title, setTitle] = useState('');
  const [description, setDesc] = useState('');
  const [category, setCategory] = useState<ResourceDoc['category']>('lecture_notes');
  const [type, setType] = useState<'pdf' | 'image' | 'text' | 'link'>('pdf');
  const [textContent, setTextContent] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const accept = type === 'image'
    ? 'image/jpeg,image/png,image/webp,image/gif'
    : type === 'pdf' ? 'application/pdf' : '*/*';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) { setError('Please enter a title for the resource.'); return; }
    if ((type === 'pdf' || type === 'image') && !file) { setError('Please select a file to upload.'); return; }
    if (type === 'text' && !textContent.trim()) { setError('Text content cannot be empty.'); return; }
    if (type === 'link' && !linkUrl.trim()) { setError('Please enter a valid URL.'); return; }

    setError('');
    setUploading(true);

    try {
      let fileUrl: string | undefined;
      let fileName: string | undefined;
      let fileSize: number | undefined;

      if ((type === 'pdf' || type === 'image') && file) {
        const cloudName = import.meta.env.VITE_CLOUDINARY_CLOUD_NAME;
        const uploadPreset = import.meta.env.VITE_CLOUDINARY_UPLOAD_PRESET;
        if (!cloudName || !uploadPreset) throw new Error('Cloudinary is not configured.');

        const formData = new FormData();
        formData.append('file', file);
        formData.append('upload_preset', uploadPreset);
        formData.append('folder', `resources/${courseId}`);
        // Use auto resource_type so both PDFs and images work
        const resourceType = type === 'pdf' ? 'raw' : 'image';

        fileUrl = await new Promise<string>((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhr.open('POST', `https://api.cloudinary.com/v1_1/${cloudName}/${resourceType}/upload`);
          xhr.upload.onprogress = (e) => {
            if (e.lengthComputable) setProgress(Math.round((e.loaded / e.total) * 100));
          };
          xhr.onload = () => {
            if (xhr.status >= 200 && xhr.status < 300) {
              const data = JSON.parse(xhr.responseText);
              resolve(data.secure_url);
            } else {
              reject(new Error(`Cloudinary upload failed (HTTP ${xhr.status})`));
            }
          };
          xhr.onerror = () => reject(new Error('Network error during upload'));
          xhr.send(formData);
        });
        fileName = file.name;
        fileSize = file.size;
      }

      await addDoc(collection(db, 'resources'), {
        courseId,
        uploadedBy: profile.uid,
        uploaderName: profile.name,
        title: title.trim(),
        description: description.trim() || null,
        category,
        type,
        textContent: type === 'text' ? textContent.trim() : null,
        linkUrl: type === 'link' ? linkUrl.trim() : null,
        fileUrl: fileUrl ?? null,
        fileName: fileName ?? null,
        fileSize: fileSize ?? null,
        createdAt: new Date().toISOString(),
      });

      onClose();
    } catch (err) {
      console.error(err);
      setError('Upload failed. Please check your network and try again.');
      setUploading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[300] flex items-center justify-center p-3 md:p-6 animate-in fade-in duration-200">
      <div className="absolute inset-0 bg-neutral-900/60 backdrop-blur-sm" onClick={!uploading ? onClose : undefined} />
      <div className="relative bg-white rounded-3xl shadow-2xl w-full max-w-lg overflow-hidden z-10 border border-neutral-100">
        <div className="flex items-center justify-between px-6 py-5 border-b border-neutral-100 bg-neutral-50/50">
          <div>
            <h3 className="font-bold text-neutral-900 text-lg">Upload Study Resource</h3>
            <p className="text-xs text-neutral-500 font-semibold">{courseName}</p>
          </div>
          {!uploading && (
            <button onClick={onClose} className="w-8 h-8 rounded-xl flex items-center justify-center text-neutral-400 hover:bg-neutral-200/60">
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4 max-h-[82vh] overflow-y-auto">
          {/* Title */}
          <div>
            <label className="block text-xs font-bold text-neutral-700 mb-1.5 uppercase tracking-wide">Resource Title *</label>
            <input
              value={title}
              onChange={e => setTitle(e.target.value)}
              placeholder="e.g. Unit 2 — Binary Search Trees & AVL Trees"
              className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition"
              disabled={uploading}
            />
          </div>

          {/* Category */}
          <div>
            <label className="block text-xs font-bold text-neutral-700 mb-1.5 uppercase tracking-wide">Category</label>
            <select
              value={category}
              onChange={e => setCategory(e.target.value as any)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition bg-white"
              disabled={uploading}
            >
              <option value="syllabus">📜 Syllabus / Course Curriculum</option>
              <option value="lecture_notes">📖 Lecture Notes & Slides</option>
              <option value="lab_manual">💻 Lab Manual / Practical Code</option>
              <option value="reference_book">📚 Reference Book / Textbook</option>
              <option value="question_bank">📝 Question Bank & Sample Papers</option>
              <option value="assignment_ref">📁 Assignment Material & Solutions</option>
              <option value="other">📄 Other Study Material</option>
            </select>
          </div>

          {/* Description */}
          <div>
            <label className="block text-xs font-bold text-neutral-700 mb-1.5 uppercase tracking-wide">Description (Optional)</label>
            <textarea
              value={description}
              onChange={e => setDesc(e.target.value)}
              rows={2}
              placeholder="Brief note for students (e.g. Read Chapters 3-4 before next lecture)…"
              className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition resize-none"
              disabled={uploading}
            />
          </div>

          {/* Format Type */}
          <div>
            <label className="block text-xs font-bold text-neutral-700 mb-1.5 uppercase tracking-wide">Resource Format</label>
            <div className="grid grid-cols-4 gap-2">
              {[
                { id: 'pdf', label: 'PDF', icon: FileText },
                { id: 'image', label: 'Image', icon: ImageIcon },
                { id: 'text', label: 'Text/Notes', icon: File },
                { id: 'link', label: 'Web Link', icon: ExternalLink },
              ].map(t => {
                const Icon = t.icon;
                const active = type === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    disabled={uploading}
                    onClick={() => { setType(t.id as any); setFile(null); }}
                    className={`flex flex-col items-center gap-1.5 py-3 rounded-2xl border-2 text-xs font-bold transition-all ${
                      active
                        ? 'border-primary bg-primary/5 text-primary shadow-sm'
                        : 'border-neutral-200 text-neutral-400 hover:border-neutral-300'
                    }`}
                  >
                    <Icon className="w-5 h-5" />
                    <span>{t.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Content Inputs */}
          {type === 'text' && (
            <div>
              <label className="block text-xs font-bold text-neutral-700 mb-1.5 uppercase tracking-wide">Content Text *</label>
              <textarea
                value={textContent}
                onChange={e => setTextContent(e.target.value)}
                rows={6}
                placeholder="Paste code snippet, study notes, or syllabus outline…"
                className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition resize-none font-mono"
                disabled={uploading}
              />
            </div>
          )}

          {type === 'link' && (
            <div>
              <label className="block text-xs font-bold text-neutral-700 mb-1.5 uppercase tracking-wide">Resource URL / Link *</label>
              <input
                value={linkUrl}
                onChange={e => setLinkUrl(e.target.value)}
                placeholder="https://drive.google.com/... or reference link"
                className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition"
                disabled={uploading}
              />
            </div>
          )}

          {(type === 'pdf' || type === 'image') && (
            <div>
              <label className="block text-xs font-bold text-neutral-700 mb-1.5 uppercase tracking-wide">
                {type === 'pdf' ? 'PDF Document' : 'Image File'} *
              </label>
              <input
                ref={fileRef}
                type="file"
                accept={accept}
                className="hidden"
                onChange={e => setFile(e.target.files?.[0] || null)}
                disabled={uploading}
              />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                disabled={uploading}
                className="w-full flex flex-col items-center gap-2 px-4 py-6 rounded-2xl border-2 border-dashed border-neutral-200 hover:border-primary/40 hover:bg-primary/5 transition-all text-neutral-400 hover:text-primary"
              >
                <Upload className="w-7 h-7" />
                <span className="text-sm font-semibold">
                  {file ? file.name : `Click to select ${type === 'pdf' ? 'PDF document' : 'image file'}`}
                </span>
                {file && <span className="text-xs text-neutral-400">{fmtSize(file.size)}</span>}
              </button>
            </div>
          )}

          {/* Progress bar */}
          {uploading && (type === 'pdf' || type === 'image') && (
            <div>
              <div className="flex justify-between text-xs text-neutral-500 mb-1 font-semibold">
                <span>Uploading…</span>
                <span>{progress}%</span>
              </div>
              <div className="h-2 bg-neutral-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-primary rounded-full transition-all duration-300"
                  style={{ width: `${progress}%` }}
                />
              </div>
            </div>
          )}

          {error && <p className="text-xs text-red-500 font-semibold">{error}</p>}

          <button
            type="submit"
            disabled={uploading}
            className="w-full py-3.5 rounded-2xl bg-primary text-white font-bold text-sm hover:bg-primary/90 transition-all shadow-md active:scale-98 disabled:opacity-60 flex items-center justify-center gap-2"
          >
            {uploading ? (
              <>
                <div className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" />
                <span>Publishing Resource…</span>
              </>
            ) : (
              <>
                <Upload className="w-4 h-4" />
                <span>Upload & Publish to Class</span>
              </>
            )}
          </button>
        </form>
      </div>
    </div>
  );
}

// ─── Main Resources Page ──────────────────────────────────────────────────────
export default function ResourcesPage({ profile }: ResourcesPageProps) {
  const [courses, setCourses] = useState<Course[]>([]);
  const [selectedCourseId, setSelectedCourseId] = useState<string>('');
  const [resources, setResources] = useState<ResourceDoc[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [previewItem, setPreviewItem] = useState<ResourceDoc | null>(null);
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const isTeacherOrAdmin = profile?.role === 'teacher' || profile?.role === 'admin';

  // ── Load courses for this user ──────────────────────────────────────────────
  useEffect(() => {
    if (!profile) return;
    let q: any;
    if (profile.role === 'admin') {
      q = query(collection(db, 'courses'));
    } else if (profile.role === 'teacher') {
      q = query(collection(db, 'courses'), where('teacherId', '==', profile.uid));
    } else {
      if (!profile.courses?.length) {
        setCourses([]);
        setLoading(false);
        return;
      }
      q = query(collection(db, 'courses'), where('id', 'in', profile.courses));
    }

    const unsub = onSnapshot(
      q,
      (snap: any) => {
        const list = snap.docs.map((d: any) => ({ id: d.id, ...d.data() } as Course));
        setCourses(list);
        if (list.length > 0 && !selectedCourseId) {
          setSelectedCourseId(list[0].id);
        }
        setLoading(false);
      },
      (e: any) => handleFirestoreError(e, OperationType.LIST, 'courses')
    );

    return () => unsub();
  }, [profile]);

  // ── Listen for resources in real-time for selected course ───────────────────
  useEffect(() => {
    if (!selectedCourseId) {
      setResources([]);
      return;
    }

    // Query resources collection
    const qResources = query(collection(db, 'resources'), where('courseId', '==', selectedCourseId));
    const unsubRes = onSnapshot(
      qResources,
      (snap: any) => {
        const list = snap.docs.map((d: any) => ({ id: d.id, ...d.data() } as ResourceDoc));
        list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        setResources(list);
      },
      (e: any) => handleFirestoreError(e, OperationType.LIST, 'resources')
    );

    return () => unsubRes();
  }, [selectedCourseId]);

  // ── Delete resource ─────────────────────────────────────────────────────────
  const handleDelete = async (item: ResourceDoc) => {
    if (!window.confirm(`Are you sure you want to delete "${item.title}"?`)) return;
    setDeletingId(item.id);
    try {
      await deleteDoc(doc(db, 'resources', item.id));
    } catch (err) {
      console.error(err);
    } finally {
      setDeletingId(null);
    }
  };

  const activeCourse = useMemo(() => {
    return courses.find(c => c.id === selectedCourseId) || courses[0];
  }, [courses, selectedCourseId]);

  // Filtered resources
  const filteredResources = useMemo(() => {
    return resources.filter(item => {
      const matchesCategory = selectedCategory === 'all' || item.category === selectedCategory;
      const q = searchQuery.toLowerCase().trim();
      const matchesSearch = !q ||
        item.title.toLowerCase().includes(q) ||
        (item.description && item.description.toLowerCase().includes(q)) ||
        item.uploaderName.toLowerCase().includes(q);
      return matchesCategory && matchesSearch;
    });
  }, [resources, selectedCategory, searchQuery]);

  if (loading) {
    return (
      <div className="flex items-center justify-center h-80">
        <div className="w-10 h-10 border-3 border-primary border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-12">
      {/* Top Banner & Header */}
      <header className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <div className="w-8 h-8 rounded-xl bg-primary/10 text-primary flex items-center justify-center">
              <BookOpen className="w-4 h-4" />
            </div>
            <span className="text-xs font-bold uppercase tracking-widest text-primary font-mono">
              Academic Hub
            </span>
          </div>
          <h2 className="text-2xl md:text-3xl font-extrabold text-neutral-900 tracking-tight">
            Study Resources & Materials
          </h2>
          <p className="text-neutral-500 text-sm mt-0.5">
            {isTeacherOrAdmin
              ? 'Upload notes, lecture slides, and study reference files for your students.'
              : 'Access lecture notes, reference PDFs, and material uploaded by your faculty.'}
          </p>
        </div>

        {isTeacherOrAdmin && selectedCourseId && (
          <button
            onClick={() => setShowUploadModal(true)}
            className="flex items-center gap-2 px-5 py-3 rounded-2xl bg-primary text-white font-bold text-sm hover:bg-primary/90 transition-all shadow-md active:scale-95 shrink-0"
          >
            <Plus className="w-4 h-4" /> Upload Resource
          </button>
        )}
      </header>

      {/* Subject / Course Selection Bar */}
      {courses.length === 0 ? (
        <div className="bg-white rounded-3xl p-12 text-center border border-dashed border-neutral-200">
          <BookOpen className="w-12 h-12 text-neutral-300 mx-auto mb-3" />
          <p className="font-bold text-neutral-700 text-base">No enrolled subjects found</p>
          <p className="text-xs text-neutral-400 mt-1">
            {isTeacherOrAdmin ? 'Create a course to begin posting materials.' : 'You have not joined any courses yet.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-xs font-bold text-neutral-400 uppercase tracking-wider font-mono">
              Select Subject ({courses.length})
            </p>
            {activeCourse && (
              <span className="text-xs font-semibold text-neutral-500">
                Active: <span className="font-bold text-neutral-800">{activeCourse.name}</span>
              </span>
            )}
          </div>

          {/* Subject Pills / Cards carousel */}
          <div className="flex items-center gap-2.5 overflow-x-auto pb-2 scrollbar-hide">
            {courses.map(course => {
              const isSelected = course.id === selectedCourseId;
              return (
                <button
                  key={course.id}
                  onClick={() => setSelectedCourseId(course.id)}
                  className={cn(
                    'flex items-center gap-3 px-4 py-3 rounded-2xl border text-left shrink-0 transition-all duration-200 group',
                    isSelected
                      ? 'bg-neutral-900 text-white border-neutral-900 shadow-md scale-[1.02]'
                      : 'bg-white text-neutral-700 border-neutral-200/80 hover:border-primary/40 hover:bg-neutral-50'
                  )}
                >
                  <div
                    className={cn(
                      'w-9 h-9 rounded-xl flex items-center justify-center shrink-0 transition-colors',
                      isSelected ? 'bg-white/20 text-white' : 'bg-primary/10 text-primary group-hover:bg-primary/20'
                    )}
                  >
                    <BookOpen className="w-4 h-4" />
                  </div>
                  <div>
                    <p className={cn('text-sm font-bold truncate max-w-[160px]', isSelected ? 'text-white' : 'text-neutral-900')}>
                      {course.name}
                    </p>
                    <p className={cn('text-xs font-mono', isSelected ? 'text-neutral-300' : 'text-neutral-400')}>
                      {course.code || `Sem ${course.semester}`}
                    </p>
                  </div>
                  {isSelected && <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 ml-1" />}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Category filters & Search Bar */}
      {courses.length > 0 && (
        <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between pt-2">
          {/* Categories */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-hide">
            {CATEGORIES.map(cat => {
              const Icon = cat.icon;
              const active = selectedCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  onClick={() => setSelectedCategory(cat.id)}
                  className={cn(
                    'flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all shrink-0',
                    active
                      ? 'bg-primary text-white shadow-sm'
                      : 'bg-white text-neutral-600 border border-neutral-200/70 hover:bg-neutral-100 hover:text-neutral-900'
                  )}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{cat.label}</span>
                </button>
              );
            })}
          </div>

          {/* Search */}
          <div className="relative w-full sm:w-64 shrink-0">
            <Search className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Search in materials…"
              className="w-full pl-9 pr-4 py-2 rounded-xl border border-neutral-200/80 bg-white text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-600 p-1"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Resource Cards Grid */}
      {courses.length > 0 && (
        <>
          {filteredResources.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 bg-white rounded-3xl border border-dashed border-neutral-200 text-center p-6">
              <div className="w-14 h-14 rounded-3xl bg-neutral-100 text-neutral-400 flex items-center justify-center mb-3">
                <Folder className="w-7 h-7" />
              </div>
              <p className="font-bold text-neutral-700 text-base">No resources found</p>
              <p className="text-xs text-neutral-400 mt-1 max-w-sm">
                {searchQuery || selectedCategory !== 'all'
                  ? 'Try clearing the search or category filter.'
                  : isTeacherOrAdmin
                  ? 'You have not uploaded any study material for this subject yet. Click "+ Upload Resource" above.'
                  : 'Your teacher has not uploaded any study materials for this subject yet.'}
              </p>
              {isTeacherOrAdmin && (
                <button
                  onClick={() => setShowUploadModal(true)}
                  className="mt-4 flex items-center gap-2 px-4 py-2 rounded-xl bg-primary/10 text-primary font-bold text-xs hover:bg-primary/20 transition"
                >
                  <Plus className="w-3.5 h-3.5" /> Post First Material
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {filteredResources.map(item => {
                const theme = getResourceTheme(item.type);
                const IconComp = theme.icon;

                return (
                  <div
                    key={item.id}
                    className="bg-white rounded-3xl border border-neutral-100/90 shadow-sm hover:shadow-md hover:border-neutral-200 transition-all duration-200 flex flex-col justify-between overflow-hidden group"
                  >
                    {/* Card Content */}
                    <div className="p-5 pb-3">
                      <div className="flex items-start justify-between gap-3 mb-3">
                        <div className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${theme.bg} ${theme.text}`}>
                          <IconComp className="w-5 h-5" />
                        </div>
                        <span className={`px-2.5 py-1 rounded-xl text-xs font-bold uppercase tracking-wider ${theme.badge}`}>
                          {item.category?.replace('_', ' ') || item.type}
                        </span>
                      </div>

                      <h3 className="font-bold text-neutral-900 text-base leading-snug group-hover:text-primary transition-colors line-clamp-2 mb-1">
                        {item.title}
                      </h3>

                      {item.description && (
                        <p className="text-xs text-neutral-500 line-clamp-2 mb-3 leading-relaxed">
                          {item.description}
                        </p>
                      )}

                      <div className="flex items-center gap-2 text-xs text-neutral-400 mt-2 font-semibold">
                        {item.fileSize ? <span>{fmtSize(item.fileSize)}</span> : null}
                        {item.fileSize ? <span>•</span> : null}
                        <span>{format(new Date(item.createdAt), 'dd MMM yyyy')}</span>
                      </div>
                    </div>

                    {/* Footer with Uploader & Actions */}
                    <div className="px-5 py-3.5 border-t border-neutral-50 bg-neutral-50/40 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs text-neutral-400 leading-none">Uploaded by</p>
                        <p className="text-xs font-bold text-neutral-700 truncate">{item.uploaderName}</p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {/* Preview */}
                        <button
                          onClick={() => setPreviewItem(item)}
                          className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-neutral-100 hover:bg-neutral-200 text-neutral-700 text-xs font-bold transition active:scale-95"
                          title="Preview document"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Preview</span>
                        </button>

                        {/* Download */}
                        {item.fileUrl && (
                          <a
                            href={item.fileUrl}
                            download={item.fileName || item.title}
                            target="_blank"
                            rel="noreferrer"
                            className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-primary/10 hover:bg-primary/20 text-primary text-xs font-bold transition active:scale-95"
                            title="Download file"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>Get</span>
                          </a>
                        )}

                        {/* Link */}
                        {item.linkUrl && (
                          <a
                            href={item.linkUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-700 text-xs font-bold transition active:scale-95"
                            title="Open external link"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            <span>Link</span>
                          </a>
                        )}

                        {/* Delete (Teacher / Admin) */}
                        {isTeacherOrAdmin && (item.uploadedBy === profile?.uid || profile?.role === 'admin') && (
                          <button
                            onClick={() => handleDelete(item)}
                            disabled={deletingId === item.id}
                            className="w-8 h-8 rounded-xl flex items-center justify-center text-neutral-400 hover:text-red-600 hover:bg-red-50 transition"
                            title="Delete resource"
                          >
                            {deletingId === item.id ? (
                              <div className="w-3.5 h-3.5 border-2 border-red-300 border-t-red-600 rounded-full animate-spin" />
                            ) : (
                              <Trash2 className="w-3.5 h-3.5" />
                            )}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* Modals */}
      {previewItem && <PreviewModal item={previewItem} onClose={() => setPreviewItem(null)} />}
      {showUploadModal && profile && activeCourse && (
        <UploadResourceModal
          courseId={activeCourse.id}
          courseName={activeCourse.name}
          profile={profile}
          onClose={() => setShowUploadModal(false)}
        />
      )}
    </div>
  );
}
