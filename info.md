# INFO.md
# IKGPTU Attendance System Pro (EduSync) — Project Documentation Guide & Index

> **Status:** Active Reference & Sitemapper  
> **Last Updated:** 2026-10-13  
> This file serves as the primary master directory and navigational roadmap for all system documentation in the project.

---

## 1. Documentation Index & Location Table

All foundational project documentation files reside in the canonical [`docs/`](file:///c:/Users/sabri786/Downloads/Edusync-main%20%281%29/IKGPTU_Attendance_System-main/docs) directory:

| Document | Primary Location | Purpose & Core Responsibility | Key Sections Included |
|----------|------------------|-------------------------------|-----------------------|
| **[pre.md](file:///c:/Users/sabri786/Downloads/Edusync-main%20%281%29/IKGPTU_Attendance_System-main/docs/pre.md)** | `docs/pre.md` | **Product Requirements Document (PRD)**: Outlines problem statement, product vision, target audience, and implemented/planned feature scopes. | 1. What to Build<br>2. Targeted Users (Student, Teacher, HOD, Admin)<br>3. Implemented Features (Auth, Attendance, MST, Library, Hardware)<br>4. Planned Features |
| **[architecture.md](file:///c:/Users/sabri786/Downloads/Edusync-main%20%281%29/IKGPTU_Attendance_System-main/docs/architecture.md)** | `docs/architecture.md` | **System Architecture & Structure**: Explains application topology, routing hierarchy, data flow, serverless micro-APIs, full directory map, and Firestore collection schemas. | 1. App Flow & Diagrams<br>2. Complete Folder & File Tree<br>3. Tech Stack (Vite, React 19, Gemini 2.5 Flash, ESP32)<br>4. Firestore Collections (14 collections) |
| **[rules.md](file:///c:/Users/sabri786/Downloads/Edusync-main%20%281%29/IKGPTU_Attendance_System-main/docs/rules.md)** | `docs/rules.md` | **Development & AI Rules**: Strict standards governing developer and AI actions, approved library whitelist, fail-closed verification policies, and anti-patterns. | 1. Approved Whitelist (React 19, Tailwind 4, SheetJS)<br>2. Core Patterns (Service layer abstraction, pre-flight HEAD)<br>3. AI Boundaries (No PII, no unapproved writes)<br>4. What to Avoid (Forbidden packages, shell anti-patterns) |
| **[phases.md](file:///c:/Users/sabri786/Downloads/Edusync-main%20%281%29/IKGPTU_Attendance_System-main/docs/phases.md)** | `docs/phases.md` | **Project Phases & Roadmap**: Comprehensive tracking of completed phases (0–7), active phase (Phase 8 Hardware at 90%), and forward roadmap (Phases 9–12). | 1. Phase Overview Matrix<br>2. Detailed Completed Phase Checklists<br>3. Active Phase 8 (ESP32 + RC522 + Room ID)<br>4. Forward Roadmap (Phases 9–12) |
| **[design.md](file:///c:/Users/sabri786/Downloads/Edusync-main%20%281%29/IKGPTU_Attendance_System-main/docs/design.md)** | `docs/design.md` | **Design System & UI Specs**: Single source of truth for visual tokens, OKLCH color palettes, Google Fonts, typography scales, and specialized UI components. | 1. OKLCH Theme Colors (Light & Dark mode)<br>2. Typography Scale & Fonts (**Inter only** — unified; JetBrains Mono for codes)<br>3. Specialized Components (MST 2-card, Room ID badge)<br>4. Responsive Rules (44px touch targets) |
| **[memory.md](file:///c:/Users/sabri786/Downloads/Edusync-main%20%281%29/IKGPTU_Attendance_System-main/docs/memory.md)** | `docs/memory.md` | **Session Memory & Progress Log**: Persistent state bridge between sessions. Tracks active files, historical changelogs, configuration parameters, and open technical debt. | 1. Current Focus & Active Phase<br>2. Historical Changelog & Commits<br>3. Active & Monitored Files<br>4. Known Issues & Tech Debt<br>5. Key Config & Facts |
| **[ASSESSMENT_SYSTEM_SPEC.md](file:///c:/Users/sabri786/Downloads/Edusync-main%20%281%29/IKGPTU_Attendance_System-main/docs/ASSESSMENT_SYSTEM_SPEC.md)** | `docs/ASSESSMENT_SYSTEM_SPEC.md` | **Academic Assessment Specifications**: In-depth specification of IKGPTU evaluation formulas, internal grading weights, MST scaling, and assignment computations. | 1. IKGPTU Grading Policies<br>2. Internal Assessment Weightage (40 marks)<br>3. External Exam Formula (60 marks)<br>4. Pass/Fail Thresholds |
| **[HOD_CONTROL_PANEL_SPEC.md](file:///c:/Users/sabri786/Downloads/Edusync-main%20%281%29/IKGPTU_Attendance_System-main/docs/HOD_CONTROL_PANEL_SPEC.md)** | `docs/HOD_CONTROL_PANEL_SPEC.md` | **HOD Control Panel & Multi-Stream Specifications**: Multi-department architecture, stream-scoped batches/students, and unified "Assign Role" tab (Library, RFID, Labs). | 1. Stream Ownership Architecture<br>2. Dedicated "Assign Role" Tab<br>3. Batch Creation & Student Routing<br>4. Lab Allotment Schema |
| **[HOD_IMPLEMENTATION_PLAN.md](file:///c:/Users/sabri786/Downloads/Edusync-main%20%281%29/IKGPTU_Attendance_System-main/docs/HOD_IMPLEMENTATION_PLAN.md)** | `docs/HOD_IMPLEMENTATION_PLAN.md` | **HOD Control Panel Implementation Blueprint**: Step-by-step code plan, types, roleService, invite links, 1-to-1 lab uniqueness, and verification matrix. | 1. Mermaid Architecture<br>2. File-by-File Changes<br>3. Strict 1-to-1 Lab Validation<br>4. Test Scenarios |

---

## 2. Navigational Direction & Usage Guide

### When to Consult Each File

```
                                  [START HERE]
                                       │
                                       ▼
                             ┌──────────────────┐
                             │  docs/memory.md  │ ──► Understand recent work, active tasks,
                             └──────────────────┘     and current technical debt.
                                       │
                                       ├─────────────────────────────────────┐
                                       ▼                                     ▼
                             ┌──────────────────┐                  ┌──────────────────┐
                             │   docs/pre.md    │                  │  docs/rules.md   │
                             └──────────────────┘                  └──────────────────┘
                                       │                                     │
                        Understand product scope,              Check approved libraries,
                        user roles, and requirements.          AI boundaries & anti-patterns.
                                       │                                     │
                   ┌───────────────────┴───────────────────┐                 │
                   ▼                                       ▼                 ▼
         ┌───────────────────┐                   ┌───────────────────┐       │
         │docs/architecture.md│                   │  docs/phases.md   │       │
         └───────────────────┘                   └───────────────────┘       │
                   │                                       │                 │
            Inspect folder tree,                     Track milestone         │
            APIs, and data models.                   progress & backlog.     │
                   │                                       │                 │
                   └───────────────────┬───────────────────┘                 │
                                       ▼                                     ▼
                             ┌──────────────────┐                  ┌──────────────────┐
                             │  docs/design.md  │                  │  Implementation  │
                             └──────────────────┘                  │  & Code Editing  │
                                       │                           └──────────────────┘
                              Apply OKLCH tokens,
                              fonts & UI patterns.
```

1. **Before Starting Any Coding Task:**
   - Read [`docs/memory.md`](file:///c:/Users/sabri786/Downloads/Edusync-main%20%281%29/IKGPTU_Attendance_System-main/docs/memory.md) to grasp the latest git commits, current focus, and active files.
   - Review [`docs/rules.md`](file:///c:/Users/sabri786/Downloads/Edusync-main%20%281%29/IKGPTU_Attendance_System-main/docs/rules.md) to ensure compliance with architectural patterns (e.g. service layer abstraction, fail-closed validation, approved dependencies).

2. **When Building Features or Pages:**
   - Check [`docs/pre.md`](file:///c:/Users/sabri786/Downloads/Edusync-main%20%281%29/IKGPTU_Attendance_System-main/docs/pre.md) for target user personas and feature specifications.
   - Check [`docs/architecture.md`](file:///c:/Users/sabri786/Downloads/Edusync-main%20%281%29/IKGPTU_Attendance_System-main/docs/architecture.md) for the appropriate directory placement, existing services in `src/lib/`, serverless endpoints in `api/v1/`, and Firestore collection schemas.
   - Check [`docs/design.md`](file:///c:/Users/sabri786/Downloads/Edusync-main%20%281%29/IKGPTU_Attendance_System-main/docs/design.md) for approved OKLCH colors, typography standards, spacing grids, and component conventions.

3. **When Modifying Grading, Exams, or MST Calculations:**
   - Check [`docs/ASSESSMENT_SYSTEM_SPEC.md`](file:///c:/Users/sabri786/Downloads/Edusync-main%20%281%29/IKGPTU_Attendance_System-main/docs/ASSESSMENT_SYSTEM_SPEC.md) for exact IKGPTU formula details.

4. **At the Conclusion of a Working Session:**
   - Update [`docs/memory.md`](file:///c:/Users/sabri786/Downloads/Edusync-main%20%281%29/IKGPTU_Attendance_System-main/docs/memory.md) with newly completed tasks, modified files, and updated technical debt items.
   - If new libraries or architectural conventions were introduced, update [`docs/rules.md`](file:///c:/Users/sabri786/Downloads/Edusync-main%20%281%29/IKGPTU_Attendance_System-main/docs/rules.md) and [`docs/architecture.md`](file:///c:/Users/sabri786/Downloads/Edusync-main%20%281%29/IKGPTU_Attendance_System-main/docs/architecture.md).
   - If phase deliverables were reached, update [`docs/phases.md`](file:///c:/Users/sabri786/Downloads/Edusync-main%20%281%29/IKGPTU_Attendance_System-main/docs/phases.md).

---

## 3. Maintenance Policy

- **Single Canonical Location:** All documentation lives in `docs/` (`IKGPTU_Attendance_System-main/docs/`).
- **Regular Synchronization:** Keep all 9 core files synchronized as the project advances. Never leave stale references or outdated API paths.
- **Master Directory:** This file (`info.md`) remains in the project root to direct developers and AI assistants to the exact documentation files they need.

---

## 4. Gemini AI Integration Map

> **Model:** `gemini-2.5-flash` (all endpoints)  
> **Last Updated:** 2026-10-07  
> Gemini is used across 6 files for vision analysis, content generation, and intelligent data mapping.

### 4.1 AI Usage Locations

| # | File | Feature | Prompt Style | Fallback |
|---|------|---------|--------------|----------|
| 1 | `src/lib/paperDuplicateChecker.ts` | Paper validation (is it academic? clear? NSFW?) | Strict validator with clearanceScore | ✅ `localPaperBot.ts` (Canvas + k-NN) |
| 2 | `src/lib/paperDuplicateChecker.ts` | Duplicate detection (similarity scoring) | 4-axis weighted comparison + chain-of-thought | ✅ Score 0 (skip) on failure |
| 3 | `src/lib/paperGenerator.ts` | AI question paper generation | Bloom's Taxonomy + anti-hallucination | ❌ Requires AI |
| 4 | `src/lib/paperGenerator.ts` | Re-analyze existing papers (fingerprinting) | Structured extraction + section breakdown | ✅ Skip on failure |
| 5 | `src/lib/bookPhotoUpload.ts` | Book cover → title/author/accession extraction | Multi-image cross-ref + per-field confidence | ✅ `localBookBot.ts` (IndexedDB) |
| 6 | `src/lib/spreadsheetAI.ts` | Spreadsheet column header mapping | 9 few-shot examples + data-type disambiguation | ✅ Rule-based pattern matching |
| 7 | `src/lib/schemeLearner.ts` | Grading scheme natural language → JSON | IKGPTU-specific + math validation | ✅ Local keyword extraction |
| 8 | `api/v1/gemini/analyze.ts` | Central proxy server (serverless) | Pass-through with key rotation | Key rotation across 3 sources |
| 9 | `src/pages/AIPage.tsx` / `geminiAIService.ts` | AI Study Copilot 3.0 (Solver, Derivations, 7-Day Plan, Chatbot) | Progressive solving, exam copy notebook, socratic practice | ✅ `clientMathEngine.ts` (0ms offline local solver) |

### 4.2 Prompt Engineering Techniques

All prompts use the following advanced techniques:

| Technique | Where Used | Purpose |
|-----------|-----------|---------|
| **═══ Section Headers ═══** | All prompts | Clear visual separation for model parsing |
| **Chain-of-thought** | Similarity checker | Forces reasoning before outputting score |
| **Few-shot examples** | Spreadsheet AI, Similarity | Real Hindi/English header examples |
| **Anti-hallucination anchoring** | Paper generator | "Do NOT invent theorems or cite fake researchers" |
| **Mathematical validation** | Paper gen, Scheme learner | "Verify sum = X before outputting" |
| **Per-field confidence** | Book scanner | 0.0–1.0 reliability per extracted field |
| **Bloom's Taxonomy** | Paper generator | Section-appropriate difficulty distribution |
| **IKGPTU context** | Scheme learner | 2 real grading schemes as reference |
| **Multi-dimensional scoring** | Similarity checker | 4-axis: content 50%, topics 25%, structure 15%, numbers 10% |
| **Data-type disambiguation** | Spreadsheet AI | Use sample data rows to resolve ambiguous headers |

### 4.3 API Key Rotation Architecture

```
┌──────────────────────────────────────────────────────┐
│                  Key Priority Order                   │
│                                                      │
│  1. Server env: GEMINI_API_KEY (admin controls)      │
│  2. Firestore: masterApiKeys[] (shared pool)         │
│  3. User: users/{uid}.geminiApiKeys[] (personal)     │
│                                                      │
│  On 429 (quota exhausted): auto-rotate to next key   │
│  On all keys exhausted: return 503 error             │
└──────────────────────────────────────────────────────┘
```

**Client-side** (`paperDuplicateChecker.ts`, `paperGenerator.ts`, `schemeLearner.ts`):
  - Direct SDK calls via `@google/genai` — picks random key from available pool

**Server-side** (`api/v1/gemini/analyze.ts`):
  - Proxy endpoint with retry + key rotation — used by `bookPhotoUpload.ts`, `spreadsheetAI.ts`

### 4.4 Local Bot Fallback System

```
Gemini Call
    │
    ├── Success → Train LocalPaperBot (save features + labels to IndexedDB)
    │
    └── Failure → Run LocalPaperBot
                    │
                    ├── Images: Canvas API analysis
                    │   ├── textDensity (dark pixel ratio)
                    │   ├── sharpnessScore (Laplacian variance)
                    │   ├── lineCount (horizontal text lines)
                    │   ├── brightness / contrast
                    │   └── k-NN on learned patterns (k=5)
                    │
                    └── PDFs: Keyword detection
                        └── Searches for "question", "marks", "semester", etc.
```

**Files:**
- `src/lib/localPaperBot.ts` — Browser-side paper classifier (Canvas + k-NN + IndexedDB)
- `src/lib/localBookBot.ts` — Browser-side book metadata cache (IndexedDB)

### 4.5 Safety & Content Moderation Pipeline

```
Upload → SHA-256 hash → Safety cache check (Firestore)
    │
    ├── Cache HIT + flagged → Block immediately
    │
    └── Cache MISS → Gemini Vision analysis:
          ├── isNudeOrNsfw?        → Hard block (delete file)
          ├── isAcademicPaper?     → false → "pending_approval" (teacher review)
          ├── imageClarity?        → "unreadable" → Reject
          ├── clearanceScore < 60? → Reject
          └── All pass → Duplicate check → Save to Firestore
```

---

## 5. Session Changelog — 2026-09-24

> All changes implemented, committed, and pushed to `main` during this session.

### 5.1 Prompt Engineering Upgrades (All Gemini Prompts)

**Files Modified:** `src/lib/paperDuplicateChecker.ts`, `src/lib/paperGenerator.ts`, `src/lib/bookPhotoUpload.ts`, `src/lib/spreadsheetAI.ts`, `src/lib/schemeLearner.ts`

| Prompt | Upgrade Applied |
|--------|----------------|
| Similarity Checker | Added chain-of-thought reasoning, 4-axis weighted scoring (content 50%, topics 25%, structure 15%, numbers 10%), Hindi/English few-shot examples |
| Paper Generator | Bloom's Taxonomy per section, anti-hallucination anchoring, mathematical sum verification, IKGPTU format compliance |
| Book Scanner | Multi-image cross-reference, per-field confidence (0.0–1.0), structured JSON output |
| Spreadsheet AI | 9 few-shot examples, data-type disambiguation using sample rows, bilingual header recognition |
| Scheme Learner | IKGPTU-specific context injection, 2 real grading scheme examples, math validation |

### 5.2 Syllabus Database Expansion

**File Modified:** `src/lib/paperGenerator.ts` (lines ~533–800)

Expanded `getSyllabusHint(subject, semester)` to cover **15+ B.Tech CSE subjects** with:
- 5-unit structures per subject
- Difficulty guidance per unit
- Strict topic boundary enforcement
- Subjects: Engineering Physics, Mathematics-I/II/III, Data Structures, DBMS, OS, CN, Compiler Design, Software Engineering, AI/ML, COA, TOC, Discrete Mathematics, OOP (Java/C++), Web Technologies, UHV

### 5.3 MST Paper Format Fix (IKGPTU Compliant)

**File Modified:** `src/lib/paperGenerator.ts`

**Problem:** MST1/MST2 papers were generating in "Final Examination" format (60 marks).

**Fix:**
- Type normalization: `type.toUpperCase().trim()` catches MST/MST1/MST2 variants
- MST format: **24 marks total**
  - Section A: 4 questions × 2 marks = 8 marks (all compulsory)
  - Section B: 3 questions × 4 marks = 8 marks (attempt any 2, 1 optional)
  - Section C: 2 questions × 8 marks = 8 marks (attempt any 1, 1 optional)
- Time: 1.5 Hours (displayed as "90 Minutes" matching real paper)

### 5.4 IKGPTU Authentic Paper Format (All Templates)

**File Modified:** `src/pages/QuestionPapers.tsx`

**3 templates updated** (Download HTML, Print HTML, Screen Viewer) to match real IKGPTU paper:

```
         IKG Punjab Technical University, Amritsar Campus
                    Mid Semester Test-I

Subject: [Name]                Course/Semester: B.Tech CSE/4th
Year: 2026                     Max Time: 90 Minutes

Instructions:
Section-A: All questions are compulsory. Each question carries 2 marks.
Section-B: Attempt any two questions. Each question carries 4 marks.
Section-C: Attempt any one question. The question carries 8 Marks.
───────────────────────────────────────────────────────
                      Section A
```

**Key changes:**
- University name centered at top
- "Mid Semester Test-I" / "Mid Semester Test-II" (not MST1/MST2)
- Subject & Course/Semester side-by-side (left/right)
- Year & Max Time side-by-side
- Instructions block with Section A/B/C rules
- Font: Times New Roman (matching university papers)
- Section headings centered, section descriptions hidden

### 5.5 AI Paper Difficulty Selector

**File Modified:** `src/pages/QuestionPapers.tsx`

Added interactive difficulty level selector to AI paper generation UI:

| Level | Color | Description |
|-------|-------|-------------|
| 📗 Easy | Green (emerald) | Direct formulas, textbook-level, no multi-step |
| 📙 Medium | Amber (default) | Standard university exam level |
| 📕 Hard | Red | Multi-step derivations, advanced applications, proofs |

- 3 color-coded card buttons below topics input
- State: `genDifficulty` ('Easy' | 'Medium' | 'Hard'), default 'Medium'
- Injected into prompt as `[DIFFICULTY: X]` hint for Gemini

### 5.6 Syllabus Merged into Resources Page

**Files Modified:** `src/pages/ResourcesPage.tsx`, `src/components/Layout.tsx`, `src/App.tsx`, `src/pages/Dashboard.tsx`

**Before:** Syllabus had its own separate page at `/syllabus` with its own sidebar link.

**After:** Syllabus is now a **category** inside the Resources page:

| Change | Detail |
|--------|--------|
| New category | `'syllabus'` added to `ResourceDoc.category` type |
| Filter tab | 📜 "Syllabus" tab appears first in Resources category bar |
| Upload dropdown | "📜 Syllabus / Course Curriculum" option in category selector |
| Sidebar | Removed separate "Syllabus" link from all nav arrays (student/teacher/admin) |
| Dashboard | Removed separate Syllabus card; Resources card says "Syllabus, notes, files and study material" |
| Route redirect | `/syllabus` → redirects to `/resources` (backward compatible) |
| Firestore | Syllabus uploads saved in `resources` collection with `category: 'syllabus'` |

**Resources page categories (in order):**
1. 📊 All Materials
2. 📜 Syllabus ← NEW
3. 📖 Lecture Notes
4. 💻 Lab Manuals
5. 📚 Reference Books
6. 📝 Question Bank
7. 📁 Assignments

### 5.7 Mobile Phone Optimization

**Files Modified:** `src/components/Layout.tsx`, `src/index.css`

| Component | Before | After |
|-----------|--------|-------|
| Main content padding | `p-4` (16px) | `p-3` (12px) on phone |
| Bottom nav height | `h-16` (64px) | `h-14` (56px) |
| Bottom nav icons | 19px | 17px |
| Bottom nav text | 10px | 9px |
| Nav item min-width | 62px | 56px (fits more items) |
| Content bottom padding | `pb-24` | `pb-20` |
| Mobile drawer width | 280px | 260px |
| Sidebar width (tablet) | 288px (w-72) | 240px (w-60 md), 288px (w-72 lg) |
| Dashboard grid min | 300px | 260px on phones |
| Dashboard grid gap | 1.5rem | 0.75rem on phones |
| Heading sizes (mobile) | default | h1: 1.25rem, h2: 1.1rem |
| Border radius (mobile) | rounded-3xl/2xl | 1rem / 0.75rem |
| Button min-height | 44px | 40px (still WCAG compliant) |

### 5.8 Session Changelog — 2026-09-25

> All changes implemented, verified, and operational during this session.

#### 5.8.1 HOD Academic Stream Scoping & Course Assignments Fix
**Files Modified:** `src/pages/AdminPanel.tsx`, `firestore.rules`

- **Stream Ownership Enforcement:** Scoped HOD view and mutations strictly to their assigned academic stream (`profile.department` / stream ID). Batches, teachers, and courses outside their department are filtered out.
- **Firestore Rules Patch:** Updated `firestore.rules` for `courseAssignments`, `courses`, and `users` to bypass `get()` document limits for authenticated admin/HOD writes. Deployed live to project `internet-lock`.

#### 5.8.2 Batch Promotion & Enrolled Student Search Filtering
**File Modified:** `src/pages/AdminPanel.tsx`

- **Promote Semester Action:** Added a direct "Promote Semester" button on batch management cards. Promotes the entire batch to the next semester (`semester + 1`) and persists to Firestore.
- **Enrolled Student Search Filtering:** When creating or managing a batch, students already assigned to another active batch are automatically excluded from the search and selection modal to prevent double enrollment.

#### 5.8.3 Admin Panel Cleanup
**File Modified:** `src/pages/AdminPanel.tsx`

- Removed redundant Library and RFID duty icons from the Admin Dashboard photo/box area.
- Completely removed obsolete "Resource Board" and "Live Monitor" sections from `AdminPanel.tsx` and cleaned up background Firestore listeners.

#### 5.8.4 Smart Subject Code Generation
**New File:** `src/lib/subjectCodeUtils.ts`

- **Collision-Free Codes:** Created intelligent algorithmic subject code generator that eliminates collision between similarly named subjects (such as "Engineering Mathematics II" and "English", which both previously generated `SUB-ENG`). Uses word significance, syllable extraction, and roman numerals.

#### 5.8.5 Library Overdue Fine System (₹2 / Day Rule)
**Files Modified:** `src/pages/LibraryPage.tsx`, `src/lib/libraryNotifications.ts`, `src/types/index.ts`

- **Rule Definition:** When a book return is overdue, each extra day past the due date costs **₹2.00 per day** (`overdueDays × ₹2`).
- **Return Book & Fine Clearance Modal (`ReturnBookModal`):**
  - Replaces silent returns with an interactive confirmation modal.
  - Displays book details (Accession No, title, authors), student details (name, roll no), and dates (issued, due, returned).
  - Shows overdue calculation breakdown: `X extra days × ₹2.00/day = ₹Total`.
  - Prompts for total fine to collect with an editable input, standard fine button, and fee waiver button (₹0).
  - Requires fine payment receipt confirmation checkbox before finalizing the return.
- **System-Wide Fine Tracking:**
  - `bookIssues` collection stores `overdueDays`, `fineAmount`, `fineRatePerDay: 2`, and `finePaid: boolean`.
  - `ActiveIssuesTab`: Top banner displays **Total Pending Fines (₹)** and each card shows late fine badges.
  - `StudentView`: Overdue books display prominent red fine badges (`Late Fine: ₹X (₹2/day)`).
  - `HistoryTab`: Shows fine collected on returned books; Excel export includes `Overdue Days`, `Current Fine (₹)`, and `Fine Amount (₹)`.
  - Notifications & Emails: Sends fine clearance notices and warns students of accumulating daily fines in overdue alerts.

#### 5.8.6 Library Shelf & Almira Location Visibility for Students
**File Modified:** `src/pages/LibraryPage.tsx`

- **Student Catalog (`Browse All Books`):** Each book card displays its physical library location:
  `📍 Almira: [Almira No] · Shelf: [Shelf No]`
- **Location-Aware Search:** Students can search books directly by Almira number (e.g., `A-3`), Shelf number, title, or author.
- **My Current Books & History:** Active issues and borrowing history display book location for quick return reference.

#### 5.8.7 Teacher Review Assignment Workflow & Student Submissions with Live Marks Sync
**Files Modified/Created:** `src/pages/AssignmentPage.tsx`, `src/lib/assignmentNotifications.ts`, `src/types/index.ts`, `src/components/Layout.tsx`, `src/pages/Dashboard.tsx`, `src/App.tsx`

- **Dedicated "Review Submissions" Tab:**
  - Added dedicated reviewer view (`TeacherReviewView`) with 3 clean sub-tabs:
    1. 📝 `Post Assignment`: Assignment creator with Text, PDF, and Photo support, plus card list with submission counters and quick review shortcuts.
    2. 📋 `Review Submissions`: Assignment-by-assignment submission reviewer with assignment selector pills (`Term 4 (X sub)`).
    3. 📊 `Student Marks & Reviews`: Spreadsheet matrix of students × assignments with live mark reflection.
  - Active assignment overview with question text, deadline, live submission metrics (enrolled, submitted, needs grading, graded), and teacher's attached PDF/photo preview.
  - Quick filter pills: `All Students`, `Submitted`, `Needs Grading`, and `Graded`.
- **Student Work Inspection & Media Preview:**
  - Student written answers displayed in full formatted text.
  - High-resolution modal preview for uploaded photos and PDFs with zoom controls (+ / - / reset), 90° rotation, and direct download.
- **Inline Grading & Real-Time Sync:**
  - Fast inline marks input (0–10 scale) and teacher feedback textbox with a single-click "Save & Mark" button.
  - Real-time Firestore sync to `assignmentSubmissions` collection.
  - Dispatches immediate in-app and dropdown notification to the student with their score, max marks, and teacher feedback (`notifyStudentAssignmentGraded`).
  - Awarded marks instantly update and display in the **Student Marks & Reviews** matrix table with average calculation and quick "Review Student Work" cell actions.
#### 5.8.8 EduSync AI Study Hub — Q&A Solver, Question Paper Bank Solutions & Socratic Adaptive Learning
**Files Modified/Created:** `src/pages/AIPage.tsx`, `src/lib/geminiAIService.ts`, `src/pages/Dashboard.tsx`, `src/components/Layout.tsx`, `src/App.tsx`, `src/pages/Settings.tsx`

- **Dashboard "AI Study Hub" Entry Point:**
  - Added primary high-priority dashboard panel card `AI Study Hub` (`v2.5 Pro`) with gradient styling, quick-action tabs (`Ask & Solve`, `Paper Bank Solver`, `Adaptive Learning`), and direct navigation to `/ai`.
  - Added navigation links to desktop top bar, mobile menu drawer, and mobile bottom navigation for students, teachers, and admins.
- **Tab 1: 💡 Ask & Solve Question (Teacher & Student Q&A):**
  - Instant university-level answers with subject context selector and target marks schema (2M, 5M, 10M).
  - Multi-tier structured solution:
    1. Simple, intuitive conceptual explanation.
    2. Real-world everyday analogy.
    3. Core bullet points formatted for university exams.
    4. Step-by-step mathematical working, algorithmic derivation, or code.
    5. IKGPTU scoring tips & Syllabus Unit mapping.
    6. One-click "Copy Solution" and "Start Adaptive Learning on This".
- **Tab 2: 📑 Question Paper Bank Solver:**
  - Direct integration with Firestore `questionPapers` repository (200+ past university papers).
  - Subject filtering and full paper metadata (MST 1, MST 2, Final, Year, Semester).
  - Lists structured section questions with 1-click **"Solve"** action generating official university model answers, step-by-step derivations, and IKGPTU mark-distribution breakdown rubrics.
- **Tab 3: 🎓 Socratic Adaptive Learning Mode ("jb tk topic aa na jae..."):**
  - Foundational overview with everyday analogy and references to university **Syllabus** and **Past Exam occurrences**.
  - **Interactive Multi-Angle Mastery Loop:**
    - Asks test questions starting from Angle 1 (Conceptual Intuition).
    - Student types their thought process and submits for evaluation.
    - If correct: Praise + explanation + advances mastery meter (0% → 35% → 70% → 100%) and poses an application/edge-case question from Angle 2/3.
    - If misunderstanding occurs:
      - **Mistake Diagnosis ("Galti Kaha Ho Rahi Hai"):** Highlights the exact misconception, clarifies why that reasoning fails, and presents the correct mental model.
      - **Dynamically generates a new question from a DIFFERENT ANGLE / tailored perspective** specifically optimized to fix that exact mistake.
    - Continues until the student achieves 100% full mastery, crowned with a Mastery Badge.
    - Tracks complete attempt history and key learnings from past mistakes.
- **Graceful Quota Handling & Fallback Bot:**
  - **All-Role Personal Key Support:** Updated `Settings.tsx` to enable personal Gemini API key entry for students as well as teachers and admins.
  - **In-App Key Setup Dialog:** Allows pasting a key directly in the AI Hub without leaving the page.
  - **Direct Google AI Studio Link:** Prominent clickable link to [Google AI Studio](https://aistudio.google.com/app/apikey) with 10-second setup instructions.
  - **Intelligent Offline Study Assistant:** Rule-based fallback generating comprehensive study guides and exam solutions when quota is reached or network is unavailable.

#### 5.8.9 Multimodal Camera & PDF Integration and Visual Graphic Answer Suite
**Files Modified:** `src/pages/AIPage.tsx`, `src/lib/geminiAIService.ts`

- **Multimodal Camera, Photo & PDF Input:**
  - Added native device camera capture (`capture="environment"`), image file picker, and PDF file upload across both **Ask & Solve** and **Adaptive Learning Mode**.
  - Students can take a photo of textbook pages, handwritten questions, or syllabus sheets to ask questions.
  - In Socratic Adaptive Learning, students can submit their handwritten derivations and notebook answers by snapping a camera photo or uploading a PDF.
  - Base64 data encoding with preview thumbnail chips, remove actions, and direct integration into Gemini multimodal parts (`inlineData: { data, mimeType }`).
- **Rich Visual Graphics Components:**
  - **VisualConceptFlowchart:** 4-stage sequential visual pipeline with glowing badges and connection arrows for rapid mental mapping.
  - **VisualFormulaCard:** Dark high-contrast mathematical blackboard card with prominent formula presentation, copy button, and interactive variable decoder tags.
  - **VisualStepTimeline:** Numbered vertical timeline displaying step-by-step mathematical working or algorithmic derivations.
  - **VisualDoAndDontMatrix:** Side-by-side comparison table highlighting common student traps (❌ *Galti Yaha Hoti Hai*) vs examiner-approved best practices (✅ *Sahi Tarika*).
- **Natural Roman Hinglish Support:**
  - Integrated full bilingual mode supporting natural Hinglish (Hindi written in Roman alphabet) alongside standard English with 1-click header toggle.
- **Subject-Scoped Paper Bank Loading:**
  - Paper bank solver prompts students to pick a specific subject first, avoiding heavy simultaneous rendering of all university question papers.

#### 5.8.10 AI Paper Link Fetcher, Document Grounding & Full Paper Explainer
**Files Modified:** `src/pages/AIPage.tsx`, `src/lib/geminiAIService.ts`

- **Problem Addressed:**
  - When students pasted external paper links (e.g., Cloudinary, Firebase Storage, PDFs, images) or typed natural Hindi/Hinglish requests such as *"sare question smajo"* or *"explain me 1 question"*, Gemini previously received raw text without file bytes. This caused Gemini to hallucinate completely unrelated questions not present on the actual question paper.
- **Client-Side Paper Link Fetcher (`fetchMediaFromUrl`):**
  - Integrated automatic downloading for URLs supplied in query text or through the dedicated **"🔗 Paper Link"** input box.
  - Automatically identifies MIME types (`application/pdf`, `image/png`, `image/jpeg`, `image/webp`), converts data into base64 payload, and attaches directly to Gemini's multimodal vision input buffer (`inlineData`).
  - Supports 45-second `AbortController` timeout and robust fallback error handling.
- **Anti-Hallucination Question Grounding:**
  - Added `detectQuestionNumberInQuery` to extract target question numbers (`Question 1`, `1st question`, `Q1`, `pehla sawal`) from user input.
  - Injects strict anchoring constraints into Gemini prompts: *"IMPORTANT: First locate Question [X] in the attached question paper image/PDF. Read its exact wording. Under NO circumstances solve a random question."*
  - In Tab 2 (Paper Bank Solver), paper URLs (`paperFileUrl`) and fingerprints are automatically passed to `solveQuestionPaperItem`, ensuring the AI solves the authentic university exam question directly from the paper.
- **Full Paper Explainer (`explainFullQuestionPaper` & `<FullPaperExplainerCard>`):**
  - Added query intent detection (`isExplainAllQuestionsQuery`) matching student phrases like *"sare question smajo"*, *"explain all questions"*, *"poora paper samjhao"*.
  - Added **"📑 Sare Question Samjhao"** button directly to the selected question paper card in Tab 2.
  - Produces a comprehensive, university-oriented exam guide:
    1. **Paper Overview:** Detected subject, total questions, estimated marks, exam duration.
    2. **Passing Strategy ("Pass Hone Ka Sure Shot Plan"):** Guaranteed passing blueprint and high-yield scoring sections.
    3. **Time & Order Management:** Recommended attempt sequence and minutes allocated per section.
    4. **High Weightage Topics:** Key chapter badges for high ROI revision.
    5. **Section Tabs (A, B, C):** Step-by-step breakdown of each question with intuitive 1-2 sentence core concept explanations, key formulas, examiner scoring tips, and a **"⚡ Full Solution"** button to jump directly into deep-dive step-by-step answers.
- **OCR Question Extraction:** Added **"🔍 Extract All Questions"** tool for uploaded question papers lacking pre-structured section JSON.

#### 5.8.11 AI Study Copilot 3.0: Step-by-Step Equation Derivation, Concept Explainer & Paper Archive Suite
**Files Created / Modified:** `src/pages/AIPage.tsx`, `src/lib/geminiAIService.ts`, `src/lib/studentMemory.ts`, `src/lib/imageOptimization.ts`

- **Problem Addressed:**
  - **Equation Solving & Derivation Steps:** When students asked to solve mathematical equations (e.g. $2x^2 + 5x - 3 = 0$), solutions previously omitted mathematical derivation steps or hid them inside collapsed accordions, leaving students confused.
  - **Concept Explanations:** Queries asking for concepts (*"concept samjha do"*, *"explain the intuition"*) were treated like generic homework problems rather than providing deep mental models and analogies.
  - **Paper Selector Display:** The question paper selector previously rendered `{p.title} ({p.year})`. Since university paper titles in Firestore often stored just the year or raw file name, students only saw `2024 (2024)` without the subject name or semester.
  - **Payload & Quota Optimization:** Uncompressed phone photos (4-10MB) wasted bandwidth, took seconds to upload, and caused frequent API timeouts.
- **Rigorous 4-Step Mathematical Derivation Engine:**
  - Added equation pattern matching (`isEquation`) in `geminiAIService.ts`.
  - Enforces 4 visible, numbered mathematical steps for all algebraic, calculus, and differential equations:
    - **Step 1:** Standard Form & Coefficient Identification ($a, b, c$).
    - **Step 2:** Discriminant & Method Selection ($D = b^2 - 4ac$, factoring, or calculus rules).
    - **Step 3:** Root Derivation & Exact Substitutions ($x = \frac{-b \pm \sqrt{D}}{2a}$).
    - **Step 4:** Back-Substitution Verification Check (ensuring $LHS = RHS = 0$).
  - **Deterministic Offline Math Fallback:** Added offline mathematical equation solver that computes exact roots and step derivations locally even when Gemini quota limits (429) are active.
  - **Open-by-Default Steps Display:** Steps in `AIPage.tsx` are now expanded and immediately visible by default with monospace math formatting and clear root badges.
- **Dedicated Concept Explainer Mode (`🧠 Concept`):**
  - Added dedicated concept trigger mode and automatic regex detection for conceptual questions.
  - Formats responses into 4 high-retention pedagogical blocks:
    1. **Core Concept:** Fundamental definition and rationale.
    2. **Real-World Intuition / Analogy:** Everyday real-life mental models.
    3. **Worked Demonstration:** Concrete worked example with step-by-step logic.
    4. **Common Pitfalls & Traps:** Frequent misconceptions that cost students marks in exams.
- **Smart Question Paper Archive Suite & Formatter:**
  - Added `formatPaperDisplayName(paper)` prioritizing `paper.subjectName` || `paper.subject` || `paper.title`.
  - Formats labels as: `Subject Name (Course • Sem X • Exam Type • Year)` (e.g. `Programming for Problem Solving (BTech CSE • Sem 1 • Final • 2026)`).
  - Added **📑 Question Paper Archive Modal** with real-time subject search and semester filtering (Sem 1 to 8), allowing students to visually browse and pick any university exam paper.
- **Client-Side Image Compressor (`src/lib/imageOptimization.ts`):**
  - Implemented `compressImageClientSide(file, maxDimension=1200, quality=0.75)` using HTML5 Canvas.
  - Compresses multi-megabyte camera photos down to `<150KB` in `~50ms` directly in the browser before sending to Gemini, drastically reducing latency and token costs.
- **Student Memory & 0-Cost Local Cache (`src/lib/studentMemory.ts`):**
  - **Offline Question Cache:** Saves resolved questions to `localStorage` for instant, 0-cost re-access without re-invoking the Gemini API.
  - **Interactive Flip Flashcards:** Stores key formulas, definitions, and concepts in a 3D flip-card revision deck.
  - **Weakness Tracker:** Tracks student topics, question history, and difficulty levels across sessions.
- **7-Day Exam Preparation Blueprint (`generatePaperStudyPlan`):**
  - Generates an actionable day-by-day study roadmap based on selected past university papers.

#### 5.8.12 Client-Side Deterministic Math Engine, Exam Copy Format & Active Paper Hub
**Files Created / Modified:** `src/pages/AIPage.tsx`, `src/lib/geminiAIService.ts`, `src/lib/clientMathEngine.ts`

- **Problem Addressed:**
  - When users selected a question paper from the archive modal, the solver did not answer because no question was bound and `smartCopilotSolve` received an empty prompt.
  - Students requested simple, clean exam-copy style steps ("Given", "Formula", "Step 1", "Step 2", "Boxed Final Answer") resembling authentic university student answer sheets, alongside visual concept pipelines and do's/don'ts tables.
  - Web application felt slow due to round-trip network delays and waiting for full Gemini JSON payloads.
- **Client-Side Deterministic Math Engine (`src/lib/clientMathEngine.ts`):**
  - Evaluates mathematical equations ($ax^2 + bx + c = 0$, linear equations $ax + b = c$, arithmetic) directly in JavaScript on the user's device in **0ms latency** with zero network delay and zero API token cost.
  - Computes exact discriminant $D = b^2 - 4ac$, nature of roots, exact plus/minus roots, and verification check ($LHS = RHS = 0$).
- **Active Question Paper Hub & 1-Click Question Palette:**
  - Selecting any question paper from the archive modal immediately mounts the **Active Question Paper Hub Banner**.
  - Displays paper title, type, year, semester, and an interactive **Question Palette** (`Q1`, `Q2`, `Q3`, `Q4`, `Q5`).
  - Clicking any question or clicking "Solve Paper" immediately solves that question in **0ms** without hanging or requiring manual typing.
- **Authentic University Exam Copy Format (`<ExamCopyNotebookCard />`):**
  - Styled with ruled paper aesthetics and authentic red/blue margin guides.
  - Features 5 clear student exam headings:
    1. **📌 Given Data / Problem Statement**
    2. **📐 Formula / Theorem Used** (highlighted formula card)
    3. **✍️ Step-by-Step Calculation Working** (numbered steps with calculations)
    4. **✅ Verification Check** ($LHS = RHS$ check)
    5. **🎯 Final Boxed Answer** (bold highlighted border for 100% full marks)
- **Visual Suite Additions:**
  - **VisualConceptPipeline:** 4-stage horizontal visual pipeline with arrows and stage badges.
  - **VisualDoAndDontTable:** Side-by-side comparison of common student traps vs examiner-approved methods.

#### 5.8.13 Mobile-First & Phone-Friendly AI Copilot Optimization
**Files Modified:** `src/pages/AIPage.tsx`

- **Problem Addressed:**
  - On smartphone screens (360px–414px width), the AI Copilot UI suffered from horizontal overflow, crowded sub-tabs with duplicate emojis, wrapping action buttons, clipped variable explanations, and buttons partially obscured by the fixed bottom navigation bar.
- **Key Mobile Optimizations Implemented:**
  - **Edge-to-Edge Clean Sub-Tabs:** Replaced rigid flex containers with `overflow-x-auto scrollbar-hide touch-pan-x flex-nowrap` pill bar. Removed redundant emojis next to Lucide icons (`Solver`, `History`, `Cards`, `7-Day Plan`, `Chatbot`) preventing horizontal body scrolling.
  - **Responsive Mode & Depth Bars:** Transformed Copilot mode selector into a full-width swipable pill ribbon with `touch-pan-x`. Grouped Depth options (`Short`, `Balanced`, `Detailed`) and Subject dropdown cleanly across the phone screen.
  - **3-Column Mobile Action Row:** Structured photo scan, paper bank, and link paste into a compact 3-column touch grid (`📷 Photo`, `📑 Papers (102)`, `🔗 Link`) on phones, transitioning smoothly to flex on desktop.
  - **Full-Width Touch-Target Solve Button:** `Solve & Master` button now spans `w-full` on mobile with `h-11` (44px+ tap target) and centered text for comfortable single-thumb operation.
  - **Mobile-Adaptive Exam Copy Notebook:** Replaced fixed `ml-7` and `pl-7` margins with responsive `ml-0 sm:ml-7` and `pl-0 sm:pl-7`, allowing mathematical derivations, equation brackets, and root evaluations full display width without clipping on narrow screens.
  - **Vertical Flow Indicators for Mobile Flowcharts:** Added downward connecting arrows (`↓`) between stages in `<VisualConceptPipeline />` when stacked vertically in single-column mobile viewports.
  - **Responsive Action Toolbar & Modals:** Converted solution action buttons (`Save Revision`, `Add Flashcard`, `Copy Sol`, `Ask Tutor Chatbot`) into a balanced 2-column mobile touch grid. Updated Question Paper modal to `max-h-[90vh]` with side-by-side `Solve` and `7-Day Plan` buttons.
  - **Navigation Bar Clearance:** Adjusted bottom padding to `pb-32 sm:pb-24` ensuring mobile floating navigation bars never obscure inputs or solution actions.

#### 5.8.14 GitHub Sync — Fix Unsigned Cloudinary Uploads & Resources Tab (2026-10-07)
**Commit:** `fbd7136` — `fix-unsigned-cloudinary-uploads-and-resources-tab`
**Action:** Full repository reset to latest `origin/main` via `git reset --hard origin/main`.

- **Multi-Account Cloudinary Signed Upload API (`api/v1/cloudinary/sign.ts`):**
  - **NEW serverless endpoint** for generating Cloudinary upload signatures server-side.
  - Supports up to 10 Cloudinary accounts via numbered env vars (`CLOUDINARY_CLOUD_NAME_1`, `CLOUDINARY_API_KEY_1`, `CLOUDINARY_API_SECRET_1`, etc.) with automatic round-robin load balancing across accounts.
  - Legacy single-account env vars (`CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`) are supported as fallback.
  - Security: Upload folder whitelist restricts to `questionPapers`, `profilePhotos`, `ikgptu attendance system/assignments`, `ikgptu attendance system/submissions`.
  - Response includes `cloudName` so client uses the correct Cloudinary account in the upload URL.
  - SHA-1 signature generation following Cloudinary's official algorithm (sorted params + API secret).

- **Storage Rules Update (`storage.rules`):**
  - Added `resources/{allPaths=**}` rules for teacher-uploaded study materials (PDF + image types, max 20 MB).
  - Clean rule structure with helper functions: `isAuthenticated()`, `isOwner()`, `isAllowedContentType()`, `withinSizeLimit()`.
  - Explicit deny-all default rule for unauthorized paths.

- **Upload Pattern Clarification Across Pages:**
  - `Settings.tsx`, `QuestionPapers.tsx`, `CompleteProfile.tsx` continue using **unsigned** Cloudinary uploads via `upload_preset` for simpler flows.
  - New signed upload endpoint (`api/v1/cloudinary/sign`) is available for pages requiring server-side signature verification and multi-account routing.

- **Resources Tab Fixes (`src/pages/ResourcesPage.tsx`):**
  - Category-based filtering confirmed working with 7 categories: All Materials, Syllabus, Lecture Notes, Lab Manuals, Reference Books, Question Bank, Assignments.
  - Firestore-backed resource storage with `ResourceDoc` interface including `category`, `type`, `fileUrl`, `linkUrl` fields.

---

## 6. Current File Map (Key Files)

| File | Purpose |
|------|---------|
| `src/pages/AIPage.tsx` | AI Study Copilot 3.0: 1-tap console, Exam Copy format card, Active Paper Hub, flashcards |
| `src/lib/clientMathEngine.ts` | 0ms client-side deterministic math solver, Question Paper bank questions & exam copy resolver |
| `src/lib/geminiAIService.ts` | Gemini API service, 4-step equation solver, offline math engine, paper link fetcher, study plan generator |
| `src/lib/studentMemory.ts` | Local storage history cache, interactive flashcards, topic mastery memory |
| `src/lib/imageOptimization.ts` | Canvas-based client-side image compression (<150KB in ~50ms) for instant question scanner |
| `src/pages/AssignmentPage.tsx` | Comprehensive assignment hub: posting (text/photo/pdf), student submission, teacher review & grading, marks matrix |
| `src/lib/assignmentNotifications.ts` | Real-time notification dispatch and subscription for new assignments and graded work |
| `src/pages/QuestionPapers.tsx` | AI paper generation, upload, browse, IKGPTU format templates |
| `src/pages/ResourcesPage.tsx` | Combined resources + syllabus page with category filters |
| `src/pages/Dashboard.tsx` | Main dashboard with role-based quick-access cards |
| `src/pages/AdminPanel.tsx` | HOD stream control, batch manager, promote semester, teacher assignment |
| `src/pages/LibraryPage.tsx` | Library catalog, issue/return flow, ₹2/day fine clearance modal, Almira/Shelf tracking |
| `src/components/Layout.tsx` | Sidebar, mobile drawer, bottom nav, responsive shell |
| `src/lib/subjectCodeUtils.ts` | Collision-free subject code generation engine |
| `src/lib/libraryNotifications.ts` | Library notifications, overdue alerts, EmailJS integration |
| `src/lib/paperGenerator.ts` | AI paper generation engine, syllabus hints, MST/Final format |
| `src/lib/paperDuplicateChecker.ts` | Paper validation + duplicate detection via Gemini |
| `src/lib/bookPhotoUpload.ts` | Book cover OCR via Gemini Vision |
| `src/lib/spreadsheetAI.ts` | Spreadsheet column mapping via Gemini |
| `src/lib/schemeLearner.ts` | Grading scheme NL→JSON via Gemini |
| `api/v1/cloudinary/sign.ts` | Multi-account Cloudinary signed upload API with round-robin routing |
| `storage.rules` | Firebase Storage security rules for profiles, papers, assignments, resources |
| `src/index.css` | Global styles, mobile optimizations, design tokens |
| `src/App.tsx` | Routing, lazy loading, auth guards |

---

## 7. When to Update This File

- When new Gemini AI integrations are added or existing prompts are significantly modified
- When new documentation files are created in `docs/`
- When the API key rotation strategy changes
- When new local bot fallback systems are implemented
- When major UI/UX changes or page restructuring happens
- When mobile responsiveness or layout changes are made

---

## 8. Session Changelog — 2026-10-13

> Typography & font consistency overhaul across the entire application.

### 8.1 Global Typography Overhaul — Unified Font + Bold Weights

**Goal:** Make all text use the same font (Inter), be bold/semi-bold everywhere, and increase base font size from ~14px to ~17px for readability.

**Root Causes Identified (3 separate problems):**
1. `@layer utilities` always wins over `@layer base` in CSS cascade — CSS layer priority, not specificity.
2. Arbitrary px classes (`text-[10px]`, `text-[9px]`) baked into JSX cannot be overridden by CSS at all.
3. 162+ `font-medium` (weight 500) class instances were never upgraded.

**Files Modified:** `src/index.css` + 28 component/page `.tsx` files.

#### `src/index.css` Changes

| Setting | Before | After |
|---------|--------|-------|
| Google Fonts | Inter, Space Grotesk, JetBrains Mono, Playfair Display | **Inter** + JetBrains Mono only |
| `--font-display`, `--font-serif`, `--font-heading` | Space Grotesk / Playfair | All → **Inter** |
| Base font size (`html`) | `87.5%` (~14px) | **`106.25%` (~17px)** |
| Global font-weight | default 400 | **600 Semi-Bold** (unlayered CSS — highest cascade priority) |
| Heading weight | varies | **700 Bold** |
| Mobile headings | shrunk to 1.25rem | **1.4rem + Bold** (readable, not compressed) |

> **Critical fix:** Font overrides placed **outside any `@layer` block** at the bottom of `index.css`. Unlayered CSS is the highest priority tier in the CSS cascade and always beats Tailwind `@layer utilities`.

#### Bulk JSX Component Updates

| Pattern Replaced | Files Affected | Replacement |
|-----------------|---------------|-------------|
| `text-[9px]`, `text-[10px]`, `text-[11px]`, `text-[12px]` | 22 files | → `text-xs` |
| `text-[13px]`, `text-[14px]` | 22 files | → `text-sm` |
| `font-normal`, `font-light`, `font-thin`, `font-extralight` | 10 files | → `font-semibold` |
| `font-medium` | 28 files | → `font-semibold` |
| `StatCard` title/sub labels (`Dashboard.tsx`) | 1 file | `text-[10px] font-mono` → `text-xs font-extrabold` |
| Section headings (`Dashboard.tsx`) | 1 file | `text-xs font-mono` → `text-sm font-extrabold` |

#### Active Typography Standard (from 2026-10-13)

| Font Family | Usage | Minimum Weight |
|-------------|-------|----------------|
| **Inter** | ALL text — body, headings, labels, buttons, nav, tables, inputs | 600 (body) / 700 (h1–h6) |
| **JetBrains Mono** | Room IDs, RFID UIDs, join codes, timestamps ONLY | 600 |

> **Rule for all future development:**
> - ❌ Never use `text-[Npx]` arbitrary sizes — use Tailwind scale: `text-xs`, `text-sm`, `text-base`, etc.
> - ❌ Never use `font-normal`, `font-light`, `font-thin`, or `font-medium` for visible UI text.
> - ✅ Use `font-semibold` (600) minimum for all UI text, `font-bold`/`font-extrabold` for labels/headings.

---

### 8.2 StatCard Text Contrast & Label Styling (`src/pages/Dashboard.tsx`)

**Goal:** Provide maximum contrast and legibility for stat card headers and metrics.

| Element | Previous Style | New Style | Rationale |
|---------|----------------|-----------|-----------|
| **StatCard Title** (`ATTENDANCE`, `ACTIVE CLASSES`, `AVG. INTERNAL`, `DEADLINES`) | `text-xs font-extrabold text-neutral-500 uppercase tracking-widest` | `text-xs font-extrabold text-neutral-900 uppercase tracking-widest` | High-contrast pure black text (`text-neutral-900`) for instant visual hierarchy |
| **StatCard Metric Value** | `text-2xl md:text-3xl font-bold` | `text-2xl md:text-3xl font-black tracking-tighter` | `font-black` (900 weight) for clear prominence |
| **StatCard Subtitle/Alert** | `text-xs font-medium text-neutral-400` | `text-xs font-bold text-neutral-700` (`text-red-500` on alert) | Enhanced visibility over light gray |

---

### 8.3 Dashboard Quick Access Interactive Accordion Panels (`src/pages/Dashboard.tsx`)

**Goal:** Equalize uneven card heights ("ye box uper neche hai") across quick access cards and provide an intuitive on-demand drawer for nested navigation.

**Problem:**
Previously, quick access cards containing sub-tabs (such as Attendance, MST, Classrooms) rendered their tabs permanently expanded below the header. Cards without sub-tabs were much shorter, resulting in an uneven, jagged grid layout.

**Solution & Implementation:**
1. **Interactive Toggle Header:**
   - Wrapped card headers in a clickable container with `expanded` state (`useState(false)`).
   - Clicking the header gradient opens/collapses the sub-tab tray (`onClick={() => hasTabs ? setExpanded(prev => !prev) : undefined}`).
   - Direct link navigation on the panel title is preserved via `e.stopPropagation()` on the `<Link>` tag.

2. **Animated Indicator Arrow:**
   - The purple/primary arrow icon (`ArrowRight`) smoothly rotates 90 degrees downward when expanded using Framer Motion:
     ```tsx
     <motion.div animate={{ rotate: expanded ? 90 : 0 }} transition={{ duration: 0.2 }}>
       <ArrowRight className={cn('w-4 h-4 transition-colors shrink-0 mt-0.5', expanded ? 'text-primary' : 'text-neutral-300')} />
     </motion.div>
     ```

3. **Smooth Accordion Expansion:**
   - Nested sub-tabs are animated using `framer-motion`:
     ```tsx
     <motion.div
       initial={false}
       animate={expanded ? { height: 'auto', opacity: 1 } : { height: 0, opacity: 0 }}
       transition={{ duration: 0.22, ease: 'easeInOut' }}
       style={{ overflow: 'hidden' }}
     >
     ```

4. **Grid Alignment & Visual Feedback:**
   - All quick access cards now share uniform, equal initial heights in the grid.
   - When expanded, the card highlights with `border-primary/30 shadow-lg` and scales the icon (`scale-110`), giving clear tactile focus to the user.

