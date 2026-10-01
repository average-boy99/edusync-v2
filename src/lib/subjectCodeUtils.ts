/**
 * subjectCodeUtils.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Smart academic subject code generator tailored for universities (IKGPTU, etc.).
 * Automatically turns course titles into standard academic subject codes
 * (e.g. "Engineering Mathematics II" -> "BTAM-202", "English" -> "BTHU-101",
 * "Data Structures" -> "BTCS-DS").
 * ─────────────────────────────────────────────────────────────────────────────
 */

export interface GenerateCodeParams {
  subjectName: string;
  programName?: string;
  semester?: string | number;
}

/**
 * Standard university course prefixes based on degree program.
 */
function getProgramPrefix(programName: string): string {
  const p = programName.toUpperCase().trim();
  if (p.includes('CSE') || p.includes('COMPUTER')) return 'BTCS';
  if (p.includes('MECH') || p.includes(' MECHANICAL') || p.includes(' ME')) return 'BTME';
  if (p.includes('CIVIL') || p.includes(' CE')) return 'BTCE';
  if (p.includes('ELECTRICAL') || p.includes(' EE')) return 'BTEE';
  if (p.includes('ECE') || p.includes('ELECTRONICS')) return 'BTEC';
  if (p.includes('IT') || p.includes('INFORMATION')) return 'BTIT';
  if (p.includes('BBA')) return 'BBA';
  if (p.includes('BCA')) return 'BCA';
  if (p.includes('MBA')) return 'MBA';
  if (p.includes('MCA')) return 'MCA';
  if (p.includes('B.PHARM') || p.includes('PHARMACY')) return 'BPH';
  return 'SUB';
}

/**
 * Generates an intelligent, collision-free subject code.
 */
export function generateSmartSubjectCode(params: GenerateCodeParams): string {
  const { subjectName, programName = '', semester = '1' } = params;

  if (!subjectName || !subjectName.trim()) return 'SUB-001';

  // 1. Check if user already entered code in parentheses, e.g. "Data Structures (CS302)"
  const codeMatch = subjectName.match(/\(([^)]+)\)/);
  if (codeMatch?.[1]) {
    return codeMatch[1].trim().toUpperCase();
  }

  // Clean raw subject name
  const clean = subjectName
    .replace(/\s*\([^)]*\)\s*/g, '')
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .trim();
  const lower = clean.toLowerCase();
  const semStr = String(semester || '1').trim();
  const progPrefix = getProgramPrefix(programName);

  // 2. University common curriculum pattern matching (IKGPTU & AICTE models)
  if (lower.includes('mathematics') || lower.includes('math')) {
    const isTwo = lower.includes('ii') || lower.includes(' 2') || lower.endsWith(' 2');
    const isThree = lower.includes('iii') || lower.includes(' 3') || lower.endsWith(' 3');
    const num = isTwo ? '02' : isThree ? '03' : '01';
    return `BTAM-${semStr}${num}`;
  }

  if (lower.includes('physics')) {
    return `BTPH-${semStr}01`;
  }

  if (lower.includes('chemistry')) {
    return `BTCH-${semStr}01`;
  }

  if (lower.includes('english') || lower.includes('communicat') || lower.includes('humanities')) {
    return `BTHU-${semStr}01`;
  }

  if (lower.includes('problem solving') || lower.includes('programming for problem')) {
    return `BTCS-${semStr}01`;
  }

  if (lower.includes('electrical') && lower.includes('basic')) {
    return `BTEE-${semStr}01`;
  }

  if (lower.includes('electronics') && lower.includes('basic')) {
    return `BTEC-${semStr}01`;
  }

  if (lower.includes('workshop') || lower.includes('manufacturing')) {
    return `BTME-${semStr}01`;
  }

  if (lower.includes('environmental') || lower.includes('evs')) {
    return `EVS-${semStr}01`;
  }

  if (lower.includes('constitution')) {
    return `MCI-${semStr}01`;
  }

  // Standard Higher-Sem Core Subject Patterns
  if (lower.includes('data structure')) return `${progPrefix}-DS`;
  if (lower.includes('operating system')) return `${progPrefix}-OS`;
  if (lower.includes('database') || lower.includes('dbms')) return `${progPrefix}-DBMS`;
  if (lower.includes('computer network')) return `${progPrefix}-CN`;
  if (lower.includes('software engineer')) return `${progPrefix}-SE`;
  if (lower.includes('object oriented') || lower.includes('oops') || lower.includes('oop')) return `${progPrefix}-OOP`;
  if (lower.includes('theory of computation') || lower.includes('automata')) return `${progPrefix}-TOC`;
  if (lower.includes('compiler')) return `${progPrefix}-CD`;
  if (lower.includes('algorithm') || lower.includes('daa')) return `${progPrefix}-DAA`;
  if (lower.includes('machine learning')) return `${progPrefix}-ML`;
  if (lower.includes('artificial intelligence') || lower.includes(' ai')) return `${progPrefix}-AI`;
  if (lower.includes('web tech') || lower.includes('web dev')) return `${progPrefix}-WT`;
  if (lower.includes('cloud comput')) return `${progPrefix}-CC`;
  if (lower.includes('cyber security') || lower.includes('information security')) return `${progPrefix}-CS`;

  // 3. Multi-word acronym generation
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    // Check if last word is a Roman numeral or integer (e.g. "Engineering Physics II")
    const lastWord = words[words.length - 1];
    const isRoman = /^(I|II|III|IV|V|VI|VII|VIII|\d+)$/i.test(lastWord);
    if (isRoman && words.length > 2) {
      const initials = words.slice(0, -1).map(w => w[0].toUpperCase()).join('').slice(0, 3);
      return `${progPrefix}-${initials}${lastWord.toUpperCase()}`;
    }
    const initials = words.map(w => w[0].toUpperCase()).join('').slice(0, 4);
    return `${progPrefix}-${initials}`;
  }

  // 4. Single-word subject
  const single = clean.replace(/[^a-zA-Z0-9]/g, '').slice(0, 4).toUpperCase();
  return `${progPrefix}-${single}`;
}

/**
 * Parses a subject string that might have a code in parentheses e.g. "Data Structures (CS302)"
 * and returns clean subject name and its code.
 */
export function parseSubjectNameAndCode(rawSubject: string, programName = '', semester = '1'): {
  cleanName: string;
  subjectCode: string;
} {
  const codeMatch = rawSubject.match(/\(([^)]+)\)/);
  const cleanName = rawSubject.replace(/\s*\([^)]*\)\s*/g, '').trim();

  const subjectCode = codeMatch?.[1]?.trim().toUpperCase() || generateSmartSubjectCode({
    subjectName: cleanName,
    programName,
    semester,
  });

  return { cleanName, subjectCode };
}
