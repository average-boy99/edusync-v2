# ARCHITECTURE.md
# IKGPTU Attendance System Pro (EduSync) — Architecture Document

> **Last Updated:** 2026-09-24  
> **Status:** Active & Production Ready  
> **Architecture Version:** 2.2.0

---

## 1. App Flow and Architecture

### High-Level System Architecture

```
                      +---------------------------------------+
                      |           CLIENT (PWA / SPA)         |
                      |      React 19 + Vite 6 + TypeScript   |
                      |  Tailwind CSS 4 + shadcn/ui + Motion  |
                      +---------------------------------------+
                                     |         |
                  Standard Web API / |         | Serverless Micro-APIs
                      Firebase SDK   |         | (/api/v1/*)
                                     v         v
                      +--------------------+ +---------------------------+
                      |   FIREBASE BaaS    | |    VERCEL SERVERLESS      |
                      | Auth (OAuth/Email) | | /api/v1/health            |
                      | Firestore (NoSQL)  | | /api/v1/cloudinary/sign   |
                      | Storage (PDF/Media)| | /api/v1/gemini/analyze    |
                      +--------------------+ | /api/v1/papers/download   |
                                     ^       | /api/v1/papers/fraud-scan |
                                     |       +---------------------------+
                                     |                     |
                                     | Direct Firestore    | External Services
                                     | REST (WiFi)         v
                      +--------------------+ +---------------------------+
                      |  ESP32 + RFID RC522| |  - Google Gemini 2.5 Flash |
                      |  + SSD1306 OLED    | |  - Cloudinary Storage     |
                      | (Room ID Pairing)  | |  - Local Bots (k-NN / OCR)|
                      +--------------------+ +---------------------------+
```

### Application Routing & Flow

```
User visits application
  ├── Not Authenticated           ──> /login (Google OAuth / Email Auth)
  │                                └── /forgot-password (Self-service recovery)
  ├── Authenticated (No Profile)  ──> /complete-profile (Onboarding wizard)
  ├── Teacher (Pending HOD)       ──> PendingApprovalScreen (Read-only standby)
  └── Authenticated & Active      ──> <Layout /> (Sidebar + Global Header)
       ├── /dashboard             ──> Role-tailored stats, quick panels, status badges
       ├── /classrooms            ──> Course roster, join codes, live session launcher (5-digit Room ID)
       ├── /attendance            ──> Daily student marking, bulk spreadsheet entry, eligibility check
       ├── /exams                 ──> 2-card MST layout (MST 1 & 2), combined avg, external exam
       ├── /mst                   ──> Detailed MST subject breakdowns & calculation formulas
       ├── /assignments           ──> Assignment submission & grading to 10 marks
       ├── /question-papers       ──> PYQ repository, unified view/download, duplicate & fraud checker
       ├── /syllabus              ──> Subject syllabus directory & semester mapping
       ├── /resources             ──> Teacher-uploaded study materials & handouts
       ├── /library               ──> Digital book catalog, photo upload, stamp detection, download credits
       ├── /excel-editor          ──> In-browser Excel workbook grid (SheetJS)
       ├── /settings              ──> Dark/Light theme, profile editing, PWA install prompt
       └── /admin                 ──> (Admin only) User management, RFID card assignment, batch tools
```

### Data & Event Flow Pipeline

```
1. User Interaction (UI Component)
    ├── Optimistic State Update (React Hooks)
    └── Service Layer Invocation (src/lib/*)

2. Data Mutation Layer
    ├── Client Direct: Firestore SDK (writeBatch / setDoc / updateDoc)
    │     └── Enforced by Security Rules (`firestore.rules`)
    ├── Serverless API: /api/v1/* (for signed operations, fraud scanning, downloads)
    └── Hardware Input: ESP32 reads RFID UID -> queries `attendanceSessions` by `roomId` -> writes to `attendance`

3. Real-Time Feedback
    └── Firestore `onSnapshot` listeners push real-time updates directly to subscribers
```

---

## 2. Folder and File Structure

```
IKGPTU_Attendance_System-main/
├── docs/                          # Project documentation
│   ├── pre.md                     # Product Requirements Document (PRD)
│   ├── architecture.md            # System architecture & file tree (this file)
│   ├── rules.md                   # Development rules, library whitelist & AI boundaries
│   ├── phases.md                  # Detailed phase status & roadmap
│   ├── design.md                  # Theme, colors (OKLCH), typography & component specs
│   └── memory.md                  # Session memory, progress logs & current tasks
│
├── api/                           # Vercel Serverless Functions
│   └── v1/
│       ├── health.ts              # API health-check endpoint
│       ├── cloudinary/
│       │   └── sign.ts            # Secure Cloudinary upload signature generator
│       ├── gemini/
│       │   └── analyze.ts         # Server-side Gemini document analysis proxy
│       └── papers/
│           ├── download.ts        # Download authorization gate & milestone reward logger
│           └── fraud-scan.ts      # Server-side fraud detection for question papers
│
├── public/                        # Static web assets & PWA manifest
├── hardware/                      # Hardware schematics & wiring diagrams
├── IKGPTU_Attendance_System_RFID1.ino # Arduino/C++ firmware for ESP32 + RC522 + OLED
│
├── src/
│   ├── main.tsx                   # React root entry point
│   ├── App.tsx                    # Route definitions, auth state observer & code splitting
│   ├── index.css                  # Global styles, Tailwind 4 theme & OKLCH color tokens
│   │
│   ├── pages/                     # Route-level view components
│   │   ├── Login.tsx              # Google & email authentication
│   │   ├── ForgotPassword.tsx     # Password reset recovery
│   │   ├── CompleteProfile.tsx    # Multi-field student/teacher onboarding
│   │   ├── Dashboard.tsx          # Quick-access panels & role-aware analytics
│   │   ├── Classrooms.tsx         # Course management, join codes & 5-digit room ID session
│   │   ├── Attendance.tsx         # Attendance logging, history & eligibility tracking
│   │   ├── Exams.tsx              # 2-card MST layout (MST 1 & 2), combined avg (out of 24)
│   │   ├── MSTPage.tsx            # IKGPTU MST-specific grading & evaluation workflows
│   │   ├── AssignmentPage.tsx     # Student assignment records scaled to 10 marks
│   │   ├── QuestionPapers.tsx     # Paper repository, unified download & lightbox preview
│   │   ├── SyllabusPage.tsx       # Syllabus index by subject and department
│   │   ├── ResourcesPage.tsx      # Faculty reference files and notes
│   │   ├── LibraryPage.tsx        # Library catalog with photo upload, lazy tabs & search
│   │   ├── ExcelEditor.tsx        # In-browser spreadsheet editor (SheetJS)
│   │   ├── Settings.tsx           # Dark/light theme, PWA prompt & user settings
│   │   ├── AdminPanel.tsx         # User controls, RFID card assignment & batch ops
│   │   └── NotFound.tsx           # 404 fallback page
│   │
│   ├── components/                # Modular reusable UI components
│   │   ├── Layout.tsx             # Primary responsive shell & role-based sidebar
│   │   ├── BatchManagementTab.tsx # Batch student enrollment & management modal
│   │   ├── SpreadsheetModal.tsx   # Bulk attendance grid modal
│   │   ├── EvaluationSchemeWizard.tsx # Interactive grading scheme configurator
│   │   └── ImportMappingModal.tsx # Smart Excel column mapping interface
│   │
│   ├── lib/                       # Business logic, services & offline bots
│   │   ├── firebase.ts            # Firebase initialization & error handlers
│   │   ├── gradeCalculator.ts     # IKGPTU academic formulas & prediction engine
│   │   ├── schemeLearner.ts       # AI grading scheme parser
│   │   ├── spreadsheetAI.ts       # AI spreadsheet column & data analysis
│   │   ├── paperGenerator.ts      # AI question paper generator with format templates
│   │   ├── paperDuplicateChecker.ts # Multi-check validation (clarity, structure, hash)
│   │   ├── localPaperBot.ts       # Offline Canvas-based image analysis & k-NN classifier
│   │   ├── localBookBot.ts        # Client-side book pattern & stamp extractor
│   │   ├── rfidService.ts         # Hardware session room ID generation & card assignment
│   │   ├── batchService.ts        # Batch student import, export & update operations
│   │   ├── bookPhotoUpload.ts     # Book photo upload helper with Gemini OCR extraction
│   │   ├── downloadCredits.ts     # Fair-use quota management for downloads
│   │   ├── libraryNotifications.ts # Library announcement & notification alerts
│   │   ├── inviteLinks.ts         # Join code generation & cryptographic invite links
│   │   ├── rateLimiter.ts         # Client-side rate limiting for AI & download actions
│   │   ├── uploadValidator.ts     # File mime type and byte size verification
│   │   ├── institutionConfig.tsx  # Multi-tenant context provider for institutional settings
│   │   ├── deviceFingerprint.ts   # Device identity generator for security auditing
│   │   ├── apiRoutes.ts           # Serverless API endpoint constants
│   │   ├── programsCache.ts       # Local cache for academic programs & branches
│   │   └── studentsCache.ts       # Local memory cache for student rosters
│   │
│   ├── hooks/                     # Custom React hooks
│   │   └── usePWAInstall.ts       # PWA `beforeinstallprompt` lifecycle handler
│   │
│   └── types/                     # Unified TypeScript type definitions
│       └── index.ts               # Shared interfaces (User, Course, AttendanceSession, etc.)
│
├── firestore.rules                # Granular Firestore security & authorization rules
├── firestore.indexes.json         # Composite index definitions for optimized queries
├── storage.rules                  # Firebase Storage access control rules
├── firebase.json                  # Firebase CLI configuration
├── vite.config.ts                 # Vite bundler, compression & Tailwind plugins
├── tsconfig.json                  # TypeScript compiler settings
└── package.json                   # Project dependencies and npm scripts
```

---

## 3. Technical Stack

| Layer | Technology | Version | Purpose |
|-------|-----------|---------|---------|
| Frontend Framework | React | 19.x | Component architecture, optimistic UI, hooks |
| Bundler & Dev Server | Vite | 6.x | Fast HMR and optimized production bundles |
| Language | TypeScript | 5.8.x | Strict type safety across client and serverless endpoints |
| Styling Engine | Tailwind CSS | 4.x | Next-gen CSS engine with OKLCH theme tokens |
| UI Primitives | shadcn/ui | latest | Accessible, styled base components |
| Icons | Lucide React | latest | Lightweight vector icon system |
| Animations | Motion (Framer Motion) | 12.x | Hardware-accelerated UI transitions |
| Client Routing | React Router DOM | 7.x | Declarative client routing and code-split routes |
| Charting & Visuals | Recharts | 3.x | Visual analytics and trend charts |
| Date Utilities | date-fns | 4.x | Standardized date calculations and formatting |
| Spreadsheet Engine | SheetJS (`xlsx`) | 0.20.3 | Client-side Excel/CSV parsing and export |
| Document Export | jsPDF | 4.x | Client-side PDF generation |
| Cloud Database | Firebase Firestore | 12.x | Low-latency real-time NoSQL document store |
| Authentication | Firebase Auth | 12.x | Multi-provider authentication (Google OAuth + Email) |
| Cloud Storage | Firebase Storage / Cloudinary | 12.x / v2 | PDF files, cover images, signed asset delivery |
| Primary AI Engine | Google Gemini API (`@google/genai`) | 1.29.x | `gemini-2.5-flash` with `gemini-1.5-flash` cascade |
| Offline Client Bots | HTML5 Canvas + k-NN | - | `localPaperBot.ts` & `localBookBot.ts` offline fallbacks |
| Serverless Backend | Vercel Serverless (Node.js) | latest | Edge-ready endpoints for signatures and validation |
| Hardware Microcontroller | ESP32 (NodeMCU-32S) | - | Dual-core Wi-Fi SoC with direct Firestore REST sync |
| Hardware Peripherals | RC522 RFID + SSD1306 OLED | - | 13.56MHz contactless reader and 128x64 display |

---

## 4. Firestore Collections Reference

| Collection Name | Document Key | Description |
|-----------------|--------------|-------------|
| `users` | `uid` | User profile, role (`student`, `teacher`, `hod`, `admin`), `rfidUid`, metadata |
| `courses` | `courseId` | Course metadata, teacher ID, 6-digit join code, enrolled students |
| `attendance` | Auto ID | Individual attendance records (`studentId`, `courseId`, `date`, `status`, `source`) |
| `attendanceSessions` | `sessionId` | Active/historical sessions with 5-digit `roomId`, `teacherId`, geo-coordinates |
| `exams` | `examId` | Exam specifications, dates, max marks, course associations |
| `scores` | Auto ID | Evaluated student marks (MST 1, MST 2, assignments, external) |
| `assignments` | `assignmentId` | Assignment titles, due dates, course links, total marks |
| `questionPapers` | `paperId` | PYQs, uploaded file URLs, verification status, subject tags, download count |
| `paperEarnings` | Auto ID | Milestone earnings awarded to students for high-demand uploads |
| `books` | `bookId` | Library catalog items, accession numbers, photo URLs, availability |
| `libraryNotifications` | Auto ID | System and library circulation announcements |
| `syllabus` | `syllabusId` | Departmental syllabus outlines and subject modules |
| `resources` | `resourceId` | Teacher lecture notes, presentation slides, reference links |
| `institutions` | `institutionId` | Multi-tenant branding, campus names, departments, academic sessions |

---

*Update this document when modifying architecture, introducing new serverless endpoints, or altering Firestore schemas.*
