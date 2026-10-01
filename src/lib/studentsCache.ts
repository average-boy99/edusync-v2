/**
 * studentsCache.ts
 * Per-course in-memory cache of enrolled students.
 *
 * Why: Classrooms.tsx was subscribing to ALL students institution-wide in
 * real-time (onSnapshot with role=="student"). For 200-student institutions
 * that is a huge read that stays open the whole session.
 *
 * Instead we fetch only the students enrolled in a SPECIFIC course, cache
 * them for 5 minutes, and deduplicate concurrent in-flight requests.
 *
 * Invalidation: Call invalidateCourseStudentsCache(courseId) after enroll/kick.
 */

import { collection, query, where, getDocs } from 'firebase/firestore';
import { db } from './firebase';
import { UserProfile } from '../types';

const TTL_MS = 5 * 60 * 1000; // 5 minutes

interface CacheEntry {
  data: UserProfile[];
  fetchedAt: number;
  promise: Promise<UserProfile[]> | null;
}

const cache: Record<string, CacheEntry> = {};

/** Fetch enrolled students for a course — returns cached copy if fresh. */
export async function getCourseStudents(courseId: string): Promise<UserProfile[]> {
  const entry = cache[courseId];

  // Return fresh cached data immediately
  if (entry && entry.data.length > 0 && Date.now() - entry.fetchedAt < TTL_MS) {
    return entry.data;
  }

  // Deduplicate concurrent requests for the same course
  if (entry?.promise) {
    return entry.promise;
  }

  const promise = getDocs(
    query(
      collection(db, 'users'),
      where('role', '==', 'student'),
      where('courses', 'array-contains', courseId),
    )
  ).then(snap => {
    const data = snap.docs.map(d => ({ uid: d.id, ...d.data() } as UserProfile));
    cache[courseId] = { data, fetchedAt: Date.now(), promise: null };
    return data;
  }).catch(err => {
    if (cache[courseId]) cache[courseId].promise = null;
    console.error('[studentsCache] fetch failed for course ' + courseId + ':', err);
    return cache[courseId]?.data ?? [];
  });

  // Store promise for deduplication
  cache[courseId] = { data: cache[courseId]?.data ?? [], fetchedAt: cache[courseId]?.fetchedAt ?? 0, promise };
  return promise;
}

/**
 * Fire-and-forget prefetch — call this the moment a classroom card is opened
 * so data is in cache before the user navigates to Attendance or Report.
 */
export function prefetchCourseStudents(courseId: string): void {
  const entry = cache[courseId];
  if (entry && (entry.promise || (entry.data.length > 0 && Date.now() - entry.fetchedAt < TTL_MS))) return;
  getCourseStudents(courseId).catch(() => {});
}

/** Force cache eviction — call after a student joins or is kicked from a course. */
export function invalidateCourseStudentsCache(courseId: string): void {
  delete cache[courseId];
}
