# DESIGN.md
# IKGPTU Attendance System Pro (EduSync) — Design System & UI Specifications

> **Last Updated:** 2026-09-24  
> **Status:** Active Standard  
> Single source of truth for all visual tokens, typography, and UI patterns.

---

## 1. Color and Theme Tokens

The application leverages Tailwind CSS 4 with the **OKLCH** color space, ensuring perceptual uniformity across both Light and Dark modes.

### Brand Color Tokens

| Token | Light Mode Value | Dark Mode Value | Usage Description |
|-------|-----------------|-----------------|-------------------|
| `--background` | `oklch(1 0 0)` (Pure White) | `oklch(0.145 0 0)` (Near-black) | Main view canvas background |
| `--foreground` | `oklch(0.145 0 0)` (Near-black) | `oklch(0.985 0 0)` (Near-white) | Default high-contrast body text |
| `--primary` | `oklch(0.585 0.233 253.946)` (Vibrant Blue) | `oklch(0.922 0 0)` (Crisp White/Gray) | Primary buttons, active tabs, brand accents |
| `--primary-foreground` | `oklch(0.985 0 0)` (White) | `oklch(0.205 0 0)` (Dark Charcoal) | Text on primary brand backgrounds |
| `--secondary` | `oklch(0.97 0 0)` (Soft Gray) | `oklch(0.269 0 0)` (Charcoal) | Secondary actions, quiet buttons |
| `--muted` | `oklch(0.97 0 0)` | `oklch(0.269 0 0)` | Background for subtle cards & tables |
| `--muted-foreground` | `oklch(0.556 0 0)` (Mid Gray) | `oklch(0.708 0 0)` (Light Gray) | Helper labels, captions, metadata |
| `--card` | `oklch(1 0 0)` (White) | `oklch(0.205 0 0)` (Dark Surface) | Elevated card containers |
| `--border` | `oklch(0.922 0 0)` (Subtle Border) | `oklch(1 0 0 / 10%)` (Translucent) | Structural dividers & component strokes |
| `--destructive` | `oklch(0.577 0.245 27.325)` (Crimson) | `oklch(0.704 0.191 22.216)` (Coral Red) | Critical alerts, pass/fail fail badges, deletes |

### Sidebar Color Tokens

| Token | Light Mode Value | Dark Mode Value | Usage |
|-------|-----------------|-----------------|-------|
| `--sidebar` | `oklch(0.985 0 0)` | `oklch(0.205 0 0)` | Persistent navigation background |
| `--sidebar-foreground` | `oklch(0.145 0 0)` | `oklch(0.985 0 0)` | Navigation link typography |
| `--sidebar-primary` | `oklch(0.205 0 0)` | `oklch(0.488 0.243 264.376)` (Indigo) | Active navigation link container |
| `--sidebar-accent` | `oklch(0.97 0 0)` | `oklch(0.269 0 0)` | Hover state on sidebar buttons |
| `--sidebar-border` | `oklch(0.922 0 0)` | `oklch(1 0 0 / 8%)` | Vertical sidebar divider line |

### Semantic Academic Status Colors

| Academic Status | Tailwind Class | Semantic Usage |
|-----------------|----------------|----------------|
| **Present / Pass / Eligible** | `bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20` | Attendance present, MST pass (>=8/24), 70%+ attendance badge |
| **Absent / Fail / Ineligible**| `bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20` | Attendance absent, MST fail (<8/24), critical shortage (<70%) |
| **Late / Pending / Warning** | `bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20` | Attendance late, pending HOD approval, borderline warning |
| **Hardware Live Sync** | `bg-sky-500/10 text-sky-600 dark:text-sky-400 border-sky-500/20` | Active ESP32 session Room ID badge, RFID sync indicator |

---

## 2. Typography

Typography is loaded via Google Fonts in `src/index.css` to deliver high readability and academic authority.

| Font Family | CSS Variable | Weights Loaded | Primary Usage |
|-------------|--------------|----------------|---------------|
| **Inter** | `--font-sans` | 300, 400, 500, 600, 700 | Primary body text, tables, form inputs, buttons |
| **Space Grotesk** | `--font-display` | 400, 500, 600, 700, 900 | Page headers (h1–h3), card titles, section hero text |
| **JetBrains Mono** | `--font-mono` | 400, 500, 700 | Join codes, Room IDs, RFID UIDs, timestamps |
| **Playfair Display** | `--font-serif` | 400, 700 (+ Italic) | Institution branding headers, formal certificates |

### Type Scale (Base: 87.5% = ~14px)

```
text-xs    (~10.5px)  ──> Metadata tags, table helper headers, badges
text-sm    (~12.25px) ──> Subtext, form descriptions, table body cells
text-base  (~14.0px)  ──> Standard body text, primary inputs, navigation items
text-lg    (~15.75px) ──> Card headings, modal subsection titles
text-xl    (~17.5px)  ──> Section headers, modal titles
text-2xl   (~21.0px)  ──> Primary page headings (h1)
text-3xl   (~26.25px) ──> Stat card values, 5-digit Room ID badge
text-4xl   (~31.5px)  ──> Brand hero displays
```

---

## 3. Specialized Component Specifications

### 1. MST 2-Card Comparative Layout (`Exams.tsx`)
- **Structure:** Dual side-by-side card grid on desktop (`grid-cols-1 lg:grid-cols-2 gap-6`).
- **Card A (MST 1):** Distinct visual container with subject-wise inputs constrained to 0–24.
- **Card B (MST 2):** Matching comparative container with subject-wise inputs.
- **Combined Average Row:** Full-width summary card pinned at the bottom.
  - Formula: `(MST 1 + MST 2) / 2`
  - Pass Indicator: If average is `>= 8.0`, displays an emerald checkmark badge ("MST Cleared").
  - Warning Indicator: If average is `< 8.0`, displays a rose warning badge ("Remedial Required").

### 2. Unified Action Flow with Pre-Check (`QuestionPapers.tsx`)
- **Single Action Button:** Replaces separate preview and download links with a unified `Button`.
- **Pre-Flight Loading State:** On click, button displays `<Loader2 className="h-4 w-4 animate-spin" />` while non-blocking `fetch HEAD` verifies the file's reachability.
- **Lightbox Preview:** If file is an image (`.png`, `.jpg`, `.webp`), opens in an instant floating dark-mode lightbox modal with pan/zoom.
- **Direct Download:** If file is a PDF, triggers verified secure browser download and decrements user credit balance.

### 3. ESP32 Session Room ID Badge (`Classrooms.tsx`)
- **Visual Display:** High-contrast bordered card with pulsating status light.
- **Code Typography:** JetBrains Mono, `text-3xl font-black tracking-widest`.
- **Interaction:** One-click copy button with toast feedback ("Room ID copied — enter on ESP32 keypad").
- **State Pulse:** Green glowing dot (`animate-ping`) when an attendance session is active.

### 4. Collapsible Notifications Panel (`LibraryPage.tsx`)
- **Accordion Shell:** Smooth vertical transition (`motion.div` animate height) to save vertical screen space.
- **Unread Counter Badge:** JetBrains Mono numeric pill in primary brand color.
- **Actionable Item Cards:** Individual notice items with timestamp, category icon, and dismiss button.

---

## 4. Responsive Rules & Touch Targets

- **Mobile First Minimums:** All interactive controls (`button`, `input`, `select`, `a.btn`) must maintain a minimum height of **44px** on screens `< 768px` to satisfy mobile accessibility standards.
- **Layout Margins:**
  - Mobile (`< 640px`): `p-4`, `gap-4`
  - Tablet (`640px – 1024px`): `p-6`, `gap-6`
  - Desktop (`> 1024px`): `p-8`, `gap-8`
- **Animation Timings:**
  - Micro-interactions (hover, tap, icon wiggle): `150ms ease-out`
  - Modal entrances & page transitions: `250ms cubic-bezier(0.16, 1, 0.3, 1)`
  - Sheet/Drawer slides: `300ms ease-in-out`

---

*Update this document whenever modifying color tokens, typography scales, or adding new reusable component patterns.*
