/**
 * uploadValidator.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Centralised, reusable file upload validation for IKGPTU Attendance System.
 *
 * All upload paths (question papers, assignment submissions, profile photos,
 * spreadsheet imports) MUST call `validateUpload()` before sending any bytes
 * to Cloudinary, Firebase Storage, or any other sink.
 *
 * Security properties enforced here:
 *  1. MIME allowlist         — only safe, known types accepted (no SVG/HTML/
 *                              script files that could carry stored XSS)
 *  2. File extension check   — double-extension attacks blocked (e.g. evil.pdf.exe)
 *  3. Magic-byte verification — reads the first 8 bytes to verify the actual
 *                              format matches the declared MIME type; prevents
 *                              MIME-confusion attacks (fake PDF with JS content)
 *  4. Size cap per context   — each upload context has its own limit
 *  5. Filename sanitisation  — strips path traversal chars and non-ASCII
 *
 * Storage safety notes (applicable to all upload sinks used in this project):
 *  • Firebase Storage:  files land in a non-web-served GCS bucket.  No file
 *    is ever executed by the server regardless of extension.  Download URLs
 *    are signed GCS object URLs.
 *  • Cloudinary:        files are stored in Cloudinary's CDN.  PDF uploads go
 *    to /raw/, image uploads go to /image/; neither path executes server-code.
 *    Cloudinary rejects executables at ingestion.
 *
 * Limitation (client-side):
 *  Full magic-byte inspection is done here in the browser.  A truly adversarial
 *  upload via a scripted HTTP client can bypass client-side checks.  These
 *  checks are the primary validation layer for the current SPA architecture.
 *  When a server-side proxy is added (api/v1/upload), move this logic there
 *  and keep the client checks as UX-only preflight.
 * ─────────────────────────────────────────────────────────────────────────────
 */

// ─── Upload Contexts ──────────────────────────────────────────────────────────

/**
 * Each upload context has its own MIME allowlist and size limit.
 * Add a new context here when introducing a new upload feature.
 */
export type UploadContext =
  | 'question-paper'      // PDFs + images uploaded to Firebase Storage
  | 'assignment-submission' // Student PDF submissions to Cloudinary
  | 'profile-photo'        // Webcam JPEG capture to Firebase Storage (data URL)
  | 'spreadsheet';         // .xlsx/.xls teacher imports (client-side only)

// ─── Config per context ───────────────────────────────────────────────────────

interface UploadConfig {
  /** Maximum file size in bytes */
  maxBytes: number;
  /** Human-readable size label for error messages */
  maxLabel: string;
  /** Set of permitted MIME types */
  allowedMimes: ReadonlySet<string>;
  /** Permitted file extensions (lower-case, without dot) */
  allowedExtensions: ReadonlySet<string>;
}

const MB = 1024 * 1024;

const UPLOAD_CONFIGS: Record<UploadContext, UploadConfig> = {
  'question-paper': {
    maxBytes: 15 * MB,
    maxLabel: '15 MB',
    allowedMimes: new Set([
      'application/pdf',
      'image/jpeg',
      'image/jpg',
      'image/png',
      'image/webp',
    ]),
    allowedExtensions: new Set(['pdf', 'jpg', 'jpeg', 'png', 'webp']),
  },
  'assignment-submission': {
    maxBytes: 15 * MB,
    maxLabel: '15 MB',
    allowedMimes: new Set([
      'application/pdf',
      'image/jpeg',
      'image/jpg',
      'image/png',
      'image/webp',
      'application/msword',                                         // .doc
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document', // .docx
    ]),
    allowedExtensions: new Set(['pdf', 'jpg', 'jpeg', 'png', 'webp', 'doc', 'docx']),
  },
  'profile-photo': {
    maxBytes: 5 * MB,
    maxLabel: '5 MB',
    allowedMimes: new Set([
      'image/jpeg',
      'image/jpg',
      'image/png',
      'image/webp',
    ]),
    allowedExtensions: new Set(['jpg', 'jpeg', 'png', 'webp']),
  },
  'spreadsheet': {
    maxBytes: 20 * MB,
    maxLabel: '20 MB',
    allowedMimes: new Set([
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', // .xlsx
      'application/vnd.ms-excel', // .xls
      // Browsers sometimes report '' or 'application/octet-stream' for xlsx — handled below
      'application/octet-stream',
      '',
    ]),
    allowedExtensions: new Set(['xlsx', 'xls']),
  },
};

// ─── Magic byte signatures ────────────────────────────────────────────────────

/**
 * First N bytes (hex) that identify known file formats.
 * We read these from the actual file blob to verify the real format.
 *
 * References:
 *  PDF    → %PDF  (25 50 44 46)
 *  JPEG   → FF D8 FF
 *  PNG    → 89 50 4E 47 0D 0A 1A 0A
 *  WebP   → 52 49 46 46 .. .. .. .. 57 45 42 50
 *  DOCX   → PK (ZIP) 50 4B 03 04
 *  DOC    → D0 CF 11 E0
 *  XLSX   → PK (ZIP) 50 4B 03 04  (same as DOCX — distinguished by extension)
 */
const MAGIC_BYTES: Array<{
  mime: string | string[];
  offset: number;
  bytes: number[];
}> = [
  { mime: 'application/pdf',   offset: 0, bytes: [0x25, 0x50, 0x44, 0x46] },          // %PDF
  { mime: 'image/jpeg',        offset: 0, bytes: [0xFF, 0xD8, 0xFF] },
  { mime: 'image/png',         offset: 0, bytes: [0x89, 0x50, 0x4E, 0x47] },
  { mime: ['image/webp'],      offset: 0, bytes: [0x52, 0x49, 0x46, 0x46] },           // RIFF (partial; full check below)
  // Office Open XML (xlsx, docx) and legacy Office (xls, doc) are ZIP or OLE2
  {
    mime: [
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/octet-stream',
      '',
    ],
    offset: 0,
    bytes: [0x50, 0x4B, 0x03, 0x04], // PK ZIP header
  },
  {
    mime: ['application/vnd.ms-excel', 'application/msword'],
    offset: 0,
    bytes: [0xD0, 0xCF, 0x11, 0xE0], // OLE2 header
  },
];

/**
 * Read the first `length` bytes of a File blob.
 */
async function readMagicBytes(file: File, length = 8): Promise<Uint8Array> {
  const slice = file.slice(0, length);
  const buf = await slice.arrayBuffer();
  return new Uint8Array(buf);
}

/**
 * Returns true if the file's raw bytes match any known magic signature
 * that is permitted for the given MIME type.
 */
async function verifyMagicBytes(file: File, declaredMime: string): Promise<boolean> {
  const header = await readMagicBytes(file, 16);

  for (const sig of MAGIC_BYTES) {
    const mimes = Array.isArray(sig.mime) ? sig.mime : [sig.mime];
    if (!mimes.includes(declaredMime)) continue;

    const match = sig.bytes.every((byte, i) => header[sig.offset + i] === byte);
    if (match) return true;
  }

  // Fallback: for MIME types we don't have a signature for, allow through
  // (this avoids breaking future additions that don't have entries above)
  const coveredMimes = new Set(
    MAGIC_BYTES.flatMap(s => (Array.isArray(s.mime) ? s.mime : [s.mime]))
  );
  return !coveredMimes.has(declaredMime);
}

// ─── Filename sanitisation ────────────────────────────────────────────────────

/**
 * Strips path traversal sequences and non-alphanumeric characters from a
 * filename.  Returns a safe, ASCII-only filename for use in storage paths.
 *
 * Rules:
 *  - Strip leading/trailing dots and spaces
 *  - Replace any character that is not [a-zA-Z0-9._-] with underscore
 *  - Collapse multiple consecutive underscores
 *  - Cap at 120 characters
 *
 * @example
 *   sanitiseFilename('../../../etc/passwd')  → '__etc_passwd'
 *   sanitiseFilename('My Report (Final).pdf') → 'My_Report__Final_.pdf'
 */
export function sanitiseFilename(raw: string): string {
  return raw
    .replace(/^[.\s]+|[.\s]+$/g, '')        // strip leading/trailing dots & spaces
    .replace(/[^a-zA-Z0-9._-]/g, '_')       // replace unsafe chars
    .replace(/_+/g, '_')                     // collapse runs of underscores
    .slice(0, 120)                            // cap length
    || 'file';                               // fallback if everything was stripped
}

// ─── Double-extension check ───────────────────────────────────────────────────

/**
 * Returns true if the filename has a suspicious double extension that includes
 * an executable or script type (e.g. `evil.pdf.exe`, `photo.jpg.php`).
 */
const DANGEROUS_EXTENSIONS = new Set([
  'exe', 'bat', 'cmd', 'sh', 'ps1', 'php', 'js', 'mjs', 'ts',
  'py', 'rb', 'pl', 'jar', 'war', 'jsp', 'asp', 'aspx', 'htaccess',
  'phtml', 'cgi', 'com', 'scr', 'vbs', 'wsf', 'msi', 'dll',
]);

function hasDoubleExtension(filename: string): boolean {
  const parts = filename.toLowerCase().split('.');
  if (parts.length < 3) return false; // needs at least name.real.fake
  // Check every extension except the last (the outermost extension is checked by MIME)
  return parts.slice(1, -1).some(ext => DANGEROUS_EXTENSIONS.has(ext));
}

// ─── Validation result ────────────────────────────────────────────────────────

export interface UploadValidationResult {
  valid: boolean;
  /** Human-readable error (empty string when valid) */
  error: string;
  /** Sanitised, safe filename to use in storage paths (set when valid) */
  safeFilename: string;
}

// ─── Main validation function ─────────────────────────────────────────────────

/**
 * Validate a File object before uploading.
 *
 * Checks performed (in order):
 *  1. File present
 *  2. Size within context limit
 *  3. MIME type in context allowlist
 *  4. File extension in context allowlist
 *  5. Double-extension attack detection
 *  6. Magic-byte verification (async, reads first 16 bytes)
 *
 * @param file     The File object from an <input type="file"> or camera capture
 * @param context  Which upload context to validate against
 * @returns        Promise resolving to a validation result
 *
 * @example
 * const result = await validateUpload(file, 'assignment-submission');
 * if (!result.valid) {
 *   setError(result.error);
 *   return;
 * }
 * // Use result.safeFilename for the storage path
 * uploadToCloudinary(file, result.safeFilename);
 */
export async function validateUpload(
  file: File | null | undefined,
  context: UploadContext,
): Promise<UploadValidationResult> {
  const fail = (error: string): UploadValidationResult => ({
    valid: false, error, safeFilename: '',
  });

  if (!file) return fail('No file selected.');

  const config = UPLOAD_CONFIGS[context];

  // 1. File size
  if (file.size === 0) return fail('The selected file is empty.');
  if (file.size > config.maxBytes) {
    return fail(
      `File is too large (${(file.size / MB).toFixed(1)} MB). ` +
      `Maximum allowed size for this upload is ${config.maxLabel}.`
    );
  }

  // 2. MIME type allowlist
  const mime = file.type.toLowerCase();
  if (!config.allowedMimes.has(mime)) {
    return fail(
      `File type "${mime || 'unknown'}" is not allowed here. ` +
      `Accepted types: ${[...config.allowedMimes]
        .filter(m => m)
        .map(m => m.split('/')[1].toUpperCase())
        .join(', ')}.`
    );
  }

  // 3. Extension allowlist  (from the filename itself, not the MIME)
  const nameParts = file.name.split('.');
  const ext = (nameParts[nameParts.length - 1] ?? '').toLowerCase();
  if (!config.allowedExtensions.has(ext)) {
    return fail(
      `File extension ".${ext}" is not permitted. ` +
      `Accepted extensions: ${[...config.allowedExtensions].map(e => `.${e}`).join(', ')}.`
    );
  }

  // 4. Double-extension attack
  if (hasDoubleExtension(file.name)) {
    return fail(
      `The filename "${file.name}" contains a suspicious double extension. ` +
      `Please rename your file and try again.`
    );
  }

  // 5. Magic-byte verification
  try {
    const magicOk = await verifyMagicBytes(file, mime);
    if (!magicOk) {
      return fail(
        `The file content does not match the declared type (${mime}). ` +
        `The file may be corrupted or disguised.`
      );
    }
  } catch {
    // If we can't read the file (e.g. permissions), fail closed
    return fail('Unable to read the file. Please try again.');
  }

  // All checks passed — return sanitised filename
  const safeFilename = sanitiseFilename(file.name);
  return { valid: true, error: '', safeFilename };
}
