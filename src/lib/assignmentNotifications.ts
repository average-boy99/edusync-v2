import {
  collection,
  addDoc,
  query,
  where,
  orderBy,
  onSnapshot,
  doc,
  updateDoc,
  getDocs,
  writeBatch,
  Unsubscribe
} from 'firebase/firestore';
import { db } from './firebase';
import { AssignmentNotification } from '../types';

/**
 * Subscribes to real-time assignment notifications for a specific student.
 */
export function subscribeToAssignmentNotifications(
  studentId: string,
  callback: (notifications: AssignmentNotification[]) => void
): Unsubscribe {
  const q = query(
    collection(db, 'assignmentNotifications'),
    where('recipientId', '==', studentId),
    orderBy('createdAt', 'desc')
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const notifications = snapshot.docs.map(
        (docSnap) =>
          ({
            id: docSnap.id,
            ...docSnap.data()
          } as AssignmentNotification)
      );
      callback(notifications);
    },
    (error) => {
      console.error('Error subscribing to assignment notifications:', error);
      callback([]);
    }
  );
}

/**
 * Marks a single assignment notification as read.
 */
export async function markAssignmentNotificationRead(notificationId: string): Promise<void> {
  try {
    const docRef = doc(db, 'assignmentNotifications', notificationId);
    await updateDoc(docRef, { read: true });
  } catch (error) {
    console.error('Error marking assignment notification read:', error);
  }
}

/**
 * Marks all unread assignment notifications as read for a specific student.
 */
export async function markAllAssignmentNotificationsRead(studentId: string): Promise<void> {
  try {
    const q = query(
      collection(db, 'assignmentNotifications'),
      where('recipientId', '==', studentId),
      where('read', '==', false)
    );
    const snapshot = await getDocs(q);
    if (snapshot.empty) return;

    const batch = writeBatch(db);
    snapshot.docs.forEach((docSnap) => {
      batch.update(docSnap.ref, { read: true });
    });
    await batch.commit();
  } catch (error) {
    console.error('Error marking all assignment notifications read:', error);
  }
}

/**
 * Notifies all students enrolled in a course when a new assignment is posted.
 */
export async function notifyStudentsNewAssignment(params: {
  courseId: string;
  courseName: string;
  assignmentId: string;
  title: string;
  teacherName?: string;
  dueDate?: string | null;
  batchId?: string;
}): Promise<void> {
  try {
    const recipientUids = new Set<string>();

    // 1. Find students directly enrolled in this course
    const qCourses = query(
      collection(db, 'users'),
      where('courses', 'array-contains', params.courseId),
      where('role', '==', 'student')
    );
    const snapCourses = await getDocs(qCourses);
    snapCourses.docs.forEach((d) => recipientUids.add(d.id));

    // 2. If course is bound to a batch, also notify students in that batch
    if (params.batchId) {
      const qBatch = query(
        collection(db, 'users'),
        where('batchId', '==', params.batchId),
        where('role', '==', 'student')
      );
      const snapBatch = await getDocs(qBatch);
      snapBatch.docs.forEach((d) => recipientUids.add(d.id));
    }

    if (recipientUids.size === 0) return;

    const formattedDate = params.dueDate
      ? new Date(params.dueDate).toLocaleDateString('en-IN', {
          day: 'numeric',
          month: 'short',
          year: 'numeric'
        })
      : null;

    const message = `Teacher ${params.teacherName || ''} posted new assignment: "${params.title}" in ${
      params.courseName
    }.${formattedDate ? ` Deadline: ${formattedDate}.` : ''}`.replace(/\s+/g, ' ');

    const batch = writeBatch(db);
    recipientUids.forEach((uid) => {
      const notifRef = doc(collection(db, 'assignmentNotifications'));
      const notifData: Omit<AssignmentNotification, 'id'> = {
        recipientId: uid,
        assignmentId: params.assignmentId,
        courseId: params.courseId,
        courseName: params.courseName,
        teacherName: params.teacherName || 'Teacher',
        title: params.title,
        message,
        type: 'assignment_posted',
        read: false,
        createdAt: new Date().toISOString()
      };
      batch.set(notifRef, notifData);
    });

    await batch.commit();
  } catch (error) {
    console.error('Error notifying students about new assignment:', error);
  }
}

/**
 * Notifies a student when their assignment submission has been graded.
 */
export async function notifyStudentAssignmentGraded(params: {
  studentId: string;
  assignmentId: string;
  courseId: string;
  courseName: string;
  title: string;
  marks: number;
  maxMarks?: number;
  feedback?: string;
  teacherName?: string;
}): Promise<void> {
  try {
    const max = params.maxMarks ?? 10;
    const message = `Your assignment "${params.title}" in ${params.courseName} has been graded: ${params.marks}/${max} marks.${
      params.feedback ? ` Feedback: "${params.feedback}"` : ''
    }`;

    await addDoc(collection(db, 'assignmentNotifications'), {
      recipientId: params.studentId,
      assignmentId: params.assignmentId,
      courseId: params.courseId,
      courseName: params.courseName,
      teacherName: params.teacherName || 'Teacher',
      title: params.title,
      message,
      type: 'assignment_graded',
      marks: params.marks,
      maxMarks: max,
      feedback: params.feedback || '',
      read: false,
      createdAt: new Date().toISOString()
    });
  } catch (error) {
    console.error('Error notifying student about assignment grade:', error);
  }
}
