# MEMORY.md
# IKGPTU Attendance System Pro (EduSync) — Session Memory & Progress Log

> **Last Updated:** 2026-10-13 13:35 IST  
> **Session Status:** Active & Synced  
> This file is the persistent memory between AI sessions and developers. It is updated at the conclusion of every development session.

---

## Current Focus

**Active Phase:** Phase 8 — Hardware Integration (Advanced / 90%) & Preparing Phase 9 (PWA & Offline Sync)

**File Currently Being Worked On:** System Documentation Suite (`info.md`, `docs/*.md`) & System Audit

**Last Tasks Completed:**
- [x] **Global Typography & Font Consistency Overhaul:** Unified entire app to Inter font, raised base html scale to 106.25%, enforced unlayered font-weight 600/700 rules in `src/index.css`, and upgraded 28+ TSX files from thin/arbitrary sizes to Tailwind scale.
- [x] **High-Contrast Pure Black StatCard Styling:** Upgraded stat card category headers (`ATTENDANCE`, `ACTIVE CLASSES`, `AVG. INTERNAL`, `DEADLINES`) to `text-neutral-900` font-extrabold with `font-black` metric counters in `src/pages/Dashboard.tsx`.
- [x] **Interactive Collapsible Quick Access Panels:** Replaced static panel cards with interactive accordion drawers with rotating indicator arrow, smooth `framer-motion` height transition, and direct title navigation (`src/pages/Dashboard.tsx`).
- [x] **Master Documentation Index Update:** Refreshed `info.md` (root and project) with section 8 changelogs.
- [x] **HOD Academic Stream Scoping:** Scoped HOD view and mutations strictly to their assigned academic stream (`src/pages/AdminPanel.tsx`).
- [x] **Firestore Security Rules Fix:** Patched rules for `courseAssignments`, `courses`, and `users` to bypass `get()` limits and deployed live to Firebase project `internet-lock`.
- [x] **Batch Promotion & Enrolled Student Filter:** Added "Promote Semester" button and filtered already-enrolled students from batch creation in `AdminPanel.tsx`.
- [x] **Admin Panel Cleanup:** Removed redundant duty icons, Resource Board, and Live Monitor from `AdminPanel.tsx`.
- [x] **Smart Subject Code Generator:** Built `src/lib/subjectCodeUtils.ts` to generate collision-free subject codes.
- [x] **Library Overdue Fine System (₹2/day):** Implemented overdue fine rule, `ReturnBookModal` clearance flow, and fine badges in `src/pages/LibraryPage.tsx`.
- [x] **Library Shelf & Almira Numbers for Students:** Displayed Almira & Shelf numbers across student catalog, search, active books, and history.
- [x] **Student Assignment UI & End-to-End Workflow:** Added complete student Assignment UI, real-time assignment notifications, enrolled subject selector, photo & PDF media viewer modals, submission modal (text + file upload), student view of their own submitted work, and teacher evaluation modal with marks and feedback sync.
- [x] **EduSync AI Study Hub & Socratic Adaptive Learning:** Built new `AI Study Hub` (`src/pages/AIPage.tsx`, `src/lib/geminiAIService.ts`) with Q&A answer solver, Question Paper Bank solver, Socratic adaptive mastery loop with multi-angle questions and mistake diagnosis, and quota fallback bot with Google AI Studio link.
- [x] **AI Multimodal Camera/PDF & Visual Graphic Answer Engine:** Added native camera capture, photo & PDF document inputs across Ask & Solve and Adaptive Learning mode; added visual concept flowcharts, dark blackboard formula cards, and bilingual Hinglish support.
- [x] **Documentation Sync:** Updated master `info.md` and `docs/memory.md`.

---

## What Has Been Done (Historical Log)

### Session: 2026-10-13 (Typography Overhaul, Black Stat Titles, Collapsible Accordion Panels)

**Completed Deliverables:**
1. **Global Bold Typography Standard:**
   - Switched entire application font stack to **Inter** (plus JetBrains Mono for system codes).
   - Increased root font scale from 87.5% (~14px) to 106.25% (~17px) for high visibility.
   - Applied unlayered CSS rules for `font-weight: 600` (body/elements) and `font-weight: 700` (headings) to override utility cascades.
   - Cleaned up arbitrary `text-[9-12px]` pixel sizes across 28+ component and UI files.
2. **StatCard Deep Black Contrast:**
   - Set StatCard category labels to `text-neutral-900 font-extrabold uppercase tracking-widest`.
   - Boosted metric counter values to `font-black`.
3. **Dashboard Quick Access Accordion Drawer:**
   - Transformed `PanelCard` into an interactive collapsible drawer with 90-degree rotating arrow.
   - Smooth animated sub-tab tray (`framer-motion`) eliminating jagged grid height discrepancies.
   - Preserved instant navigation on title click with isolated click event propagation.
4. **Master Documentation Suite Sync:**
   - Updated both [`info.md`](file:///c:/Users/sabri786/Downloads/Edusync-main%20%281%29/info.md) and [`IKGPTU_Attendance_System-main/info.md`](file:///c:/Users/sabri786/Downloads/Edusync-main%20%281%29/IKGPTU_Attendance_System-main/info.md) with comprehensive session changelogs in Section 8.

### Session: 2026-09-25 (HOD Scoping, Batch Manager, Smart Codes & Library ₹2/day Fine Rule)

**Completed Deliverables:**
1. **HOD Multi-Stream Scope & Permissions:**
   - Isolated HOD control panel strictly to their assigned academic department.
   - Deployed updated Firestore security rules to resolve `insufficient-permission` errors during faculty assignment.
2. **Batch Manager Upgrades:**
   - Added direct "Promote Semester" button on batch management cards.
   - Auto-filtered already-enrolled students from batch search.
3. **Smart Subject Code Generation:**
   - Built `src/lib/subjectCodeUtils.ts` preventing collision between similar course titles (e.g. `EM-II` vs `ENG`).
4. **Library Overdue Fine & Clearance Flow:**
   - Implemented ₹2/day late fine rule and interactive `ReturnBookModal` with fee adjustments, waiver option, and payment receipt confirmation.
   - Integrated overdue badges, notifications, and Excel export metrics (`Overdue Days`, `Current Fine`, `Fine Paid`).
5. **Student Library Shelf & Almira Tracking:**
   - Surfaced Almira & Shelf numbers across student catalog and enabled location-based book search.

### Session: 2026-09-24 (Exams, Library, Security & Documentation Pass)

**Completed Deliverables:**
1. **Exams Module Overhaul:**
   - Transformed `Exams.tsx` into a dual 2-card MST layout (`MST 1` and `MST 2`).
   - Added sticky Combined Average calculation row `(MST 1 + MST 2) / 2` scaled to 24 marks with real-time pass threshold (>= 8/24 marks).
2. **Library Enhancements & Bot Resiliency:**
   - Enabled Library navigation across all roles (Students, Teachers, HODs, Admins) with role-tailored feature access in `Layout.tsx` and `Dashboard.tsx`.
   - Added lazy tab loading and collapsible notification accordion in `LibraryPage.tsx`.
   - Upgraded book cover extraction to detect IKGPTU Accession Number stamps (`bookPhotoUpload.ts`).
   - Integrated `localBookBot.ts` and `localPaperBot.ts` for zero-downtime offline pattern and image analysis.
3. **Question Paper Download & Fraud Security:**
   - Unified View/Download user interaction in `QuestionPapers.tsx` with inline loading spinner.
   - Added non-blocking `fetch HEAD` pre-check to prevent student quota deduction on broken/expired URLs.
   - Sealed duplicate detection fail-open vulnerabilities; integrated `clearanceScore`, `imageClarity`, and `hasQuestionStructure` validation checks.
   - Connected download gate with uploader milestone earnings logging (`/api/v1/papers/download`).
4. **Documentation Sync:**
   - Brought all 6 project documents in `docs/` up to date with the latest production code.

**Key Git Commits Landed:**
- `c58fad89`: `feat: MST 2-card layout, library roles, local paper bot, strict paper validation`
- `43086e70`: `fix(library): switch model to gemini-2.5-flash with fallback cascade and improve bot caching`
- `44427433`: `fix(library): fix Gemini extraction not filling form fields (v1 role+parts, API key pool)`
- `7b4b0e21`: `fix(library): auto-fill extraction improvements (IKGPTU Acc.No. stamp, Re-scan button)`
- `2793a8bb`: `feat(dashboard): redesign, RFID service, batch tools, classroom room ID display`

---

### Session: 2026-09-22 (Phase 8 Hardware Foundations & Initial Docs)

- Added `roomId` (5-digit code) and `courseName` to `AttendanceSession` type in `src/types/index.ts`.
- Created `src/lib/rfidService.ts` for room ID generation, card provisioning, and attendance queries.
- Created `src/lib/batchService.ts` for student CSV/XLSX bulk actions.
- Added ESP32 session display card into `src/pages/Classrooms.tsx`.
- Embedded RFID registration tab in `src/pages/AdminPanel.tsx`.
- Documented firmware connections in `ESP32_RFID_CONNECTIONS_AND_CODE.md`.

---

## Files Currently Active & Monitored

| File | Status | Description |
|------|--------|-------------|
| `docs/pre.md` | COMPLETE (v0.2.0) | Up-to-date requirements & features |
| `docs/architecture.md` | COMPLETE (v2.2.0) | System topology, folder tree, API endpoints |
| `docs/rules.md` | COMPLETE (Mandatory) | Whitelist, anti-patterns, fail-closed AI rules |
| `docs/phases.md` | COMPLETE (Synced) | All 12 phases tracked; Phase 8 at 90% |
| `docs/design.md` | COMPLETE (Standard) | OKLCH tokens, MST 2-card specs, Room ID badge |
| `docs/memory.md` | ACTIVE | Persistent session memory (this file) |
| `src/pages/QuestionPapers.tsx` | STABLE | Unified download & verification pipeline |
| `src/pages/Exams.tsx` | STABLE | 2-card MST layout & combined average row |
| `src/lib/paperDuplicateChecker.ts` | STABLE | Fail-closed multi-tier validation |
| `src/lib/localPaperBot.ts` | STABLE | Canvas k-NN classifier for offline papers |
| `src/lib/rfidService.ts` | STABLE | ESP32 hardware pairing & card assignment |

---

## Known Issues / Technical Debt

| Issue | File / Module | Priority | Status / Notes |
|-------|--------------|----------|----------------|
| Physical ESP32 field test | Hardware | MEDIUM | Firmware & web pairing ready; pending campus Wi-Fi live deployment |
| Service worker caching | `public/` / `src/` | MEDIUM | Required for Phase 9 full offline attendance sync |
| Web Push Notifications | `src/lib/` | MEDIUM | Browser push subscription API needed for attendance alerts |
| Parent Portal | Planned | LOW | Scheduled for Phase 11 |
| Academic AI Chatbot | Planned | LOW | Scheduled for Phase 12 |

---

## Key Configuration & System Facts

| Parameter | Configuration Detail |
|-----------|---------------------|
| Frontend Framework | React 19.x + Vite 6.x + TypeScript 5.8.x |
| Styling Engine | Tailwind CSS 4.x with OKLCH variables in `@theme` |
| Primary AI Model | `gemini-2.5-flash` via `@google/genai` (with fallback to `gemini-1.5-flash`) |
| Offline Client Bots | `localPaperBot.ts` (Canvas k-NN) & `localBookBot.ts` (Regex stamp parser) |
| Serverless Micro-APIs | `/api/v1/health`, `/api/v1/cloudinary/sign`, `/api/v1/gemini/analyze`, `/api/v1/papers/*` |
| Hardware Microcontroller | ESP32 (NodeMCU-32S) + MFRC522 RFID (13.56MHz) + SSD1306 OLED (128x64) |
| Room ID Code | 5-digit numeric code generated per live classroom session for hardware keypad entry |
| Live Production Deployment | Deployed on Vercel CDN |
| Dev Server Port | Default port 3000 (`vite.config.ts`) |

---

## Update Log

| Date & Time | Primary Changes & Milestones |
|-------------|------------------------------|
| 2026-09-24 19:10 IST | Comprehensive documentation update (`pre.md`, `architecture.md`, `rules.md`, `phases.md`, `design.md`, `memory.md`). Documented MST 2-card layout, role-aware library, unified paper downloads, fail-closed validation, `localPaperBot`, `gemini-2.5-flash`, and ESP32 room ID pairing. |
| 2026-09-24 12:54 IST | Git commit `c58fad89`: MST 2-card layout, library roles, `localPaperBot`, strict paper validation. |
| 2026-09-22 15:44 IST | Git commits `43086e70`, `44427433`, `7b4b0e21`: Gemini 2.5 Flash switch, API key pool, stamp detection, re-scan button. |
| 2026-09-22 13:12 IST | Git commit `2793a8bb`: Dashboard redesign, RFID service, batch management, Classrooms room ID display. |
| 2026-09-22 11:59 IST | Initial documentation setup for all 6 docs files. |

---

*Preserve this document across sessions. Always record new commits, architectural decisions, and modified files.*
