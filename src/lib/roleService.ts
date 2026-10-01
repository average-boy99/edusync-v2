/**
 * roleService.ts
 *
 * HOD Role Management Service:
 *   - Library In-Charge   → systemConfig.libraryTeacherId
 *   - RFID Tokenization Lead → systemConfig.tokenizationTeacherId
 *   - Lab Allocations     → systemConfig.labAllocations[]
 *
 * Strict Constraint: No single teacher can be assigned to two labs (1-to-1 rule).
 */

import { doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import { db } from './firebase';
import { LabAllocation } from '../types';

const CONFIG_REF = () => doc(db, 'system', 'config');

// ─────────────────────────────────────────────────────────────────────────────
//  Read helpers
// ─────────────────────────────────────────────────────────────────────────────

/** Fetch the full system config document. */
async function fetchConfig(): Promise<Record<string, any>> {
  const snap = await getDoc(CONFIG_REF());
  return snap.exists() ? (snap.data() as Record<string, any>) : {};
}

/** Read all lab allocations (scoped by HOD stream if provided). */
export async function getLabAllocations(stream?: string): Promise<LabAllocation[]> {
  const cfg = await fetchConfig();
  const all: LabAllocation[] = cfg.labAllocations ?? [];
  return stream ? all.filter(a => a.stream === stream) : all;
}

// ─────────────────────────────────────────────────────────────────────────────
//  Library In-Charge
// ─────────────────────────────────────────────────────────────────────────────

export async function saveLibraryInCharge(teacherId: string): Promise<void> {
  await setDoc(CONFIG_REF(), { libraryTeacherId: teacherId }, { merge: true });
}

// ─────────────────────────────────────────────────────────────────────────────
//  RFID Tokenization Lead
// ─────────────────────────────────────────────────────────────────────────────

export async function saveRfidLead(teacherId: string): Promise<void> {
  await setDoc(CONFIG_REF(), { tokenizationTeacherId: teacherId }, { merge: true });
}

// ─────────────────────────────────────────────────────────────────────────────
//  Lab Allocations (1-to-1 teacher uniqueness enforcement)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Add a new lab allocation.
 * Throws if the teacher is already assigned to another lab (1-to-1 rule).
 */
export async function addLabAllocation(
  allocation: Omit<LabAllocation, 'id' | 'createdAt' | 'updatedAt'>,
): Promise<LabAllocation> {
  const cfg   = await fetchConfig();
  const all: LabAllocation[] = cfg.labAllocations ?? [];

  // 1-to-1 uniqueness check
  const conflict = all.find(a => a.teacherId === allocation.teacherId);
  if (conflict) {
    throw new Error(
      `Teacher is already assigned to ${conflict.labName} (${conflict.labNumber}).`,
    );
  }

  const now = new Date().toISOString();
  const id  = `lab_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const newEntry: LabAllocation = {
    ...allocation,
    id,
    createdAt: now,
    updatedAt: now,
  };

  await setDoc(CONFIG_REF(), { labAllocations: [...all, newEntry] }, { merge: true });
  return newEntry;
}

/**
 * Update an existing lab allocation by id.
 * Enforces 1-to-1 teacher uniqueness — if the teacher changed, checks no conflict.
 */
export async function updateLabAllocation(
  id: string,
  patch: Partial<Omit<LabAllocation, 'id' | 'createdAt'>>,
): Promise<void> {
  const cfg = await fetchConfig();
  const all: LabAllocation[] = cfg.labAllocations ?? [];

  const idx = all.findIndex(a => a.id === id);
  if (idx === -1) throw new Error('Lab allocation not found.');

  const current = all[idx];

  // If teacher is changing, check 1-to-1 constraint
  if (patch.teacherId && patch.teacherId !== current.teacherId) {
    const conflict = all.find(a => a.teacherId === patch.teacherId && a.id !== id);
    if (conflict) {
      throw new Error(
        `Teacher is already assigned to ${conflict.labName} (${conflict.labNumber}).`,
      );
    }
  }

  const updated: LabAllocation = {
    ...current,
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  const newList = [...all];
  newList[idx] = updated;

  await updateDoc(CONFIG_REF(), { labAllocations: newList });
}

/**
 * Delete a lab allocation by id.
 */
export async function deleteLabAllocation(id: string): Promise<void> {
  const cfg = await fetchConfig();
  const all: LabAllocation[] = cfg.labAllocations ?? [];
  const filtered = all.filter(a => a.id !== id);
  await updateDoc(CONFIG_REF(), { labAllocations: filtered });
}

/**
 * Returns the set of teacher UIDs that are already assigned to a lab (for a given stream).
 * Useful to disable those options in dropdowns.
 */
export function getAssignedTeacherIds(allocations: LabAllocation[], excludeId?: string): Set<string> {
  return new Set(
    allocations
      .filter(a => !excludeId || a.id !== excludeId)
      .map(a => a.teacherId),
  );
}
