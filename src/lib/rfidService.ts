/**
 * rfidService.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Service layer for all RFID-hardware-related Firestore operations.
 *
 * Responsibilities:
 *  1. Generating 5-digit Room IDs that the ESP32 uses to find the active session.
 *  2. Persisting roomId + courseName on AttendanceSession documents at session start.
 *  3. Reading / writing rfidUid on user (student) documents for card registration.
 *  4. Querying RFID-sourced attendance records.
 *
 * Rules (from docs/rules.md):
 *  - All Firestore calls wrapped in try/catch with handleFirestoreError.
 *  - No direct Firestore calls from pages — pages call these service functions.
 *  - AI boundary: this service does NOT call Gemini.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import {
  collection, query, where, getDocs, doc, updateDoc, onSnapshot,
  Unsubscribe, limit
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import { UserProfile, AttendanceRecord } from '../types';

// ─── Room ID Generation ───────────────────────────────────────────────────────

/**
 * Generates a random 5-digit Room ID string (e.g. "04729").
 * Leading zeros are preserved — stored as string, not number.
 * The ESP32 sketch accepts exactly 5 digits entered via physical buttons.
 */
export function generateRoomId(): string {
  const n = Math.floor(Math.random() * 100000);
  return n.toString().padStart(5, '0');
}

/**
 * Writes the roomId and courseName onto an existing AttendanceSession document.
 * Call this immediately after createDoc so the ESP32 can find the session.
 *
 * @param sessionDocId  - Firestore doc ID of the attendanceSessions document
 * @param roomId        - 5-digit string (from generateRoomId())
 * @param courseName    - Human-readable course name for OLED display
 */
export async function attachRoomIdToSession(
  sessionDocId: string,
  roomId: string,
  courseName: string
): Promise<void> {
  try {
    const sessionRef = doc(db, 'attendanceSessions', sessionDocId);
    await updateDoc(sessionRef, { roomId, courseName });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, 'rfidService.attachRoomIdToSession');
    throw err;
  }
}

// ─── RFID Card Registration ───────────────────────────────────────────────────

/**
 * Saves an RFID card UID to a student's user document.
 * The ESP32 queries users collection by rfidUid to look up the student.
 *
 * @param studentUid - Firebase Auth UID of the student
 * @param rfidUid    - Hex string from the RFID card (e.g. "A3 4F 2B 11")
 */
export async function registerRfidCard(studentUid: string, rfidUid: string): Promise<void> {
  try {
    const userRef = doc(db, 'users', studentUid);
    // Normalize: uppercase, trim whitespace, collapse spaces
    const normalizedUid = rfidUid.trim().toUpperCase().replace(/\s+/g, ' ');
    await updateDoc(userRef, { rfidUid: normalizedUid });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, 'rfidService.registerRfidCard');
    throw err;
  }
}

/**
 * Removes the RFID card UID from a student's user document.
 * Used when a card is lost/stolen and needs to be deregistered.
 */
export async function deregisterRfidCard(studentUid: string): Promise<void> {
  try {
    const userRef = doc(db, 'users', studentUid);
    await updateDoc(userRef, { rfidUid: null });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, 'rfidService.deregisterRfidCard');
    throw err;
  }
}

/**
 * Checks whether an RFID UID is already registered to another student.
 * Returns the student profile if a conflict is found, null otherwise.
 * Used to prevent duplicate card assignments.
 *
 * @param rfidUid       - The UID to check for conflicts
 * @param excludeUid    - The UID of the student currently being updated (skip self-match)
 */
export async function findRfidConflict(
  rfidUid: string,
  excludeUid: string
): Promise<UserProfile | null> {
  try {
    const normalizedUid = rfidUid.trim().toUpperCase().replace(/\s+/g, ' ');
    const usersRef = collection(db, 'users');
    const q = query(usersRef, where('rfidUid', '==', normalizedUid), limit(2));
    const snap = await getDocs(q);
    for (const d of snap.docs) {
      if (d.id !== excludeUid) {
        return { uid: d.id, ...d.data() } as UserProfile;
      }
    }
    return null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, 'rfidService.findRfidConflict');
    throw err;
  }
}

// ─── RFID Attendance Records ──────────────────────────────────────────────────

/**
 * Subscribes to all RFID-sourced attendance records for a given course.
 * The ESP32 writes attendance with source: "rfid_hardware".
 * Returns an unsubscribe function.
 */
export function subscribeToRfidAttendance(
  courseId: string,
  onData: (records: AttendanceRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const attendanceRef = collection(db, 'attendance');
  const q = query(
    attendanceRef,
    where('courseId', '==', courseId),
    where('source', '==', 'rfid_hardware')
  );
  return onSnapshot(
    q,
    (snap) => {
      const records = snap.docs.map(d => ({ id: d.id, ...d.data() } as AttendanceRecord));
      onData(records);
    },
    (err) => {
      handleFirestoreError(err, OperationType.GET, 'rfidService.subscribeToRfidAttendance');
      onError?.(err);
    }
  );
}

/**
 * Fetches all students in a batch/course that have RFID cards registered.
 * Used by the admin RFID registration panel to show registration status.
 *
 * @param studentUids - Array of student UIDs to check
 */
export async function getStudentsWithRfidStatus(
  studentUids: string[]
): Promise<Map<string, string | null>> {
  const result = new Map<string, string | null>();
  if (studentUids.length === 0) return result;

  try {
    // Firestore `in` query supports up to 30 items. Chunk if needed.
    const chunks: string[][] = [];
    for (let i = 0; i < studentUids.length; i += 30) {
      chunks.push(studentUids.slice(i, i + 30));
    }
    for (const chunk of chunks) {
      const usersRef = collection(db, 'users');
      const q = query(usersRef, where('__name__', 'in', chunk.map(uid => uid)));
      const snap = await getDocs(q);
      snap.forEach(d => {
        const data = d.data();
        result.set(d.id, data.rfidUid ?? null);
      });
    }
    // Fill missing entries (students without Firestore docs)
    studentUids.forEach(uid => {
      if (!result.has(uid)) result.set(uid, null);
    });
    return result;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, 'rfidService.getStudentsWithRfidStatus');
    throw err;
  }
}
