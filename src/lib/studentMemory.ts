/**
 * studentMemory.ts
 * Personal Learning Memory, Weakness Tracker, Flashcards, and 0-Cost Question Cache for AI Study Copilot 3.0.
 */

export interface StudentWeaknessRecord {
  id: string;
  type: 'unit_conversion' | 'sign_convention' | 'fourier_limits' | 'formula_selection' | 'boundary_conditions' | 'algebraic_simplification' | 'other';
  topic: string;
  subject: string;
  warningSnippet: string;
  occurrences: number;
  lastEncountered: number;
}

export interface CachedQuestionItem {
  id: string;
  query: string;
  topic: string;
  subject: string;
  mode: string;
  directAnswer: string;
  formulaEquation?: string;
  timestamp: number;
  confidence: 'high' | 'medium' | 'low';
  fullResult?: any;
}

export interface TutorChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
  subject?: string;
}

export interface FlashcardItem {
  id: string;
  subject: string;
  topic: string;
  front: string; // Question or concept prompt
  back: string;  // Core answer or mnemonic trick
  mastered: boolean;
  createdAt: number;
}

export interface RevisionNoteItem {
  id: string;
  subject: string;
  topic: string;
  title: string;
  summary: string;
  formula?: string;
  keyPoints: string[];
  createdAt: number;
}

const STORAGE_KEYS = {
  WEAKNESSES: 'copilot3_student_weaknesses',
  QUESTION_CACHE: 'copilot3_recent_questions',
  FLASHCARDS: 'copilot3_student_flashcards',
  REVISION_NOTES: 'copilot3_revision_notes',
  TUTOR_CHAT: 'copilot3_tutor_chat_history',
  STUDY_PLAN: 'copilot3_saved_study_plan',
};

// ─── 1. Weakness Tracking & Memory ───────────────────────────────

export function getStudentWeaknesses(): StudentWeaknessRecord[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.WEAKNESSES);
    if (!raw) return [];
    return JSON.parse(raw);
  } catch (e) {
    return [];
  }
}

export function recordStudentWeakness(
  type: StudentWeaknessRecord['type'],
  topic: string,
  subject: string,
  warningSnippet: string
): void {
  try {
    const current = getStudentWeaknesses();
    const existing = current.find(w => w.type === type && w.topic.toLowerCase() === topic.toLowerCase());
    if (existing) {
      existing.occurrences += 1;
      existing.lastEncountered = Date.now();
      existing.warningSnippet = warningSnippet;
    } else {
      current.unshift({
        id: `weak_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        type,
        topic,
        subject,
        warningSnippet,
        occurrences: 1,
        lastEncountered: Date.now(),
      });
    }
    // keep top 10 most relevant
    localStorage.setItem(STORAGE_KEYS.WEAKNESSES, JSON.stringify(current.slice(0, 10)));
  } catch (e) {
    console.warn('[StudentMemory] Failed to record weakness:', e);
  }
}

export function getRelevantWeaknessAlert(topic: string, subject: string): StudentWeaknessRecord | null {
  const list = getStudentWeaknesses();
  const tLower = topic.toLowerCase();
  const sLower = subject.toLowerCase();

  return (
    list.find(
      w =>
        w.topic.toLowerCase().includes(tLower) ||
        tLower.includes(w.topic.toLowerCase()) ||
        w.subject.toLowerCase() === sLower
    ) || null
  );
}

// ─── 2. Question History & 0-Cost Cache ──────────────────────────

export function getRecentCachedQuestions(): CachedQuestionItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.QUESTION_CACHE);
    if (!raw) return [];
    return JSON.parse(raw);
  } catch (e) {
    return [];
  }
}

export function saveQuestionToCache(item: Omit<CachedQuestionItem, 'id' | 'timestamp'>): void {
  try {
    const current = getRecentCachedQuestions();
    // remove duplicate query if exists
    const filtered = current.filter(c => c.query.trim().toLowerCase() !== item.query.trim().toLowerCase());
    filtered.unshift({
      ...item,
      id: `q_${Date.now()}`,
      timestamp: Date.now(),
    });
    localStorage.setItem(STORAGE_KEYS.QUESTION_CACHE, JSON.stringify(filtered.slice(0, 30)));
  } catch (e) {
    console.warn('[StudentMemory] Failed to save question to cache:', e);
  }
}

export function deleteCachedQuestion(id: string): void {
  try {
    const current = getRecentCachedQuestions().filter(q => q.id !== id);
    localStorage.setItem(STORAGE_KEYS.QUESTION_CACHE, JSON.stringify(current));
  } catch (e) {
    console.warn('[StudentMemory] Failed to delete question from cache:', e);
  }
}

export function clearQuestionCache(): void {
  try {
    localStorage.removeItem(STORAGE_KEYS.QUESTION_CACHE);
  } catch (e) {
    console.warn('[StudentMemory] Failed to clear question cache:', e);
  }
}

// ─── 3. Flashcards Store ──────────────────────────────────────────

export function getSavedFlashcards(): FlashcardItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.FLASHCARDS);
    if (!raw) {
      // Default starter flashcards
      const initial: FlashcardItem[] = [
        {
          id: 'fc_fourier_init',
          subject: 'Signals & Systems',
          topic: 'Fourier Transform',
          front: 'What is the Fourier Transform of e^(-at)u(t) for a > 0?',
          back: 'F(jω) = 1 / (a + jω). Derived by integrating from 0 to ∞ since u(t)=1 for t>=0.',
          mastered: false,
          createdAt: Date.now() - 86400000,
        },
        {
          id: 'fc_dijkstra_init',
          subject: 'Algorithms',
          topic: 'Dijkstra Algorithm',
          front: 'Why does Dijkstra fail on negative edge weights?',
          back: 'Greedy finalization: once a vertex is marked visited, its distance is assumed final. A subsequent negative edge can invalidate this.',
          mastered: true,
          createdAt: Date.now() - 43200000,
        },
      ];
      localStorage.setItem(STORAGE_KEYS.FLASHCARDS, JSON.stringify(initial));
      return initial;
    }
    return JSON.parse(raw);
  } catch (e) {
    return [];
  }
}

export function saveFlashcard(card: Omit<FlashcardItem, 'id' | 'createdAt' | 'mastered'>): FlashcardItem {
  const current = getSavedFlashcards();
  const newCard: FlashcardItem = {
    ...card,
    id: `fc_${Date.now()}`,
    mastered: false,
    createdAt: Date.now(),
  };
  current.unshift(newCard);
  localStorage.setItem(STORAGE_KEYS.FLASHCARDS, JSON.stringify(current));
  return newCard;
}

export function toggleFlashcardMastery(id: string): void {
  const current = getSavedFlashcards();
  const card = current.find(c => c.id === id);
  if (card) {
    card.mastered = !card.mastered;
    localStorage.setItem(STORAGE_KEYS.FLASHCARDS, JSON.stringify(current));
  }
}

export function deleteFlashcard(id: string): void {
  const current = getSavedFlashcards().filter(c => c.id !== id);
  localStorage.setItem(STORAGE_KEYS.FLASHCARDS, JSON.stringify(current));
}

// ─── 4. Revision Notebook ─────────────────────────────────────────

export function getSavedRevisionNotes(): RevisionNoteItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.REVISION_NOTES);
    if (!raw) return [];
    return JSON.parse(raw);
  } catch (e) {
    return [];
  }
}

export function saveRevisionNote(note: Omit<RevisionNoteItem, 'id' | 'createdAt'>): RevisionNoteItem {
  const current = getSavedRevisionNotes();
  const newNote: RevisionNoteItem = {
    ...note,
    id: `rev_${Date.now()}`,
    createdAt: Date.now(),
  };
  current.unshift(newNote);
  localStorage.setItem(STORAGE_KEYS.REVISION_NOTES, JSON.stringify(current));
  return newNote;
}

export function deleteRevisionNote(id: string): void {
  const current = getSavedRevisionNotes().filter(n => n.id !== id);
  localStorage.setItem(STORAGE_KEYS.REVISION_NOTES, JSON.stringify(current));
}

// ─── 5. Academic Tutor Chat History ───────────────────────────────

export function getTutorChatHistory(): TutorChatMessage[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.TUTOR_CHAT);
    if (!raw) return [];
    return JSON.parse(raw);
  } catch (e) {
    return [];
  }
}

export function saveAllTutorChatHistory(messages: TutorChatMessage[]): void {
  try {
    // Keep up to 60 messages in history
    localStorage.setItem(STORAGE_KEYS.TUTOR_CHAT, JSON.stringify(messages.slice(-60)));
  } catch (e) {
    console.warn('[StudentMemory] Failed to save tutor chat history:', e);
  }
}

export function clearTutorChatHistory(): void {
  try {
    localStorage.removeItem(STORAGE_KEYS.TUTOR_CHAT);
  } catch (e) {
    console.warn('[StudentMemory] Failed to clear tutor chat history:', e);
  }
}

// ─── 6. 7-Day Study Plan Store ────────────────────────────────────

export function getSavedStudyPlan(): any | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.STUDY_PLAN);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch (e) {
    return null;
  }
}

export function saveStudyPlan(plan: any): void {
  try {
    localStorage.setItem(STORAGE_KEYS.STUDY_PLAN, JSON.stringify(plan));
  } catch (e) {
    console.warn('[StudentMemory] Failed to save study plan:', e);
  }
}

export function clearSavedStudyPlan(): void {
  try {
    localStorage.removeItem(STORAGE_KEYS.STUDY_PLAN);
  } catch (e) {
    console.warn('[StudentMemory] Failed to clear study plan:', e);
  }
}

