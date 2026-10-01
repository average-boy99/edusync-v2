/**
 * imageOptimization.ts
 * Client-side high-speed image compression & preparation for AI Study Copilot 3.0.
 * Resizes raw camera / mobile photos (4-12MB) down to 100-250KB in milliseconds using HTML5 Canvas.
 */

export interface OptimizedImageResult {
  file: File;
  dataUrl: string;
  originalSizeKb: number;
  compressedSizeKb: number;
  reductionPercent: number;
}

export async function compressImageClientSide(
  file: File,
  maxDimension = 1400,
  quality = 0.75
): Promise<OptimizedImageResult> {
  const originalSizeKb = Math.round(file.size / 1024);

  // If already very small (< 100KB), return as is
  if (file.size < 100 * 1024 && file.type.startsWith('image/')) {
    const dataUrl = await fileToDataUrl(file);
    return {
      file,
      dataUrl,
      originalSizeKb,
      compressedSizeKb: originalSizeKb,
      reductionPercent: 0,
    };
  }

  // Load image into HTML Image element
  const img = await loadImageFromFile(file);

  // Calculate new dimensions maintaining aspect ratio
  let { width, height } = img;
  if (width > maxDimension || height > maxDimension) {
    if (width > height) {
      height = Math.round((height * maxDimension) / width);
      width = maxDimension;
    } else {
      width = Math.round((width * maxDimension) / height);
      height = maxDimension;
    }
  }

  // Draw onto canvas
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context not available for image optimization.');
  }

  // White background for transparent PNGs
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);

  // Export as JPEG with specified quality
  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  const blob = await dataUrlToBlob(dataUrl);

  const compressedFile = new File([blob], file.name.replace(/\.[^.]+$/, '.jpg'), {
    type: 'image/jpeg',
    lastModified: Date.now(),
  });

  const compressedSizeKb = Math.round(compressedFile.size / 1024);
  const reductionPercent = Math.max(
    0,
    Math.round(((originalSizeKb - compressedSizeKb) / originalSizeKb) * 100)
  );

  return {
    file: compressedFile,
    dataUrl,
    originalSizeKb,
    compressedSizeKb,
    reductionPercent,
  };
}

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = e => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Failed to load image file into memory.'));
      img.src = e.target?.result as string;
    };
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = e => resolve(e.target?.result as string);
    reader.onerror = () => reject(new Error('Failed to convert file to data URL.'));
    reader.readAsDataURL(file);
  });
}

function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  return fetch(dataUrl).then(res => res.blob());
}
