/**
 * localPaperBot.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * A browser-side AI fallback bot for question paper validation.
 *
 * Architecture:
 *  1. TRAIN  — After every successful Gemini analysis, store image features +
 *              Gemini labels into IndexedDB ("learned patterns").
 *  2. INFER  — When Gemini fails, extract features from the new file locally
 *              (Canvas API for images, text keywords for PDFs) and classify
 *              using the learned patterns + hard-coded heuristics.
 *
 * No server required. All processing runs in the browser.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import type { PaperAnalysis } from './paperDuplicateChecker';

// ─── IndexedDB config ─────────────────────────────────────────────────────────

const DB_NAME    = 'LocalPaperBotDB';
const DB_VERSION = 1;
const STORE_PATTERNS = 'learnedPatterns';
const STORE_STATS    = 'botStats';
const MAX_PATTERNS   = 200; // keep last N patterns to avoid unbounded growth

// ─── Types ────────────────────────────────────────────────────────────────────

export interface ImageFeatures {
  /** Ratio of dark pixels (text-like content). 0 = all white, 1 = all black */
  textDensity: number;
  /** Laplacian variance: higher = sharper image, lower = blurry */
  sharpnessScore: number;
  /** Average brightness 0–255 */
  brightness: number;
  /** Width / Height ratio */
  aspectRatio: number;
  /** True if portrait orientation (like A4 paper) */
  isPortrait: boolean;
  /** Standard deviation of brightness (contrast) */
  contrastScore: number;
  /** Estimated number of horizontal "text lines" from row-wise dark-pixel analysis */
  lineCount: number;
}

interface LearnedPattern {
  id?: number;
  features: ImageFeatures;
  label: {
    isAcademicPaper: boolean;
    clearanceScore: number;
    imageClarity: 'clear' | 'blurry' | 'unreadable';
    hasQuestionStructure: boolean;
  };
  trainedAt: number; // Date.now()
}

export interface LocalBotResult {
  /** true = classified locally, false = no patterns yet (heuristic only) */
  usedLearning: boolean;
  /** Confidence 0–100 */
  confidence: number;
  analysis: PaperAnalysis;
}

// ─── IndexedDB helpers ────────────────────────────────────────────────────────

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) { reject(new Error('IndexedDB not supported')); return; }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => resolve(req.result);
    req.onupgradeneeded = (e) => {
      const db = (e.target as IDBOpenDBRequest).result;
      if (!db.objectStoreNames.contains(STORE_PATTERNS)) {
        const store = db.createObjectStore(STORE_PATTERNS, { keyPath: 'id', autoIncrement: true });
        store.createIndex('trainedAt', 'trainedAt');
      }
      if (!db.objectStoreNames.contains(STORE_STATS)) {
        db.createObjectStore(STORE_STATS, { keyPath: 'id' });
      }
    };
  });
}

async function getPatterns(): Promise<LearnedPattern[]> {
  try {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_PATTERNS, 'readonly');
      const req = tx.objectStore(STORE_PATTERNS).getAll();
      req.onsuccess = () => resolve(req.result as LearnedPattern[]);
      req.onerror  = () => reject(req.error);
    });
  } catch { return []; }
}

async function savePattern(pattern: LearnedPattern): Promise<void> {
  try {
    const db = await openDB();
    const all = await getPatterns();

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_PATTERNS, 'readwrite');
      const store = tx.objectStore(STORE_PATTERNS);

      // Evict oldest if over limit
      if (all.length >= MAX_PATTERNS) {
        const oldest = all.sort((a, b) => a.trainedAt - b.trainedAt)[0];
        if (oldest.id !== undefined) store.delete(oldest.id);
      }

      store.add({ ...pattern, trainedAt: Date.now() });
      tx.oncomplete = () => resolve();
      tx.onerror    = () => reject(tx.error);
    });

    // Update stats
    await updateBotStats(true);
  } catch (e) {
    console.warn('[LocalPaperBot] Failed to save pattern:', e);
  }
}

async function updateBotStats(trained: boolean): Promise<void> {
  try {
    const db = await openDB();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_STATS, 'readwrite');
      const store = tx.objectStore(STORE_STATS);
      const req = store.get('stats');
      req.onsuccess = () => {
        const s = req.result || { id: 'stats', totalTrained: 0, totalInferred: 0 };
        if (trained) s.totalTrained++; else s.totalInferred++;
        store.put(s);
        tx.oncomplete = () => resolve();
      };
    });
  } catch { /* silent */ }
}

export async function getBotStats(): Promise<{ totalTrained: number; totalInferred: number; patternCount: number }> {
  try {
    const db = await openDB();
    const stats: any = await new Promise((resolve) => {
      const tx = db.transaction(STORE_STATS, 'readonly');
      const req = tx.objectStore(STORE_STATS).get('stats');
      req.onsuccess = () => resolve(req.result || {});
    });
    const patterns = await getPatterns();
    return {
      totalTrained:  stats.totalTrained  ?? 0,
      totalInferred: stats.totalInferred ?? 0,
      patternCount:  patterns.length,
    };
  } catch {
    return { totalTrained: 0, totalInferred: 0, patternCount: 0 };
  }
}

// ─── Feature Extraction ───────────────────────────────────────────────────────

/**
 * Extract visual features from an image File using Canvas API.
 * Downscales to 200×200 for fast processing.
 */
async function extractImageFeatures(file: File): Promise<ImageFeatures | null> {
  return new Promise((resolve) => {
    if (!file.type.startsWith('image/')) { resolve(null); return; }

    const img = new Image();
    const url = URL.createObjectURL(file);

    img.onload = () => {
      URL.revokeObjectURL(url);
      const SIZE = 200;
      const canvas = document.createElement('canvas');
      canvas.width = SIZE; canvas.height = SIZE;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(img, 0, 0, SIZE, SIZE);

      const { data } = ctx.getImageData(0, 0, SIZE, SIZE);
      const totalPixels = SIZE * SIZE;

      let sumBrightness = 0;
      let darkPixels = 0;
      const grayscale: number[] = new Array(totalPixels);

      for (let i = 0; i < totalPixels; i++) {
        const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
        const gray = 0.299 * r + 0.587 * g + 0.114 * b;
        grayscale[i] = gray;
        sumBrightness += gray;
        if (gray < 128) darkPixels++;
      }

      const brightness = sumBrightness / totalPixels;
      const textDensity = darkPixels / totalPixels;

      // Contrast = std deviation of brightness
      const variance = grayscale.reduce((s, g) => s + (g - brightness) ** 2, 0) / totalPixels;
      const contrastScore = Math.min(100, Math.sqrt(variance));

      // Sharpness via Laplacian variance (3x3 kernel approximation)
      let lapSum = 0;
      for (let y = 1; y < SIZE - 1; y++) {
        for (let x = 1; x < SIZE - 1; x++) {
          const idx = y * SIZE + x;
          const lap = Math.abs(
            -grayscale[idx - SIZE - 1] - grayscale[idx - SIZE] - grayscale[idx - SIZE + 1]
            - grayscale[idx - 1] + 8 * grayscale[idx] - grayscale[idx + 1]
            - grayscale[idx + SIZE - 1] - grayscale[idx + SIZE] - grayscale[idx + SIZE + 1]
          );
          lapSum += lap;
        }
      }
      const sharpnessScore = Math.min(100, lapSum / totalPixels);

      // Estimate text line count: rows where dark-pixel count > 10% of row width
      let lineCount = 0;
      for (let y = 0; y < SIZE; y++) {
        let rowDark = 0;
        for (let x = 0; x < SIZE; x++) {
          if (grayscale[y * SIZE + x] < 128) rowDark++;
        }
        if (rowDark > SIZE * 0.05 && rowDark < SIZE * 0.9) lineCount++;
      }

      resolve({
        textDensity,
        sharpnessScore,
        brightness,
        aspectRatio:  img.naturalWidth / img.naturalHeight,
        isPortrait:   img.naturalHeight >= img.naturalWidth,
        contrastScore,
        lineCount,
      });
    };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
    img.src = url;
  });
}

/**
 * For PDFs: extract text using a basic FileReader + keyword heuristic.
 * (Full PDF parsing would need pdfjs; this is a lightweight fallback)
 */
async function extractPdfKeywords(file: File): Promise<{ hasKeywords: boolean; keywordScore: number }> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      const binary = reader.result as string;
      // Look for common academic/exam keywords in the raw PDF binary
      const lower = binary.toLowerCase();
      const keywords = [
        'question', 'marks', 'time allowed', 'section', 'answer',
        'b.tech', 'm.tech', 'university', 'semester', 'examination',
        'maximum marks', 'roll no', 'subject', 'note:', 'attempt',
        'part a', 'part b', 'unit', 'q.', 'q1', 'q2', 'q3',
      ];
      let hits = 0;
      for (const kw of keywords) { if (lower.includes(kw)) hits++; }
      resolve({ hasKeywords: hits >= 3, keywordScore: Math.min(100, hits * 8) });
    };
    reader.onerror = () => resolve({ hasKeywords: false, keywordScore: 0 });
    reader.readAsBinaryString(file);
  });
}

// ─── Heuristic classifier ─────────────────────────────────────────────────────

function classifyFromFeatures(features: ImageFeatures): {
  isAcademicPaper: boolean;
  imageClarity: 'clear' | 'blurry' | 'unreadable';
  clearanceScore: number;
  hasQuestionStructure: boolean;
} {
  // Clarity from sharpness
  let imageClarity: 'clear' | 'blurry' | 'unreadable' = 'clear';
  if (features.sharpnessScore < 3)       imageClarity = 'unreadable';
  else if (features.sharpnessScore < 8)  imageClarity = 'blurry';

  // Academic paper heuristic:
  // - Portrait orientation (like A4)
  // - Moderate text density (0.05–0.5): not blank, not all-black
  // - Reasonable line count (structured rows of text)
  // - Good brightness (not too dark)
  // - Sharp enough to read
  const looksLikeDocument =
    features.isPortrait &&
    features.textDensity >= 0.04 &&
    features.textDensity <= 0.55 &&
    features.lineCount >= 10 &&
    features.brightness >= 80 &&
    imageClarity !== 'unreadable';

  // Clearance score: weighted sum
  const sharpPts   = Math.min(40, features.sharpnessScore * 5);
  const structPts  = features.lineCount >= 15 ? 30 : features.lineCount >= 8 ? 15 : 0;
  const acadPts    = looksLikeDocument ? 30 : 0;
  const clearanceScore = Math.round(Math.min(100, sharpPts + structPts + acadPts));

  const hasQuestionStructure = features.lineCount >= 12 && features.textDensity >= 0.05;

  return {
    isAcademicPaper: looksLikeDocument && clearanceScore >= 55,
    imageClarity,
    clearanceScore,
    hasQuestionStructure,
  };
}

// ─── k-NN similarity for learned patterns ─────────────────────────────────────

function featureDistance(a: ImageFeatures, b: ImageFeatures): number {
  return Math.sqrt(
    ((a.textDensity    - b.textDensity)    * 3) ** 2 +
    ((a.sharpnessScore - b.sharpnessScore) / 100) ** 2 +
    ((a.brightness     - b.brightness)     / 255) ** 2 +
    ((a.contrastScore  - b.contrastScore)  / 100) ** 2 +
    ((a.lineCount      - b.lineCount)      / 200) ** 2
  );
}

function knnClassify(features: ImageFeatures, patterns: LearnedPattern[], k = 5): {
  isAcademicPaper: boolean;
  clearanceScore: number;
  imageClarity: 'clear' | 'blurry' | 'unreadable';
  hasQuestionStructure: boolean;
  confidence: number;
} | null {
  if (patterns.length === 0) return null;

  const distances = patterns.map(p => ({
    d: featureDistance(features, p.features),
    label: p.label,
  })).sort((a, b) => a.d - b.d);

  const neighbors = distances.slice(0, Math.min(k, distances.length));

  const academicVotes = neighbors.filter(n => n.label.isAcademicPaper).length;
  const avgClearance  = neighbors.reduce((s, n) => s + n.label.clearanceScore, 0) / neighbors.length;
  const clarityVotes  = { clear: 0, blurry: 0, unreadable: 0 };
  neighbors.forEach(n => clarityVotes[n.label.imageClarity]++);
  const imageClarity = (Object.entries(clarityVotes).sort(([,a],[,b]) => b - a)[0][0]) as 'clear'|'blurry'|'unreadable';
  const structVotes  = neighbors.filter(n => n.label.hasQuestionStructure).length;

  const confidence = Math.round((academicVotes / neighbors.length) * 100);

  return {
    isAcademicPaper:     academicVotes > neighbors.length / 2,
    clearanceScore:      Math.round(avgClearance),
    imageClarity,
    hasQuestionStructure: structVotes > neighbors.length / 2,
    confidence,
  };
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * TRAIN: Call this after every successful Gemini analysis.
 * Stores image features + Gemini labels into IndexedDB.
 */
export async function trainLocalBot(file: File, geminiAnalysis: PaperAnalysis): Promise<void> {
  try {
    if (!file.type.startsWith('image/')) return; // Only train on images for now
    const features = await extractImageFeatures(file);
    if (!features) return;

    await savePattern({
      features,
      label: {
        isAcademicPaper:     geminiAnalysis.isAcademicPaper,
        clearanceScore:      geminiAnalysis.clearanceScore,
        imageClarity:        geminiAnalysis.imageClarity,
        hasQuestionStructure: geminiAnalysis.hasQuestionStructure,
      },
      trainedAt: Date.now(),
    });
    console.log('[LocalPaperBot] Trained on new pattern. Total learned from DB.');
  } catch (e) {
    console.warn('[LocalPaperBot] Training failed:', e);
  }
}

/**
 * INFER: Run local classification when Gemini is unavailable.
 * Uses k-NN on learned patterns + heuristic fallback.
 */
export async function runLocalBot(file: File): Promise<LocalBotResult> {
  await updateBotStats(false);

  const isPdf = file.type === 'application/pdf';

  // ── PDF path ─────────────────────────────────────────────────────────────
  if (isPdf) {
    const { hasKeywords, keywordScore } = await extractPdfKeywords(file);
    const clearanceScore = keywordScore;
    const isAcademicPaper = hasKeywords && clearanceScore >= 40;
    const rejectionReason = isAcademicPaper ? null
      : 'PDF does not contain recognizable exam/question paper keywords. Please verify the file.';

    return {
      usedLearning: false,
      confidence: clearanceScore,
      analysis: {
        questionCount:        0,
        detectedSubject:      'Unknown',
        detectedTopics:       [],
        extractedText:        '',
        isNudeOrNsfw:         false,
        isAcademicPaper,
        imageClarity:         'clear',      // PDFs assumed clear if readable
        hasQuestionStructure: hasKeywords,
        clearanceScore,
        rejectionReason,
      },
    };
  }

  // ── Image path ────────────────────────────────────────────────────────────
  const features = await extractImageFeatures(file);
  if (!features) {
    // Cannot extract features — fail safe: send for review
    return {
      usedLearning: false,
      confidence: 0,
      analysis: {
        questionCount: 0, detectedSubject: 'Unknown', detectedTopics: [],
        extractedText: '', isNudeOrNsfw: false, isAcademicPaper: false,
        imageClarity: 'unreadable', hasQuestionStructure: false, clearanceScore: 0,
        rejectionReason: 'Could not process image. Please try a different format.',
      },
    };
  }

  // Try k-NN from learned patterns first
  const patterns = await getPatterns();
  const knnResult = knnClassify(features, patterns);

  // Heuristic baseline
  const heuristic = classifyFromFeatures(features);

  // Merge: k-NN wins if we have enough patterns, else heuristic
  const useKnn = knnResult !== null && patterns.length >= 5;
  const merged = useKnn ? knnResult : { ...heuristic, confidence: 40 };

  // Final combined decision (heuristic overrides k-NN for obvious unreadable)
  const finalClarity = heuristic.imageClarity === 'unreadable' ? 'unreadable' : merged.imageClarity;
  const finalScore   = Math.round((merged.clearanceScore + heuristic.clearanceScore) / 2);
  const finalAcademic = merged.isAcademicPaper && finalClarity !== 'unreadable' && finalScore >= 50;

  let rejectionReason: string | null = null;
  if (!finalAcademic) {
    if (finalClarity === 'unreadable') rejectionReason = 'Image is too blurry or dark. Please upload a clearer photo.';
    else if (finalScore < 50) rejectionReason = `Paper quality too low (local score: ${finalScore}/100). Ensure the paper is well-lit and fully visible.`;
    else rejectionReason = 'Image does not appear to be an academic question paper (local analysis).';
  }

  return {
    usedLearning: useKnn,
    confidence: merged.confidence ?? 40,
    analysis: {
      questionCount:        0,
      detectedSubject:      'Unknown (local)',
      detectedTopics:       [],
      extractedText:        '',
      isNudeOrNsfw:         false,   // local bot cannot detect NSFW — treat as false
      isAcademicPaper:      finalAcademic,
      imageClarity:         finalClarity,
      hasQuestionStructure: merged.hasQuestionStructure,
      clearanceScore:       finalScore,
      rejectionReason,
    },
  };
}
