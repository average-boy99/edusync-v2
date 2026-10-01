/**
 * Device-local AI learning bot using IndexedDB to cache book extraction results.
 */

export interface LocalBotResult {
  source: 'local' | 'gemini';
  confidence: number; // 0-100
  data: {
    title?: string;
    authors?: string[];
    sessionNumber?: string;
  };
}

const DB_NAME = 'LibraryBotDB';
const DB_VERSION = 1;

/**
 * Initializes the IndexedDB database.
 */
function initDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) {
      reject(new Error("IndexedDB is not supported"));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onerror = (event) => reject(request.error);

    request.onsuccess = (event) => {
      resolve((event.target as IDBOpenDBRequest).result);
    };

    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;
      if (!db.objectStoreNames.contains('imageFingerprints')) {
        db.createObjectStore('imageFingerprints', { keyPath: 'id', autoIncrement: true });
      }
      if (!db.objectStoreNames.contains('botStats')) {
        db.createObjectStore('botStats', { keyPath: 'id' });
      }
    };
  });
}

/**
 * Updates the bot statistics in IndexedDB.
 */
async function updateStats(isLocalHit: boolean) {
  try {
    const db = await initDB();
    return new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(['botStats'], 'readwrite');
      const store = transaction.objectStore('botStats');
      const request = store.get('stats');

      request.onsuccess = () => {
        const stats = request.result || { id: 'stats', totalLearned: 0, localHits: 0, geminiCalls: 0 };
        if (isLocalHit) {
          stats.localHits++;
        } else {
          stats.totalLearned++;
          stats.geminiCalls++;
        }
        const putRequest = store.put(stats);
        putRequest.onsuccess = () => resolve();
        putRequest.onerror = () => reject(putRequest.error);
      };
      request.onerror = () => reject(request.error);
    });
  } catch (error) {
    console.error("Failed to update stats", error);
  }
}

/**
 * Generates a perceptual image hash from an image file.
 * Resizes image to 16x16 grayscale using canvas, computes average brightness,
 * generates a 256-bit binary hash string.
 */
export async function generateImageHash(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = 16;
        canvas.height = 16;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error("Canvas 2D context not supported"));
          return;
        }
        ctx.drawImage(img, 0, 0, 16, 16);
        const imageData = ctx.getImageData(0, 0, 16, 16);
        const data = imageData.data;
        
        let sum = 0;
        const pixels: number[] = [];
        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const gray = (r * 0.299 + g * 0.587 + b * 0.114);
          pixels.push(gray);
          sum += gray;
        }
        
        const avg = sum / pixels.length;
        let hash = '';
        for (const pixel of pixels) {
          hash += pixel >= avg ? '1' : '0';
        }
        resolve(hash);
      };
      img.onerror = () => reject(new Error("Failed to load image"));
      img.src = e.target?.result as string;
    };
    reader.onerror = () => reject(new Error("Failed to read file"));
    reader.readAsDataURL(file);
  });
}

/**
 * Calculates the Hamming distance between two hash strings.
 */
export function hammingDistance(hash1: string, hash2: string): number {
  if (hash1.length !== hash2.length) return hash1.length;
  let distance = 0;
  for (let i = 0; i < hash1.length; i++) {
    if (hash1[i] !== hash2[i]) distance++;
  }
  return distance;
}

/**
 * Extracts book details using local IndexedDB caching first, falling back to Gemini AI.
 */
export async function extractBookDetails(
  photoFiles: File[],
  geminiExtractor: (files: File[]) => Promise<LocalBotResult['data']>
): Promise<LocalBotResult> {
  if (!photoFiles || photoFiles.length === 0) {
    throw new Error("No photo files provided");
  }

  try {
    const hash = await generateImageHash(photoFiles[0]);
    const db = await initDB();
    
    // Search for a match in local db
    const matchResult = await new Promise<{ data: any, distance: number } | null>((resolve, reject) => {
      const transaction = db.transaction(['imageFingerprints'], 'readonly');
      const store = transaction.objectStore('imageFingerprints');
      const request = store.getAll();
      
      request.onsuccess = () => {
        const fingerprints = request.result;
        let bestMatch = null;
        let minDistance = 50; // Threshold

        for (const fp of fingerprints) {
          const distance = hammingDistance(hash, fp.hash);
          if (distance < minDistance) {
            minDistance = distance;
            bestMatch = fp;
          }
        }

        if (bestMatch) {
          resolve({ data: bestMatch.extractedData, distance: minDistance });
        } else {
          resolve(null);
        }
      };
      request.onerror = () => reject(request.error);
    });

    // If cached result exists AND has valid extracted data, use local cache
    if (matchResult && (matchResult.data?.title || matchResult.data?.sessionNumber)) {
      await updateStats(true);
      return {
        source: 'local',
        confidence: Math.round((1 - matchResult.distance / 256) * 100),
        data: matchResult.data
      };
    } else {
      // Fallback to Gemini (either no local match, or cached data was empty)
      const data = await geminiExtractor(photoFiles);
      const hasValidData = Boolean(data?.title || data?.sessionNumber);

      // Store / overwrite result in cache ONLY if valid data was found
      if (hasValidData) {
        try {
          const transaction = db.transaction(['imageFingerprints'], 'readwrite');
          const store = transaction.objectStore('imageFingerprints');
          const allReq = store.getAll();
          allReq.onsuccess = () => {
            const existing = allReq.result?.find((fp: any) => hammingDistance(hash, fp.hash) < 50);
            if (existing) {
              store.put({ ...existing, hash, extractedData: data, timestamp: new Date().toISOString() });
            } else {
              store.add({
                hash,
                colorProfile: 'grayscale',
                extractedData: data,
                timestamp: new Date().toISOString()
              });
            }
          };
        } catch (cacheErr) {
          console.warn("Could not write to local cache:", cacheErr);
        }
      }

      await updateStats(false);

      return {
        source: 'gemini',
        confidence: hasValidData ? 100 : 0,
        data: data || {}
      };
    }
  } catch (error) {
    console.error("Local book bot error, falling back to Gemini", error);
    // If anything fails (like IndexedDB unavailable), fall back to Gemini
    const data = await geminiExtractor(photoFiles);
    const hasValidData = Boolean(data?.title || data?.sessionNumber);
    updateStats(false).catch(() => {});
    return {
      source: 'gemini',
      confidence: hasValidData ? 100 : 0,
      data: data || {}
    };
  }
}

/**
 * Retrieves statistics about the local bot usage.
 */
export async function getBotStats(): Promise<{
  totalLearned: number;
  localHits: number;
  geminiCalls: number;
  hitRate: string;
}> {
  try {
    const db = await initDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(['botStats'], 'readonly');
      const store = transaction.objectStore('botStats');
      const request = store.get('stats');

      request.onsuccess = () => {
        const stats = request.result || { id: 'stats', totalLearned: 0, localHits: 0, geminiCalls: 0 };
        const totalAttempts = stats.localHits + stats.geminiCalls;
        const hitRate = totalAttempts > 0 
          ? ((stats.localHits / totalAttempts) * 100).toFixed(1) + '%' 
          : '0%';
          
        resolve({
          totalLearned: stats.totalLearned,
          localHits: stats.localHits,
          geminiCalls: stats.geminiCalls,
          hitRate
        });
      };
      request.onerror = () => reject(request.error);
    });
  } catch (error) {
    console.error("Failed to get bot stats", error);
    return {
      totalLearned: 0,
      localHits: 0,
      geminiCalls: 0,
      hitRate: '0%'
    };
  }
}

/**
 * Deletes the local IndexedDB database, resetting the bot.
 */
export async function resetLocalBot(): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) {
      resolve();
      return;
    }
    const request = indexedDB.deleteDatabase(DB_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => resolve(); // Handle blocked deletion
  });
}
