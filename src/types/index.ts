export type UserRole = 'student' | 'teacher' | 'admin' | 'librarian';

export interface UserProfile {
  uid: string;
  name: string;
  email: string;
  role: UserRole;
  semester?: string;
  courses?: string[]; // IDs of courses
  studentId?: string; // Used as Roll No (IKGPTU format: 7digits/Course/Branch/Year)
  photoUrl?: string;
  course?: string; // Academic course (e.g., BTech CSE)
  phone?: string;
  isProfileComplete?: boolean;
  rfidUid?: string; // Hardware RFID token UID for attendance
  // ── Batch membership (admin-managed) ───────────────────────────────────
  /** ID of the batch this student belongs to (set by admin). */
  batchId?: string;
  /** Display name of the batch e.g. "BTech CSE 2027". Denormalized. */
  batchName?: string;
  // ── Admin course notification ───────────────────────────────────────────
  /**
   * Set to true by admin when a new HOD-created course is assigned to a teacher.
   * Cleared by the teacher when they acknowledge it.
   * Intentionally named 'hasNewAdminCourse' (NOT 'hasNewAssignment') to avoid
   * confusion with student assignment submission notifications.
   */
  hasNewAdminCourse?: boolean;
  // Faculty suspension fields (HOD-managed)
  suspended?: boolean;
  suspendedAt?: string;
  suspendedBy?: string; // HOD uid
  // Teacher approval workflow (HOD-managed)
  teacherStatus?: 'pending' | 'approved' | 'rejected';
  approvedBy?: string;   // HOD uid who approved
  approvedAt?: string;   // ISO timestamp
  rejectedBy?: string;   // HOD uid who rejected
  rejectedAt?: string;   // ISO timestamp
  // ── Download credit economy fields ───────────────────────────────────
  /** Extra download credits earned from uploading papers (above base quota). */
  downloadCredits?: number;
  /** Free base-quota downloads used in the current 30-day window. */
  baseDownloadsUsed?: number;
  /** ISO timestamp when the 30-day base download window resets. */
  baseDownloadsResetAt?: string;
  /** Count of duplicate papers uploaded by the user to calculate credits progression. */
  duplicateUploadCount?: number;
  // ── Earnings fields ─────────────────────────────────────────────
  /** Cumulative ₹ earned (all time). */
  totalEarned?: number;
  /** ₹ earned not yet paid out. Cleared when admin triggers a payout. */
  pendingPayout?: number;
  /** Set to true when admin has reviewed and is ready to process payment. */
  payoutPending?: boolean;
  /** Set to true by fraud scanner — freezes future earnings until admin reviews. */
  payoutFrozen?: boolean;
  payoutFrozenAt?: string;
  payoutFrozenReason?: string;
  // ── HOD stream binding fields ─────────────────────────────────────────
  /** Academic stream this HOD oversees (e.g. 'B.Tech CSE'). Set on invite signup. */
  stream?: string;
  /** Department label for HODs (often same as stream). */
  department?: string;
  /** True if this HOD is the first / master admin (root of trust). */
  isRootAdmin?: boolean;
  /** ID of the AcademicProgram this HOD is bound to. */
  assignedProgramId?: string;
}

/** Invite link created by HOD to onboard a new Faculty member. */
export interface InviteLink {
  id: string;
  token: string;       // UUID used in the URL
  createdBy: string;   // HOD uid
  createdAt: string;   // ISO timestamp
  expiresAt: string;   // ISO timestamp (createdAt + 15 min)
  status: 'active' | 'used' | 'expired';
  usedByUid?: string;
  usedByName?: string;
  usedAt?: string;
  // ── HOD invite stream binding ─────────────────────────────────────────────
  /** Academic stream assigned to this HOD invite (e.g., 'B.Tech CSE'). */
  targetStream?: string;
  /** AcademicProgram.id bound to this HOD invite. */
  targetProgramId?: string;
}

export interface Course {
  id: string;
  name: string;
  code: string;
  description?: string;
  teacherId: string;
  semester: string;
  joinCode: string;
  isSingleUseCode?: boolean;
  isCodeUsed?: boolean;
  maxStudents?: number;
  /** When false, new students cannot join via code (teacher has closed enrollment) */
  isEnrollmentOpen?: boolean;
  /** When true, students must have a Roll No set on their profile to join/be enrolled */
  requireRollNo?: boolean;
  // ── Admin-created course fields ──────────────────────────────────────────
  /** true = this course was created by HOD via batch assignment, not by the teacher directly */
  adminCreated?: boolean;
  /** ID of the Batch whose students are enrolled in this course */
  batchId?: string;
  /** Display name of the batch. Denormalized for quick rendering. */
  batchName?: string;
  /** Program this course belongs to (e.g. "BTECH-CSE") */
  programId?: string;
  /** Session type for timetable generation */
  sessionType?: 'lecture' | 'lab' | 'tutorial';
  /** ID of the CourseAssignment document that spawned this course */
  assignmentId?: string;
}

export interface AttendanceRecord {
  id: string;
  studentId: string;
  courseId: string;
  date: string; // ISO string
  status: 'present' | 'absent' | 'late';
}

export interface Exam {
  id: string;
  courseId: string;
  title: string;
  type: 'MST' | 'MST1' | 'MST2' | 'Final' | 'Quiz';
  maxMarks: number;
  date: string;
}

export interface Score {
  id: string;
  studentId: string;
  examId: string;
  marksObtained: number;
}

export interface GeneratedQuestion {
  id: string;
  text: string;
  marks: number;
}

export interface PaperSection {
  title: string;
  description: string;
  questions: GeneratedQuestion[];
}

export interface GeneratedPaper {
  subjectName: string;
  semester: string;
  type: 'MST' | 'MST1' | 'MST2' | 'Final';
  totalMarks: number;
  timeAllowed: string;
  sections: PaperSection[];
  topicsCovered: string[];
  generatedBy?: 'AI' | 'Template';
}

export interface QuestionPaper {
  id: string;
  title: string;
  type: 'MST' | 'MST1' | 'MST2' | 'Final';
  year: string;
  fileUrl: string;
  semester: string;
  subjectName: string;
  subjectCode?: string;   // optional subject code (e.g. BTCS-301)
  courseName: string;
  uploadedBy: string;
  uploaderName?: string;  // display name of uploader
  createdAt: string;
  /** Extracted text stored for future duplicate-detection comparisons. */
  textFingerprint?: string;
  /** True when this paper was generated by AI (no physical file). */
  isAIGenerated?: boolean;
  /** Full paper content for AI-generated papers. */
  content?: GeneratedPaper;
  /** Number of fraud-filtered (counted) downloads. Updated atomically server-side. */
  downloadCount?: number;
  /** Total ₹ earnings milestones already triggered for this paper. */
  earningsAwarded?: number;
  /**
   * Paper publication status.
   * - 'published' (default): visible to everyone.
   * - 'pending_approval': flagged personal/non-academic photo; held for teacher review.
   * - 'rejected': teacher reviewed and rejected.
   */
  status?: 'published' | 'pending_approval' | 'rejected';
  /** URL of the flagged personal photo, for teacher review preview. */
  flaggedPhotoUrl?: string;
  /** Reason the paper was flagged for review. */
  flagReason?: string;
}

export interface DuplicateLog {
  id: string;
  uploadedBy: string;
  uploaderName: string;
  uploaderEmail: string;
  subjectName: string;
  paperType: 'MST' | 'MST1' | 'MST2' | 'Final';
  semester: string;
  similarityScore: number;   // 0–100
  matchedPaperId?: string;   // ID of the existing paper it was compared to
  analysis: {
    questionCount: number;
    detectedSubject: string;
    detectedTopics: string[];
  };
  loggedAt: string;          // ISO timestamp
}

export interface AttendanceSession {
  id: string;
  courseId: string;
  teacherId: string;
  startTime: string;
  endTime?: string;
  latitude: number;
  longitude: number;
  radius: number; // in meters
  isActive: boolean;
  usePin?: boolean;
  pin?: string;
  /** IDs of RoomResource docs claimed for this session (projector, lab, etc.) */
  resourceIds?: string[];
  /** Free-text room label e.g. "LT-2", "Lab-3" (fallback when no RoomResource exists) */
  roomLabel?: string;
  /**
   * 5-digit numeric Room ID generated when the teacher starts a session.
   * The teacher reads this aloud; students/hardware enter it on the ESP32 device.
   * The ESP32 queries Firestore: attendanceSessions where roomId == enteredId && isActive == true.
   * Stored as a string to preserve leading zeros (e.g. "00347").
   */
  roomId?: string;
  /**
   * Human-readable course name. Denormalized here so the ESP32 can display it
   * on the OLED screen without a second Firestore lookup to the courses collection.
   * Set automatically when the session is created.
   */
  courseName?: string;
}

export interface EvaluationPaperConfig {
  /** Unique identifier, e.g. "paper_1", "paper_2", "mst_1" */
  id: string;
  /** Display title, e.g. "Paper 1 (Mid-Term 1)", "Pre-Final Exam" */
  name: string;
  /** Short abbreviation for table column headers, e.g. "P1", "P2", "MST1" */
  shortCode: string;
  /** Maximum marks possible for this paper (e.g. 25, 50, 100) */
  maxMarks: number;
  /** Relative weight multiplier in the calculation (default: 1) */
  weight: number;
  /** Optional term / quarter / semester tag, e.g. "Term 1", "Quarter 2" */
  termLabel?: string;
  /** Number of expected assignments tied to this paper (e.g. 2 or 3) */
  assignmentCount?: number;
  /** Maximum marks allocated to assignments for this paper */
  assignmentMaxMarks?: number;
}

export type PaperAggregationMethod =
  | 'equal_average'    // Simple mean average of all active papers
  | 'weighted_average' // Sum(marks * weight) / Sum(weight)
  | 'best_n'           // Best N papers (e.g. Best 3 of 4)
  | 'direct_sum';      // Direct summation of all paper marks

export interface Assignment {
  id: string;
  courseId: string;
  courseName?: string;
  teacherId: string;
  teacherName?: string;
  title: string;
  description?: string;
  fileUrl?: string;
  fileName?: string;
  type: 'text' | 'pdf' | 'photo';
  createdAt: any;
  dueDate?: string;
  /** Optional paper association (e.g. "paper_1", "paper_2") */
  paperId?: string;
}

export interface InternalGrade {
  id: string;
  studentId: string;
  courseId: string;
  /** Legacy MST-1 mark (mirrors paperScores['paper_1'] for backward compatibility) */
  msg1: number;
  /** Legacy MST-2 mark (mirrors paperScores['paper_2'] for backward compatibility) */
  msg2: number;
  /** Dynamic map of paperId -> marks obtained by student */
  paperScores?: Record<string, number>;
  /** Dynamic map of paperId -> assignment score for that paper */
  paperAssignmentScores?: Record<string, number>;
  attendanceMarks: number;
  assignmentMarks: number;
  otherInternal: number;
  totalInternal: number;
  updatedAt: string;
}

export interface AssignmentSubmission {
  id: string;
  assignmentId: string;
  courseId: string;
  studentId: string;
  studentName?: string;
  studentRollNo?: string;
  fileUrl?: string;
  fileName?: string;
  fileType?: 'pdf' | 'photo' | 'text';
  answerText?: string;
  status: 'submitted' | 'graded';
  marks?: number;
  maxMarks?: number;
  feedback?: string;
  submittedAt: string;
  gradedAt?: string;
  gradedBy?: string;
}

export interface AssignmentNotification {
  id: string;
  recipientId: string;
  assignmentId: string;
  courseId: string;
  courseName: string;
  teacherName?: string;
  title: string;
  message: string;
  type: 'assignment_posted' | 'assignment_graded';
  marks?: number;
  maxMarks?: number;
  feedback?: string;
  read: boolean;
  createdAt: string;
}


export interface AcademicProgram {
  id: string;
  name: string;
  semesters: number;
  subjects: Record<string, string[]>; // semester -> list of subject names
}

/**
 * A single lab allocation entry: one teacher assigned to one specific lab room.
 * Constraint: No single teacher can be assigned to two labs.
 */
export interface LabAllocation {
  id: string;
  /** Lab/subject name, e.g. "Computer Networks Lab" */
  labName: string;
  /** Room/lab number, e.g. "Lab 3 (Room 302)" */
  labNumber: string;
  /** UID of the assigned faculty member */
  teacherId: string;
  /** Denormalized faculty name for fast display */
  teacherName: string;
  /** HOD's stream, e.g. "B.Tech CSE" */
  stream: string;
  createdAt: string;
  updatedAt: string;
  /** HOD UID who created/last updated this allocation */
  updatedBy: string;
}

export interface SystemConfig {
  tokenizationTeacherId: string;
  libraryTeacherId?: string;
  labAllocations?: LabAllocation[];
}

// ── Admin Batch / Assignment / Resource types ────────────────────────────────

/**
 * A Batch represents one cohort of students under a specific program+semester.
 * e.g. "BTech CSE 2027", Semester 1, Academic Year 2024-25.
 * Admin creates batches and adds students to them.
 * When a teacher is assigned a subject for a batch, all batch.studentIds
 * are auto-enrolled in the resulting Course.
 */
export interface Batch {
  id: string;
  programId: string;
  programName: string;    // Denormalized for display
  semester?: string;       // "1"–"8" — always a plain number string
  batchName?: string;      // e.g. "BTech CSE 2027", "Section A 2024"
  academicYear?: string;   // e.g. "2024-2025"
  studentIds: string[];   // UIDs of enrolled students
  createdBy: string;      // admin uid
  createdAt: string;      // ISO timestamp
  maxCapacity?: number;
  name?: string;          // Alias for batchName in legacy components
  currentSemester?: number; // Legacy semester number
  maxSemesters?: number;
  startYear?: number;
  endYear?: number;
  status?: 'active' | 'archived' | string;
}

/**
 * Records that admin assigned a specific teacher to teach a specific subject
 * for a specific batch. One doc per subject per batch.
 * Creating this doc triggers auto-creation of a Course and batch enrollment.
 */
export interface CourseAssignment {
  id: string;
  programId: string;
  semester: string;       // plain number string e.g. "3"
  batchId: string;
  batchName: string;      // Denormalized
  subjectName: string;    // e.g. "Data Structures" — from AcademicProgram catalog
  subjectCode: string;    // e.g. "BTCS-302" — canonical key, prevents name mismatch
  teacherId: string;
  teacherName: string;    // Denormalized
  courseId?: string;      // Set after Course is auto-created
  status: 'assigned' | 'course_created' | 'students_enrolled';
  assignedBy: string;     // admin uid
  assignedAt: string;     // ISO timestamp
  sessionType: 'lecture' | 'lab' | 'tutorial';
  /**
   * Optional: ID of the RoomResource pre-linked to this assignment.
   * When set, the resource is auto-claimed (Mode A) when teacher starts a session
   * for the matching timetable period. Teacher can still override (Mode B).
   */
  resourceId?: string;
  /** Human-readable room label e.g. "Lab-3", "LT-1" */
  roomLabel?: string;
}

/**
 * A physical or shared resource that teachers claim when starting a session.
 * e.g. projectors, smart boards, labs.
 * Admin manages the master list. Resource board shows live usage.
 */
export interface RoomResource {
  id: string;
  name: string;                   // e.g. "Projector – LT1", "Chemistry Lab"
  type: 'projector' | 'lab' | 'smartboard' | 'other';
  location: string;               // e.g. "Room 302", "Lab Block B"
  /** courseId of the active session currently using this resource */
  inUseByCourseId?: string;
  /** Teacher name for display on the resource board */
  inUseByTeacherName?: string;
  /** Course/subject name for display on the resource board */
  inUseByCourseName?: string;
  /** ISO timestamp when this resource was claimed */
  inUseSince?: string;
}

/**
 * A single period slot in the generated timetable.
 * One doc per period per day per batch.
 *
 * Resource linkage:
 *   - resourceId links to a RoomResource for Mode A (timetable-linked auto-claim).
 *   - When teacher starts a session and a TimetableSlot matches (same courseId +
 *     current weekday + current period), resourceId is auto-claimed.
 *   - Teacher can still override via Mode B (manual resource picker).
 */
export interface TimetableSlot {
  id: string;
  batchId: string;
  semester: string;
  academicYear: string;
  weekday: 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat';
  periodNumber: number;     // 1–8
  startTime: string;        // "09:00"
  endTime: string;          // "10:00"
  courseId: string;
  subjectName: string;      // Denormalized
  teacherId: string;
  teacherName: string;      // Denormalized
  sessionType: 'lecture' | 'lab' | 'tutorial' | 'break' | 'free';
  /**
   * Mode A resource: ID of the RoomResource pre-assigned for this slot.
   * Auto-claimed when session starts. Teacher can override via manual picker.
   */
  resourceId?: string;
  /** Human-readable room label e.g. "Lab-3", "LT-1" */
  roomLabel?: string;
  isGenerated: boolean;
  generatedAt: string;
}

// ── Download credit economy ──────────────────────────────────────────

/**
 * Immutable audit log written by api/v1/papers/download.ts every time
 * a user attempts to download a paper (whether counted or not).
 */
export interface DownloadLog {
  id: string;
  /** Firebase UID of the downloader. */
  downloadedBy: string;
  /** ID of the questionPapers document. */
  paperId: string;
  /** 32-char device fingerprint (hashed UA+screen+TZ). */
  deviceFingerprint: string;
  /** First 3 octets of the downloader's IP (e.g. "192.168.1"). Never the full IP. */
  ipFirstOctets: string;
  /** ISO timestamp of the download attempt. */
  downloadedAt: string;
  /** true if this download was counted toward the uploader's earnings. */
  counted: boolean;
  /** Why this download was NOT counted (empty if counted). */
  reason?: string;
}

/**
 * Fraud signal written by the fraud scanner or the download gate.
 * Reviewed by admins before any payout action is taken.
 */
export interface SuspectedFraud {
  id: string;
  uploaderUid: string;
  pattern: string;     // 'A_subnet_spike' | 'B_new_account_cluster' | 'C_download_spike'
  paperId?: string;
  detectedAt: string;
  [key: string]: any;  // pattern-specific evidence fields
}

// ── Library Types ──────────────────────────────────────────────────────────

export interface LibraryBook {
  id: string;
  sessionNumber: string;
  title: string;
  authors: string[];
  almiraNumber?: string;
  shelfNumber?: string;
  photos?: string[];
  totalCopies: number;
  availableCopies: number;
  createdAt?: string;
}

export interface BookIssue {
  id: string;
  bookId: string;
  bookTitle: string;
  bookAuthors?: string[];
  sessionNumber: string;
  studentId: string;
  studentName: string;
  studentRollNo?: string;
  studentEmail?: string;
  courseId: string;
  courseName: string;
  issuedBy: string;
  issuedAt: string;
  dueDate: string;
  status: 'issued' | 'reissued' | 'returned' | 'overdue';
  returnedAt?: string;
  reissuedAt?: string;
  reissuedBy?: string;
  renewCount?: number;
  // Overdue fine tracking (₹2 per day overdue)
  overdueDays?: number;
  fineAmount?: number;
  fineRatePerDay?: number;
  finePaid?: boolean;
  // ── Teacher book issuance fields ──────────────────────────────────────────
  /** When true this record is a teacher book issue (not a student issue). */
  issuedToTeacher?: boolean;
  /** UID of the teacher the book was issued to. */
  teacherId?: string;
  /** Display name of the teacher the book was issued to. */
  teacherName?: string;
  /** Email of the teacher the book was issued to. */
  teacherEmail?: string;
  /** Department / designation of the teacher, for display only. */
  teacherDepartment?: string;
}

export interface LibraryNotification {
  id: string;
  recipientId: string;
  recipientEmail: string;
  studentName: string;
  bookTitle: string;
  bookAuthors: string[];
  dueDate: string;
  daysLeft?: number;
  type: 'book_issued' | 'book_reissued' | 'book_returned' | 'due_reminder' | 'overdue_alert';
  message?: string;
  fineAmount?: number;
  overdueDays?: number;
  read: boolean;
  createdAt: string;
}

