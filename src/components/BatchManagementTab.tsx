import React, { useState, useEffect, useMemo } from 'react';
import { UserProfile, AcademicProgram, Batch } from '../types';
import { db } from '../lib/firebase';
import {
  collection, doc, setDoc, updateDoc, deleteDoc, onSnapshot,
  writeBatch, query, where, arrayUnion, arrayRemove
} from 'firebase/firestore';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import {
  GraduationCap, Plus, Users, ArrowRight, Trash2, CheckCircle2,
  AlertTriangle, Search, X, Check, Edit3, Sparkles, BookOpen, Layers, UserPlus, UserMinus
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

interface BatchManagementTabProps {
  programs: AcademicProgram[];
  profile: UserProfile | null;
  showTemporarySuccess: (msg: string) => void;
}

export default function BatchManagementTab({
  programs,
  profile,
  showTemporarySuccess,
}: BatchManagementTabProps) {
  // Batches state
  const [batches, setBatches] = useState<Batch[]>([]);
  const [loadingBatches, setLoadingBatches] = useState(true);

  // Students state (all students in institution)
  const [students, setStudents] = useState<UserProfile[]>([]);
  const [loadingStudents, setLoadingStudents] = useState(true);

  // Search & Filter
  const [searchQuery, setSearchQuery] = useState('');
  const [filterProgramId, setFilterProgramId] = useState<string>('all');

  // Modals
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [promotingBatch, setPromotingBatch] = useState<Batch | null>(null);
  const [managingBatch, setManagingBatch] = useState<Batch | null>(null);
  const [deletingBatch, setDeletingBatch] = useState<Batch | null>(null);

  // Action loading
  const [actionLoading, setActionLoading] = useState(false);

  // Subscribe to Batches
  useEffect(() => {
    const unsub = onSnapshot(collection(db, 'batches'), (snap) => {
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() } as Batch));
      // Sort newest first
      list.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
      setBatches(list);
      setLoadingBatches(false);
    }, (err) => {
      console.error('Error fetching batches:', err);
      setLoadingBatches(false);
    });
    return unsub;
  }, []);

  // Subscribe to Students
  useEffect(() => {
    const q = query(collection(db, 'users'), where('role', '==', 'student'));
    const unsub = onSnapshot(q, (snap) => {
      const list = snap.docs.map(d => ({ uid: d.id, ...d.data() } as UserProfile));
      setStudents(list);
      setLoadingStudents(false);
    }, (err) => {
      console.error('Error fetching students:', err);
      setLoadingStudents(false);
    });
    return unsub;
  }, []);

  // Filtered batches
  const filteredBatches = useMemo(() => {
    return batches.filter(b => {
      const matchProg = filterProgramId === 'all' || b.programId === filterProgramId;
      const matchSearch = !searchQuery.trim() ||
        b.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        b.programName.toLowerCase().includes(searchQuery.toLowerCase());
      return matchProg && matchSearch;
    });
  }, [batches, filterProgramId, searchQuery]);

  // Handle Promote Batch
  const handleConfirmPromote = async () => {
    if (!promotingBatch) return;
    setActionLoading(true);

    const nextSemester = promotingBatch.currentSemester + 1;
    if (nextSemester > promotingBatch.maxSemesters) {
      alert(`Cannot promote beyond maximum semester limit of ${promotingBatch.maxSemesters}`);
      setActionLoading(false);
      setPromotingBatch(null);
      return;
    }

    try {
      // 1. Update the Batch document
      const batchRef = doc(db, 'batches', promotingBatch.id);
      const isFinal = nextSemester === promotingBatch.maxSemesters;
      await updateDoc(batchRef, {
        currentSemester: nextSemester,
        status: isFinal ? 'graduated' : 'active',
        updatedAt: new Date().toISOString(),
      });

      // 2. Bulk update all student profiles in this batch
      const studentIds = promotingBatch.studentIds || [];
      if (studentIds.length > 0) {
        // Firestore writeBatch max 500 operations per batch
        const chunkSize = 400;
        for (let i = 0; i < studentIds.length; i += chunkSize) {
          const chunk = studentIds.slice(i, i + chunkSize);
          const wb = writeBatch(db);
          for (const sId of chunk) {
            wb.update(doc(db, 'users', sId), {
              semester: String(nextSemester),
            });
          }
          await wb.commit();
        }
      }

      showTemporarySuccess(
        `Promoted "${promotingBatch.name}" to Semester ${nextSemester}! (${studentIds.length} students updated)`
      );
      setPromotingBatch(null);
    } catch (err: any) {
      console.error('Failed to promote batch:', err);
      alert(`Promotion failed: ${err.message || 'Unknown error'}`);
    } finally {
      setActionLoading(false);
    }
  };

  // Handle Delete Batch
  const handleConfirmDelete = async () => {
    if (!deletingBatch) return;
    setActionLoading(true);
    try {
      // 1. Delete batch document
      await deleteDoc(doc(db, 'batches', deletingBatch.id));

      // 2. Clear batchId on enrolled students
      const studentIds = deletingBatch.studentIds || [];
      if (studentIds.length > 0) {
        const chunkSize = 400;
        for (let i = 0; i < studentIds.length; i += chunkSize) {
          const chunk = studentIds.slice(i, i + chunkSize);
          const wb = writeBatch(db);
          for (const sId of chunk) {
            wb.update(doc(db, 'users', sId), {
              batchId: null,
              batchName: null,
            });
          }
          await wb.commit();
        }
      }

      showTemporarySuccess(`Batch "${deletingBatch.name}" deleted`);
      setDeletingBatch(null);
    } catch (err: any) {
      console.error('Failed to delete batch:', err);
      alert(`Delete failed: ${err.message}`);
    } finally {
      setActionLoading(false);
    }
  };

  // Handle Remove Student from Batch
  const handleRemoveStudentFromBatch = async (batchId: string, studentId: string) => {
    try {
      const batchRef = doc(db, 'batches', batchId);
      await updateDoc(batchRef, {
        studentIds: arrayRemove(studentId)
      });
      await updateDoc(doc(db, 'users', studentId), {
        batchId: null,
        batchName: null,
      });
      showTemporarySuccess('Student removed from batch');
    } catch (err: any) {
      console.error('Error removing student:', err);
      alert(`Failed to remove student: ${err.message}`);
    }
  };

  // Handle Add Student to Batch
  const handleAddStudentToBatch = async (batch: Batch, student: UserProfile) => {
    try {
      const batchRef = doc(db, 'batches', batch.id);
      await updateDoc(batchRef, {
        studentIds: arrayUnion(student.uid)
      });
      await updateDoc(doc(db, 'users', student.uid), {
        batchId: batch.id,
        batchName: batch.name,
        semester: String(batch.currentSemester),
        course: batch.programName,
      });
      showTemporarySuccess(`Added ${student.name} to ${batch.name}`);
    } catch (err: any) {
      console.error('Error adding student to batch:', err);
      alert(`Failed to add student: ${err.message}`);
    }
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      {/* Top Banner / Controls */}
      <Card className="border-none shadow-sm rounded-3xl bg-white overflow-hidden">
        <CardContent className="p-6 sm:p-8">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 mb-1">
                <div className="w-9 h-9 rounded-xl bg-purple-100 text-purple-700 flex items-center justify-center font-bold">
                  <GraduationCap className="w-5 h-5" />
                </div>
                <h2 className="text-xl font-black tracking-tight text-neutral-900">
                  Student Batches & Cohorts
                </h2>
              </div>
              <p className="text-xs text-neutral-500 max-w-xl">
                Group students by academic programs (B.Tech, BCA, AI, etc.), assign roll numbers,
                and promote all students semester-by-semester up to their program limits.
              </p>
            </div>

            <div className="flex items-center gap-3">
              <Button
                onClick={() => setShowCreateModal(true)}
                className="bg-purple-600 hover:bg-purple-700 text-white rounded-2xl px-5 py-2.5 shadow-md shadow-purple-200 text-xs font-bold gap-2"
              >
                <Plus className="w-4 h-4" /> Create New Batch
              </Button>
            </div>
          </div>

          {/* Filter Bar */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-6 pt-6 border-t border-neutral-100">
            <div className="relative sm:col-span-2">
              <Search className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <Input
                placeholder="Search batches by name or program..."
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                className="pl-9 bg-neutral-50/80 border-neutral-200/80 rounded-2xl text-xs h-10"
              />
            </div>
            <Select value={filterProgramId} onValueChange={setFilterProgramId}>
              <SelectTrigger className="bg-neutral-50/80 border-neutral-200/80 rounded-2xl text-xs h-10">
                <SelectValue placeholder="Filter by Program" />
              </SelectTrigger>
              <SelectContent className="bg-white rounded-2xl">
                <SelectItem value="all">All Programs</SelectItem>
                {programs.map(prog => (
                  <SelectItem key={prog.id} value={prog.id}>
                    {prog.name} ({prog.semesters} Sems)
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </CardContent>
      </Card>

      {/* Batches Grid */}
      {loadingBatches ? (
        <div className="flex flex-col items-center justify-center py-20 bg-white rounded-3xl border border-neutral-100">
          <div className="w-10 h-10 border-4 border-purple-500 border-t-transparent rounded-full animate-spin mb-4" />
          <p className="text-xs font-bold text-neutral-400 font-mono uppercase tracking-widest">
            Loading Batches...
          </p>
        </div>
      ) : filteredBatches.length === 0 ? (
        <div className="text-center py-16 px-4 bg-white rounded-3xl border border-neutral-100 shadow-sm">
          <div className="w-16 h-16 rounded-3xl bg-purple-50 text-purple-600 flex items-center justify-center mx-auto mb-4">
            <GraduationCap className="w-8 h-8" />
          </div>
          <h3 className="text-base font-bold text-neutral-800">No Batches Found</h3>
          <p className="text-xs text-neutral-500 max-w-md mx-auto mt-1 mb-6">
            {batches.length === 0
              ? 'Create your first student batch to group students by degree program and manage bulk promotions.'
              : 'No batches match your search filter.'}
          </p>
          {batches.length === 0 && (
            <Button
              onClick={() => setShowCreateModal(true)}
              className="bg-purple-600 hover:bg-purple-700 text-white rounded-2xl px-5 text-xs font-bold gap-1.5"
            >
              <Plus className="w-4 h-4" /> Create First Batch
            </Button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {filteredBatches.map(batch => {
            const isAtMax = batch.currentSemester >= batch.maxSemesters;
            const pct = Math.min(100, Math.round((batch.currentSemester / batch.maxSemesters) * 100));
            const studentCount = batch.studentIds?.length || 0;

            return (
              <Card
                key={batch.id}
                className="border border-neutral-200/60 shadow-sm hover:shadow-md transition-all rounded-3xl bg-white overflow-hidden flex flex-col"
              >
                <div className="p-6 flex-1 flex flex-col justify-between space-y-4">
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <Badge
                        variant="secondary"
                        className="text-[10px] font-black uppercase tracking-wider font-mono px-2.5 py-0.5 rounded-full bg-purple-50 text-purple-700 border border-purple-200/50"
                      >
                        {batch.programName}
                      </Badge>
                      <Badge
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                          isAtMax
                            ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                            : 'bg-blue-100 text-blue-800 border-blue-200'
                        }`}
                      >
                        {isAtMax ? 'Graduated / Final' : 'Active'}
                      </Badge>
                    </div>

                    <h3 className="text-base font-black text-neutral-900 tracking-tight">
                      {batch.name}
                    </h3>
                    {(batch.startYear || batch.endYear) && (
                      <p className="text-[11px] text-neutral-400 font-mono mt-0.5">
                        Batch: {batch.startYear || '—'} – {batch.endYear || '—'}
                      </p>
                    )}
                  </div>

                  {/* Semester Progress */}
                  <div className="bg-neutral-50 p-3.5 rounded-2xl border border-neutral-100 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-neutral-700">
                        Semester {batch.currentSemester}
                        <span className="text-neutral-400 font-normal"> / {batch.maxSemesters}</span>
                      </span>
                      <span className="font-mono font-bold text-purple-600 text-[11px]">
                        {pct}% Completed
                      </span>
                    </div>
                    {/* Progress bar */}
                    <div className="w-full bg-neutral-200/70 h-2 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-500 ${
                          isAtMax ? 'bg-emerald-500' : 'bg-purple-600'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>

                  {/* Student Stats */}
                  <div className="flex items-center justify-between text-xs text-neutral-600 pt-1">
                    <span className="flex items-center gap-1.5 font-bold">
                      <Users className="w-4 h-4 text-purple-600" />
                      {studentCount} {studentCount === 1 ? 'Student' : 'Students'}
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setManagingBatch(batch)}
                      className="text-xs text-purple-600 hover:text-purple-700 hover:bg-purple-50 rounded-xl h-8 px-2.5"
                    >
                      View Students
                    </Button>
                  </div>
                </div>

                {/* Footer Actions */}
                <div className="bg-neutral-50/60 p-3.5 border-t border-neutral-100 flex items-center justify-between gap-2">
                  <Button
                    onClick={() => setPromotingBatch(batch)}
                    disabled={isAtMax}
                    size="sm"
                    className={`flex-1 rounded-xl text-xs font-bold h-9 gap-1.5 ${
                      isAtMax
                        ? 'bg-neutral-200 text-neutral-400 cursor-not-allowed'
                        : 'bg-purple-600 hover:bg-purple-700 text-white shadow-sm'
                    }`}
                  >
                    {isAtMax ? (
                      <>
                        <Check className="w-3.5 h-3.5" /> Max Semester Limit
                      </>
                    ) : (
                      <>
                        <ArrowRight className="w-3.5 h-3.5" /> Promote to Sem {batch.currentSemester + 1}
                      </>
                    )}
                  </Button>

                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setDeletingBatch(batch)}
                    className="h-9 w-9 p-0 rounded-xl text-neutral-400 hover:text-destructive hover:bg-destructive/5 hover:border-destructive/20 shrink-0"
                    title="Delete Batch"
                  >
                    <Trash2 className="w-4 h-4" />
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* CREATE BATCH MODAL */}
      {showCreateModal && (
        <CreateBatchModal
          programs={programs}
          allStudents={students}
          profile={profile}
          onClose={() => setShowCreateModal(false)}
          onSuccess={(batchName) => {
            setShowCreateModal(false);
            showTemporarySuccess(`Batch "${batchName}" created successfully!`);
          }}
        />
      )}

      {/* PROMOTE CONFIRMATION MODAL */}
      {promotingBatch && (
        <PromoteConfirmationModal
          batch={promotingBatch}
          loading={actionLoading}
          onClose={() => setPromotingBatch(null)}
          onConfirm={handleConfirmPromote}
        />
      )}

      {/* MANAGE BATCH STUDENTS MODAL */}
      {managingBatch && (
        <ManageBatchStudentsModal
          batch={managingBatch}
          allStudents={students}
          onClose={() => setManagingBatch(null)}
          onRemoveStudent={(studentId) => handleRemoveStudentFromBatch(managingBatch.id, studentId)}
          onAddStudent={(student) => handleAddStudentToBatch(managingBatch, student)}
        />
      )}

      {/* DELETE CONFIRMATION MODAL */}
      {deletingBatch && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => setDeletingBatch(null)} />
          <div className="relative bg-white rounded-3xl p-6 max-w-sm w-full shadow-2xl space-y-4 text-center">
            <div className="w-12 h-12 rounded-2xl bg-red-100 text-red-600 flex items-center justify-center mx-auto">
              <Trash2 className="w-6 h-6" />
            </div>
            <h3 className="text-base font-bold text-neutral-900">Delete Batch?</h3>
            <p className="text-xs text-neutral-500">
              Are you sure you want to delete <strong>{deletingBatch.name}</strong>?
              Enrolled students will have their batch assignment removed, but their accounts will remain intact.
            </p>
            <div className="flex gap-2 pt-2">
              <Button
                variant="outline"
                className="flex-1 rounded-xl text-xs"
                onClick={() => setDeletingBatch(null)}
                disabled={actionLoading}
              >
                Cancel
              </Button>
              <Button
                variant="destructive"
                className="flex-1 rounded-xl text-xs font-bold"
                onClick={handleConfirmDelete}
                disabled={actionLoading}
              >
                {actionLoading ? 'Deleting...' : 'Delete'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// CREATE BATCH MODAL
// ═══════════════════════════════════════════════════════════════════════════════

interface CreateBatchModalProps {
  programs: AcademicProgram[];
  allStudents: UserProfile[];
  profile: UserProfile | null;
  onClose: () => void;
  onSuccess: (batchName: string) => void;
}

function CreateBatchModal({
  programs,
  allStudents,
  profile,
  onClose,
  onSuccess,
}: CreateBatchModalProps) {
  const currentYear = new Date().getFullYear();

  const [selectedProgId, setSelectedProgId] = useState<string>(programs[0]?.id || '');
  const [selectedSem, setSelectedSem] = useState<number>(1);
  const [startYear, setStartYear] = useState<number>(currentYear);
  const [batchName, setBatchName] = useState<string>('');
  const [isNameCustomized, setIsNameCustomized] = useState(false);

  // Selected students
  const [selectedStudentIds, setSelectedStudentIds] = useState<Set<string>>(new Set());
  // Optional Roll No map: studentUid -> rollNo
  const [studentRollNos, setStudentRollNos] = useState<Record<string, string>>({});

  // Student list search & filter
  const [studentSearch, setStudentSearch] = useState('');
  const [filterType, setFilterType] = useState<'all' | 'unassigned' | 'selected'>('all');

  const [submitting, setSubmitting] = useState(false);

  const selectedProg = useMemo(() => {
    return programs.find(p => p.id === selectedProgId) || programs[0];
  }, [programs, selectedProgId]);

  const endYear = useMemo(() => {
    if (!selectedProg) return startYear + 4;
    const durationYears = Math.ceil((selectedProg.semesters || 8) / 2);
    return startYear + durationYears;
  }, [selectedProg, startYear]);

  // Auto-generate batch name when program, start year, or end year changes (unless user typed custom)
  useEffect(() => {
    if (!isNameCustomized && selectedProg) {
      setBatchName(`${selectedProg.name} ${startYear}–${endYear}`);
    }
  }, [selectedProg, startYear, endYear, isNameCustomized]);

  // Filter students
  const filteredStudents = useMemo(() => {
    return allStudents.filter(s => {
      // Search
      const matchSearch = !studentSearch.trim() ||
        s.name.toLowerCase().includes(studentSearch.toLowerCase()) ||
        s.email.toLowerCase().includes(studentSearch.toLowerCase()) ||
        (s.studentId && s.studentId.toLowerCase().includes(studentSearch.toLowerCase()));

      // Filter type
      if (filterType === 'unassigned') {
        return matchSearch && !s.batchId;
      }
      if (filterType === 'selected') {
        return matchSearch && selectedStudentIds.has(s.uid);
      }
      return matchSearch;
    });
  }, [allStudents, studentSearch, filterType, selectedStudentIds]);

  const handleToggleSelectAll = () => {
    const allFilteredIds = filteredStudents.map(s => s.uid);
    const allSelected = allFilteredIds.every(id => selectedStudentIds.has(id));

    setSelectedStudentIds(prev => {
      const next = new Set(prev);
      if (allSelected) {
        allFilteredIds.forEach(id => next.delete(id));
      } else {
        allFilteredIds.forEach(id => next.add(id));
      }
      return next;
    });
  };

  const handleToggleStudent = (uid: string) => {
    setSelectedStudentIds(prev => {
      const next = new Set(prev);
      if (next.has(uid)) next.delete(uid);
      else next.add(uid);
      return next;
    });
  };

  const handleRollNoChange = (uid: string, value: string) => {
    setStudentRollNos(prev => ({ ...prev, [uid]: value }));
  };

  const handleCreateBatch = async () => {
    if (!selectedProg) {
      alert('Please select an Academic Program');
      return;
    }
    if (!batchName.trim()) {
      alert('Please enter a Batch Name');
      return;
    }
    setSubmitting(true);

    try {
      const batchRef = doc(collection(db, 'batches'));
      const studentIdArray: string[] = Array.from(selectedStudentIds);

      const newBatch: Batch = {
        id: batchRef.id,
        name: batchName.trim(),
        programId: selectedProg.id,
        programName: selectedProg.name,
        currentSemester: Number(selectedSem),
        maxSemesters: selectedProg.semesters || 8,
        studentIds: studentIdArray,
        startYear,
        endYear,
        status: 'active',
        createdAt: new Date().toISOString(),
        createdBy: profile?.uid || 'admin',
      };

      // 1. Save Batch document
      await setDoc(batchRef, newBatch);

      // 2. Bulk update selected students
      if (studentIdArray.length > 0) {
        const chunkSize = 400;
        for (let i = 0; i < studentIdArray.length; i += chunkSize) {
          const chunk = studentIdArray.slice(i, i + chunkSize);
          const wb = writeBatch(db);
          for (const sId of chunk) {
            const userRef = doc(db, 'users', sId);
            const updates: any = {
              batchId: batchRef.id,
              batchName: batchName.trim(),
              semester: String(selectedSem),
              course: selectedProg.name,
            };
            // Optional roll number update if typed
            if (studentRollNos[sId] && studentRollNos[sId].trim()) {
              updates.studentId = studentRollNos[sId].trim();
            }
            wb.update(userRef, updates);
          }
          await wb.commit();
        }
      }

      onSuccess(newBatch.name);
    } catch (err: any) {
      console.error('Failed to create batch:', err);
      alert(`Creation failed: ${err.message || 'Unknown error'}`);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={onClose} />
      <div className="relative bg-white rounded-3xl shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden z-10">
        {/* Header */}
        <div className="p-6 border-b border-neutral-100 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-purple-100 text-purple-700 flex items-center justify-center font-bold">
              <GraduationCap className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-black text-neutral-900">Create New Student Batch</h3>
              <p className="text-[11px] text-neutral-500">Group students into a program cohort and set semester</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full flex items-center justify-center text-neutral-400 hover:text-neutral-700 hover:bg-neutral-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto space-y-5 flex-1">
          {/* Top Form Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* Program Selection */}
            <div className="space-y-1">
              <label className="text-[10px] font-black uppercase tracking-wider font-mono text-neutral-500">
                Academic Program *
              </label>
              <Select value={selectedProgId} onValueChange={(val) => { setSelectedProgId(val); setIsNameCustomized(false); }}>
                <SelectTrigger className="rounded-xl text-xs h-10">
                  <SelectValue placeholder="Select Program" />
                </SelectTrigger>
                <SelectContent className="bg-white rounded-xl">
                  {programs.map(prog => (
                    <SelectItem key={prog.id} value={prog.id}>
                      {prog.name} ({prog.semesters} Semesters)
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Starting Semester */}
            <div className="space-y-1">
              <label className="text-[10px] font-black uppercase tracking-wider font-mono text-neutral-500">
                Starting Semester *
              </label>
              <Select
                value={String(selectedSem)}
                onValueChange={(val) => setSelectedSem(Number(val))}
              >
                <SelectTrigger className="rounded-xl text-xs h-10">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="bg-white rounded-xl">
                  {selectedProg && Array.from({ length: selectedProg.semesters || 8 }, (_, i) => i + 1).map(s => (
                    <SelectItem key={s} value={String(s)}>
                      Semester {s} {s === 1 ? '(Freshmen)' : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Batch Name */}
            <div className="space-y-1 sm:col-span-2">
              <div className="flex items-center justify-between">
                <label className="text-[10px] font-black uppercase tracking-wider font-mono text-neutral-500">
                  Batch Name / Label *
                </label>
                <span className="text-[10px] text-neutral-400">e.g. B.Tech CSE 2024–2028</span>
              </div>
              <Input
                value={batchName}
                onChange={e => { setBatchName(e.target.value); setIsNameCustomized(true); }}
                placeholder="e.g. B.Tech CSE 2024–2028"
                className="rounded-xl text-xs h-10"
              />
            </div>

            {/* Start Year & End Year */}
            <div className="space-y-1">
              <label className="text-[10px] font-black uppercase tracking-wider font-mono text-neutral-500">
                Start Year
              </label>
              <Input
                type="number"
                value={startYear}
                onChange={e => { setStartYear(Number(e.target.value) || currentYear); setIsNameCustomized(false); }}
                className="rounded-xl text-xs h-10 font-mono"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[10px] font-black uppercase tracking-wider font-mono text-neutral-500">
                End Year (Calculated)
              </label>
              <Input
                type="number"
                value={endYear}
                readOnly
                className="rounded-xl text-xs h-10 font-mono bg-neutral-50 text-neutral-600"
              />
            </div>
          </div>

          {/* Student Selection Section */}
          <div className="space-y-3 pt-4 border-t border-neutral-100">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h4 className="text-xs font-black uppercase tracking-wider font-mono text-neutral-800">
                  Select Students for this Batch ({selectedStudentIds.size} selected)
                </h4>
                <p className="text-[11px] text-neutral-400">
                  Select all students who belong to this batch. You can optionally assign roll numbers below.
                </p>
              </div>

              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleToggleSelectAll}
                  className="rounded-xl text-xs h-8 px-3"
                >
                  {filteredStudents.length > 0 && filteredStudents.every(s => selectedStudentIds.has(s.uid))
                    ? 'Deselect Filtered'
                    : 'Select All Filtered'}
                </Button>
              </div>
            </div>

            {/* Student Search & Quick Filter */}
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <Input
                  placeholder="Search students by name, email, roll no..."
                  value={studentSearch}
                  onChange={e => setStudentSearch(e.target.value)}
                  className="pl-8 text-xs h-9 rounded-xl"
                />
              </div>

              <div className="flex gap-1 bg-neutral-100 p-1 rounded-xl shrink-0">
                <button
                  type="button"
                  onClick={() => setFilterType('all')}
                  className={`px-3 py-1 rounded-lg text-[11px] font-bold transition-all ${
                    filterType === 'all' ? 'bg-white text-neutral-900 shadow-sm' : 'text-neutral-500'
                  }`}
                >
                  All ({allStudents.length})
                </button>
                <button
                  type="button"
                  onClick={() => setFilterType('unassigned')}
                  className={`px-3 py-1 rounded-lg text-[11px] font-bold transition-all ${
                    filterType === 'unassigned' ? 'bg-white text-purple-700 shadow-sm' : 'text-neutral-500'
                  }`}
                >
                  Unassigned ({allStudents.filter(s => !s.batchId).length})
                </button>
                <button
                  type="button"
                  onClick={() => setFilterType('selected')}
                  className={`px-3 py-1 rounded-lg text-[11px] font-bold transition-all ${
                    filterType === 'selected' ? 'bg-white text-emerald-700 shadow-sm' : 'text-neutral-500'
                  }`}
                >
                  Selected ({selectedStudentIds.size})
                </button>
              </div>
            </div>

            {/* Students Table */}
            <div className="border border-neutral-200/80 rounded-2xl overflow-hidden max-h-72 overflow-y-auto">
              {filteredStudents.length === 0 ? (
                <div className="p-8 text-center text-xs text-neutral-400">
                  No students found matching your search.
                </div>
              ) : (
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-neutral-50 sticky top-0 border-b border-neutral-200/80 z-10">
                    <tr>
                      <th className="p-3 w-10 text-center">
                        <input
                          type="checkbox"
                          checked={filteredStudents.length > 0 && filteredStudents.every(s => selectedStudentIds.has(s.uid))}
                          onChange={handleToggleSelectAll}
                          className="rounded border-neutral-300 text-purple-600 focus:ring-purple-500 cursor-pointer"
                        />
                      </th>
                      <th className="p-3 font-bold text-neutral-600">Student</th>
                      <th className="p-3 font-bold text-neutral-600">Current Status</th>
                      <th className="p-3 font-bold text-neutral-600">Roll No (Optional)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    {filteredStudents.map(student => {
                      const isSelected = selectedStudentIds.has(student.uid);
                      const currentRollNo = studentRollNos[student.uid] ?? (student.studentId || '');

                      return (
                        <tr
                          key={student.uid}
                          className={`hover:bg-purple-50/30 transition-colors ${
                            isSelected ? 'bg-purple-50/20' : ''
                          }`}
                        >
                          <td className="p-3 text-center">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => handleToggleStudent(student.uid)}
                              className="rounded border-neutral-300 text-purple-600 focus:ring-purple-500 cursor-pointer"
                            />
                          </td>
                          <td className="p-3">
                            <div className="flex items-center gap-2.5">
                              <div className="w-7 h-7 rounded-full bg-neutral-200 text-neutral-700 font-bold flex items-center justify-center text-[10px] shrink-0">
                                {student.name?.charAt(0)?.toUpperCase() || '?'}
                              </div>
                              <div className="min-w-0">
                                <p className="font-bold text-neutral-900 truncate">{student.name}</p>
                                <p className="text-[10px] text-neutral-400 truncate">{student.email}</p>
                              </div>
                            </div>
                          </td>
                          <td className="p-3">
                            {student.batchName ? (
                              <Badge variant="outline" className="text-[10px] font-mono text-neutral-600">
                                In: {student.batchName}
                              </Badge>
                            ) : (
                              <span className="text-[10px] text-emerald-600 font-bold">Unassigned</span>
                            )}
                          </td>
                          <td className="p-3">
                            <Input
                              placeholder="e.g. 2101234"
                              value={currentRollNo}
                              onChange={e => handleRollNoChange(student.uid, e.target.value)}
                              className="h-7 text-[11px] rounded-lg w-32 font-mono"
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>

        {/* Modal Footer */}
        <div className="p-4 bg-neutral-50 border-t border-neutral-100 flex items-center justify-between">
          <span className="text-xs text-neutral-500 font-mono">
            {selectedStudentIds.size} students will be added to this batch
          </span>
          <div className="flex gap-2">
            <Button
              variant="outline"
              onClick={onClose}
              disabled={submitting}
              className="rounded-xl text-xs"
            >
              Cancel
            </Button>
            <Button
              onClick={handleCreateBatch}
              disabled={submitting}
              className="bg-purple-600 hover:bg-purple-700 text-white rounded-xl text-xs font-bold px-5"
            >
              {submitting ? 'Creating Batch...' : 'Create Batch'}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// PROMOTE CONFIRMATION MODAL
// ═══════════════════════════════════════════════════════════════════════════════

interface PromoteConfirmationModalProps {
  batch: Batch;
  loading: boolean;
  onClose: () => void;
  onConfirm: () => void;
}

function PromoteConfirmationModal({
  batch,
  loading,
  onClose,
  onConfirm,
}: PromoteConfirmationModalProps) {
  const nextSem = batch.currentSemester + 1;
  const isFinalSem = nextSem === batch.maxSemesters;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={onClose} />
      <div className="relative bg-white rounded-3xl p-6 max-w-md w-full shadow-2xl space-y-5 text-center z-10">
        <div className="w-14 h-14 rounded-3xl bg-purple-100 text-purple-700 flex items-center justify-center mx-auto shadow-inner">
          <ArrowRight className="w-7 h-7" />
        </div>

        <div>
          <h3 className="text-base font-black text-neutral-900">
            Promote Batch to Next Semester?
          </h3>
          <p className="text-xs text-neutral-500 mt-1">
            You are about to promote all enrolled students in <strong>{batch.name}</strong>.
          </p>
        </div>

        {/* Visual Promotion Step */}
        <div className="bg-neutral-50 p-4 rounded-2xl border border-neutral-100 flex items-center justify-around">
          <div className="text-center">
            <span className="text-[10px] font-mono text-neutral-400 uppercase tracking-widest block">Current</span>
            <span className="text-base font-black text-neutral-700">Semester {batch.currentSemester}</span>
          </div>
          <div className="text-purple-600 font-bold text-xl">➔</div>
          <div className="text-center">
            <span className="text-[10px] font-mono text-purple-600 uppercase tracking-widest block font-bold">New</span>
            <span className="text-base font-black text-purple-700">Semester {nextSem}</span>
          </div>
        </div>

        <div className="text-left bg-purple-50/50 p-3.5 rounded-2xl border border-purple-100 text-[11px] text-purple-900 space-y-1">
          <p className="font-bold flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-purple-600 shrink-0" />
            {batch.studentIds?.length || 0} students will be updated to Semester {nextSem}.
          </p>
          <p className="text-purple-700">
            Program limit: Maximum of {batch.maxSemesters} semesters.
            {isFinalSem && ' This promotion will advance students to their final graduating semester.'}
          </p>
        </div>

        <div className="flex gap-2 pt-2">
          <Button
            variant="outline"
            className="flex-1 rounded-xl text-xs"
            onClick={onClose}
            disabled={loading}
          >
            Cancel
          </Button>
          <Button
            className="flex-1 rounded-xl text-xs font-bold bg-purple-600 hover:bg-purple-700 text-white"
            onClick={onConfirm}
            disabled={loading}
          >
            {loading ? 'Promoting...' : `Confirm & Promote to Sem ${nextSem}`}
          </Button>
        </div>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// MANAGE BATCH STUDENTS MODAL
// ═══════════════════════════════════════════════════════════════════════════════

interface ManageBatchStudentsModalProps {
  batch: Batch;
  allStudents: UserProfile[];
  onClose: () => void;
  onRemoveStudent: (studentId: string) => void;
  onAddStudent: (student: UserProfile) => void;
}

function ManageBatchStudentsModal({
  batch,
  allStudents,
  onClose,
  onRemoveStudent,
  onAddStudent,
}: ManageBatchStudentsModalProps) {
  const [activeTab, setActiveTab] = useState<'current' | 'add'>('current');
  const [search, setSearch] = useState('');

  const enrolledStudents = useMemo(() => {
    const ids = new Set(batch.studentIds || []);
    return allStudents.filter(s => ids.has(s.uid));
  }, [allStudents, batch.studentIds]);

  const unassignedStudents = useMemo(() => {
    const ids = new Set(batch.studentIds || []);
    return allStudents.filter(s => !ids.has(s.uid) && !s.batchId);
  }, [allStudents, batch.studentIds]);

  const displayedStudents = activeTab === 'current' ? enrolledStudents : unassignedStudents;
  const filtered = displayedStudents.filter(s => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return s.name.toLowerCase().includes(q) ||
      s.email.toLowerCase().includes(q) ||
      (s.studentId && s.studentId.toLowerCase().includes(q));
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={onClose} />
      <div className="relative bg-white rounded-3xl shadow-2xl w-full max-w-2xl max-h-[85vh] flex flex-col overflow-hidden z-10">
        {/* Header */}
        <div className="p-6 border-b border-neutral-100 flex items-center justify-between">
          <div>
            <div className="flex items-center gap-2">
              <Badge className="text-[10px] font-mono bg-purple-100 text-purple-700">
                {batch.programName} · Sem {batch.currentSemester}
              </Badge>
            </div>
            <h3 className="text-base font-black text-neutral-900 mt-1">
              Students in {batch.name}
            </h3>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full flex items-center justify-center text-neutral-400 hover:text-neutral-700 hover:bg-neutral-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tab Controls & Search */}
        <div className="p-4 bg-neutral-50 border-b border-neutral-100 flex flex-col sm:flex-row gap-3 items-center justify-between">
          <div className="flex gap-1 bg-white p-1 rounded-xl border border-neutral-200/70 shrink-0 w-full sm:w-auto">
            <button
              onClick={() => setActiveTab('current')}
              className={`flex-1 sm:flex-none px-4 py-1.5 rounded-lg text-xs font-bold transition-all ${
                activeTab === 'current'
                  ? 'bg-purple-600 text-white shadow-sm'
                  : 'text-neutral-500 hover:text-neutral-900'
              }`}
            >
              Enrolled ({enrolledStudents.length})
            </button>
            <button
              onClick={() => setActiveTab('add')}
              className={`flex-1 sm:flex-none px-4 py-1.5 rounded-lg text-xs font-bold transition-all ${
                activeTab === 'add'
                  ? 'bg-purple-600 text-white shadow-sm'
                  : 'text-neutral-500 hover:text-neutral-900'
              }`}
            >
              + Add Students ({unassignedStudents.length})
            </button>
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <Input
              placeholder="Search..."
              value={search}
              onChange={e => setSearch(e.target.value)}
              className="pl-8 text-xs h-8 rounded-xl bg-white"
            />
          </div>
        </div>

        {/* Student List */}
        <div className="p-4 overflow-y-auto flex-1 divide-y divide-neutral-100">
          {filtered.length === 0 ? (
            <div className="p-12 text-center text-xs text-neutral-400">
              {activeTab === 'current'
                ? 'No students currently in this batch.'
                : 'No unassigned students available to add.'}
            </div>
          ) : (
            filtered.map(student => (
              <div key={student.uid} className="py-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-8 h-8 rounded-full bg-purple-100 text-purple-700 font-bold flex items-center justify-center text-xs shrink-0">
                    {student.name?.charAt(0)?.toUpperCase() || '?'}
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-neutral-900 truncate">{student.name}</p>
                    <p className="text-[10px] text-neutral-400 truncate">{student.email}</p>
                    {student.studentId && (
                      <span className="text-[10px] text-neutral-500 font-mono">
                        Roll: {student.studentId}
                      </span>
                    )}
                  </div>
                </div>

                <div>
                  {activeTab === 'current' ? (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => onRemoveStudent(student.uid)}
                      className="rounded-xl text-xs h-8 text-red-600 hover:bg-red-50 border-neutral-200"
                    >
                      <UserMinus className="w-3.5 h-3.5 mr-1" /> Remove
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      onClick={() => onAddStudent(student)}
                      className="bg-purple-600 hover:bg-purple-700 text-white rounded-xl text-xs h-8"
                    >
                      <UserPlus className="w-3.5 h-3.5 mr-1" /> Add to Batch
                    </Button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>

        {/* Footer */}
        <div className="p-4 bg-neutral-50 border-t border-neutral-100 flex justify-end">
          <Button variant="outline" onClick={onClose} className="rounded-xl text-xs">
            Close
          </Button>
        </div>
      </div>
    </div>
  );
}
