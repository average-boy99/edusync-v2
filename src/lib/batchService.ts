/**
 * batchService.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Atomic helpers for the admin-controlled batch & classroom flow.
 *
 * Flow:
 *   1. Admin creates Batch (createBatch)
 *   2. Admin adds students to Batch (addStudentsToBatch / removeStudentFromBatch)
 *   3. Admin assigns teacher to a subject for the Batch (assignTeacherToSubject)
 *      → auto-creates Course doc
 *      → auto-enrolls all batch students
 *      → notifies teacher via hasNewAdminCourse flag
 * ─────────────────────────────────────────────────────────────────────────────
 */

import {
  collection, doc, setDoc, updateDoc, getDoc,
  arrayUnion, arrayRemove, writeBatch, deleteDoc,
} from 'firebase/firestore';
import { db } from './firebase';
import type { Batch, CourseAssignment, Course } from '../types';

// ─── Batch CRUD ──────────────────────────────────────────────────────────────

/**
 * Create a new batch. Does NOT auto-add students; call addStudentsToBatch separately.
 */
export async function createBatch(
  data: Omit<Batch, 'id' | 'studentIds' | 'createdAt'>,
): Promise<string> {
  const ref = doc(collection(db, 'batches'));
  const batch: Batch = {
    id: ref.id,
    ...data,
    studentIds: [],
    createdAt: new Date().toISOString(),
  };
  await setDoc(ref, batch);
  return ref.id;
}

/**
 * Add one or more students (by UID) to a batch.
 * Also writes batchId + batchName back onto each student's user doc.
 */
export async function addStudentsToBatch(
  batchId: string,
  batchName: string,
  studentUids: string[],
): Promise<void> {
  if (studentUids.length === 0) return;

  const wb = writeBatch(db);

  // Update batch doc — add UIDs to studentIds[]
  wb.update(doc(db, 'batches', batchId), {
    studentIds: arrayUnion(...studentUids),
  });

  // Update each student's user doc
  studentUids.forEach(uid => {
    wb.update(doc(db, 'users', uid), { batchId, batchName });
  });

  await wb.commit();
}

/**
 * Remove a single student from a batch.
 * Clears batchId / batchName from the student's user doc.
 */
export async function removeStudentFromBatch(
  batchId: string,
  studentUid: string,
): Promise<void> {
  const wb = writeBatch(db);
  wb.update(doc(db, 'batches', batchId), {
    studentIds: arrayRemove(studentUid),
  });
  wb.update(doc(db, 'users', studentUid), {
    batchId: null,
    batchName: null,
  });
  await wb.commit();
}

/**
 * Delete a batch entirely.
 * Does NOT cascade-remove students from enrolled courses — call unenrollBatchFromCourse first.
 */
export async function deleteBatch(batchId: string): Promise<void> {
  await deleteDoc(doc(db, 'batches', batchId));
}

// ─── Teacher Assignment → Course auto-creation ────────────────────────────────

/**
 * The main atomic operation:
 *  1. Write courseAssignments/{id}
 *  2. Write courses/{id} (adminCreated: true, isEnrollmentOpen: false)
 *  3. arrayUnion(courseId) on every batch student's user doc
 *  4. Set hasNewAdminCourse: true on the teacher's user doc
 *  5. Update assignment status → 'students_enrolled'
 *
 * Uses Firestore batched writes (max 500 ops).
 * For batches larger than ~490 students, splits into multiple commits.
 */
export async function assignTeacherToSubject(params: {
  adminUid: string;
  batchId: string;
  batchName: string;
  programId: string;
  semester: string;
  subjectName: string;
  subjectCode: string;
  teacherId: string;
  teacherName: string;
  sessionType: 'lecture' | 'lab' | 'tutorial';
}): Promise<{ assignmentId: string; courseId: string }> {
  const {
    adminUid, batchId, batchName, programId, semester,
    subjectName, subjectCode, teacherId, teacherName, sessionType,
  } = params;

  // 1 — Fetch batch to get student list
  const batchSnap = await getDoc(doc(db, 'batches', batchId));
  if (!batchSnap.exists()) throw new Error(`Batch ${batchId} not found`);
  const batchData = batchSnap.data() as Batch;
  const studentIds = batchData.studentIds ?? [];

  // 2 — Prepare Firestore refs
  const assignmentRef = doc(collection(db, 'courseAssignments'));
  const courseRef     = doc(collection(db, 'courses'));

  const now = new Date().toISOString();
  const joinCode = Math.random().toString(36).substring(2, 8).toUpperCase();

  const assignment: CourseAssignment = {
    id:          assignmentRef.id,
    programId,
    semester,
    batchId,
    batchName,
    subjectName,
    subjectCode,
    teacherId,
    teacherName,
    courseId:    courseRef.id,
    status:      'assigned',
    assignedBy:  adminUid,
    assignedAt:  now,
    sessionType,
  };

  const course: Course = {
    id:               courseRef.id,
    name:             subjectName,
    code:             subjectCode,
    description:      `${subjectName} — ${batchName} (Sem ${semester})`,
    teacherId,
    semester,
    joinCode,
    isSingleUseCode:  false,
    isCodeUsed:       false,
    isEnrollmentOpen: false, // admin-managed: no join-code entry for students
    adminCreated:     true,
    batchId,
    batchName,
    programId,
    sessionType,
    assignmentId:     assignmentRef.id,
  };

  // 3 — Write in batches of 490 ops (Firestore hard limit is 500)
  const OPS_PER_BATCH = 490;

  // First Firestore batch: write assignment + course + teacher notification
  let wb = writeBatch(db);
  wb.set(assignmentRef, assignment);
  wb.set(courseRef, course);
  wb.update(doc(db, 'users', teacherId), { hasNewAdminCourse: true });
  let opsInCurrentBatch = 3;

  for (const uid of studentIds) {
    if (opsInCurrentBatch >= OPS_PER_BATCH) {
      await wb.commit();
      wb = writeBatch(db);
      opsInCurrentBatch = 0;
    }
    wb.update(doc(db, 'users', uid), {
      courses: arrayUnion(courseRef.id),
    });
    opsInCurrentBatch++;
  }

  // 4 — Commit remaining ops + update assignment status
  wb.update(assignmentRef, { status: 'students_enrolled' });
  await wb.commit();

  return { assignmentId: assignmentRef.id, courseId: courseRef.id };
}

/**
 * Remove a course assignment: deletes the assignment doc and
 * clears teacherId on the Course doc.
 * Does NOT un-enroll students from the course (preserves attendance history).
 */
export async function unassignTeacher(
  assignmentId: string,
  courseId: string,
): Promise<void> {
  const wb = writeBatch(db);
  wb.delete(doc(db, 'courseAssignments', assignmentId));
  wb.update(doc(db, 'courses', courseId), { teacherId: '', assignmentId: null });
  await wb.commit();
}

// ─── Resource management ─────────────────────────────────────────────────────

/**
 * Claim a list of resources for an active attendance session.
 * Writes inUseByCourseId + teacher name + timestamp on each resource doc.
 */
export async function claimResources(params: {
  resourceIds: string[];
  courseId: string;
  teacherName: string;
  courseName: string;
}): Promise<void> {
  if (params.resourceIds.length === 0) return;
  const wb = writeBatch(db);
  const now = new Date().toISOString();
  params.resourceIds.forEach(rid => {
    wb.update(doc(db, 'roomResources', rid), {
      inUseByCourseId:    params.courseId,
      inUseByTeacherName: params.teacherName,
      inUseByCourseNme:   params.courseName,
      inUseSince:         now,
    });
  });
  await wb.commit();
}

/**
 * Release resources when a session ends.
 * Clears all inUse fields on each resource doc.
 */
export async function releaseResources(resourceIds: string[]): Promise<void> {
  if (resourceIds.length === 0) return;
  const wb = writeBatch(db);
  resourceIds.forEach(rid => {
    wb.update(doc(db, 'roomResources', rid), {
      inUseByCourseId:    null,
      inUseByTeacherName: null,
      inUseByCourseNme:   null,
      inUseSince:         null,
    });
  });
  await wb.commit();
}

/**
 * Force-release a resource (admin action from the resource board).
 */
export async function forceReleaseResource(resourceId: string): Promise<void> {
  await updateDoc(doc(db, 'roomResources', resourceId), {
    inUseByCourseId:    null,
    inUseByTeacherName: null,
    inUseByCourseNme:   null,
    inUseSince:         null,
  });
}
