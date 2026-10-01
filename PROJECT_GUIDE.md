# IKGPTU Attendance System Pro: Project Guide & Documentation

This document provides a comprehensive overview of **IKGPTU Attendance System Pro**, its features, technical setup, and instructions on how to replicate or export the project.

---

## 🚀 Project Overview
**IKGPTU Attendance System Pro** is a full-stack educational management system designed to bridge the gap between teachers and students. It features real-time synchronization, role-based access control, and a polished user interface.

- **Live App URL:** https://ais-dev-nd5emdrb5bpnjkrbhyomsu-181634702155.asia-southeast1.run.app
- **Tech Stack:** React 19, Vite, Tailwind CSS 4, shadcn/ui, Firebase (Auth & Firestore).

---

## ✨ Key Features

### 1. Classroom Management (Join Codes)
- **Teachers** can create classrooms with unique **Join Codes**.
- **Students** join classrooms by entering the 6-digit code.
- Automatic enrollment linking students to specific subjects.

### 2. Attendance System
- **Teachers** can mark attendance (Present, Absent, Late) for students enrolled in their specific courses.
- **Students** can view their attendance history subject-wise.
- Real-time updates and status badges.

### 3. Exams & Performance
- **Grading System**:
    - **MST (24 Marks)**: Two MST exams are conducted; the final MST score is the average of both.
    - **Assignments (10 Marks)**: Multiple assignments are averaged to a final score out of 10.
    - **Attendance (6 Marks)**: Contributes to the internal total.
    - **Final Exam (60 Marks)**: The major external assessment.
    - **Internal Total (40 Marks)**: Sum of MST Average (24) + Assignment Average (10) + Attendance (6).
- **Academic Conditions**:
    - **MST Eligibility**: Students must maintain >70% attendance to be eligible for MST exams.
    - **MST Pass Criteria**: A minimum average of 8/24 is required in MSTs to pass that section.
- **Final Grade Calculator**: A specialized tool that enforces these rules, checking for eligibility and pass criteria while estimating the final 100-mark score.

### 4. Question Paper Repository
- A central hub for MST and Final question papers.
- Search and filter by subject or exam type.
- Downloadable resources (placeholder).

---

## 🛠️ Technical Setup

### 1. Firebase Configuration
The app uses Firebase for Authentication (Google Login) and Firestore (NoSQL Database).
- **Auth:** Google Sign-In enabled.
- **Firestore:** Named database instance supported.

### 2. Firestore Structure (Blueprint)
The database structure is defined in `firebase-blueprint.json`. Key collections:
- `users`: Profiles and roles.
- `courses`: Classroom details and join codes.
- `attendance`: Daily records.
- `exams`: Exam definitions.
- `scores`: Student marks.
- `questionPapers`: Repository items.
- `assignments`: Course assignments.

### 3. Security Rules
Robust rules in `firestore.rules` ensure:
- Only teachers can mark attendance and scores.
- Students can only see their own private data.
- Admins have full system-wide access.
- Data validation (types, sizes, formats) is enforced at the database level.

---

## 📖 How to Use

### For Teachers
1. **Login** via Google.
2. Go to **Classrooms** and click "Create New Class".
3. Share the generated **Join Code** with your students.
4. Use the **Attendance** tab to mark daily presence.
5. Use **Exams & Scores** to input marks for MSTs or Finals.

### For Students
1. **Login** via Google.
2. Go to **Classrooms**, click "Join with Code", and enter your teacher's code.
3. Check your **Dashboard** for an overview of your progress.
4. View your **Attendance** history to stay on track.
5. Use the **Calculator** in the Exams tab to predict your final grade.

---

## 📦 How to Remake or Export this App

To move this project to another AI Studio instance or keep a local backup:

1. **Official Export (Recommended):**
   - Click the **Settings (Gear Icon)** in the top-right of the AI Studio UI.
   - Select **"Download ZIP"** to get the full source code.
   - Alternatively, select **"Export to GitHub"** to push the code to a repository.

2. **Manual Remake:**
   - Create a new app in AI Studio.
   - Copy the `package.json` and run `npm install`.
   - Copy the `src/` directory contents.
   - Run the `set_up_firebase` tool in the new app and use the `firebase-blueprint.json` and `firestore.rules` provided in this project.

---

## 📂 File Structure Overview
- `src/App.tsx`: Main routing and Auth state.
- `src/pages/`: Individual feature pages (Attendance, Classrooms, etc.).
- `src/components/Layout.tsx`: Sidebar and navigation.
- `src/lib/firebase.ts`: Firebase initialization.
- `src/types/index.ts`: TypeScript interfaces for data models.
- `components/ui/`: Reusable UI components (shadcn).
