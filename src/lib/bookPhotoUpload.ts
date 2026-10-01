import { GoogleGenAI } from '@google/genai';

/**
 * Uploads a book photo to Cloudinary
 * @param file The image file to upload
 * @returns The secure URL of the uploaded image
 */
export async function uploadBookPhoto(file: File): Promise<string> {
  const cloudName = import.meta.env.VITE_CLOUDINARY_CLOUD_NAME;
  const uploadPreset = import.meta.env.VITE_CLOUDINARY_UPLOAD_PRESET;

  if (!cloudName || !uploadPreset) {
    throw new Error('Cloudinary configuration is missing');
  }

  const formData = new FormData();
  formData.append('file', file);
  formData.append('upload_preset', uploadPreset);
  formData.append('folder', 'library-books');

  try {
    const response = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/image/upload`, {
      method: 'POST',
      body: formData,
    });

    if (!response.ok) {
      throw new Error(`Upload failed with status ${response.status}`);
    }

    const data = await response.json();
    return data.secure_url;
  } catch (error) {
    console.error('Error uploading to Cloudinary:', error);
    throw new Error('Failed to upload image. Please try again.');
  }
}

const EXTRACT_PROMPT = `You are an expert library cataloging assistant with OCR skills, analyzing book photos for an Indian university library system (IKG PTU Campus, Amritsar).

═══ TASK ═══
Analyze ALL provided images (cover, title page, spine, inner pages, stamps) and extract book metadata.

═══ MULTI-IMAGE STRATEGY ═══
- Cross-reference information across ALL images — title from cover, accession from stamp, author from title page
- If the same field appears in multiple images, prefer the CLEAREST/MOST COMPLETE version
- The cover may have a simplified title; the title page usually has the FULL title — prefer the title page version

═══ FIELDS TO EXTRACT ═══

1. BOOK TITLE:
   - The main title printed on the cover or title page (NOT the subtitle or edition number)
   - If the title appears in English and another language, prefer English
   - Include subtitle only if it's part of the main title (e.g., "Data Structures: Using C")
   - Do NOT include "Edition", "Revised", or author names as part of the title

2. AUTHOR(S):
   - All author names as an array of strings
   - Look on cover, title page, and spine
   - Format: ["First Last", "First Last"] — use the name as printed
   - If only last names are visible, include what's visible

3. ACCESSION NUMBER (sessionNumber):
   - This is a library registration code — NOT an ISBN or edition number
   - Common locations: library stamps (circular/rectangular), inner page stamps, spine labels
   - Common labels: "Acc.No.", "Accession No.", "Book No.", "Reg. No."
   - Common IKG PTU stamp format: circular stamp with "IKG PTU Campus" + "Acc.No. DXXX" + "Amritsar"
   - Extract ONLY the code (e.g., "D026", "2024-001", "B-143"), not the label
   - May be handwritten or stamped — look carefully at faded/blurry stamps

═══ OUTPUT FORMAT ═══
Return ONLY valid JSON (no markdown, no code fences):
{
  "title": "Full Book Title",
  "authors": ["Author One", "Author Two"],
  "sessionNumber": "D026",
  "confidence": {
    "title": <0.0 to 1.0>,
    "authors": <0.0 to 1.0>,
    "sessionNumber": <0.0 to 1.0>
  }
}

Rules:
- Omit any field (except confidence) if not visible in ANY image
- Set confidence to 0.5 or below if the text is blurry/partially visible
- Set confidence to 0.8+ only if clearly readable
- If NO useful information can be extracted, return: { "title": null, "authors": [], "sessionNumber": null, "confidence": { "title": 0, "authors": 0, "sessionNumber": 0 } }`;


const blobToBase64 = (blob: Blob): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result.split(',')[1]);
      } else {
        reject(new Error('Failed to convert blob to base64'));
      }
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
};

export interface ExtractedBookInfo {
  title?: string;
  authors?: string[];
  sessionNumber?: string;
}

/**
 * Extracts book information from a list of image URLs using Gemini AI
 * @param photoUrls Array of image URLs
 * @returns Extracted book information
 */
export async function extractFromGemini(photoUrls: string[]): Promise<ExtractedBookInfo> {
  try {
    const apiKey = await getApiKey();
    const ai = new GoogleGenAI({ apiKey });

    const imageParts = await Promise.all(
      photoUrls.map(async (url) => {
        const response = await fetch(url);
        const blob = await response.blob();
        const base64Data = await blobToBase64(blob);
        
        return {
          inlineData: {
            data: base64Data,
            mimeType: blob.type || 'image/jpeg',
          },
        };
      })
    );

    const modelsToTry = ['gemini-2.5-flash', 'gemini-3.6-flash', 'gemini-flash-latest'];
    let text = '';
    for (const model of modelsToTry) {
      try {
        const response = await ai.models.generateContent({
          model,
          contents: [{
            role: 'user',
            parts: [
              { text: EXTRACT_PROMPT },
              ...imageParts,
            ],
          }],
        });
        text = response.text ?? '';
        if (text) break;
      } catch (err) {
        console.warn(`Gemini extraction with ${model} failed, trying next model:`, err);
      }
    }

    if (!text) return {};

    // Clean up response text if it contains markdown formatting
    let cleanText = text.trim();
    if (cleanText.startsWith('```')) {
      cleanText = cleanText.replace(/^```(json)?/, '').replace(/```$/, '').trim();
    }

    const jsonMatch = cleanText.match(/\{[\s\S]*\}/);
    if (jsonMatch) cleanText = jsonMatch[0];

    return JSON.parse(cleanText) as ExtractedBookInfo;
  } catch (error) {
    console.error('Error extracting info from Gemini:', error);
    return {};
  }
}

/**
 * Gets the best available Gemini API key from env, user keys, or master pool.
 */
async function getApiKey(): Promise<string> {
  let activeKey = (import.meta.env.VITE_GEMINI_API_KEY as string) || '';
  try {
    const { getAuth } = await import('firebase/auth');
    const { collection, getDocs, getDoc, doc } = await import('firebase/firestore');
    const { db } = await import('./firebase');
    const auth = getAuth();
    const candidateKeys: string[] = [];
    if (auth.currentUser) {
      const snap = await getDoc(doc(db, 'users', auth.currentUser.uid));
      if (snap.exists()) {
        const data = snap.data();
        if (Array.isArray(data.geminiApiKeys)) candidateKeys.push(...data.geminiApiKeys);
      }
    }
    const masterSnap = await getDocs(collection(db, 'masterApiKeys'));
    if (!masterSnap.empty) {
      const keys = masterSnap.docs.map(d => d.data().key).filter((k: any) => typeof k === 'string' && k.length > 20);
      candidateKeys.push(...keys);
    }
    const valid = [...new Set(candidateKeys.filter((k: string) => typeof k === 'string' && k.length > 20))];
    if (valid.length > 0) activeKey = valid[Math.floor(Math.random() * valid.length)];
  } catch { /* use env key as fallback */ }
  if (!activeKey) throw new Error('No Gemini API key available. Please add one in Settings.');
  return activeKey;
}

/**
 * Extracts book information directly from File objects using Gemini AI
 */
export async function extractFromFiles(files: File[]): Promise<ExtractedBookInfo> {
  try {
    const apiKey = await getApiKey();
    const ai = new GoogleGenAI({ apiKey });

    const imageParts = await Promise.all(
      files.map(async (file) => ({
        inlineData: {
          data: await blobToBase64(file),
          mimeType: file.type || 'image/jpeg',
        },
      }))
    );

    const modelsToTry = ['gemini-2.5-flash', 'gemini-3.6-flash', 'gemini-flash-latest'];
    let text = '';
    let lastError: any = null;

    for (const model of modelsToTry) {
      try {
        const response = await ai.models.generateContent({
          model,
          contents: [{
            role: 'user',
            parts: [
              { text: EXTRACT_PROMPT },
              ...imageParts,
            ],
          }],
        });
        text = response.text ?? '';
        if (text) break;
      } catch (err: any) {
        lastError = err;
        console.warn(`Gemini extraction with ${model} failed, trying next:`, err?.message || err);
      }
    }

    if (!text) {
      if (lastError) console.error('All Gemini models failed for book extraction:', lastError);
      return {};
    }

    // Strip markdown code fences if present
    let cleanText = text.trim();
    if (cleanText.startsWith('```')) {
      cleanText = cleanText.replace(/^```(json)?/, '').replace(/```$/, '').trim();
    }

    // Extract JSON substring in case Gemini adds surrounding text
    const jsonMatch = cleanText.match(/\{[\s\S]*\}/);
    if (jsonMatch) cleanText = jsonMatch[0];

    return JSON.parse(cleanText) as ExtractedBookInfo;
  } catch (error) {
    console.error('Error extracting info from files:', error);
    return {};
  }
}
