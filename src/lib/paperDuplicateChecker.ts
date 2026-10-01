/**
 * paperDuplicateChecker.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Duplicate detection system for the Question Paper Repository.
 *
 * Flow:
 *  1. Use Gemini AI (Elder) to extract text/questions from the uploaded file.
 *  2. Fetch textFingerprints of all existing papers from Firestore.
 *  3. Ask Gemini to compare the new text against existing fingerprints.
 *  4. Return: { isDuplicate, similarityScore, matchedPaperId?, analysis }
 *
 * If similarity > DUPLICATE_THRESHOLD (85%), the caller silently discards
 * the upload and writes a log to the `duplicateLogs` Firestore collection.
 * The paper is NEVER saved to `questionPapers` or Firebase Storage.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { getAuth } from 'firebase/auth';
import { db } from './firebase';
import { collection, query, where, getDocs, limit, doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore';
import { GoogleGenAI } from '@google/genai';
import { trainLocalBot, runLocalBot } from './localPaperBot';

// Direct Gemini SDK call — works in local dev and production (no proxy needed)
async function _callGemini(contents: any, model = 'gemini-2.5-flash'): Promise<string> {
  let activeKey = import.meta.env.VITE_GEMINI_API_KEY as string || '';
  const candidateKeys: string[] = [];

  try {
    const auth = getAuth();
    if (auth.currentUser) {
      // 1. Check user's personal saved keys first (always works regardless of rules)
      const userSnap = await getDoc(doc(db, 'users', auth.currentUser.uid));
      if (userSnap.exists()) {
        const data = userSnap.data();
        if (Array.isArray(data.geminiApiKeys)) {
          candidateKeys.push(...data.geminiApiKeys);
        }
      }
    }
    
    // 2. Try to grab a key from the global rotation pool
    const snap = await getDocs(collection(db, 'masterApiKeys'));
    if (!snap.empty) {
      const keys = snap.docs.map(d => d.data().key).filter(k => typeof k === 'string' && k.length > 20);
      candidateKeys.push(...keys);
    }
  } catch (e) {
    console.warn("Could not fetch some API keys (likely rules not deployed):", e);
  }

  // Pick a random key from all available valid keys to distribute quota usage
  const validKeys = [...new Set(candidateKeys.filter(k => typeof k === 'string' && k.length > 20))];
  if (validKeys.length > 0) {
    activeKey = validKeys[Math.floor(Math.random() * validKeys.length)];
  }

  if (!activeKey) throw new Error('No VITE_GEMINI_API_KEY in env or saved in Settings');
  const ai = new GoogleGenAI({ apiKey: activeKey });
  const response = await ai.models.generateContent({ model, contents });
  return response.text ?? '';
}

// ─── Threshold ────────────────────────────────────────────────────────────────

/** Papers with similarity >= this value are treated as duplicates. */
export const DUPLICATE_THRESHOLD = 85;

// ─── Types ────────────────────────────────────────────────────────────────────

export interface PaperAnalysis {
  questionCount: number;
  detectedSubject: string;
  detectedTopics: string[];
  extractedText: string;
  isNudeOrNsfw: boolean;
  isAcademicPaper: boolean;
  imageClarity: 'clear' | 'blurry' | 'unreadable';
  hasQuestionStructure: boolean;
  clearanceScore: number;     // 0–100: readability + academic quality
  rejectionReason: string | null;
}

export interface DuplicateCheckResult {
  isDuplicate: boolean;
  similarityScore: number;    // 0–100
  matchedPaperId?: string;
  analysis: PaperAnalysis;
}

// ─── File → Base64 helper ─────────────────────────────────────────────────────

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload  = () => resolve((reader.result as string).split(',')[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

// ─── Step 1: Extract text from the uploaded file ──────────────────────────────

/**
 * Sends the uploaded file to Gemini with a Vision prompt and extracts:
 * - All visible question text
 * - Estimated question count
 * - Subject and topics detected
 * - Nudity and academic content checks
 */
async function extractTextFromFile(
  file: File,
  _apiKey?: string,
): Promise<PaperAnalysis> {
  const base64Data = await fileToBase64(file);
  const mimeType = file.type as 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';

  const prompt = `You are a strict academic question paper validator for a university repository.
Analyze this uploaded file and return ONLY valid JSON (no markdown, no extra text):

{
  "questionCount": <integer: number of exam questions detected, 0 if unclear>,
  "detectedSubject": "<subject name or 'Unknown'>",
  "detectedTopics": ["<topic1>", "<topic2>"],
  "extractedText": "<all visible question text concatenated verbatim>",
  "isNudeOrNsfw": <true|false>,
  "isAcademicPaper": <true|false>,
  "imageClarity": "<clear|blurry|unreadable>",
  "hasQuestionStructure": <true|false>,
  "clearanceScore": <0 to 100>,
  "rejectionReason": <string or null>
}

Strict rules — apply ALL:

1. isNudeOrNsfw: true if ANY nudity, explicit content, or NSFW material is present.

2. isAcademicPaper: true ONLY if ALL of these are met:
   - The document is clearly an exam paper, test, assignment, or study material
   - It contains readable academic questions or instructions
   - It is NOT a selfie, landscape photo, meme, random screenshot, or personal photo
   - It is NOT a blank/white page

3. imageClarity:
   - "clear": text is sharp, fully readable, well-lit
   - "blurry": partially readable but some blur/shadow present
   - "unreadable": too blurry, dark, tilted, or obscured to read

4. hasQuestionStructure: true only if questions are numbered/lettered (Q1, 1., a), etc.)

5. clearanceScore (0-100): Overall quality score combining:
   - Readability of text (40 points)
   - Presence of clear question structure (30 points)
   - Academic relevance (30 points)
   Set to 0 if isNudeOrNsfw=true or isAcademicPaper=false.

6. rejectionReason: Provide clear reason if isNudeOrNsfw=true, isAcademicPaper=false, imageClarity="unreadable", or clearanceScore < 60. Otherwise null.

Be STRICT. When in doubt about academic validity, set isAcademicPaper=false.`;

  try {
    const text = await _callGemini([
      {
        role: 'user',
        parts: [
          { inlineData: { mimeType, data: base64Data } },
          { text: prompt },
        ],
      },
    ]);
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error('No JSON in Gemini extraction response');

    const parsed = JSON.parse(jsonMatch[0]);
    const clarity = ['clear', 'blurry', 'unreadable'].includes(parsed.imageClarity)
      ? parsed.imageClarity as 'clear' | 'blurry' | 'unreadable'
      : 'blurry';
    const clearanceScore = Math.max(0, Math.min(100, parsed.clearanceScore ?? 0));
    const hasQuestionStructure = parsed.hasQuestionStructure === true;
    const isAcademic = parsed.isAcademicPaper === true
      && clarity !== 'unreadable'
      && clearanceScore >= 60;

    // Build rejection reason if not already provided
    let rejectionReason = parsed.rejectionReason ?? null;
    if (!rejectionReason && !isAcademic) {
      if (clarity === 'unreadable') rejectionReason = 'Image is too blurry or dark to read. Please upload a clearer photo.';
      else if (clearanceScore < 60) rejectionReason = `Paper quality too low (score: ${clearanceScore}/100). Ensure the paper is well-lit and fully visible.`;
      else rejectionReason = 'Uploaded file does not appear to be an academic question paper.';
    }

    return {
      questionCount:       parsed.questionCount  ?? 0,
      detectedSubject:     parsed.detectedSubject ?? 'Unknown',
      detectedTopics:      Array.isArray(parsed.detectedTopics) ? parsed.detectedTopics : [],
      extractedText:       parsed.extractedText  ?? '',
      isNudeOrNsfw:        parsed.isNudeOrNsfw === true,
      isAcademicPaper:     isAcademic,
      imageClarity:        clarity,
      hasQuestionStructure,
      clearanceScore,
      rejectionReason,
    };
  } catch (e) {
    console.warn('[DuplicateChecker] Extraction failed:', e);
    // FAIL-SAFE: Do NOT auto-approve on error — send for teacher review
    return {
      questionCount:       0,
      detectedSubject:     'Unknown',
      detectedTopics:      [],
      extractedText:       '',
      isNudeOrNsfw:        false,
      isAcademicPaper:     false,   // <-- was true before (fail-open bug fixed)
      imageClarity:        'blurry',
      hasQuestionStructure: false,
      clearanceScore:      0,
      rejectionReason:     'Could not analyze file automatically. Sent for teacher review.',
    };
  }
}

// ─── Step 2: Fetch existing paper fingerprints from Firestore ─────────────────

interface PaperFingerprint {
  id: string;
  textFingerprint: string;
  subjectName: string;
}

async function fetchExistingFingerprints(): Promise<PaperFingerprint[]> {
  try {
    const snap = await getDocs(collection(db, 'questionPapers'));
    const results: PaperFingerprint[] = [];
    snap.forEach(doc => {
      const data = doc.data();
      // Only include papers that have a textFingerprint stored
      if (data.textFingerprint && typeof data.textFingerprint === 'string') {
        results.push({
          id: doc.id,
          textFingerprint: data.textFingerprint,
          subjectName: data.subjectName ?? '',
        });
      }
    });
    return results;
  } catch (e) {
    console.warn('[DuplicateChecker] Failed to fetch fingerprints:', e);
    return [];
  }
}

// ─── Step 3: Ask Gemini to compare texts ──────────────────────────────────────

interface SimilarityResult {
  similarityScore: number;   // 0–100
  matchedPaperId?: string;
}

async function compareSimilarity(
  newText: string,
  fingerprints: PaperFingerprint[],
  _apiKey?: string,
): Promise<SimilarityResult> {
  // Nothing to compare against → unique by default
  if (fingerprints.length === 0 || !newText.trim()) {
    return { similarityScore: 0 };
  }

  // Cap at 20 existing papers to avoid prompt size limits.
  // In a large deployment, add vector-based pre-filtering here.
  const limited = fingerprints.slice(0, 20);

  const existingList = limited
    .map((fp, i) => `Paper ${i + 1} [ID: ${fp.id}] (Subject: ${fp.subjectName}):\n${fp.textFingerprint.slice(0, 400)}`)
    .join('\n\n---\n\n');

  const prompt = `You are an advanced academic plagiarism detection engine for a university question paper repository.
Your task is to determine whether a newly uploaded paper is a duplicate of any existing paper.

═══ NEW PAPER TEXT ═══
"""
${newText.slice(0, 1200)}
"""

═══ EXISTING PAPERS IN REPOSITORY ═══
${existingList}

═══ ANALYSIS INSTRUCTIONS ═══
Step 1 — SEMANTIC DECOMPOSITION:
  - Extract the core mathematical/conceptual questions from the NEW paper (ignore formatting, headers, instructions).
  - For each existing paper, do the same.

Step 2 — MULTI-DIMENSIONAL COMPARISON:
  Compare along these axes:
  a) Question Content Overlap: Are the actual problems/calculations the same? (weight: 50%)
  b) Topic Coverage: Do they cover identical syllabus topics? (weight: 25%)
  c) Structural Layout: Same section structure, same mark distribution? (weight: 15%)
  d) Numerical Values: Are specific numbers/matrices/equations identical? (weight: 10%)

Step 3 — SCORE CALIBRATION (follow these examples strictly):
  • Score 95-100: Questions are word-for-word identical or differ only in formatting
  • Score 85-94: Same questions but with changed numbers (e.g., matrix values swapped)
  • Score 70-84: ~60%+ questions overlap on the same topics with similar structure
  • Score 50-69: Same subject, some shared topics, but mostly different questions
  • Score 30-49: Same broad subject area, but different specific topics and questions
  • Score 0-29: Completely different papers (possibly different subjects entirely)

Step 4 — OUTPUT:
Think through your reasoning, then return ONLY valid JSON (no markdown, no extra text):
{
  "reasoning": "<1-2 sentence explanation of why this score was assigned>",
  "highestSimilarityScore": <integer 0 to 100>,
  "matchedPaperId": "<ID of the most similar paper, or null if score < 30>",
  "overlapDetails": "<which specific questions or topics overlap>"
}

IMPORTANT: Be CONSERVATIVE with high scores. Only 85+ means it's essentially the same exam paper re-uploaded.`;


  try {
    const text = await _callGemini(prompt);
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error('No JSON in Gemini similarity response');

    const parsed = JSON.parse(jsonMatch[0]);
    return {
      similarityScore: Math.max(0, Math.min(100, parsed.highestSimilarityScore ?? 0)),
      matchedPaperId:  parsed.matchedPaperId ?? undefined,
    };
  } catch (e) {
    console.warn('[DuplicateChecker] Similarity check failed:', e);
    return { similarityScore: 0 };
  }
}

// ─── Main entry point ─────────────────────────────────────────────────────────

// ─── Local Safety & Extraction Cache ("Local Bot") ──────────────────────────

/**
 * Calculates the SHA-256 hash of a File in the browser using the Web Crypto API.
 */
export async function calculateFileHash(file: File): Promise<string> {
  const arrayBuffer = await file.arrayBuffer();
  const hashBuffer = await crypto.subtle.digest('SHA-256', arrayBuffer);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Queries the safetyCache collection for a document with the ID matching the fileHash.
 * Returns the cached PaperAnalysis or null if not found.
 */
export async function checkSafetyCache(fileHash: string): Promise<PaperAnalysis | null> {
  try {
    const docRef = doc(db, 'safetyCache', fileHash);
    const docSnap = await getDoc(docRef);
    if (!docSnap.exists()) return null;
    
    const data = docSnap.data();
    return {
      questionCount:    data.questionCount ?? 0,
      detectedSubject:  data.detectedSubject ?? 'Unknown',
      detectedTopics:   Array.isArray(data.detectedTopics) ? data.detectedTopics : [],
      extractedText:    data.extractedText ?? '',
      isNudeOrNsfw:     data.isNudeOrNsfw === true,
      isAcademicPaper:  data.isAcademicPaper !== false,
      imageClarity:     (['clear','blurry','unreadable'].includes(data.imageClarity) ? data.imageClarity : 'blurry') as 'clear'|'blurry'|'unreadable',
      hasQuestionStructure: data.hasQuestionStructure === true,
      clearanceScore:   data.clearanceScore ?? 0,
      rejectionReason:  data.rejectionReason ?? null,
    };
  } catch (e) {
    console.warn('[SafetyCache] Failed to fetch cache for hash:', fileHash, e);
    return null;
  }
}

/**
 * Writes the fileHash and its PaperAnalysis to the safetyCache collection in Firestore.
 */
export async function saveToSafetyCache(fileHash: string, analysis: PaperAnalysis): Promise<void> {
  try {
    const docRef = doc(db, 'safetyCache', fileHash);
    await setDoc(docRef, {
      fileHash,
      questionCount:        analysis.questionCount,
      detectedSubject:      analysis.detectedSubject,
      detectedTopics:       analysis.detectedTopics,
      extractedText:        analysis.extractedText,
      isNudeOrNsfw:         analysis.isNudeOrNsfw,
      isAcademicPaper:      analysis.isAcademicPaper,
      imageClarity:         analysis.imageClarity,
      hasQuestionStructure: analysis.hasQuestionStructure,
      clearanceScore:       analysis.clearanceScore,
      rejectionReason:      analysis.rejectionReason,
      createdAt:            serverTimestamp(),
      source:               'gemini-vision',
    });
    console.log('[SafetyCache] Successfully cached analysis for hash:', fileHash);
  } catch (e) {
    console.warn('[SafetyCache] Failed to save cache for hash:', fileHash, e);
  }
}

/**
 * Full duplicate-check pipeline:
 * 1. Check local safety cache by file hash; on miss, extract text from the uploaded file via Gemini Vision.
 * 2. Fetch existing paper fingerprints from Firestore.
 * 3. Compare similarity via Gemini.
 * 4. Return result.
 *
 * @param file     - The uploaded File object (image or PDF)
 * @param apiKey   - VITE_GEMINI_API_KEY
 * @param fileHash - Optional pre-computed SHA-256 hash of the file
 * @returns        - DuplicateCheckResult
 */
export async function checkForDuplicate(
  file: File,
  apiKey?: string,
  fileHash?: string,
): Promise<DuplicateCheckResult> {
  // Calculate or use pre-computed hash
  const hash = fileHash || await calculateFileHash(file);

  // Step 1: Get safety & extraction analysis (cached or live)
  let analysis = await checkSafetyCache(hash);
  if (analysis) {
    console.log('[DuplicateChecker] Safety cache hit for hash:', hash);
  } else {
    console.log('[DuplicateChecker] Safety cache miss. Trying Gemini Vision...');
    let geminiOk = true;
    try {
      analysis = await extractTextFromFile(file, apiKey);
      // Train local bot with Gemini's result (background, non-blocking)
      trainLocalBot(file, analysis).catch(e => console.warn('[LocalBot] Train error:', e));
    } catch (geminiErr) {
      geminiOk = false;
      console.warn('[DuplicateChecker] Gemini failed. Falling back to LocalPaperBot:', geminiErr);
    }

    if (!geminiOk) {
      // Gemini unavailable — use local bot
      console.log('[LocalPaperBot] Running local inference...');
      const localResult = await runLocalBot(file);
      analysis = localResult.analysis;
      console.log(
        `[LocalPaperBot] Result: academic=${analysis.isAcademicPaper}, ` +
        `clarity=${analysis.imageClarity}, score=${analysis.clearanceScore}, ` +
        `usedLearning=${localResult.usedLearning}, confidence=${localResult.confidence}%`
      );
    }

    // Cache result for future uploads of same file
    if (analysis) await saveToSafetyCache(hash, analysis);
  }

  // Step 2: Fetch existing fingerprints
  const fingerprints = await fetchExistingFingerprints();

  // Step 3: Compare
  const { similarityScore, matchedPaperId } = await compareSimilarity(
    analysis.extractedText,
    fingerprints,
    apiKey,
  );

  return {
    isDuplicate: similarityScore >= DUPLICATE_THRESHOLD,
    similarityScore,
    matchedPaperId,
    analysis,
  };
}
