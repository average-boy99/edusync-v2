# PRD — Project Requirements Document
# IKGPTU Attendance System Pro (EduSync)

> **Status:** Active Development  
> **Last Updated:** 2026-09-24  
> **Version:** 0.2.0

---

## 1. What to Build

**IKGPTU Attendance System Pro** (EduSync) is a full-stack educational management platform custom-tailored for I.K. Gujral Punjab Technical University (IKGPTU) and its affiliated colleges. It replaces paper-based attendance, fragmented spreadsheets, manual question paper storage, and unmanaged library logs with a centralized, real-time, role-based digital system accessible across mobile, tablet, and desktop devices.

### Core Problem Statement
- **Attendance Tracking:** Manual attendance registers are error-prone, lack real-time visibility for students, and fail to enforce IKGPTU's 70% threshold prior to Mid-Semester Tests (MST).
- **Grading & Evaluation:** MST marks (MST 1 & MST 2), assignments, and internal scores are calculated in disconnected spreadsheets without standardized institutional formulas.
- **Resource Management:** Question papers and syllabus documents are scattered; students lack verified previous year questions (PYQs) and syllabus mappings.
- **Library Distribution:** Book lending and academic resource access are unmonitored, with no tracking of digital access or download fair-use quotas.
- **Hardware Disconnect:** Existing biometric/RFID solutions do not integrate seamlessly into real-time cloud attendance sessions with classroom feedback.

### Solution
A high-performance Progressive Web App (PWA) with serverless micro-APIs providing:
- **Dual Attendance Tracking:** Real-time software session attendance with geo-fencing + physical RFID card tapping synced via ESP32 microcontrollers with room-code session pairing.
- **Role-Based Access Control:** Fine-grained dashboards for Students, Teachers, Head of Departments (HODs), and Administrators.
- **IKGPTU Academic Engine:** Automated 2-card MST tracking (MST 1 & MST 2 out of 24), assignment scaling (10 marks), attendance scaling (6 marks), and 40-mark internal totals with pass/fail prediction.
- **Secure Resource & Paper Repository:** Verified question papers with duplicate detection, clarity verification, broken link protection, download gating, and uploader milestone rewards.
- **AI-Augmented Workflows:** Dual-layer AI engine (`gemini-2.5-flash` with offline Canvas k-NN bots `localPaperBot` and `localBookBot`) for zero-downtime document parsing and paper generation.
- **In-Browser Batch & Excel Suite:** Spreadsheet import/export, student bulk operations, and custom evaluation scheme configuration.

---

## 2. Targeted Users

| Role | Description | Access Level |
|------|-------------|--------------|
| **Student** | Enrolled in IKGPTU courses across B.Tech, M.Tech, BCA, MCA. Views personal attendance %, MST 1 & 2 scores, downloads question papers, accesses library materials, and joins classrooms. | Read-only (own data) + Resource downloads |
| **Teacher** | Faculty members. Creates classrooms, marks/exports attendance, enters MST/assignment marks, uploads & verifies question papers, manages library resources. | Read/Write (assigned courses & resources) |
| **HOD (Head of Department)** | Department leaders. Approves teacher registrations, monitors department-wide student eligibility, and audits course performance. | Read/Write + Teacher Approval + Department Analytics |
| **Admin** | Institutional administrator. Full user lifecycle management, batch student enrollment, RFID card assignment, institution configuration, and system-wide overrides. | Full System Access |
| **Guest / Unverified** | Users authenticated via Google or Email who have not yet completed profile setup or HOD approval. | Restricted / Onboarding Wizard only |

### Primary User Demographics
- **Students:** ~50 to 2,000+ students per department across multiple semester cohorts (1st–8th sem).
- **Faculty:** 10 to 100+ teachers per department with diverse device profiles (smartphones, tablets, laptops).
- **Affiliated Campuses:** Multi-department infrastructure (CSE, ECE, ME, Civil, Applied Sciences).

---

## 3. Features

### Implemented Features

#### Authentication & Profile Security
- **Multi-Provider Auth:** Google OAuth + Email/Password authentication via Firebase Auth.
- **Password Recovery:** Self-service password reset workflow with security feedback.
- **Onboarding Wizard:** Profile setup capturing Roll Number, Department, Semester, Section, and Role.
- **HOD Verification Gate:** Mandatory review queue for teacher accounts before granting course creation privileges.
- **Device Security:** Browser fingerprinting (`deviceFingerprint.ts`) to deter account sharing.

#### Classroom Management
- **Course Creation:** Teachers create courses with automated 6-digit alphanumeric join codes.
- **Student Enrollment:** Instant joining via code, direct invite links with rate-limiting and expiry, and bulk Excel import.
- **Student Roster:** Course-specific rosters with real-time enrollment counts and batch assignment.

#### Attendance System (Dual Mode)
- **Live Classroom Sessions:** Teachers initiate real-time sessions with optional geo-fencing (latitude, longitude, radius).
- **Hardware-Integrated Sessions:** Active sessions generate a high-contrast 5-digit `roomId` displayed in the teacher UI for ESP32 hardware keypad entry.
- **Daily Attendance Marking:** Fast Present / Absent / Late toggling with optimistic UI updates.
- **Bulk Spreadsheet Entry:** Built-in spreadsheet modal (`SpreadsheetModal.tsx`) for bulk attendance entry and Excel paste.
- **Eligibility Indicator:** Automated real-time tracking against IKGPTU's 70% threshold with warning badges.

#### Exams & Grading (IKGPTU Formula)
- **2-Card MST Layout:** Dedicated side-by-side cards for MST 1 and MST 2 entries with subject-by-subject breakdown.
- **Combined Average Calculation:** Automated average calculation `(MST 1 + MST 2) / 2` scaled to 24 marks with real-time pass (≥8/24) / fail alerts.
- **Internal Assessment (40 Marks):** MST Average (24) + Assignment Average (10) + Attendance Score (6).
- **Final Exam Integration:** 60-mark external exam input combining for complete 100-mark semester totals.
- **Grade Prediction:** Automated performance estimations based on attendance and continuous assessment trends.

#### Question Paper Repository & Integrity Pipeline
- **Categorized Repository:** MST, Final Exam, and Mid-Term question papers indexed by Subject, Branch, Year, and Scheme.
- **Unified Action Flow:** Single-click View/Download button with inline progress states and automatic modal lightbox for image papers.
- **Link Verification Pre-Check:** Non-blocking `HEAD` verification (`fetch HEAD`) to catch broken or expired URLs before student download attempts.
- **Integrity & Duplicate Detection:**
  - Multi-check validation (`clearanceScore`, `imageClarity`, and `hasQuestionStructure`).
  - Strict fail-closed duplicate detection (`paperDuplicateChecker.ts`).
  - Client-side offline fallback via `localPaperBot.ts` using HTML5 Canvas image feature extraction and k-NN classification.
- **Serverless Download Gate & Rewards:** Serverless download validation (`api/v1/papers/download.ts`) and uploader milestone earnings tracking.
- **AI Paper Generator:** Topic and syllabus-based automatic question paper builder with IKGPTU format compliance (`paperGenerator.ts`).

#### Library & Digital Resource Module
- **Role-Aware Access:** Full navigation integration for all roles (Students, Teachers, HODs, Admins) with role-tailored action buttons.
- **Photo Upload & Automated Extraction:**
  - Front-cover and title-page photo upload via Firebase Storage or Cloudinary signed endpoints (`api/v1/cloudinary/sign.ts`).
  - Automated book metadata extraction (Title, Author, Publisher, Edition, and IKGPTU Accession Number stamp detection).
  - High-resilience AI cascade: `gemini-2.5-flash` primary model -> `gemini-1.5-flash` -> offline client pattern bot (`localBookBot.ts`).
- **UI Architecture:** Lazy tab loading, collapsible notifications panel, and instant search across tabs.
- **Download Credits:** Client-side rate-limiting and credit quota to maintain fair library usage.

#### Excel Editor & Batch Management Suite
- **In-Browser Spreadsheet:** Full-featured grid editor (`ExcelEditor.tsx`) powered by SheetJS (`xlsx`) for local offline edits.
- **Batch Student Operations:** Mass enrollments, semester transitions, and student updates (`BatchManagementTab.tsx`, `batchService.ts`).
- **Column Mapping Wizard:** Smart column mapper for arbitrary Excel formats (`ImportMappingModal.tsx`).
- **Scheme Learner AI:** Pattern detection algorithm (`schemeLearner.ts`) to adapt to custom college grading schemas.

#### Hardware Integration (ESP32 + RFID)
- **Microcontroller Integration:** ESP32 Arduino firmware (`IKGPTU_Attendance_System_RFID1.ino`) with RC522 RFID reader and OLED display.
- **Room ID Session Pairing:** Teacher web session generates a 5-digit code entered on ESP32; hardware queries `attendanceSessions` by `roomId`.
- **Card Assignment UI:** Admin panel interface to assign 8-byte RFID card UIDs to student profiles (`rfidService.ts`).
- **Attendance Logging:** Direct Firestore attendance writing with `source: "rfid_hardware"`.

#### Admin Panel & Institutional Control
- **User Role Management:** Promote/demote between Student, Teacher, HOD, and Admin.
- **Teacher Approval Queue:** Central approval workflow for pending faculty accounts.
- **Institution Settings:** Multi-tenant configuration (College Name, Department lists, Programs, Academic sessions).
- **RFID & Batch Utilities:** Integrated card provisioning and bulk CSV/XLSX management.

---

## 4. Planned & Upcoming Features

- **Phase 9 — PWA & Full Offline Mode:** Service worker background sync for attendance recorded during network outages, and Web Push notifications for attendance alerts.
- **Phase 10 — Department Analytics & Automated Reports:** Exportable PDF report generation for HODs, semester pass rate visual heatmaps, and attendance variance analytics.
- **Phase 11 — Parent Portal:** Dedicated read-only portal for parents to view attendance logs and MST results with automated SMS/email alerts for critical attendance shortages (<70%).
- **Phase 12 — Academic AI Chatbot:** Floating student doubt-clearing assistant trained on subject syllabus and lecture notes.

---

*This document is continuously updated to reflect live system specifications and feature implementations.*
