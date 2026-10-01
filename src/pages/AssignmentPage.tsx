import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { UserProfile, Course, Assignment, AssignmentSubmission } from '../types';
import { db } from '../lib/firebase';
import {
  collection, query, where, onSnapshot, doc, setDoc,
  deleteDoc, Timestamp, orderBy, getDocs,
} from 'firebase/firestore';
import { API } from '../lib/apiRoutes';
import { enforceRateLimit, RATE_LIMITS } from '../lib/rateLimiter';
import {
  notifyStudentsNewAssignment,
  notifyStudentAssignmentGraded,
} from '../lib/assignmentNotifications';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import {
  ChevronLeft, Plus, FileText, Trash2, Calendar, Clock,
  Upload, Check, Loader2, ClipboardList, BookOpen, AlertCircle,
  BarChart3, Users, Image as ImageIcon, Download, ExternalLink,
  Eye, MessageSquare, Award, CheckCircle2, X, RefreshCw, Send,
  ZoomIn, ZoomOut, RotateCw, CheckSquare, ChevronRight, Filter
} from 'lucide-react';

interface AssignmentPageProps { profile: UserProfile | null; }
type TeacherTabId = 'post' | 'review' | 'marks';
type StudentFilter = 'all' | 'pending' | 'submitted' | 'graded';

/* ═══════════════════════════════════════════════════════════════ */
/* 1. UNIVERSAL MEDIA PREVIEW MODAL (PHOTO & PDF)                  */
/* ═══════════════════════════════════════════════════════════════ */
interface MediaPreviewModalProps {
  url: string;
  name: string;
  type: 'photo' | 'pdf' | string;
  onClose: () => void;
}

function MediaPreviewModal({ url, name, type, onClose }: MediaPreviewModalProps) {
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const isImage = type === 'photo' || url.match(/\.(jpeg|jpg|png|webp|gif)$/i) || !url.endsWith('.pdf');

  return (
    <div className="fixed inset-0 z-[250] flex items-center justify-center p-3 sm:p-6 bg-black/85 backdrop-blur-md animate-in fade-in duration-200">
      <div className="relative w-full max-w-4xl max-h-[90vh] bg-neutral-900 rounded-3xl border border-neutral-800 shadow-2xl flex flex-col overflow-hidden">
        {/* Top Header */}
        <div className="p-4 px-6 border-b border-neutral-800 flex items-center justify-between gap-3 text-white">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-white/10 flex items-center justify-center shrink-0">
              {isImage ? <ImageIcon className="w-5 h-5 text-amber-400" /> : <FileText className="w-5 h-5 text-red-400" />}
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold truncate">{name || (isImage ? 'Assignment Photo' : 'Assignment PDF')}</p>
              <p className="text-[10px] text-neutral-400 uppercase font-mono">{isImage ? 'High Resolution Image' : 'PDF Document'}</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {isImage && (
              <>
                <button
                  onClick={() => setZoom(z => Math.max(0.5, z - 0.25))}
                  className="p-2 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-neutral-300 hover:text-white transition-all"
                  title="Zoom Out"
                >
                  <ZoomOut className="w-4 h-4" />
                </button>
                <button
                  onClick={() => setZoom(1)}
                  className="px-2.5 py-1 text-xs font-mono rounded-xl bg-neutral-800 hover:bg-neutral-700 text-neutral-300 transition-all"
                  title="Reset Zoom"
                >
                  {Math.round(zoom * 100)}%
                </button>
                <button
                  onClick={() => setZoom(z => Math.min(3, z + 0.25))}
                  className="p-2 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-neutral-300 hover:text-white transition-all"
                  title="Zoom In"
                >
                  <ZoomIn className="w-4 h-4" />
                </button>
                <button
                  onClick={() => setRotation(r => (r + 90) % 360)}
                  className="p-2 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-neutral-300 hover:text-white transition-all"
                  title="Rotate"
                >
                  <RotateCw className="w-4 h-4" />
                </button>
              </>
            )}

            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              download={name}
              className="p-2 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-neutral-300 hover:text-white transition-all flex items-center gap-1.5 text-xs font-bold px-3"
            >
              <Download className="w-4 h-4" />
              <span className="hidden sm:inline">Download</span>
            </a>

            <button
              onClick={onClose}
              className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-neutral-300 hover:text-white transition-all ml-1"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Media Content Body */}
        <div className="flex-1 overflow-auto p-4 flex items-center justify-center bg-neutral-950/60 min-h-[350px]">
          {isImage ? (
            <div className="overflow-auto max-w-full max-h-full flex items-center justify-center p-2">
              <img
                src={url}
                alt={name || 'Preview'}
                style={{
                  transform: `scale(${zoom}) rotate(${rotation}deg)`,
                  transition: 'transform 0.2s ease-out',
                }}
                className="max-h-[70vh] w-auto object-contain rounded-xl shadow-2xl origin-center"
              />
            </div>
          ) : (
            <div className="w-full h-[70vh] flex flex-col items-center justify-center gap-4 bg-neutral-900 rounded-2xl p-4">
              <iframe
                src={`${url}#toolbar=0`}
                className="w-full h-full rounded-xl border border-neutral-800"
                title="PDF Document"
              />
              <div className="flex items-center gap-3">
                <a
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-4 py-2 rounded-xl bg-primary text-white text-xs font-bold hover:bg-primary/90 flex items-center gap-2"
                >
                  <ExternalLink className="w-4 h-4" /> Open Full PDF in New Tab
                </a>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════ */
/* 2. STUDENT SUBMISSION MODAL                                     */
/* ═══════════════════════════════════════════════════════════════ */
interface StudentSubmitModalProps {
  assignment: Assignment;
  student: UserProfile;
  courseName: string;
  existingSubmission?: AssignmentSubmission | null;
  onClose: () => void;
  onSubmitted: () => void;
}

function StudentSubmitModal({
  assignment,
  student,
  courseName,
  existingSubmission,
  onClose,
  onSubmitted,
}: StudentSubmitModalProps) {
  const [answerText, setAnswerText] = useState(existingSubmission?.answerText || '');
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string>(existingSubmission?.fileUrl || '');
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setFile(f);
    if (f.type.startsWith('image/')) {
      setPreviewUrl(URL.createObjectURL(f));
    } else {
      setPreviewUrl('');
    }
  };

  const uploadFile = async (f: File) => {
    const cloudName = import.meta.env.VITE_CLOUDINARY_CLOUD_NAME;
    const uploadPreset = import.meta.env.VITE_CLOUDINARY_UPLOAD_PRESET;
    if (!cloudName || cloudName === 'your_cloud_name_here')
      throw new Error('Cloudinary not configured.');
    if (!uploadPreset) throw new Error('Cloudinary upload preset not configured.');
    enforceRateLimit(RATE_LIMITS.cloudinary);
    const folder = 'ikgptu attendance system/assignments/submissions';
    const fd = new FormData();
    fd.append('file', f);
    fd.append('upload_preset', uploadPreset);
    fd.append('folder', folder);
    const resourceType = f.type.startsWith('image/') ? 'image' : 'raw';
    const res = await fetch(
      `https://api.cloudinary.com/v1_1/${cloudName}/${resourceType}/upload`,
      { method: 'POST', body: fd }
    );
    if (!res.ok) throw new Error('File upload failed.');
    const data = await res.json();
    return { url: data.secure_url as string, name: f.name };
  };

  const handleSubmit = async () => {
    if (!answerText.trim() && !file && !previewUrl) {
      setError('Please provide a written answer or attach a file.');
      return;
    }
    setUploading(true);
    setError('');

    try {
      let finalFileUrl = existingSubmission?.fileUrl || '';
      let finalFileName = existingSubmission?.fileName || '';
      let finalFileType: 'pdf' | 'photo' | 'text' = existingSubmission?.fileType || (finalFileUrl ? 'photo' : 'text');

      if (file) {
        const uploaded = await uploadFile(file);
        finalFileUrl = uploaded.url;
        finalFileName = uploaded.name;
        finalFileType = file.type.startsWith('image/') ? 'photo' : 'pdf';
      }

      const submissionId = existingSubmission?.id || `${assignment.id}_${student.uid}`;
      const payload: AssignmentSubmission = {
        id: submissionId,
        assignmentId: assignment.id,
        courseId: assignment.courseId,
        studentId: student.uid,
        studentName: student.name || 'Student',
        studentRollNo: student.studentId || '',
        answerText: answerText.trim(),
        fileUrl: finalFileUrl,
        fileName: finalFileName,
        fileType: finalFileType,
        status: 'submitted',
        submittedAt: new Date().toISOString(),
      };

      await setDoc(doc(db, 'assignmentSubmissions', submissionId), payload, { merge: true });
      onSubmitted();
      onClose();
    } catch (e: any) {
      setError(e.message || 'Submission failed. Please try again.');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="relative w-full max-w-xl bg-white rounded-3xl shadow-2xl border border-neutral-100 flex flex-col max-h-[92vh] overflow-hidden">
        {/* Modal Header */}
        <div className="p-5 px-6 border-b border-neutral-100 flex items-center justify-between bg-neutral-50/50">
          <div className="min-w-0">
            <span className="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md bg-primary/10 text-primary">
              {courseName}
            </span>
            <h3 className="text-base font-black text-neutral-900 truncate mt-1">
              Submit: {assignment.title}
            </h3>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full flex items-center justify-center text-neutral-400 hover:bg-neutral-200 transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Modal Form */}
        <div className="p-6 overflow-y-auto space-y-5 flex-1">
          {assignment.dueDate && (
            <div className="flex items-center gap-2 p-3 bg-blue-50/60 border border-blue-100 rounded-xl text-xs text-blue-700">
              <Clock className="w-4 h-4 shrink-0 text-blue-500" />
              <span>
                Submission Deadline: <strong>{new Date(assignment.dueDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</strong>
              </span>
            </div>
          )}

          {/* Written Answer / Text Response */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-neutral-700 uppercase tracking-wide">
                Written Answer / Explanation
              </label>
              <span className="text-[11px] text-neutral-400">Optional if file attached</span>
            </div>
            <textarea
              rows={4}
              value={answerText}
              onChange={e => setAnswerText(e.target.value)}
              placeholder="Type your answer, notes, or explanation here..."
              className="w-full text-sm rounded-xl border border-neutral-200 px-3.5 py-2.5 focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 placeholder:text-neutral-300 resize-none"
            />
          </div>

          {/* File Attachment: Photo or PDF */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-neutral-700 uppercase tracking-wide">
                Attach File (Photo or PDF)
              </label>
              <span className="text-[11px] text-neutral-400">Handwritten photos or PDF files</span>
            </div>

            <label className={cn(
              'flex flex-col items-center justify-center p-5 border-2 border-dashed rounded-2xl cursor-pointer transition-all text-center',
              file || previewUrl ? 'border-primary/40 bg-primary/5' : 'border-neutral-200 hover:border-primary/40 hover:bg-neutral-50'
            )}>
              <input
                type="file"
                accept="image/*,.pdf"
                onChange={handleFileChange}
                className="hidden"
              />
              {file ? (
                <div className="flex items-center gap-3">
                  {file.type.startsWith('image/') ? (
                    <ImageIcon className="w-6 h-6 text-amber-500" />
                  ) : (
                    <FileText className="w-6 h-6 text-red-500" />
                  )}
                  <div className="text-left">
                    <p className="text-sm font-bold text-neutral-800 truncate max-w-[240px]">{file.name}</p>
                    <p className="text-[10px] text-neutral-400 font-mono">
                      {(file.size / (1024 * 1024)).toFixed(2)} MB · Click to change
                    </p>
                  </div>
                  <Check className="w-4 h-4 text-emerald-500 ml-2" />
                </div>
              ) : previewUrl ? (
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg overflow-hidden border border-neutral-200 shrink-0">
                    <img src={previewUrl} alt="Existing" className="w-full h-full object-cover" />
                  </div>
                  <div className="text-left">
                    <p className="text-xs font-bold text-neutral-800">Existing Attachment</p>
                    <p className="text-[10px] text-neutral-400">Click to replace file</p>
                  </div>
                </div>
              ) : (
                <div className="space-y-1">
                  <div className="w-10 h-10 rounded-xl bg-neutral-100 flex items-center justify-center mx-auto text-neutral-400">
                    <Upload className="w-5 h-5" />
                  </div>
                  <p className="text-xs font-bold text-neutral-700">Click to upload photo or PDF</p>
                  <p className="text-[10px] text-neutral-400">Supports JPG, PNG, WEBP, and PDF up to 10MB</p>
                </div>
              )}
            </label>

            {previewUrl && file?.type.startsWith('image/') && (
              <div className="relative inline-block mt-2">
                <img
                  src={previewUrl}
                  alt="Thumbnail"
                  className="w-24 h-24 object-cover rounded-xl border border-neutral-200 shadow-sm"
                />
                <button
                  type="button"
                  onClick={() => { setFile(null); setPreviewUrl(''); }}
                  className="absolute -top-2 -right-2 w-5 h-5 rounded-full bg-red-500 text-white flex items-center justify-center text-xs shadow-md"
                >
                  ×
                </button>
              </div>
            )}
          </div>

          {error && (
            <div className="flex items-center gap-2 p-3 bg-red-50 border border-red-100 rounded-xl text-red-700 text-xs">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
        </div>

        {/* Modal Actions */}
        <div className="p-4 px-6 border-t border-neutral-100 flex items-center justify-end gap-3 bg-neutral-50/50">
          <Button variant="outline" onClick={onClose} disabled={uploading} className="rounded-xl">
            Cancel
          </Button>
          <Button
            onClick={handleSubmit}
            disabled={uploading}
            className="rounded-xl font-bold bg-primary hover:bg-primary/90 text-white flex items-center gap-2 px-5"
          >
            {uploading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" /> Uploading & Submitting…
              </>
            ) : (
              <>
                <Send className="w-4 h-4" /> {existingSubmission ? 'Update Submission' : 'Submit Assignment'}
              </>
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════ */
/* 3. STUDENT VIEW MY SUBMISSION MODAL                             */
/* ═══════════════════════════════════════════════════════════════ */
interface ViewMySubmissionModalProps {
  assignment: Assignment;
  submission: AssignmentSubmission;
  onClose: () => void;
  onPreviewMedia: (url: string, name: string, type: 'photo' | 'pdf') => void;
  onResubmitClick?: () => void;
}

function ViewMySubmissionModal({
  assignment,
  submission,
  onClose,
  onPreviewMedia,
  onResubmitClick,
}: ViewMySubmissionModalProps) {
  const isGraded = submission.status === 'graded';
  const hasFile = !!submission.fileUrl;
  const isImageFile = submission.fileType === 'photo' || submission.fileUrl?.match(/\.(jpeg|jpg|png|webp|gif)$/i);

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="relative w-full max-w-lg bg-white rounded-3xl shadow-2xl border border-neutral-100 flex flex-col max-h-[90vh] overflow-hidden">
        <div className="p-5 px-6 border-b border-neutral-100 flex items-center justify-between bg-neutral-50/50">
          <div className="min-w-0">
            <span className="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md bg-neutral-200 text-neutral-700">
              My Submitted Work
            </span>
            <h3 className="text-base font-black text-neutral-900 truncate mt-1">
              {assignment.title}
            </h3>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full flex items-center justify-center text-neutral-400 hover:bg-neutral-200 transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5 flex-1">
          {/* Teacher Grade & Marks Banner */}
          {isGraded ? (
            <div className="p-4 bg-gradient-to-r from-emerald-500/10 via-teal-500/10 to-emerald-500/5 rounded-2xl border border-emerald-200/80 space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center font-bold">
                    <Award className="w-5 h-5" />
                  </div>
                  <div>
                    <p className="text-xs font-black text-emerald-900 uppercase tracking-wider font-mono">Teacher Evaluation</p>
                    <p className="text-[11px] text-emerald-700">Graded by Course Instructor</p>
                  </div>
                </div>
                <div className="text-right">
                  <span className="text-2xl font-black text-emerald-800">
                    {submission.marks}
                  </span>
                  <span className="text-xs font-bold text-emerald-600"> / {submission.maxMarks ?? 10}</span>
                </div>
              </div>

              {submission.feedback && (
                <div className="pt-2 border-t border-emerald-200/60">
                  <p className="text-[11px] font-bold text-emerald-800 flex items-center gap-1.5">
                    <MessageSquare className="w-3.5 h-3.5" /> Teacher Feedback:
                  </p>
                  <p className="text-xs text-neutral-700 mt-1 italic bg-white/70 p-2.5 rounded-xl border border-emerald-100 leading-relaxed">
                    "{submission.feedback}"
                  </p>
                </div>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-3 p-3 bg-blue-50/80 border border-blue-100 rounded-xl text-blue-800 text-xs">
              <CheckCircle2 className="w-5 h-5 text-blue-500 shrink-0" />
              <div>
                <p className="font-bold">Submitted Successfully</p>
                <p className="text-[11px] text-blue-600">Awaiting evaluation and marks from your teacher.</p>
              </div>
            </div>
          )}

          {/* Submitted Time */}
          <div className="flex items-center justify-between text-xs text-neutral-400 font-mono py-1 border-b border-neutral-100">
            <span>Submitted On</span>
            <span className="font-bold text-neutral-700">
              {submission.submittedAt
                ? new Date(submission.submittedAt).toLocaleDateString('en-IN', {
                    day: 'numeric',
                    month: 'short',
                    year: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })
                : 'Recorded'}
            </span>
          </div>

          {/* Written Answer */}
          {submission.answerText ? (
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-neutral-600 uppercase tracking-wide">
                Your Written Answer
              </label>
              <div className="p-3.5 bg-neutral-50 rounded-xl border border-neutral-200 text-xs sm:text-sm text-neutral-800 whitespace-pre-wrap leading-relaxed">
                {submission.answerText}
              </div>
            </div>
          ) : (
            <p className="text-xs text-neutral-400 italic">No written text provided (file only submission).</p>
          )}

          {/* File Attachment */}
          {hasFile && (
            <div className="space-y-2">
              <label className="text-xs font-bold text-neutral-600 uppercase tracking-wide">
                Your Submitted File
              </label>
              <div className="p-3.5 bg-neutral-50 border border-neutral-200 rounded-2xl flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className={cn(
                    'w-10 h-10 rounded-xl flex items-center justify-center shrink-0',
                    isImageFile ? 'bg-amber-100 text-amber-600' : 'bg-red-100 text-red-600'
                  )}>
                    {isImageFile ? <ImageIcon className="w-5 h-5" /> : <FileText className="w-5 h-5" />}
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-neutral-900 truncate">
                      {submission.fileName || (isImageFile ? 'Attached Photo' : 'Attached PDF')}
                    </p>
                    <p className="text-[10px] text-neutral-400 uppercase font-mono">
                      {isImageFile ? 'Photo Submission' : 'PDF Document'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 text-xs font-bold rounded-lg border-neutral-200"
                    onClick={() => onPreviewMedia(submission.fileUrl!, submission.fileName || 'My Submission', isImageFile ? 'photo' : 'pdf')}
                  >
                    <Eye className="w-3.5 h-3.5 mr-1" /> View
                  </Button>
                  <a
                    href={submission.fileUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    download={submission.fileName}
                    className="p-1.5 rounded-lg border border-neutral-200 hover:bg-neutral-100 text-neutral-600 transition-colors"
                    title="Download"
                  >
                    <Download className="w-4 h-4" />
                  </a>
                </div>
              </div>

              {isImageFile && submission.fileUrl && (
                <div className="pt-1">
                  <img
                    src={submission.fileUrl}
                    alt="Submission Preview"
                    onClick={() => onPreviewMedia(submission.fileUrl!, submission.fileName || 'My Submission', 'photo')}
                    className="w-full max-h-48 object-cover rounded-xl border border-neutral-200 shadow-sm cursor-pointer hover:opacity-90 transition-opacity"
                  />
                  <p className="text-[10px] text-neutral-400 text-center mt-1">Click photo to view full size</p>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="p-4 px-6 border-t border-neutral-100 flex items-center justify-between bg-neutral-50/50">
          {!isGraded && onResubmitClick ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => { onClose(); onResubmitClick(); }}
              className="rounded-xl text-xs font-bold text-neutral-600 hover:text-primary"
            >
              <RefreshCw className="w-3.5 h-3.5 mr-1.5" /> Re-submit Work
            </Button>
          ) : <div />}

          <Button onClick={onClose} size="sm" className="rounded-xl font-bold px-5">
            Close
          </Button>
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════ */
/* 4. TEACHER REVIEW ASSIGNMENTS COMPONENT                         */
/* ═══════════════════════════════════════════════════════════════ */
interface TeacherReviewViewProps {
  assignments: Assignment[];
  students: { uid: string; name: string; studentId?: string }[];
  submissions: AssignmentSubmission[];
  selectedAssignmentId: string;
  onSelectAssignmentId: (id: string) => void;
  courseName: string;
  teacherName?: string;
  onPreviewMedia: (url: string, name: string, type: 'photo' | 'pdf' | string) => void;
}

function TeacherReviewView({
  assignments,
  students,
  submissions,
  selectedAssignmentId,
  onSelectAssignmentId,
  courseName,
  teacherName,
  onPreviewMedia,
}: TeacherReviewViewProps) {
  const activeAssignment = assignments.find(a => a.id === selectedAssignmentId) || assignments[0];
  const [filter, setFilter] = useState<'all' | 'submitted' | 'graded' | 'pending'>('all');

  // Input state for inline grading: `${studentId}` -> { marks, feedback }
  const [inputMarks, setInputMarks] = useState<Record<string, string>>({});
  const [inputFeedback, setInputFeedback] = useState<Record<string, string>>({});
  const [savingFor, setSavingFor] = useState<string>('');
  const [savedSuccessFor, setSavedSuccessFor] = useState<string>('');

  // Map submissions for the active assignment
  const subMap = useMemo(() => {
    const map = new Map<string, AssignmentSubmission>();
    if (!activeAssignment) return map;
    submissions
      .filter(s => s.assignmentId === activeAssignment.id)
      .forEach(s => map.set(s.studentId, s));
    return map;
  }, [submissions, activeAssignment]);

  // Sync inputs with existing submissions
  useEffect(() => {
    if (!activeAssignment) return;
    const newMarks: Record<string, string> = {};
    const newFeedback: Record<string, string> = {};
    students.forEach(student => {
      const sub = subMap.get(student.uid);
      if (sub) {
        if (sub.marks !== undefined && sub.marks !== null) {
          newMarks[student.uid] = String(sub.marks);
        }
        if (sub.feedback) {
          newFeedback[student.uid] = sub.feedback;
        }
      }
    });
    setInputMarks(newMarks);
    setInputFeedback(newFeedback);
  }, [activeAssignment, students, subMap]);

  if (assignments.length === 0) {
    return (
      <div className="bg-white rounded-3xl border border-neutral-100 p-12 text-center space-y-3">
        <div className="w-14 h-14 rounded-2xl bg-neutral-100 flex items-center justify-center mx-auto text-neutral-300">
          <ClipboardList className="w-7 h-7" />
        </div>
        <p className="text-base font-bold text-neutral-700">No assignments posted yet</p>
        <p className="text-xs text-neutral-400">Post an assignment first to review student submissions and award marks.</p>
      </div>
    );
  }

  const handleSaveStudentMark = async (student: { uid: string; name: string; studentId?: string }) => {
    if (!activeAssignment) return;
    const markStr = inputMarks[student.uid];
    const markNum = parseFloat(markStr);
    if (isNaN(markNum) || markNum < 0 || markNum > 10) {
      alert('Please enter a valid mark between 0 and 10.');
      return;
    }

    setSavingFor(student.uid);
    try {
      const clampedMark = Math.min(10, Math.max(0, markNum));
      const fb = inputFeedback[student.uid] || '';
      const existingSub = subMap.get(student.uid);
      const submissionId = existingSub?.id || `${activeAssignment.id}_${student.uid}`;

      const payload: Partial<AssignmentSubmission> = {
        id: submissionId,
        assignmentId: activeAssignment.id,
        courseId: activeAssignment.courseId,
        studentId: student.uid,
        studentName: student.name,
        studentRollNo: student.studentId || '',
        status: 'graded',
        marks: clampedMark,
        maxMarks: 10,
        feedback: fb.trim(),
        gradedAt: new Date().toISOString(),
        gradedBy: teacherName || 'Teacher',
        submittedAt: existingSub?.submittedAt || new Date().toISOString(),
      };

      await setDoc(doc(db, 'assignmentSubmissions', submissionId), payload, { merge: true });

      // Notify student in real-time
      await notifyStudentAssignmentGraded({
        studentId: student.uid,
        assignmentId: activeAssignment.id,
        courseId: activeAssignment.courseId,
        courseName,
        title: activeAssignment.title,
        marks: clampedMark,
        maxMarks: 10,
        feedback: fb.trim(),
        teacherName,
      });

      setSavedSuccessFor(student.uid);
      setTimeout(() => setSavedSuccessFor(''), 2500);
    } catch (e: any) {
      console.error('Error saving grade:', e);
      alert('Failed to save grade: ' + (e.message || 'Unknown error'));
    } finally {
      setSavingFor('');
    }
  };

  const totalStudents = students.length;
  const submittedCount = students.filter(s => subMap.has(s.uid)).length;
  const gradedCount = students.filter(s => subMap.get(s.uid)?.status === 'graded').length;
  const pendingCount = submittedCount - gradedCount;

  const filteredStudents = students.filter(s => {
    const sub = subMap.get(s.uid);
    if (filter === 'submitted') return !!sub;
    if (filter === 'graded') return sub?.status === 'graded';
    if (filter === 'pending') return sub && sub.status !== 'graded';
    return true;
  });

  return (
    <div className="space-y-6">
      {/* ── 1. ASSIGNMENT SELECTOR PILLS ──────────────────────────── */}
      <div className="bg-white rounded-3xl p-5 border border-neutral-100 shadow-sm space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-black uppercase tracking-wider text-neutral-400 font-mono flex items-center gap-1.5">
            <ClipboardList className="w-3.5 h-3.5 text-primary" /> Select Assignment to Review
          </span>
          <span className="text-xs font-bold text-neutral-500">
            {assignments.length} assignments
          </span>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-hide">
          {assignments.map(a => {
            const count = submissions.filter(s => s.assignmentId === a.id).length;
            const isSelected = activeAssignment && activeAssignment.id === a.id;
            return (
              <button
                key={a.id}
                onClick={() => onSelectAssignmentId(a.id)}
                className={cn(
                  'px-4 py-2.5 rounded-2xl text-xs font-bold transition-all shrink-0 flex items-center gap-2 text-left border',
                  isSelected
                    ? 'bg-neutral-900 text-white border-neutral-900 shadow-md shadow-neutral-900/10'
                    : 'bg-neutral-50 hover:bg-neutral-100 text-neutral-700 border-neutral-200/80'
                )}
              >
                <span className="truncate max-w-[160px]">{a.title}</span>
                <span className={cn(
                  'px-1.5 py-0.5 rounded-full text-[10px] font-black font-mono',
                  isSelected ? 'bg-white/20 text-white' : 'bg-primary/10 text-primary'
                )}>
                  {count} sub
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* ── 2. ACTIVE ASSIGNMENT BRIEF CARD ──────────────────────── */}
      {activeAssignment && (
        <div className="bg-white rounded-3xl p-6 border border-neutral-200/80 shadow-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <span className={cn(
                  'text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full font-mono',
                  activeAssignment.type === 'photo' ? 'bg-amber-100 text-amber-700' : activeAssignment.type === 'pdf' ? 'bg-red-100 text-red-700' : 'bg-blue-100 text-blue-700'
                )}>
                  {activeAssignment.type === 'photo' ? 'Photo' : activeAssignment.type === 'pdf' ? 'PDF' : 'Text'}
                </span>
                <h3 className="text-lg font-black text-neutral-900">{activeAssignment.title}</h3>
              </div>
              <p className="text-xs text-neutral-400 mt-1 font-mono">
                {activeAssignment.dueDate ? `Due Deadline: ${new Date(activeAssignment.dueDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}` : 'No deadline'}
              </p>
            </div>

            {/* View teacher's own attachment if present */}
            {activeAssignment.fileUrl && (
              <Button
                size="sm"
                variant="outline"
                className="rounded-xl text-xs font-bold border-neutral-300 hover:bg-neutral-50 shrink-0"
                onClick={() => onPreviewMedia(activeAssignment.fileUrl!, activeAssignment.fileName || activeAssignment.title, activeAssignment.type)}
              >
                <Eye className="w-3.5 h-3.5 mr-1" /> View Attached {activeAssignment.type === 'photo' ? 'Photo' : 'PDF'}
              </Button>
            )}
          </div>

          {activeAssignment.description && (
            <div className="p-3.5 bg-neutral-50 rounded-2xl text-xs text-neutral-700 border border-neutral-100 whitespace-pre-wrap leading-relaxed">
              {activeAssignment.description}
            </div>
          )}

          {/* Metrics row */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
            <div className="p-3 bg-neutral-50 rounded-2xl text-center border border-neutral-100">
              <p className="text-lg font-black text-neutral-900">{totalStudents}</p>
              <p className="text-[10px] uppercase font-bold text-neutral-400 font-mono">Enrolled</p>
            </div>
            <div className="p-3 bg-blue-50/60 rounded-2xl text-center border border-blue-100">
              <p className="text-lg font-black text-blue-700">{submittedCount}</p>
              <p className="text-[10px] uppercase font-bold text-blue-500 font-mono">Submitted</p>
            </div>
            <div className="p-3 bg-amber-50/60 rounded-2xl text-center border border-amber-100">
              <p className="text-lg font-black text-amber-700">{pendingCount}</p>
              <p className="text-[10px] uppercase font-bold text-amber-500 font-mono">Needs Grading</p>
            </div>
            <div className="p-3 bg-emerald-50/60 rounded-2xl text-center border border-emerald-100">
              <p className="text-lg font-black text-emerald-700">{gradedCount}</p>
              <p className="text-[10px] uppercase font-bold text-emerald-600 font-mono">Graded</p>
            </div>
          </div>
        </div>
      )}

      {/* ── 3. FILTER PILLS ───────────────────────────────────────── */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {([
          { id: 'all' as const, label: `All Students (${totalStudents})` },
          { id: 'submitted' as const, label: `Submitted (${submittedCount})` },
          { id: 'pending' as const, label: `Needs Grading (${pendingCount})` },
          { id: 'graded' as const, label: `Graded (${gradedCount})` },
        ]).map(f => (
          <button
            key={f.id}
            onClick={() => setFilter(f.id)}
            className={cn(
              'px-4 py-2 rounded-xl text-xs font-bold transition-all shrink-0',
              filter === f.id
                ? 'bg-neutral-900 text-white shadow-sm'
                : 'bg-white text-neutral-600 border border-neutral-200/80 hover:bg-neutral-50'
            )}
          >
            {f.label}
          </button>
        ))}
      </div>

      {/* ── 4. STUDENT SUBMISSION REVIEW CARDS ─────────────────────── */}
      <div className="space-y-4">
        {filteredStudents.length === 0 ? (
          <div className="bg-white rounded-3xl border border-neutral-100 p-12 text-center text-neutral-400">
            <Users className="w-10 h-10 mx-auto text-neutral-300 mb-2" />
            <p className="text-sm font-bold text-neutral-700">No students found matching filter</p>
          </div>
        ) : (
          filteredStudents.map((student, idx) => {
            const sub = subMap.get(student.uid);
            const isSubmitted = !!sub;
            const isGraded = sub?.status === 'graded';
            const isSaving = savingFor === student.uid;
            const isSavedSuccess = savedSuccessFor === student.uid;
            const isImage = sub?.fileType === 'photo' || sub?.fileUrl?.match(/\.(jpeg|jpg|png|webp|gif)$/i);

            return (
              <div
                key={student.uid}
                className={cn(
                  'bg-white rounded-3xl border p-5 sm:p-6 transition-all space-y-4 shadow-xs',
                  isGraded
                    ? 'border-emerald-200/90'
                    : isSubmitted
                    ? 'border-blue-300 bg-blue-50/15'
                    : 'border-neutral-200/70 opacity-90'
                )}
              >
                {/* Student Info Header */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-2xl bg-primary/10 text-primary font-black flex items-center justify-center shrink-0">
                      {student.name.charAt(0).toUpperCase()}
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <h4 className="font-bold text-neutral-900 text-base">{student.name}</h4>
                        <span className="text-[11px] font-mono text-neutral-400 bg-neutral-100 px-2 py-0.5 rounded-md">
                          Roll: {student.studentId || 'N/A'}
                        </span>
                      </div>
                      <p className="text-[11px] text-neutral-400 font-mono mt-0.5">
                        {sub?.submittedAt
                          ? `Submitted: ${new Date(sub.submittedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`
                          : 'Not submitted yet'}
                      </p>
                    </div>
                  </div>

                  {/* Submission Status Badge */}
                  <div className="shrink-0">
                    {isGraded ? (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                        <Award className="w-4 h-4 text-emerald-600" /> Graded: {sub?.marks} / 10
                      </span>
                    ) : isSubmitted ? (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-bold bg-blue-50 text-blue-700 border border-blue-200">
                        <Clock className="w-4 h-4 text-blue-600" /> Submitted (Needs Grade)
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-bold bg-neutral-100 text-neutral-500">
                        Not Submitted
                      </span>
                    )}
                  </div>
                </div>

                {/* Student's Work (Text & File) */}
                {isSubmitted ? (
                  <div className="p-4 bg-neutral-50 rounded-2xl border border-neutral-100 space-y-3">
                    {/* Student text answer */}
                    {sub.answerText && (
                      <div className="space-y-1">
                        <span className="text-[11px] font-bold text-neutral-500 uppercase tracking-wider flex items-center gap-1.5">
                          <MessageSquare className="w-3.5 h-3.5 text-primary" /> Student Written Response:
                        </span>
                        <div className="p-3 bg-white rounded-xl border border-neutral-200 text-xs sm:text-sm text-neutral-800 whitespace-pre-wrap leading-relaxed">
                          {sub.answerText}
                        </div>
                      </div>
                    )}

                    {/* Student attached file (photo or PDF) */}
                    {sub.fileUrl && (
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 bg-white rounded-xl border border-neutral-200">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className={cn(
                            'w-9 h-9 rounded-xl flex items-center justify-center shrink-0',
                            isImage ? 'bg-amber-100 text-amber-700' : 'bg-red-100 text-red-700'
                          )}>
                            {isImage ? <ImageIcon className="w-5 h-5" /> : <FileText className="w-5 h-5" />}
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-neutral-900 truncate">
                              {sub.fileName || (isImage ? 'Student Photo' : 'Student PDF Document')}
                            </p>
                            <p className="text-[10px] text-neutral-400 uppercase font-mono">
                              {isImage ? 'Attached Photo' : 'Attached PDF'}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            className="rounded-xl text-xs font-bold border-neutral-200 hover:bg-neutral-50"
                            onClick={() => onPreviewMedia(sub.fileUrl!, sub.fileName || 'Submission', isImage ? 'photo' : 'pdf')}
                          >
                            <Eye className="w-3.5 h-3.5 mr-1" /> View Full
                          </Button>
                          <a
                            href={sub.fileUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            download={sub.fileName}
                            className="p-2 rounded-xl border border-neutral-200 hover:bg-neutral-100 text-neutral-600 transition-colors"
                            title="Download"
                          >
                            <Download className="w-4 h-4" />
                          </a>
                        </div>
                      </div>
                    )}

                    {/* Quick photo preview thumbnail */}
                    {isImage && sub.fileUrl && (
                      <div className="pt-1">
                        <img
                          src={sub.fileUrl}
                          alt="Student work preview"
                          onClick={() => onPreviewMedia(sub.fileUrl!, sub.fileName || 'Submission', 'photo')}
                          className="max-h-44 object-cover rounded-xl border border-neutral-200 cursor-pointer hover:opacity-90 transition-opacity"
                        />
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-neutral-400 italic bg-neutral-50 p-3 rounded-xl border border-neutral-100">
                    Student has not submitted work online yet. You can still assign a mark below if submitted offline.
                  </p>
                )}

                {/* Inline Marks & Feedback Input Bar */}
                <div className="p-4 bg-primary/5 rounded-2xl border border-primary/20 flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div className="flex items-center gap-3 flex-1 flex-wrap">
                    {/* Marks Input */}
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="text-xs font-bold text-neutral-700">Marks:</span>
                      <Input
                        type="number"
                        min={0}
                        max={10}
                        step={0.5}
                        placeholder="0-10"
                        value={inputMarks[student.uid] ?? ''}
                        onChange={e => setInputMarks(prev => ({ ...prev, [student.uid]: e.target.value }))}
                        className="w-20 h-10 rounded-xl bg-white font-mono font-bold text-sm text-center border-neutral-300 focus:border-primary"
                      />
                      <span className="text-xs font-bold text-neutral-400">/ 10</span>
                    </div>

                    {/* Feedback Input */}
                    <div className="flex-1 min-w-[200px]">
                      <Input
                        type="text"
                        placeholder="Add comments / feedback for student..."
                        value={inputFeedback[student.uid] ?? ''}
                        onChange={e => setInputFeedback(prev => ({ ...prev, [student.uid]: e.target.value }))}
                        className="h-10 rounded-xl bg-white text-xs border-neutral-300 focus:border-primary"
                      />
                    </div>
                  </div>

                  {/* Save Mark Button */}
                  <div className="flex items-center gap-2 shrink-0">
                    <Button
                      size="sm"
                      onClick={() => handleSaveStudentMark(student)}
                      disabled={isSaving || inputMarks[student.uid] === undefined || inputMarks[student.uid] === ''}
                      className={cn(
                        'rounded-xl text-xs font-bold px-4 h-10 text-white flex items-center gap-1.5 transition-all',
                        isSavedSuccess
                          ? 'bg-emerald-600 hover:bg-emerald-700'
                          : 'bg-primary hover:bg-primary/90 shadow-sm'
                      )}
                    >
                      {isSaving ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" /> Saving…
                        </>
                      ) : isSavedSuccess ? (
                        <>
                          <Check className="w-3.5 h-3.5" /> Marked ✓
                        </>
                      ) : (
                        <>
                          <CheckSquare className="w-3.5 h-3.5" /> {isGraded ? 'Update Mark' : 'Save & Mark'}
                        </>
                      )}
                    </Button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════ */
/* 5. MAIN ASSIGNMENT PAGE ROUTE COMPONENT                         */
/* ═══════════════════════════════════════════════════════════════ */
export default function AssignmentPage({ profile }: AssignmentPageProps) {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const courseId = searchParams.get('course') || '';
  const courseName = searchParams.get('name') || 'Course';
  const urlTab = searchParams.get('tab');

  const isStudent = profile?.role === 'student';
  const isTeacherOrAdmin = profile?.role === 'teacher' || profile?.role === 'admin';

  const [activeTab, setActiveTab] = useState<TeacherTabId>(
    urlTab === 'marks' ? 'marks' : urlTab === 'review' ? 'review' : 'post'
  );

  // Sync activeTab if urlTab changes
  useEffect(() => {
    if (urlTab === 'marks') setActiveTab('marks');
    else if (urlTab === 'review') setActiveTab('review');
    else if (urlTab === 'post') setActiveTab('post');
  }, [urlTab]);

  const handleTabChange = (tabId: TeacherTabId) => {
    setActiveTab(tabId);
    navigate(`/assignment?course=${courseId}&name=${encodeURIComponent(courseName)}&tab=${tabId}`, { replace: true });
  };

  const [course, setCourse] = useState<Course | null>(null);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [submissions, setSubmissions] = useState<AssignmentSubmission[]>([]);
  const [students, setStudents] = useState<{ uid: string; name: string; studentId?: string }[]>([]);
  const [courseList, setCourseList] = useState<Course[]>([]);
  const [loadingCourses, setLoadingCourses] = useState(false);

  // Selected assignment for the review tab
  const [selectedReviewAssignmentId, setSelectedReviewAssignmentId] = useState<string>('');

  // Student specific filters & state
  const [studentFilter, setStudentFilter] = useState<StudentFilter>('all');
  const [submitModalAssignment, setSubmitModalAssignment] = useState<Assignment | null>(null);
  const [viewSubmissionModalData, setViewSubmissionModalData] = useState<{ assignment: Assignment; submission: AssignmentSubmission } | null>(null);

  // Universal Media Preview Modal
  const [previewMedia, setPreviewMedia] = useState<{ url: string; name: string; type: 'photo' | 'pdf' } | null>(null);

  // Teacher Form State
  const [showForm, setShowForm] = useState(true);
  const [form, setForm] = useState({
    title: '',
    description: '',
    type: 'text' as 'text' | 'pdf' | 'photo',
    dueDate: '',
  });
  const [file, setFile] = useState<File | null>(null);
  const [filePreview, setFilePreview] = useState<string>('');
  const [uploading, setUploading] = useState(false);
  const [posted, setPosted] = useState(false);
  const [error, setError] = useState('');
  const [savingMark, setSavingMark] = useState<string>('');
  const [cellValues, setCellValues] = useState<Record<string, string>>({});
  const [editingCell, setEditingCell] = useState<string>('');

  /* ── Load course list when none selected ─────────────────── */
  useEffect(() => {
    if (courseId) return;
    setLoadingCourses(true);
    const fetchCourses = async () => {
      try {
        const snap = await getDocs(collection(db, 'courses'));
        let list = snap.docs.map(d => ({ id: d.id, ...d.data() } as Course));
        if (profile?.role === 'teacher') {
          list = list.filter(c => c.teacherId === profile.uid || (Array.isArray(profile.courses) && profile.courses.includes(c.id)));
        } else if (profile?.role === 'student') {
          list = list.filter(c => (Array.isArray(profile.courses) && profile.courses.includes(c.id)) || (profile.batchId && c.batchId === profile.batchId));
        }
        setCourseList(list);
      } catch (e) {
        console.error('Error fetching courses:', e);
      } finally {
        setLoadingCourses(false);
      }
    };
    fetchCourses();
  }, [courseId, profile]);

  /* ── Load course info ─────────────────────────────────────── */
  useEffect(() => {
    if (!courseId) return;
    const unsub = onSnapshot(doc(db, 'courses', courseId), snap => {
      if (snap.exists()) setCourse({ id: snap.id, ...snap.data() } as Course);
    });
    return unsub;
  }, [courseId]);

  /* ── Load existing assignments for this course ────────────── */
  useEffect(() => {
    if (!courseId) return;
    const q = query(
      collection(db, 'assignments'),
      where('courseId', '==', courseId),
      orderBy('createdAt', 'desc'),
    );
    const unsub = onSnapshot(q, snap => {
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() } as Assignment));
      setAssignments(list);
      if (list.length > 0 && !selectedReviewAssignmentId) {
        setSelectedReviewAssignmentId(list[0].id);
      }
    });
    return unsub;
  }, [courseId, selectedReviewAssignmentId]);

  /* ── Load submissions for this course ────────────────────── */
  useEffect(() => {
    if (!courseId) return;
    const q = isStudent && profile?.uid
      ? query(collection(db, 'assignmentSubmissions'), where('courseId', '==', courseId), where('studentId', '==', profile.uid))
      : query(collection(db, 'assignmentSubmissions'), where('courseId', '==', courseId));

    const unsub = onSnapshot(q, snap =>
      setSubmissions(snap.docs.map(d => ({ id: d.id, ...d.data() } as AssignmentSubmission))),
    );
    return unsub;
  }, [courseId, isStudent, profile?.uid]);

  /* ── Sync cellValues for teacher spreadsheet ─────────────── */
  useEffect(() => {
    if (isStudent) return;
    setCellValues(prev => {
      const next: Record<string, string> = { ...prev };
      const best: Record<string, number> = {};
      submissions.forEach(sub => {
        if (sub.status === 'graded' && sub.marks !== undefined && sub.marks !== null) {
          const key = `${sub.studentId}_${sub.assignmentId}`;
          if (!(key in best) || sub.marks > best[key]) {
            best[key] = sub.marks;
          }
        }
      });
      Object.entries(best).forEach(([key, mark]) => {
        if (key !== editingCell) {
          next[key] = String(mark);
        }
      });
      return next;
    });
  }, [submissions, editingCell, isStudent]);

  /* ── Load enrolled students for teacher view ──────────────── */
  useEffect(() => {
    if (!courseId || isStudent) return;
    const loadStudents = async () => {
      const studentMap = new Map<string, { uid: string; name: string; studentId?: string }>();
      try {
        const snap1 = await getDocs(query(
          collection(db, 'users'),
          where('courses', 'array-contains', courseId),
          where('role', '==', 'student'),
        ));
        snap1.docs.forEach(d => {
          const data = d.data();
          studentMap.set(d.id, { uid: d.id, name: data.name || 'Unknown', studentId: data.studentId });
        });

        if (course?.batchId) {
          const snap2 = await getDocs(query(
            collection(db, 'users'),
            where('batchId', '==', course.batchId),
            where('role', '==', 'student'),
          ));
          snap2.docs.forEach(d => {
            const data = d.data();
            studentMap.set(d.id, { uid: d.id, name: data.name || 'Unknown', studentId: data.studentId });
          });
        }
        setStudents(Array.from(studentMap.values()));
      } catch (e) {
        console.error('Error loading enrolled students:', e);
      }
    };
    loadStudents();
  }, [courseId, isStudent, course?.batchId]);

  /* ── Teacher: Cloudinary upload ──────────────────────────── */
  const uploadToCloudinary = async (f: File) => {
    const cloudName = import.meta.env.VITE_CLOUDINARY_CLOUD_NAME;
    const uploadPreset = import.meta.env.VITE_CLOUDINARY_UPLOAD_PRESET;
    if (!cloudName || cloudName === 'your_cloud_name_here')
      throw new Error('Cloudinary not configured.');
    if (!uploadPreset) throw new Error('Cloudinary upload preset not configured.');
    enforceRateLimit(RATE_LIMITS.cloudinary);
    const folder = 'ikgptu attendance system/assignments';
    const fd = new FormData();
    fd.append('file', f);
    fd.append('upload_preset', uploadPreset);
    fd.append('folder', folder);
    const resourceType = f.type.startsWith('image/') ? 'image' : 'raw';
    const res = await fetch(
      `https://api.cloudinary.com/v1_1/${cloudName}/${resourceType}/upload`,
      { method: 'POST', body: fd },
    );
    if (!res.ok) throw new Error('Cloudinary upload failed.');
    const data = await res.json();
    return { url: data.secure_url as string, name: f.name };
  };

  /* ── Teacher: Post assignment ────────────────────────────── */
  const handlePost = async () => {
    if (!courseId || !profile || !form.title.trim()) return;
    setUploading(true);
    setError('');
    try {
      let fileUrl = '', fileName = '';
      if ((form.type === 'pdf' || form.type === 'photo') && file) {
        const r = await uploadToCloudinary(file);
        fileUrl = r.url;
        fileName = r.name;
      }
      const ref = doc(collection(db, 'assignments'));
      const newAssignment: Assignment = {
        id: ref.id,
        courseId,
        courseName: course?.name || courseName,
        teacherId: profile.uid,
        teacherName: profile.name || 'Teacher',
        title: form.title.trim(),
        description: form.description.trim(),
        type: form.type,
        fileUrl,
        fileName,
        dueDate: form.dueDate || undefined,
        createdAt: Timestamp.now(),
      };

      await setDoc(ref, newAssignment);

      // Notify all enrolled students
      await notifyStudentsNewAssignment({
        courseId,
        courseName: course?.name || courseName,
        assignmentId: ref.id,
        title: form.title.trim(),
        teacherName: profile.name,
        dueDate: form.dueDate || null,
        batchId: course?.batchId,
      });

      setPosted(true);
      setForm({ title: '', description: '', type: 'text', dueDate: '' });
      setFile(null);
      setFilePreview('');
      setTimeout(() => setPosted(false), 2500);
    } catch (e: any) {
      setError(e.message || 'Failed to post assignment.');
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Delete this assignment?')) return;
    await deleteDoc(doc(db, 'assignments', id));
  };

  const isOverdue = (dueDate: string | undefined | null) =>
    dueDate ? new Date(dueDate) < new Date() : false;

  /* ── Teacher: Save mark directly from spreadsheet cell ───── */
  const saveMark = async (studentId: string, assignmentId: string, mark: number) => {
    if (!courseId) return;
    const clampedMark = Math.min(10, Math.max(0, mark));
    const key = `${studentId}_${assignmentId}`;
    setSavingMark(key);
    try {
      const submissionId = `${assignmentId}_${studentId}_manual`;
      await setDoc(
        doc(db, 'assignmentSubmissions', submissionId),
        {
          id: submissionId,
          assignmentId,
          courseId,
          studentId,
          fileUrl: '',
          fileName: '',
          status: 'graded',
          marks: clampedMark,
          maxMarks: 10,
          submittedAt: new Date().toISOString(),
          gradedAt: new Date().toISOString(),
          gradedBy: profile?.name || 'Teacher',
        },
        { merge: true },
      );

      // Notify student
      const assign = assignments.find(a => a.id === assignmentId);
      if (assign) {
        await notifyStudentAssignmentGraded({
          studentId,
          assignmentId,
          courseId,
          courseName: course?.name || courseName,
          title: assign.title,
          marks: clampedMark,
          maxMarks: 10,
          teacherName: profile?.name,
        });
      }
    } finally {
      setSavingMark('');
    }
  };

  const sortedAssignments = useMemo(() => {
    return [...assignments].sort(
      (a: any, b: any) => new Date(a.createdAt?.toDate?.() || a.createdAt || 0).getTime()
        - new Date(b.createdAt?.toDate?.() || b.createdAt || 0).getTime(),
    );
  }, [assignments]);

  const getSubmission = useCallback(
    (studentId: string, assignmentId: string) => {
      const graded = submissions.filter(
        s => s.studentId === studentId && s.assignmentId === assignmentId && s.status === 'graded',
      );
      if (graded.length > 0) return graded.reduce((best, s) => ((s.marks ?? 0) >= (best.marks ?? 0) ? s : best));
      return submissions.find(s => s.studentId === studentId && s.assignmentId === assignmentId);
    },
    [submissions],
  );

  const totalSubmitted = useCallback(
    (studentId: string) => sortedAssignments.filter((a: any) => getSubmission(studentId, a.id)).length,
    [sortedAssignments, getSubmission],
  );

  const getAvgScore = useCallback(
    (studentId: string): number | null => {
      const marks = sortedAssignments
        .map((a: any) => parseFloat(cellValues[`${studentId}_${a.id}`] ?? ''))
        .filter(v => !isNaN(v));
      return marks.length > 0
        ? Math.round((marks.reduce((s, m) => s + m, 0) / marks.length) * 10) / 10
        : null;
    },
    [sortedAssignments, cellValues],
  );

  /* ═══════════════════════════════════════════════════════════════ */
  /* NO COURSE SELECTED: SUBJECT SELECTOR VIEW                      */
  /* ═══════════════════════════════════════════════════════════════ */
  if (!courseId) {
    return (
      <div className="min-h-screen bg-[#f7f8fc] p-4 md:p-8">
        <div className="max-w-5xl mx-auto space-y-6">
          <div className="bg-white p-6 rounded-3xl shadow-sm border border-neutral-100 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-2xl bg-primary/10 flex items-center justify-center text-primary shrink-0">
                <ClipboardList className="w-6 h-6" />
              </div>
              <div>
                <h1 className="text-xl font-black text-neutral-900">
                  {isStudent ? 'My Course Assignments' : 'Assignments & Marks'}
                </h1>
                <p className="text-xs text-neutral-500 font-medium mt-0.5">
                  {isStudent
                    ? 'Select an enrolled subject to view assignments, submit your work, and see your marks'
                    : 'Select a subject to post new assignments, review student submissions, or grade'}
                </p>
              </div>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => navigate('/classrooms')}
              className="rounded-xl shrink-0"
            >
              <BookOpen className="w-4 h-4 mr-1.5" /> Classrooms
            </Button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
            {loadingCourses ? (
              <div className="col-span-full py-16 flex flex-col items-center justify-center text-neutral-400 gap-2">
                <Loader2 className="w-7 h-7 animate-spin text-primary" />
                <p className="text-xs font-medium">Loading subjects...</p>
              </div>
            ) : courseList.length === 0 ? (
              <div className="col-span-full py-16 text-center text-neutral-400 bg-white rounded-3xl border border-neutral-100 p-8 space-y-2">
                <BookOpen className="w-10 h-10 mx-auto text-neutral-300" />
                <p className="text-base font-bold text-neutral-700">No enrolled subjects found</p>
                <p className="text-xs text-neutral-400 max-w-sm mx-auto">
                  {isStudent
                    ? 'Join a class using a join code or request enrollment to access assignments.'
                    : 'Create or assign courses first to manage assignments.'}
                </p>
                <Button
                  size="sm"
                  onClick={() => navigate('/classrooms')}
                  className="mt-3 rounded-xl font-bold"
                >
                  Go to Classrooms
                </Button>
              </div>
            ) : (
              courseList.map(c => (
                <div
                  key={c.id}
                  className="bg-white p-5 rounded-3xl border border-neutral-200/80 hover:border-primary/40 hover:shadow-lg transition-all flex flex-col justify-between group"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-block px-2.5 py-0.5 rounded-lg bg-blue-50 text-blue-600 text-[10px] font-bold font-mono">
                        {c.code || 'COURSE'} · Sem {c.semester}
                      </span>
                      {c.sessionType && (
                        <span className="text-[10px] uppercase font-bold text-neutral-400">
                          {c.sessionType}
                        </span>
                      )}
                    </div>
                    <h3 className="font-bold text-neutral-900 text-base leading-snug line-clamp-2 group-hover:text-primary transition-colors">
                      {c.name}
                    </h3>
                  </div>

                  <div className="mt-5 pt-3.5 border-t border-neutral-100 flex gap-2">
                    {isStudent ? (
                      <Button
                        size="sm"
                        className="w-full text-xs font-bold rounded-xl bg-primary hover:bg-primary/90 text-white flex items-center justify-center gap-1.5 shadow-sm"
                        onClick={() => navigate(`/assignment?course=${c.id}&name=${encodeURIComponent(c.name)}`)}
                      >
                        <ClipboardList className="w-3.5 h-3.5" /> View Assignments
                      </Button>
                    ) : (
                      <>
                        <Button
                          size="sm"
                          className="flex-1 text-xs font-bold rounded-xl"
                          onClick={() => navigate(`/assignment?course=${c.id}&name=${encodeURIComponent(c.name)}&tab=post`)}
                        >
                          Post
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="flex-1 text-xs font-bold rounded-xl"
                          onClick={() => navigate(`/assignment?course=${c.id}&name=${encodeURIComponent(c.name)}&tab=review`)}
                        >
                          Review
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    );
  }

  /* ═══════════════════════════════════════════════════════════════ */
  /* STUDENT ASSIGNMENT VIEW (Active Course)                        */
  /* ═══════════════════════════════════════════════════════════════ */
  if (isStudent) {
    const studentSubmissionsMap: Record<string, AssignmentSubmission> = {};
    submissions.forEach(s => { studentSubmissionsMap[s.assignmentId] = s; });

    const totalCount = assignments.length;
    const submittedCount = assignments.filter(a => !!studentSubmissionsMap[a.id]).length;
    const gradedCount = assignments.filter(a => studentSubmissionsMap[a.id]?.status === 'graded').length;
    const pendingCount = totalCount - submittedCount;

    const filteredAssignments = assignments.filter(a => {
      const sub = studentSubmissionsMap[a.id];
      if (studentFilter === 'pending') return !sub;
      if (studentFilter === 'submitted') return sub && sub.status === 'submitted';
      if (studentFilter === 'graded') return sub && sub.status === 'graded';
      return true;
    });

    const averageMark = (() => {
      const graded = assignments
        .map(a => studentSubmissionsMap[a.id])
        .filter(s => s && s.status === 'graded' && s.marks !== undefined) as AssignmentSubmission[];
      if (graded.length === 0) return null;
      const sum = graded.reduce((acc, curr) => acc + (curr.marks ?? 0), 0);
      return Math.round((sum / graded.length) * 10) / 10;
    })();

    return (
      <div className="min-h-screen bg-[#f7f8fc] pb-12">
        {/* Modals */}
        {previewMedia && (
          <MediaPreviewModal
            url={previewMedia.url}
            name={previewMedia.name}
            type={previewMedia.type}
            onClose={() => setPreviewMedia(null)}
          />
        )}

        {submitModalAssignment && profile && (
          <StudentSubmitModal
            assignment={submitModalAssignment}
            student={profile}
            courseName={course?.name || courseName}
            existingSubmission={studentSubmissionsMap[submitModalAssignment.id]}
            onClose={() => setSubmitModalAssignment(null)}
            onSubmitted={() => {}}
          />
        )}

        {viewSubmissionModalData && (
          <ViewMySubmissionModal
            assignment={viewSubmissionModalData.assignment}
            submission={viewSubmissionModalData.submission}
            onClose={() => setViewSubmissionModalData(null)}
            onPreviewMedia={(url, name, type) => setPreviewMedia({ url, name, type })}
            onResubmitClick={() => setSubmitModalAssignment(viewSubmissionModalData.assignment)}
          />
        )}

        {/* Header Bar */}
        <div className="bg-white border-b border-neutral-100 sticky top-0 z-20 shadow-xs">
          <div className="max-w-5xl mx-auto px-4 sm:px-6 py-4 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <button
                onClick={() => navigate('/assignment')}
                className="w-9 h-9 rounded-xl border border-neutral-200 flex items-center justify-center text-neutral-500 hover:bg-neutral-50 hover:text-neutral-900 transition-all shrink-0"
                title="Back to All Subjects"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-black uppercase font-mono px-2 py-0.5 rounded-md bg-blue-50 text-blue-700">
                    {course?.code || 'SUBJECT'} · Sem {course?.semester || '1'}
                  </span>
                  <h1 className="text-base font-black text-neutral-900 truncate">
                    {course?.name || courseName}
                  </h1>
                </div>
                <p className="text-xs text-neutral-400 font-medium mt-0.5">
                  Student Assignment & Evaluation Panel
                </p>
              </div>
            </div>

            <Button
              variant="outline"
              size="sm"
              onClick={() => navigate('/assignment')}
              className="rounded-xl text-xs font-bold shrink-0"
            >
              Switch Subject
            </Button>
          </div>
        </div>

        {/* Main Content Area */}
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 space-y-6">
          {/* Summary Stat Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-white p-4 rounded-2xl border border-neutral-100 shadow-sm flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                <ClipboardList className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xl font-black text-neutral-900">{totalCount}</p>
                <p className="text-[11px] font-medium text-neutral-400">Total Tasks</p>
              </div>
            </div>

            <div className="bg-white p-4 rounded-2xl border border-neutral-100 shadow-sm flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
                <Clock className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xl font-black text-neutral-900">{pendingCount}</p>
                <p className="text-[11px] font-medium text-neutral-400">Pending</p>
              </div>
            </div>

            <div className="bg-white p-4 rounded-2xl border border-neutral-100 shadow-sm flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-violet-50 text-violet-600 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xl font-black text-neutral-900">{submittedCount}</p>
                <p className="text-[11px] font-medium text-neutral-400">Submitted</p>
              </div>
            </div>

            <div className="bg-white p-4 rounded-2xl border border-neutral-100 shadow-sm flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
                <Award className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xl font-black text-neutral-900">
                  {averageMark !== null ? `${averageMark}/10` : '—'}
                </p>
                <p className="text-[11px] font-medium text-neutral-400">Avg. Marks</p>
              </div>
            </div>
          </div>

          {/* Filter Pills */}
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            {([
              { id: 'all' as StudentFilter, label: `All (${totalCount})` },
              { id: 'pending' as StudentFilter, label: `Pending (${pendingCount})` },
              { id: 'submitted' as StudentFilter, label: `Submitted (${submittedCount - gradedCount})` },
              { id: 'graded' as StudentFilter, label: `Graded (${gradedCount})` },
            ]).map(f => (
              <button
                key={f.id}
                onClick={() => setStudentFilter(f.id)}
                className={cn(
                  'px-4 py-2 rounded-xl text-xs font-bold transition-all shrink-0',
                  studentFilter === f.id
                    ? 'bg-neutral-900 text-white shadow-sm'
                    : 'bg-white text-neutral-600 border border-neutral-200/80 hover:bg-neutral-50'
                )}
              >
                {f.label}
              </button>
            ))}
          </div>

          {/* Assignments List */}
          {filteredAssignments.length === 0 ? (
            <div className="bg-white rounded-3xl border border-neutral-100 p-12 text-center space-y-3">
              <div className="w-14 h-14 rounded-2xl bg-neutral-100 flex items-center justify-center mx-auto text-neutral-300">
                <ClipboardList className="w-7 h-7" />
              </div>
              <p className="text-sm font-bold text-neutral-700">No assignments in this filter</p>
              <p className="text-xs text-neutral-400">
                {studentFilter === 'pending'
                  ? 'Great job! You have submitted all assignments for this course.'
                  : 'Check back later when your teacher posts an assignment.'}
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {filteredAssignments.map(a => {
                const sub = studentSubmissionsMap[a.id];
                const isGraded = sub?.status === 'graded';
                const isSubmitted = !!sub;
                const overdue = isOverdue(a.dueDate) && !isSubmitted;
                const hasAttachment = !!a.fileUrl;
                const isPhoto = a.type === 'photo' || (a.fileUrl && !a.fileUrl.endsWith('.pdf'));

                return (
                  <div
                    key={a.id}
                    className={cn(
                      'bg-white rounded-3xl border p-5 sm:p-6 transition-all hover:shadow-md space-y-4',
                      isGraded
                        ? 'border-emerald-200/80 shadow-xs'
                        : isSubmitted
                        ? 'border-blue-200/80'
                        : overdue
                        ? 'border-red-200 bg-red-50/20'
                        : 'border-neutral-200/80'
                    )}
                  >
                    {/* Header Row: Title & Status Badge */}
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h2 className="text-base sm:text-lg font-black text-neutral-900 leading-snug">
                            {a.title}
                          </h2>
                          <span className={cn(
                            'text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full font-mono',
                            a.type === 'photo' ? 'bg-amber-100 text-amber-700' : a.type === 'pdf' ? 'bg-red-100 text-red-700' : 'bg-blue-100 text-blue-700'
                          )}>
                            {a.type === 'photo' ? 'Photo' : a.type === 'pdf' ? 'PDF' : 'Text'}
                          </span>
                        </div>
                        <p className="text-[11px] text-neutral-400 font-mono">
                          Posted by {a.teacherName || 'Instructor'} · {a.createdAt?.toDate ? a.createdAt.toDate().toLocaleDateString('en-IN') : 'Recent'}
                        </p>
                      </div>

                      {/* Status indicator badge */}
                      <div className="shrink-0">
                        {isGraded ? (
                          <div className="flex items-center gap-2 bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-2xl">
                            <Award className="w-4 h-4 text-emerald-600" />
                            <span className="text-sm font-black text-emerald-800">
                              Marks: {sub.marks} / {sub.maxMarks ?? 10}
                            </span>
                          </div>
                        ) : isSubmitted ? (
                          <span className="inline-flex items-center gap-1.5 bg-blue-50 text-blue-700 border border-blue-200 px-3 py-1.5 rounded-2xl text-xs font-bold">
                            <CheckCircle2 className="w-4 h-4 text-blue-600" /> Submitted
                          </span>
                        ) : overdue ? (
                          <span className="inline-flex items-center gap-1.5 bg-red-100 text-red-700 px-3 py-1.5 rounded-2xl text-xs font-bold animate-pulse">
                            <AlertCircle className="w-4 h-4" /> Overdue
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 bg-amber-50 text-amber-700 border border-amber-200 px-3 py-1.5 rounded-2xl text-xs font-bold">
                            <Clock className="w-4 h-4 text-amber-600" /> Pending Submission
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Question / Description Content */}
                    {a.description && (
                      <div className="p-3.5 bg-neutral-50 rounded-2xl text-xs sm:text-sm text-neutral-700 leading-relaxed whitespace-pre-wrap border border-neutral-100">
                        {a.description}
                      </div>
                    )}

                    {/* Teacher's Attachment (Photo or PDF) */}
                    {hasAttachment && (
                      <div className="p-3.5 bg-neutral-50/80 border border-neutral-200/80 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className={cn(
                            'w-10 h-10 rounded-xl flex items-center justify-center shrink-0',
                            isPhoto ? 'bg-amber-100 text-amber-600' : 'bg-red-100 text-red-600'
                          )}>
                            {isPhoto ? <ImageIcon className="w-5 h-5" /> : <FileText className="w-5 h-5" />}
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-neutral-900 truncate">
                              {a.fileName || (isPhoto ? 'Assignment Photo' : 'Assignment PDF Document')}
                            </p>
                            <p className="text-[10px] text-neutral-400 font-mono">
                              Teacher's Attached {isPhoto ? 'Photo' : 'PDF'}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            className="rounded-xl text-xs font-bold border-neutral-300 hover:bg-neutral-100"
                            onClick={() => setPreviewMedia({ url: a.fileUrl!, name: a.fileName || a.title, type: isPhoto ? 'photo' : 'pdf' })}
                          >
                            <Eye className="w-3.5 h-3.5 mr-1" /> View {isPhoto ? 'Photo' : 'PDF'}
                          </Button>
                          <a
                            href={a.fileUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            download={a.fileName}
                            className="p-2 rounded-xl border border-neutral-300 hover:bg-neutral-100 text-neutral-600 transition-colors"
                            title="Download"
                          >
                            <Download className="w-4 h-4" />
                          </a>
                        </div>
                      </div>
                    )}

                    {/* If Graded: Show teacher feedback preview right on the card */}
                    {isGraded && sub.feedback && (
                      <div className="p-3 bg-emerald-50/70 border border-emerald-100 rounded-2xl text-xs text-neutral-800 space-y-1">
                        <span className="font-bold text-emerald-800 flex items-center gap-1.5">
                          <MessageSquare className="w-3.5 h-3.5 text-emerald-600" /> Instructor Comments:
                        </span>
                        <p className="italic text-neutral-700">{sub.feedback}</p>
                      </div>
                    )}

                    {/* Footer Row: Deadline info & action buttons */}
                    <div className="pt-3 border-t border-neutral-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-center gap-2 text-xs text-neutral-500">
                        {a.dueDate ? (
                          <span className={cn('flex items-center gap-1.5 font-medium', overdue ? 'text-red-600 font-bold' : 'text-neutral-500')}>
                            <Calendar className="w-4 h-4 text-neutral-400" />
                            Due: {new Date(a.dueDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                          </span>
                        ) : (
                          <span className="text-neutral-400 italic">No deadline specified</span>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        {isSubmitted ? (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => setViewSubmissionModalData({ assignment: a, submission: sub })}
                              className="rounded-xl text-xs font-bold border-neutral-300 hover:bg-neutral-50"
                            >
                              <Eye className="w-3.5 h-3.5 mr-1" /> View My Submission
                            </Button>
                            {!isGraded && (
                              <Button
                                size="sm"
                                onClick={() => setSubmitModalAssignment(a)}
                                className="rounded-xl text-xs font-bold bg-neutral-900 text-white hover:bg-neutral-800"
                              >
                                <RefreshCw className="w-3.5 h-3.5 mr-1" /> Resubmit
                              </Button>
                            )}
                          </>
                        ) : (
                          <Button
                            size="sm"
                            onClick={() => setSubmitModalAssignment(a)}
                            className="rounded-xl text-xs font-bold bg-primary hover:bg-primary/90 text-white flex items-center gap-1.5 shadow-md shadow-primary/20"
                          >
                            <Send className="w-3.5 h-3.5" /> Submit Assignment
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    );
  }

  /* ═══════════════════════════════════════════════════════════════ */
  /* TEACHER VIEW (POST, REVIEW SUBMISSIONS, SPREADSHEET MARKS)    */
  /* ═══════════════════════════════════════════════════════════════ */
  return (
    <div className="min-h-screen bg-[#f7f8fc]">
      {/* Universal Preview Modal */}
      {previewMedia && (
        <MediaPreviewModal
          url={previewMedia.url}
          name={previewMedia.name}
          type={previewMedia.type}
          onClose={() => setPreviewMedia(null)}
        />
      )}

      {/* Header */}
      <div className="bg-white border-b border-neutral-100">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-4 flex items-center gap-4">
          <button
            onClick={() => navigate('/classrooms')}
            className="w-9 h-9 rounded-xl border border-neutral-200 flex items-center justify-center text-neutral-500 hover:bg-neutral-50 hover:text-neutral-900 transition-all shrink-0"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-primary/10 flex items-center justify-center shrink-0">
              <ClipboardList className="w-5 h-5 text-primary" />
            </div>
            <div className="min-w-0">
              <h1 className="text-base font-black text-neutral-900 leading-tight">Assignments</h1>
              <p className="text-xs text-neutral-400 font-medium flex items-center gap-1 truncate">
                <BookOpen className="w-3 h-3 shrink-0" />
                {course?.name || courseName}
              </p>
            </div>
          </div>
        </div>

        {/* Sub-Tabs: Post, Review Submissions, Student Marks */}
        <div className="max-w-5xl mx-auto px-4 sm:px-6">
          <div className="flex gap-0 overflow-x-auto scrollbar-hide">
            {([
              { id: 'post' as TeacherTabId, label: 'Post Assignment', icon: ClipboardList },
              {
                id: 'review' as TeacherTabId,
                label: 'Review Submissions',
                icon: CheckSquare,
                badge: submissions.filter(s => s.status !== 'graded').length > 0
                  ? `${submissions.filter(s => s.status !== 'graded').length} new`
                  : undefined,
              },
              { id: 'marks' as TeacherTabId, label: 'Student Marks & Reviews', icon: BarChart3 },
            ]).map(tab => (
              <button
                key={tab.id}
                onClick={() => handleTabChange(tab.id)}
                className={cn(
                  'flex items-center gap-2 px-5 py-3 text-sm font-bold border-b-2 transition-all shrink-0',
                  activeTab === tab.id
                    ? 'border-primary text-primary'
                    : 'border-transparent text-neutral-400 hover:text-neutral-700',
                )}
              >
                <tab.icon className="w-4 h-4" />
                <span>{tab.label}</span>
                {tab.badge && (
                  <span className="text-[10px] font-black px-1.5 py-0.5 rounded-full bg-blue-100 text-blue-700">
                    {tab.badge}
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* ───────────────────────────────────────────────────────── */}
      {/* TAB 1: Post Assignment                                    */}
      {/* ───────────────────────────────────────────────────────── */}
      {activeTab === 'post' && (
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-8">
          {/* Form Card */}
          <div className="bg-white rounded-3xl shadow-sm border border-neutral-100 overflow-hidden">
            <div className="px-6 sm:px-8 pt-6 pb-2 flex items-center justify-between">
              <div>
                <h2 className="text-lg font-black text-neutral-900">Post New Assignment</h2>
                <p className="text-sm text-neutral-400 mt-0.5">
                  Create a text-based task or upload a PDF / Photo for your students.
                </p>
              </div>
              <button
                onClick={() => setShowForm(f => !f)}
                className={cn(
                  'flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-bold transition-all shrink-0 ml-4',
                  showForm
                    ? 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200'
                    : 'bg-primary text-white shadow-lg shadow-primary/20 hover:bg-primary/90',
                )}
              >
                <Plus className="w-4 h-4" />
                {showForm ? 'Hide Form' : 'New Assignment'}
              </button>
            </div>

            {showForm && (
              <div className="px-6 sm:px-8 pb-8 pt-6 space-y-6">
                {/* Title */}
                <div className="space-y-1.5">
                  <label className="text-sm font-bold text-neutral-700">Assignment Title</label>
                  <Input
                    placeholder="e.g. Unit 3 Problem Set or Lab Assignment"
                    value={form.title}
                    onChange={e => setForm({ ...form, title: e.target.value })}
                    className="h-12 text-sm rounded-xl border-neutral-200 focus:border-primary focus:ring-primary/20"
                  />
                </div>

                {/* Description */}
                <div className="space-y-1.5">
                  <label className="text-sm font-bold text-neutral-700">Description / Question</label>
                  <textarea
                    placeholder="Type your assignment instructions, questions, or problem statements here..."
                    value={form.description}
                    onChange={e => setForm({ ...form, description: e.target.value })}
                    rows={4}
                    className="w-full text-sm rounded-xl border border-neutral-200 px-4 py-3 resize-none focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 placeholder:text-neutral-300"
                  />
                </div>

                {/* Deadline */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-sm font-bold text-neutral-700 flex items-center gap-1.5">
                      <Calendar className="w-4 h-4 text-neutral-400" /> Submission Deadline
                    </label>
                    <span className="text-xs text-neutral-400">Optional</span>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <p className="text-[10px] uppercase font-bold text-neutral-400 tracking-widest">Date</p>
                      <input
                        type="date"
                        value={form.dueDate ? form.dueDate.split('T')[0] : ''}
                        onChange={e => {
                          const time = form.dueDate ? form.dueDate.split('T')[1] || '23:59' : '23:59';
                          setForm({ ...form, dueDate: e.target.value ? `${e.target.value}T${time}` : '' });
                        }}
                        className="w-full h-11 border border-neutral-200 rounded-xl px-3 text-sm focus:outline-none focus:border-primary"
                      />
                    </div>
                    <div className="space-y-1">
                      <p className="text-[10px] uppercase font-bold text-neutral-400 tracking-widest">Time</p>
                      <input
                        type="time"
                        value={form.dueDate ? form.dueDate.split('T')[1]?.slice(0, 5) || '23:59' : '23:59'}
                        onChange={e => {
                          const date = form.dueDate ? form.dueDate.split('T')[0] : '';
                          if (date) setForm({ ...form, dueDate: `${date}T${e.target.value}` });
                        }}
                        disabled={!form.dueDate}
                        className="w-full h-11 border border-neutral-200 rounded-xl px-3 text-sm focus:outline-none focus:border-primary disabled:opacity-40"
                      />
                    </div>
                  </div>
                  {form.dueDate && (
                    <button
                      onClick={() => setForm({ ...form, dueDate: '' })}
                      className="text-xs text-red-400 hover:text-red-600 transition-colors"
                    >
                      × Clear deadline
                    </button>
                  )}
                </div>

                {/* Attachment type: Text, PDF, or Photo */}
                <div className="space-y-3">
                  <label className="text-sm font-bold text-neutral-700">Attachment Type</label>
                  <div className="grid grid-cols-3 gap-3">
                    <button
                      type="button"
                      onClick={() => { setForm({ ...form, type: 'text' }); setFile(null); setFilePreview(''); }}
                      className={cn(
                        'flex items-center justify-center gap-2 h-12 rounded-xl text-sm font-bold border-2 transition-all',
                        form.type === 'text'
                          ? 'bg-primary text-white border-primary shadow-lg shadow-primary/20'
                          : 'border-neutral-200 text-neutral-600 hover:border-primary/40',
                      )}
                    >
                      <FileText className="w-4 h-4" /> Text Only
                    </button>

                    <button
                      type="button"
                      onClick={() => { setForm({ ...form, type: 'pdf' }); setFile(null); setFilePreview(''); }}
                      className={cn(
                        'flex items-center justify-center gap-2 h-12 rounded-xl text-sm font-bold border-2 transition-all',
                        form.type === 'pdf'
                          ? 'bg-primary text-white border-primary shadow-lg shadow-primary/20'
                          : 'border-neutral-200 text-neutral-600 hover:border-primary/40',
                      )}
                    >
                      <Upload className="w-4 h-4" /> PDF Document
                    </button>

                    <button
                      type="button"
                      onClick={() => { setForm({ ...form, type: 'photo' }); setFile(null); setFilePreview(''); }}
                      className={cn(
                        'flex items-center justify-center gap-2 h-12 rounded-xl text-sm font-bold border-2 transition-all',
                        form.type === 'photo'
                          ? 'bg-primary text-white border-primary shadow-lg shadow-primary/20'
                          : 'border-neutral-200 text-neutral-600 hover:border-primary/40',
                      )}
                    >
                      <ImageIcon className="w-4 h-4" /> Photo / Image
                    </button>
                  </div>

                  {/* PDF Upload Field */}
                  {form.type === 'pdf' && (
                    <label className={cn(
                      'flex items-center gap-3 p-4 border-2 border-dashed rounded-xl cursor-pointer transition-all',
                      file ? 'border-emerald-300 bg-emerald-50' : 'border-neutral-200 hover:border-primary/40 hover:bg-primary/5',
                    )}>
                      <Upload className={cn('w-5 h-5', file ? 'text-emerald-500' : 'text-neutral-400')} />
                      <div className="flex-1 min-w-0">
                        {file ? (
                          <p className="text-sm font-semibold text-emerald-700 truncate">{file.name}</p>
                        ) : (
                          <p className="text-sm text-neutral-400">Click to select a PDF file</p>
                        )}
                      </div>
                      {file && <Check className="w-4 h-4 text-emerald-500 shrink-0" />}
                      <input
                        type="file"
                        accept=".pdf"
                        className="hidden"
                        onChange={e => setFile(e.target.files?.[0] || null)}
                      />
                    </label>
                  )}

                  {/* Photo Upload Field */}
                  {form.type === 'photo' && (
                    <div className="space-y-2">
                      <label className={cn(
                        'flex items-center gap-3 p-4 border-2 border-dashed rounded-xl cursor-pointer transition-all',
                        file ? 'border-amber-300 bg-amber-50/50' : 'border-neutral-200 hover:border-primary/40 hover:bg-primary/5',
                      )}>
                        <ImageIcon className={cn('w-5 h-5', file ? 'text-amber-500' : 'text-neutral-400')} />
                        <div className="flex-1 min-w-0">
                          {file ? (
                            <p className="text-sm font-semibold text-amber-800 truncate">{file.name}</p>
                          ) : (
                            <p className="text-sm text-neutral-400">Click to select a photo (JPG, PNG, WEBP)</p>
                          )}
                        </div>
                        {file && <Check className="w-4 h-4 text-emerald-500 shrink-0" />}
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={e => {
                            const f = e.target.files?.[0];
                            if (f) {
                              setFile(f);
                              setFilePreview(URL.createObjectURL(f));
                            }
                          }}
                        />
                      </label>

                      {filePreview && (
                        <div className="relative inline-block mt-2">
                          <img
                            src={filePreview}
                            alt="Upload preview"
                            className="w-28 h-28 object-cover rounded-xl border border-neutral-200 shadow-sm"
                          />
                          <button
                            type="button"
                            onClick={() => { setFile(null); setFilePreview(''); }}
                            className="absolute -top-2 -right-2 w-5 h-5 rounded-full bg-red-500 text-white flex items-center justify-center text-xs shadow-md"
                          >
                            ×
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {error && (
                  <div className="flex items-center gap-2 p-3 bg-red-50 border border-red-100 rounded-xl text-red-700 text-sm">
                    <AlertCircle className="w-4 h-4 shrink-0" /> {error}
                  </div>
                )}

                <div className="flex items-center gap-3 pt-2">
                  <Button
                    variant="outline"
                    className="flex-1 rounded-xl h-12 font-bold border-neutral-200 hover:bg-neutral-50"
                    onClick={() => setShowForm(false)}
                  >
                    Cancel
                  </Button>
                  <Button
                    className="flex-1 rounded-xl h-12 font-bold bg-primary hover:bg-primary/90 shadow-lg shadow-primary/20 flex items-center justify-center gap-2"
                    onClick={handlePost}
                    disabled={uploading || !form.title.trim()}
                  >
                    {uploading ? (
                      <><Loader2 className="w-4 h-4 animate-spin" /> Posting & Notifying Students…</>
                    ) : posted ? (
                      <><Check className="w-4 h-4" /> Posted & Notified!</>
                    ) : (
                      <><Plus className="w-4 h-4" /> Post Assignment</>
                    )}
                  </Button>
                </div>
              </div>
            )}
          </div>

          {/* Posted Assignments List */}
          <div className="space-y-4">
            <h2 className="text-base font-black text-neutral-800 flex items-center justify-between">
              <span>Posted Assignments</span>
              <span className="text-xs font-bold text-neutral-400 bg-neutral-100 px-2.5 py-0.5 rounded-full font-mono">
                {assignments.length} total
              </span>
            </h2>

            {assignments.length === 0 ? (
              <div className="bg-white rounded-3xl border border-neutral-100 p-12 flex flex-col items-center justify-center text-center gap-4">
                <div className="w-14 h-14 rounded-2xl bg-neutral-100 flex items-center justify-center">
                  <ClipboardList className="w-7 h-7 text-neutral-300" />
                </div>
                <div>
                  <p className="font-bold text-neutral-500">No assignments posted yet</p>
                  <p className="text-sm text-neutral-400 mt-1">Post your first assignment using the form above.</p>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                {assignments.map(a => {
                  const subCount = submissions.filter(s => s.assignmentId === a.id).length;
                  const isPhoto = a.type === 'photo';

                  return (
                    <div
                      key={a.id}
                      className="bg-white rounded-2xl border border-neutral-100 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:shadow-sm transition-all"
                    >
                      <div className="flex items-start gap-4 min-w-0">
                        <div className={cn(
                          'w-11 h-11 rounded-xl flex items-center justify-center shrink-0',
                          isPhoto ? 'bg-amber-50 text-amber-600' : a.type === 'pdf' ? 'bg-red-50 text-red-600' : 'bg-blue-50 text-blue-600',
                        )}>
                          {isPhoto ? <ImageIcon className="w-5 h-5" /> : a.type === 'pdf' ? <FileText className="w-5 h-5" /> : <ClipboardList className="w-5 h-5" />}
                        </div>

                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <p className="font-bold text-neutral-900 truncate">{a.title}</p>
                            {a.fileUrl && (
                              <button
                                onClick={() => setPreviewMedia({ url: a.fileUrl!, name: a.fileName || a.title, type: a.type })}
                                className="text-xs text-primary hover:underline font-bold inline-flex items-center gap-0.5 shrink-0"
                              >
                                <Eye className="w-3.5 h-3.5" /> View
                              </button>
                            )}
                          </div>

                          {a.description && (
                            <p className="text-sm text-neutral-500 mt-0.5 line-clamp-2">{a.description}</p>
                          )}

                          <div className="flex items-center gap-3 mt-2 flex-wrap">
                            <span className={cn(
                              'text-[10px] font-bold uppercase tracking-widest px-2 py-0.5 rounded-full font-mono',
                              isPhoto ? 'bg-amber-50 text-amber-600' : a.type === 'pdf' ? 'bg-red-50 text-red-600' : 'bg-blue-50 text-blue-600',
                            )}>
                              {isPhoto ? 'Photo' : a.type === 'pdf' ? 'PDF' : 'Text'}
                            </span>
                            {a.dueDate && (
                              <span className={cn(
                                'text-xs font-medium flex items-center gap-1',
                                isOverdue(a.dueDate) ? 'text-red-500 font-bold' : 'text-neutral-400',
                              )}>
                                <Clock className="w-3 h-3" />
                                Due {new Date(a.dueDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
                              </span>
                            )}
                            <span className="text-xs text-neutral-300">
                              {a.createdAt?.toDate ? a.createdAt.toDate().toLocaleDateString('en-IN') : ''}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Review submissions button & delete */}
                      <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                        <Button
                          size="sm"
                          className="rounded-xl text-xs font-bold bg-primary/10 hover:bg-primary/20 text-primary border border-primary/20 shadow-none flex items-center gap-1.5"
                          onClick={() => {
                            setSelectedReviewAssignmentId(a.id);
                            handleTabChange('review');
                          }}
                        >
                          <CheckSquare className="w-3.5 h-3.5" />
                          Review Submissions ({subCount})
                        </Button>

                        {profile?.uid === a.teacherId && (
                          <button
                            onClick={() => handleDelete(a.id)}
                            className="w-9 h-9 rounded-xl flex items-center justify-center text-neutral-300 hover:bg-red-50 hover:text-red-500 transition-all shrink-0"
                            title="Delete Assignment"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ───────────────────────────────────────────────────────── */}
      {/* TAB 2: Review Submissions (Assignment by Assignment)      */}
      {/* ───────────────────────────────────────────────────────── */}
      {activeTab === 'review' && (
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8">
          <TeacherReviewView
            assignments={sortedAssignments}
            students={students}
            submissions={submissions}
            selectedAssignmentId={selectedReviewAssignmentId || sortedAssignments[0]?.id || ''}
            onSelectAssignmentId={setSelectedReviewAssignmentId}
            courseName={course?.name || courseName}
            teacherName={profile?.name}
            onPreviewMedia={(url, name, type) => setPreviewMedia({ url, name, type })}
          />
        </div>
      )}

      {/* ───────────────────────────────────────────────────────── */}
      {/* TAB 3: Student Marks & Reviews (Spreadsheet & Matrix View)*/}
      {/* ───────────────────────────────────────────────────────── */}
      {activeTab === 'marks' && (
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-6">
          {/* Quick Review Submissions Banner */}
          <div className="bg-gradient-to-r from-primary/10 via-violet-50 to-primary/5 p-5 rounded-3xl border border-primary/20 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-primary text-white flex items-center justify-center font-bold shrink-0 shadow-sm">
                <CheckSquare className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-black text-neutral-900">Review Student Submissions</h3>
                <p className="text-xs text-neutral-500 mt-0.5">
                  Inspect student written answers, photos and PDFs, award marks and give feedback.
                </p>
              </div>
            </div>
            <Button
              size="sm"
              onClick={() => handleTabChange('review')}
              className="rounded-xl font-bold bg-neutral-900 text-white hover:bg-neutral-800 text-xs shrink-0 flex items-center gap-1.5"
            >
              Open Review Panel <ChevronRight className="w-3.5 h-3.5" />
            </Button>
          </div>

          {/* Summary cards */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
            {[
              { label: 'Enrolled Students', value: students.length, icon: Users, color: 'bg-primary/10 text-primary' },
              { label: 'Assignments', value: assignments.length, icon: ClipboardList, color: 'bg-blue-50 text-blue-500' },
              { label: 'Graded Submissions', value: submissions.filter(s => s.status === 'graded').length, icon: BarChart3, color: 'bg-emerald-50 text-emerald-500' },
            ].map(card => (
              <div key={card.label} className="bg-white rounded-2xl border border-neutral-100 p-5 flex items-center gap-4">
                <div className={cn('w-10 h-10 rounded-xl flex items-center justify-center shrink-0', card.color)}>
                  <card.icon className="w-5 h-5" />
                </div>
                <div>
                  <p className="text-2xl font-black text-neutral-900">{card.value}</p>
                  <p className="text-xs text-neutral-400 font-medium">{card.label}</p>
                </div>
              </div>
            ))}
          </div>

          {/* Spreadsheet table */}
          <div className="bg-white rounded-3xl border border-neutral-200 shadow-sm overflow-hidden">
            <div className="px-6 py-4 border-b border-neutral-100 flex items-center gap-2 flex-wrap">
              <BarChart3 className="w-4 h-4 text-primary shrink-0" />
              <h2 className="text-sm font-black text-neutral-900">Assignment Marks Matrix — All Students</h2>
              <span className="ml-auto text-xs text-neutral-400 font-medium">
                Click any cell to edit mark (0–10) or review submission
              </span>
            </div>

            {students.length === 0 ? (
              <div className="p-16 flex flex-col items-center gap-4 text-center">
                <div className="w-14 h-14 rounded-2xl bg-neutral-100 flex items-center justify-center">
                  <Users className="w-7 h-7 text-neutral-300" />
                </div>
                <div>
                  <p className="font-bold text-neutral-500">No students enrolled</p>
                  <p className="text-sm text-neutral-400 mt-1">Students will appear here once they join this course.</p>
                </div>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse whitespace-nowrap text-xs sm:text-sm">
                  <thead>
                    <tr className="bg-neutral-50 border-b-2 border-neutral-200 text-left">
                      <th className="border-r border-neutral-200 p-3 text-center text-neutral-400 font-semibold w-10">#</th>
                      <th className="border-r border-neutral-200 p-3 font-bold text-neutral-700 min-w-[100px]">Roll No</th>
                      <th className="border-r border-neutral-200 p-3 font-bold text-neutral-700 min-w-[160px]">Student Name</th>
                      <th className="border-r border-neutral-200 p-3 font-bold text-neutral-700 text-center min-w-[90px]">Submitted</th>
                      {sortedAssignments.map((a, i) => (
                        <th
                          key={a.id}
                          className="border-r border-neutral-200 p-3 font-semibold text-neutral-600 text-center min-w-[110px]"
                          title={a.title}
                        >
                          <span className="block max-w-[108px] truncate text-[11px]">A{i + 1}: {a.title}</span>
                        </th>
                      ))}
                      <th className="border-r border-neutral-800 p-3 font-black text-primary text-center bg-primary/5 min-w-[90px]">
                        Avg. Score
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {students.map((student, idx) => {
                      const avgScore = getAvgScore(student.uid);
                      const submittedCount = totalSubmitted(student.uid);

                      return (
                        <tr key={student.uid} className="border-b border-neutral-100 hover:bg-neutral-50/60 transition-colors">
                          <td className="border-r border-neutral-200 p-3 text-center text-[10px] text-neutral-400 bg-neutral-50">
                            {idx + 1}
                          </td>
                          <td className="border-r border-neutral-200 p-3 font-mono text-neutral-600 text-[10px] sm:text-xs">
                            {student.studentId || <span className="text-neutral-300">N/A</span>}
                          </td>
                          <td className="border-r border-neutral-200 p-3 font-semibold text-neutral-900">
                            {student.name}
                          </td>
                          <td className="border-r border-neutral-200 p-3 text-center">
                            <span className={cn(
                              'inline-flex items-center gap-1 text-xs font-bold px-2 py-0.5 rounded-full',
                              submittedCount === sortedAssignments.length && sortedAssignments.length > 0
                                ? 'bg-emerald-50 text-emerald-600'
                                : submittedCount > 0
                                ? 'bg-amber-50 text-amber-600'
                                : 'bg-neutral-100 text-neutral-400',
                            )}>
                              {submittedCount}/{sortedAssignments.length}
                            </span>
                          </td>

                          {sortedAssignments.map(a => {
                            const sub = getSubmission(student.uid, a.id);
                            const isGraded = sub?.status === 'graded';
                            const cellKey = `${student.uid}_${a.id}`;
                            const isSaving = savingMark === cellKey;
                            const dispVal = cellValues[cellKey] ?? '';

                            return (
                              <td key={a.id} className="border-r border-neutral-200 p-0 text-center relative group">
                                <div className="relative flex items-center justify-center">
                                  <input
                                    type="number"
                                    min={0}
                                    max={10}
                                    step={0.5}
                                    value={dispVal}
                                    placeholder="—"
                                    onFocus={() => setEditingCell(cellKey)}
                                    onChange={e => {
                                      setCellValues(prev => ({ ...prev, [cellKey]: e.target.value }));
                                    }}
                                    onBlur={async e => {
                                      setEditingCell('');
                                      const v = parseFloat(e.target.value);
                                      if (!isNaN(v)) {
                                        await saveMark(student.uid, a.id, v);
                                      }
                                    }}
                                    className={cn(
                                      'w-full min-h-[38px] bg-transparent outline-none px-2 text-center font-mono text-xs sm:text-sm transition-colors',
                                      'focus:bg-primary/5 focus:ring-2 focus:ring-inset focus:ring-primary/30',
                                      dispVal !== ''
                                        ? isGraded
                                          ? 'text-emerald-700 font-bold'
                                          : 'text-amber-600'
                                        : 'text-neutral-400',
                                    )}
                                  />
                                  {isSaving && (
                                    <Loader2 className="absolute right-1 w-3 h-3 text-primary animate-spin pointer-events-none" />
                                  )}
                                  {/* Quick Review button on hover */}
                                  <button
                                    onClick={() => {
                                      setSelectedReviewAssignmentId(a.id);
                                      handleTabChange('review');
                                    }}
                                    className="absolute left-1 opacity-0 group-hover:opacity-100 p-1 rounded-md bg-white shadow-md border border-neutral-200 text-neutral-500 hover:text-primary transition-all z-10"
                                    title="Review Student Work"
                                  >
                                    <Eye className="w-3 h-3" />
                                  </button>
                                </div>
                              </td>
                            );
                          })}

                          <td className="border-r border-neutral-800 p-3 text-center font-black text-primary bg-primary/5 text-xs sm:text-sm">
                            {avgScore !== null ? avgScore : <span className="text-neutral-300 font-normal">—</span>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* Legend */}
            {students.length > 0 && (
              <div className="px-6 py-3 border-t border-neutral-100 bg-neutral-50 flex flex-wrap gap-x-5 gap-y-1.5 text-[11px] text-neutral-500">
                <span className="flex items-center gap-1.5 font-medium">
                  <span className="inline-block w-3 h-3 rounded-sm bg-emerald-100 border border-emerald-300" />
                  Graded (green text)
                </span>
                <span className="flex items-center gap-1.5 font-medium">
                  <span className="inline-block w-3 h-3 rounded-full bg-amber-100 border border-amber-300" />
                  Submitted, not graded (amber)
                </span>
                <span className="flex items-center gap-1.5 font-medium">
                  <span className="text-neutral-300 font-bold mr-0.5">—</span>
                  Not submitted
                </span>
                <span className="ml-auto text-neutral-400 italic">
                  Click cell to type marks (0-10) or click eye icon to review student work
                </span>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
