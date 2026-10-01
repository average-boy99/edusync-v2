# PHASES.md
# IKGPTU Attendance System Pro (EduSync) — Project Phases & Roadmap

> **Last Updated:** 2026-09-24  
> **Status:** Phase 8 Advanced / Near Complete; Planning Phase 9  
> Tracks progress, historical milestones, and forward development.

---

## Phase Overview

| Phase | Module Name | Status | Description |
|-------|------------|--------|-------------|
| Phase 0 | Foundation | COMPLETE | Vite + React 19, TypeScript, Firebase Auth & Firestore init |
| Phase 1 | Core Attendance | COMPLETE | Classroom CRUD, 6-digit join codes, daily attendance marking |
| Phase 2 | Grading System | COMPLETE | 2-card MST layout, combined average, 40-mark internal scaling |
| Phase 3 | Resource Hub | COMPLETE | PYQs, unified download, fail-closed validation, localPaperBot |
| Phase 4 | Library Module | COMPLETE | Role-aware library, photo upload, stamp detection, localBookBot |
| Phase 5 | AI Integration | COMPLETE | Gemini 2.5 Flash cascade, API key pool, offline Canvas k-NN bots |
| Phase 6 | Admin & Settings | COMPLETE | Admin dashboard, batch student ops, RFID card assignment |
| Phase 7 | Excel Editor | COMPLETE | In-browser SheetJS editor, column mapping, scheme learner |
| Phase 8 | Hardware Integration | ADVANCED (90%) | ESP32 + RC522 RFID, 5-digit room ID pairing, Firestore REST sync |
| Phase 9 | PWA & Offline Sync | PLANNED | Service worker, background sync, web push notifications |
| Phase 10 | Analytics & Reports | PLANNED | Department heatmaps, HOD PDF exports, semester trends |
| Phase 11 | Parent Portal | PLANNED | Read-only guardian portal & automated SMS/email attendance alerts |
| Phase 12 | Academic AI Chatbot | PLANNED | Floating doubt-resolution assistant grounded in course syllabus |

---

## Detailed Phase Status

### Phase 0 — Foundation (COMPLETE)
- [x] Vite + React 19 + TypeScript scaffold with fast HMR.
- [x] Tailwind CSS 4 integration with OKLCH theme tokens.
- [x] shadcn/ui and Motion (Framer Motion 12) setup.
- [x] Firebase initialization (`firebase.ts`) with standardized error handler.
- [x] Routing layout with code splitting and lazy loading.
- [x] Global design system and typography in `index.css`.
- [x] Shared TypeScript definitions in `src/types/index.ts`.
- [x] Vercel deployment pipeline configuration.

### Phase 1 — Core Attendance (COMPLETE)
- [x] Authentication flows: Google OAuth, Email/Password, and Password Reset.
- [x] First-time profile onboarding wizard (`CompleteProfile.tsx`).
- [x] HOD review gate for teacher registration.
- [x] Classroom creation with 6-digit alphanumeric join codes.
- [x] Student auto-enrollment via join code or secure invite links.
- [x] Daily attendance marking (Present / Absent / Late) with optimistic UI.
- [x] Real-time attendance percentage tracking against IKGPTU's 70% threshold.
- [x] Client-side rate limiting on invite actions (`rateLimiter.ts`).

### Phase 2 — Grading System (COMPLETE & ENHANCED)
- [x] **2-Card MST Layout:** Dedicated side-by-side card views for MST 1 and MST 2 entries.
- [x] **Combined Average Calculation:** Automated `(MST 1 + MST 2) / 2` score computation (scaled to 24 marks).
- [x] Real-time pass/fail threshold indicator (minimum 8/24 marks required).
- [x] Assignment scoring module scaled to 10 marks (`AssignmentPage.tsx`).
- [x] Attendance contribution calculation (6 marks based on class percentage).
- [x] Total 40-mark internal calculation formula compliance with IKGPTU guidelines.
- [x] External semester examination marks entry (60 marks).
- [x] Grade prediction engine based on historical student performance.

### Phase 3 — Resource Hub & Question Papers (COMPLETE & ENHANCED)
- [x] Question paper repository categorized by Department, Subject, and Exam Year.
- [x] **Unified Action Flow:** Single-click View/Download button with inline loading spinner.
- [x] **Broken Link Pre-Check:** Non-blocking `fetch HEAD` verification before download triggers.
- [x] In-app image lightbox modal for image-based question papers.
- [x] **Strict Verification Pipeline:**
  - Multi-check validation: `clearanceScore`, `imageClarity`, and `hasQuestionStructure`.
  - Fail-closed duplicate detection (`paperDuplicateChecker.ts`).
  - **`localPaperBot.ts` Integration:** Client-side HTML5 Canvas feature extractor and k-NN classifier providing zero-downtime offline validation.
- [x] **Serverless Download Gate:** `/api/v1/papers/download` and uploader milestone earnings tracker.
- [x] AI Question Paper Generator (`paperGenerator.ts`) with custom templates.

### Phase 4 — Library Module (COMPLETE & ENHANCED)
- [x] **Role-Based Access Control:** Library navigation enabled across all user roles with role-appropriate action permissions.
- [x] **Lazy Tab Architecture:** Optimized tab switching with on-demand data hydration.
- [x] **Collapsible Notification Panel:** Compact accordion drawer for library notices.
- [x] Book photo upload supporting Firebase Storage and Cloudinary signed uploads (`api/v1/cloudinary/sign.ts`).
- [x] **Automated Metadata Extraction:**
  - Detection of Title, Author, Publisher, Edition, and IKGPTU Accession Number stamp.
  - Multi-tier AI model cascade: `gemini-2.5-flash` -> `gemini-1.5-flash` -> `localBookBot.ts`.
  - Re-scan trigger button for manual cache refresh.
- [x] Download credits and fair-use rate limiting (`downloadCredits.ts`).

### Phase 5 — AI Integration (COMPLETE)
- [x] Upgraded primary model to `gemini-2.5-flash` for faster latency and higher reasoning accuracy.
- [x] API key pool rotation to handle high concurrency without quota throttling.
- [x] In-browser AI spreadsheet analyzer (`spreadsheetAI.ts`).
- [x] Dynamic grading scheme learner (`schemeLearner.ts`).
- [x] Client-side canvas bots (`localPaperBot.ts`, `localBookBot.ts`) ensuring resilience against network downtime.

### Phase 6 — Admin & Settings (COMPLETE & ENHANCED)
- [x] Comprehensive administrative dashboard (`AdminPanel.tsx`).
- [x] User role management, approvals, and permission overrides.
- [x] **Batch Management Suite:** `batchService.ts` and `BatchManagementTab.tsx` for bulk student CSV/XLSX imports and updates.
- [x] **RFID Card Assignment Interface:** Admin UI to assign physical card UIDs to student records.
- [x] Institution configuration context (`institutionConfig.tsx`) supporting multi-department profiles.
- [x] Device fingerprinting security layer (`deviceFingerprint.ts`).

### Phase 7 — Excel Editor (COMPLETE)
- [x] Full in-browser spreadsheet editor (`ExcelEditor.tsx`) using SheetJS (`xlsx`).
- [x] Column mapping wizard (`ImportMappingModal.tsx`) for flexible Excel imports.
- [x] Bulk attendance spreadsheet modal (`SpreadsheetModal.tsx`).
- [x] Interactive evaluation scheme wizard (`EvaluationSchemeWizard.tsx`).

### Phase 8 — Hardware Integration (ADVANCED — 90% COMPLETE)
**Goal:** Seamless physical classroom attendance using ESP32, RFID card reader, and OLED display.
- [x] ESP32 Arduino/C++ firmware written (`IKGPTU_Attendance_System_RFID1.ino`).
- [x] Pinout and wiring documentation complete (`ESP32_RFID_CONNECTIONS_AND_CODE.md`).
- [x] **Room ID Session Pairing:** Teacher classroom session generates a unique 5-digit `roomId`; displayed prominently in `Classrooms.tsx`.
- [x] **Hardware Query & Write:** ESP32 queries active sessions by `roomId` via Firestore REST and records attendance with `source: "rfid_hardware"`.
- [x] **Card Provisioning UI:** Admin panel RFID card reader/writer interface built (`rfidService.ts`).
- [x] Denormalized course name & room ID added to `AttendanceSession` type.
- [ ] On-campus physical hardware deployment and live Wi-Fi stress testing.
- [ ] 3D-printed enclosure assembly for classroom reader stations.

---

## Forward Roadmap

### Phase 9 — PWA & Full Offline Support (PLANNED)
- [ ] Service worker registration with Workbox.
- [ ] IndexedDB caching for offline attendance marking.
- [ ] Background sync queue for auto-submitting pending attendance upon reconnection.
- [ ] Web Push Notifications for attendance shortage alerts and exam announcements.

### Phase 10 — Department Analytics & Reports (PLANNED)
- [ ] Department-wide attendance trend heatmaps and comparison charts.
- [ ] Automated PDF grade card and attendance report generator for HODs.
- [ ] Bulk semester CSV export for university record archiving.

### Phase 11 — Parent Portal (PLANNED)
- [ ] Guardian role creation in Firebase Auth / Firestore.
- [ ] Secure student-parent pairing via student roll number and OTP.
- [ ] Read-only view for parents showing real-time attendance percentage and MST results.
- [ ] Automated SMS / WhatsApp attendance threshold warnings (<70%).

### Phase 12 — Academic AI Chatbot (PLANNED)
- [ ] Interactive floating assistant embedded in student dashboard.
- [ ] Grounded question answering based on uploaded syllabus and teacher resources.
- [ ] Teacher escalation trigger when AI response confidence is insufficient.

---

*Update this document as roadmap milestones evolve and phase deliverables are fulfilled.*
