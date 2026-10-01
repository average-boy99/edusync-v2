# RULES.md
# IKGPTU Attendance System Pro (EduSync) — Development & Architectural Rules

> **Last Updated:** 2026-09-24  
> **Status:** Mandatory  
> These rules govern every developer and AI agent working on this codebase.

---

## 1. What to Use

### Libraries & Frameworks (Approved Whitelist)

| Category | Approved Library | Notes |
|----------|-----------------|-------|
| UI Framework | React 19 | Functional components with hooks; strict separation of concerns |
| Build Tool | Vite 6 | Official bundler; do not introduce webpack or CRA |
| Styling | Tailwind CSS 4 | Use utility classes and `@theme` OKLCH tokens; no inline CSS objects |
| UI Primitives | shadcn/ui | Radix/Base UI accessible primitives; standardize form controls |
| Icons | Lucide React | Sole approved icon library |
| Animation | Motion (Framer Motion 12) | High-performance micro-interactions and route animations |
| Routing | React Router DOM v7 | Standard `<Routes>` and `<Route>` SPA routing |
| Charting | Recharts 3 | Responsive SVG-based attendance and performance charts |
| Date Handling | date-fns 4 | Sole date utility; never use `moment.js` or raw unformatted `Date` objects |
| Spreadsheets | SheetJS (`xlsx` 0.20.3) | In-browser Excel parsing, generation, and column mapping |
| PDF Export | jsPDF 4 | Client-side document printing and PDF downloads |
| Authentication | Firebase Auth 12 | Google OAuth and email/password authentication |
| Primary Database | Firebase Firestore 12 | Real-time NoSQL store via SDK and `onSnapshot` listeners |
| Media Storage | Firebase Storage & Cloudinary | Verified documents (PDF) and signed cover photo uploads |
| Primary AI | Google Gemini API (`@google/genai`) | `gemini-2.5-flash` with cascade fallback to `gemini-1.5-flash` |
| Local Offline AI | HTML5 Canvas + k-NN | Client-side feature extraction (`localPaperBot.ts`, `localBookBot.ts`) |
| Typography | Google Fonts | Inter (sans), Space Grotesk (display), JetBrains Mono (mono), Playfair Display (serif) |

### Core Architectural Patterns to Enforce

- **Service Layer Abstraction:** All Firestore and external API operations must reside in `src/lib/*` (e.g. `rfidService.ts`, `batchService.ts`, `bookPhotoUpload.ts`). Page components must never directly call low-level Firestore SDK primitives.
- **Fail-Closed Verification Pipeline:** Integrity, fraud, and duplicate checks for question papers and uploads must **FAIL CLOSED**. If an AI verification service is unreachable, documents remain in pending/unverified state; never automatically approve or bypass security.
- **Multi-Tier AI Fallback Cascade:**
  1. Primary: `gemini-2.5-flash` via API key pool.
  2. Secondary: `gemini-1.5-flash` on quota exhaustion.
  3. Tertiary: Local client-side bots (`localPaperBot.ts`, `localBookBot.ts`) for zero-downtime offline execution.
- **Pre-Flight Download Verification:** External or stored media downloads must perform non-blocking `fetch HEAD` checks to verify resource reachability before presenting URLs or decrementing user download quotas.
- **Serverless Signature Isolation:** Cloudinary secret keys and server-side analysis must remain strictly within Vercel serverless functions (`api/v1/cloudinary/sign.ts`, `api/v1/gemini/analyze.ts`). Never expose API secrets in client bundles.
- **Real-Time Data Subscription:** Dashboards and rosters must utilize `onSnapshot` listeners with proper unsubscribe teardown in `useEffect`. Do not poll with `setInterval` or rely solely on one-off `getDoc`.
- **Optimistic UI with Rollback:** State mutations (attendance toggles, grade marks) should reflect optimistically in the UI with toast feedback and automatic rollback on network failure.

---

## 2. AI Boundary & Operational Constraints

### Permitted AI Capabilities
- Generating academic question paper drafts adhering to IKGPTU syllabus structures.
- Extracting book metadata (Title, Author, Publisher, IKGPTU Accession No.) from cover photographs.
- Analyzing arbitrary spreadsheet structures and suggesting column mappings.
- Learning custom grading formulas from sample evaluation data (`schemeLearner.ts`).
- Categorizing question papers by branch, subject, and exam year.

### Strict AI Prohibitions
- **Direct Database Writes:** AI services are strictly prohibited from writing or deleting database records without human teacher/admin verification.
- **PII Exposure:** Prompts sent to external AI providers must sanitize and strip student names, phone numbers, and roll numbers.
- **Rate-Limit Bypass:** AI requests must honor client-side rate limits enforced by `rateLimiter.ts`.
- **Hallucinated Passing Grades:** AI prediction tools must display clear disclaimer banners indicating estimations are heuristic.

---

## 3. What to Avoid (Anti-Patterns)

### Forbidden Libraries & Packages

| Package | Reason | Whitelisted Alternative |
|---------|--------|------------------------|
| `moment.js` | Bloated bundle, deprecated | `date-fns` |
| `axios` | Unnecessary overhead | Native `fetch` + Firebase SDK |
| `jQuery` | Anti-pattern in modern React | Direct React state / ref |
| `lodash` / `underscore` | Tree-shaking inefficiencies | Native ES6+ utilities |
| `redux` / `zustand` | Unnecessary boilerplate | React Context + Firestore real-time listeners |
| `styled-components` | CSS-in-JS runtime overhead | Tailwind CSS 4 utility classes |
| `bootstrap` / `material-ui` | Design system collision | `shadcn/ui` + Tailwind 4 |

### Coding Anti-Patterns
- **Never use `&&` or `||` shell operators:** In run_command terminal calls (PowerShell syntax error). Run commands sequentially or use semicolon/try-catch.
- **Never commit credentials:** Never commit `.env.local`, Firebase service accounts, or API keys to git.
- **Never use `any` in TypeScript:** Always define explicit interfaces or use `unknown` with type guards.
- **Never do un-indexed Firestore queries:** Composite queries must be declared in `firestore.indexes.json`.
- **Never loop Firestore writes individually:** Always wrap multi-document mutations in `writeBatch` (max 500 ops per batch).
- **Never omit mobile tap targets:** Touch targets on buttons and inputs must maintain a minimum height of 44px (`@media (max-width: 767px)`).
- **Never use CSS `!important`:** Solve specificity issues within the Tailwind hierarchy.

---

## 4. Error Handling & Security Guidelines

- **Standardized Firestore Errors:** Wrap all Firestore operations in `try/catch` using `handleFirestoreError` from `firebase.ts`.
- **Actionable User Feedback:** Errors must display clear, contextual toast messages or inline banners. Do not rely solely on `console.error`.
- **Hardware Communication Reliability:** ESP32 hardware attendance requests must handle intermittent Wi-Fi drops gracefully. If offline, the sketch must buffer scans or report clear OLED visual warnings.
- **Device Security Auditing:** Browser fingerprinting (`deviceFingerprint.ts`) must run during login to monitor session integrity.

---

## 5. Commit Discipline

- **Atomic Commits:** One feature, fix, or documentation update per commit.
- **Conventional Commit Format:**
  - `feat(exams): add 2-card MST layout and combined average calculation`
  - `fix(papers): resolve fail-open validation and integrate localPaperBot`
  - `docs(memory): update session log with recent milestone changes`
- **Build Verification:** Always ensure `npm run build` passes with zero TypeScript errors prior to committing.
- **No Empty Commits:** Do not use `git commit --allow-empty`. Verify recent commits with `git log -1 --stat`.

---

*Any deviation from these rules must be documented in `docs/memory.md` and approved before merging.*
