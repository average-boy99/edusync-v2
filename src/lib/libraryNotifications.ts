import { BookIssue, LibraryNotification } from '../types';
import { db } from './firebase';
import { 
  collection, 
  query, 
  where, 
  getDocs, 
  addDoc, 
  updateDoc, 
  doc, 
  orderBy, 
  onSnapshot, 
  Unsubscribe,
  writeBatch
} from 'firebase/firestore';
import { differenceInCalendarDays, format } from 'date-fns';

const EMAILJS_SERVICE_ID = import.meta.env.VITE_EMAILJS_SERVICE_ID || '';
const EMAILJS_TEMPLATE_ID = import.meta.env.VITE_EMAILJS_TEMPLATE_ID || '';
const EMAILJS_PUBLIC_KEY = import.meta.env.VITE_EMAILJS_PUBLIC_KEY || '';

/**
 * Sends a library notification email using EmailJS REST API.
 */
export async function sendLibraryEmail(params: {
  recipientEmail: string;
  studentName: string;
  bookTitle: string;
  bookAuthors: string[];
  dueDate: string;
  daysLeft?: number;
  type: LibraryNotification['type'];
  fineAmount?: number;
  overdueDays?: number;
}): Promise<boolean> {
  if (!EMAILJS_SERVICE_ID || !EMAILJS_TEMPLATE_ID || !EMAILJS_PUBLIC_KEY) {
    console.warn('EmailJS configuration is missing. Cannot send library email.');
    return false;
  }

  const { recipientEmail, studentName, bookTitle, bookAuthors, dueDate, daysLeft = 0, type, fineAmount } = params;
  const authorsStr = bookAuthors.join(', ');

  let message = '';
  switch (type) {
    case 'book_issued':
      message = `Dear ${studentName}, the book '${bookTitle}' by ${authorsStr} has been issued to you. Return within 15 days (Due: ${dueDate}).`;
      break;
    case 'due_reminder':
      message = `Dear ${studentName}, reminder: '${bookTitle}' by ${authorsStr} is due in ${daysLeft} days (${dueDate}). Please return it on time.`;
      break;
    case 'overdue_alert': {
      const overdueDays = Math.abs(daysLeft);
      const fine = fineAmount !== undefined ? fineAmount : overdueDays * 2;
      message = `Dear ${studentName}, '${bookTitle}' by ${authorsStr} is overdue by ${overdueDays} days! A fine of ₹2/day applies (Current fine: ₹${fine}). Please return it immediately.`;
      break;
    }
    case 'book_reissued':
      message = `Dear ${studentName}, '${bookTitle}' by ${authorsStr} has been reissued. New due date: ${dueDate}. You have 15 days to return.`;
      break;
    case 'book_returned':
      message = `Dear ${studentName}, '${bookTitle}' by ${authorsStr} has been returned successfully.${fineAmount ? ` Overdue fine: ₹${fineAmount} (Paid).` : ''}`;
      break;
    default:
      message = `Library notification regarding '${bookTitle}'.`;
  }

  const payload = {
    service_id: EMAILJS_SERVICE_ID,
    template_id: EMAILJS_TEMPLATE_ID,
    user_id: EMAILJS_PUBLIC_KEY,
    template_params: {
      to_email: recipientEmail,
      student_name: studentName,
      book_title: bookTitle,
      book_authors: authorsStr,
      due_date: dueDate,
      days_left: daysLeft,
      message_type: type,
      message: message,
    }
  };

  try {
    const response = await fetch('https://api.emailjs.com/api/v1.0/email/send', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    if (response.ok) {
      return true;
    } else {
      const errorText = await response.text();
      console.warn('Failed to send library email:', errorText);
      return false;
    }
  } catch (error) {
    console.error('Error sending library email:', error);
    return false;
  }
}

/**
 * Creates an in-app library notification and attempts to send an email.
 */
export async function createLibraryNotification(params: {
  recipientId: string;
  recipientEmail: string;
  studentName: string;
  bookTitle: string;
  bookAuthors: string[];
  dueDate: string;
  daysLeft?: number;
  type: LibraryNotification['type'];
  fineAmount?: number;
  overdueDays?: number;
}): Promise<void> {
  try {
    const emailSent = await sendLibraryEmail(params);

    const authorsStr = params.bookAuthors.join(', ');
    let message = '';
    switch (params.type) {
      case 'book_issued':
        message = `Dear ${params.studentName}, the book '${params.bookTitle}' by ${authorsStr} has been issued to you. Return within 15 days (Due: ${params.dueDate}).`;
        break;
      case 'due_reminder':
        message = `Dear ${params.studentName}, reminder: '${params.bookTitle}' by ${authorsStr} is due in ${params.daysLeft ?? 0} days (${params.dueDate}). Please return it on time.`;
        break;
      case 'overdue_alert': {
        const overdueDays = Math.abs(params.daysLeft ?? 0);
        const fine = params.fineAmount !== undefined ? params.fineAmount : overdueDays * 2;
        message = `Dear ${params.studentName}, '${params.bookTitle}' by ${authorsStr} is overdue by ${overdueDays} days! A late fine of ₹2/day applies (Current fine: ₹${fine}). Please return it immediately.`;
        break;
      }
      case 'book_reissued':
        message = `Dear ${params.studentName}, '${params.bookTitle}' by ${authorsStr} has been reissued. New due date: ${params.dueDate}. You have 15 days to return.`;
        break;
      case 'book_returned':
        message = `Dear ${params.studentName}, '${params.bookTitle}' by ${authorsStr} has been returned successfully.${params.fineAmount ? ` Total overdue fine: ₹${params.fineAmount} (Paid).` : ''}`;
        break;
      default:
        message = `Library notification regarding '${params.bookTitle}'.`;
    }

    const notificationData = {
      recipientId: params.recipientId,
      recipientEmail: params.recipientEmail,
      studentName: params.studentName,
      type: params.type,
      bookTitle: params.bookTitle,
      bookAuthors: params.bookAuthors,
      dueDate: params.dueDate,
      daysLeft: params.daysLeft ?? null,
      fineAmount: params.fineAmount ?? null,
      message,
      read: false,
      sentViaEmail: emailSent,
      createdAt: new Date().toISOString()
    };

    await addDoc(collection(db, 'libraryNotifications'), notificationData);
  } catch (error) {
    console.error('Error creating library notification:', error);
  }
}

/**
 * Subscribes to a student's library notifications in real-time.
 */
export function subscribeToNotifications(
  studentId: string,
  callback: (notifications: LibraryNotification[]) => void
): Unsubscribe {
  const q = query(
    collection(db, 'libraryNotifications'),
    where('recipientId', '==', studentId),
    orderBy('createdAt', 'desc')
  );

  return onSnapshot(q, (snapshot) => {
    const notifications = snapshot.docs.map(doc => ({
      id: doc.id,
      ...doc.data()
    })) as LibraryNotification[];
    callback(notifications);
  }, (error) => {
    console.error("Error subscribing to notifications:", error);
    callback([]);
  });
}

/**
 * Marks a specific library notification as read.
 */
export async function markNotificationRead(notificationId: string): Promise<void> {
  try {
    const docRef = doc(db, 'libraryNotifications', notificationId);
    await updateDoc(docRef, { read: true });
  } catch (error) {
    console.error("Error marking notification read:", error);
  }
}

/**
 * Marks all unread library notifications as read for a specific student.
 */
export async function markAllNotificationsRead(studentId: string): Promise<void> {
  try {
    const q = query(
      collection(db, 'libraryNotifications'),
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
    console.error("Error marking all notifications read:", error);
  }
}

/**
 * Gets the total number of unread library notifications for a student.
 */
export async function getUnreadCount(studentId: string): Promise<number> {
  try {
    const q = query(
      collection(db, 'libraryNotifications'),
      where('recipientId', '==', studentId),
      where('read', '==', false)
    );
    const snapshot = await getDocs(q);
    return snapshot.size;
  } catch (error) {
    console.error("Error getting unread count:", error);
    return 0;
  }
}

/**
 * Checks for upcoming due dates or overdues and creates reminders for the relevant students.
 */
export async function checkAndCreateReminders(teacherCourseIds: string[]): Promise<void> {
  if (!teacherCourseIds || teacherCourseIds.length === 0) return;

  try {
    const batchSize = 10;
    
    for (let i = 0; i < teacherCourseIds.length; i += batchSize) {
      const batchCourses = teacherCourseIds.slice(i, i + batchSize);
      
      const q = query(
        collection(db, 'bookIssues'),
        where('status', 'in', ['issued', 'reissued'])
      );

      const snapshot = await getDocs(q);
      const now = new Date();
      const todayStr = format(now, 'yyyy-MM-dd');

      for (const docSnap of snapshot.docs) {
        const issue = docSnap.data() as BookIssue;
        
        // Filter by courses in current batch
        if (!batchCourses.includes(issue.courseId)) continue;
        if (!issue.dueDate) continue;

        const due = new Date(issue.dueDate);
        const daysLeft = differenceInCalendarDays(due, now);
        
        let type: LibraryNotification['type'] | null = null;

        if (daysLeft <= 2 && daysLeft > 0) {
          type = 'due_reminder';
        } else if (daysLeft < 0) {
          type = 'overdue_alert';
        }

        if (type) {
          // Prevent sending the same notification multiple times in a day
          const notifQuery = query(
            collection(db, 'libraryNotifications'),
            where('recipientId', '==', issue.studentId),
            where('type', '==', type),
            where('bookTitle', '==', issue.bookTitle)
          );
          
          const notifSnap = await getDocs(notifQuery);
          let alreadySentToday = false;
          
          notifSnap.docs.forEach(nDoc => {
            const nData = nDoc.data();
            const createdAtStr = nData.createdAt?.split('T')[0];
            if (createdAtStr === todayStr) {
              alreadySentToday = true;
            }
          });

          if (!alreadySentToday) {
            // Retrieve student email & name from users collection
            const { getDoc } = await import('firebase/firestore');
            const userDocRef = doc(db, 'users', issue.studentId);
            const userDocSnap = await getDoc(userDocRef);
            const userData = userDocSnap.exists() ? userDocSnap.data() : null;
            
            await createLibraryNotification({
              recipientId: issue.studentId,
              recipientEmail: issue.studentEmail || userData?.email || '',
              studentName: issue.studentName || userData?.name || 'Student',
              bookTitle: issue.bookTitle,
              bookAuthors: issue.bookAuthors || [],
              dueDate: issue.dueDate,
              daysLeft,
              type,
              fineAmount: daysLeft < 0 ? Math.abs(daysLeft) * 2 : 0,
              overdueDays: daysLeft < 0 ? Math.abs(daysLeft) : 0,
            });
          }
        }
      }
    }
  } catch (error) {
    console.error("Error checking and creating reminders:", error);
  }
}
