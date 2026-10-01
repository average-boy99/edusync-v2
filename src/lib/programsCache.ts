/**
 * Module-level cache for academicPrograms.
 * Fetched once per session — avoids repeated Firestore reads across pages.
 * If HOD updates programs, user needs to refresh the page to see changes (acceptable).
 */
import { getDocs, collection } from 'firebase/firestore';
import { db } from './firebase';
import { AcademicProgram } from '../types';

let _cache: AcademicProgram[] | null = null;
let _fetching: Promise<AcademicProgram[]> | null = null;

export async function getAcademicPrograms(): Promise<AcademicProgram[]> {
  if (_cache) return _cache;
  // Deduplicate concurrent calls — only one fetch in flight
  if (_fetching) return _fetching;
  _fetching = getDocs(collection(db, 'academicPrograms'))
    .then(snap => {
      _cache = snap.docs.map(d => ({ id: d.id, ...d.data() } as AcademicProgram));
      _fetching = null;
      return _cache;
    })
    .catch(err => {
      _fetching = null;
      console.error('[programsCache] fetch failed:', err);
      return [];
    });
  return _fetching;
}

/** Call this if you need to force a refresh (e.g. after HOD adds a program) */
export function invalidateProgramsCache() {
  _cache = null;
}
