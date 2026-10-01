# HOD Control Panel & Department Management Specification
# IKGPTU Attendance System Pro (EduSync)

> **Document Status:** Finalized Specification (Approved & Confirmed)  
> **Last Updated:** 2026-09-25  
> **Target System:** HOD Control Panel, Stream-Scoping, Role Delegation & Batch Workflows

---

## 1. Executive Summary & Core Requirements

The **HOD Control Panel** serves as the administrative command center for department heads within an institution (e.g., I.K. Gujral Punjab Technical University campuses). 

### Confirmed Requirements:
1. **Strict 100% Stream Isolation:** Each HOD invited to the platform is bounded to their own academic stream (e.g., *HOD 1: B.Tech CSE*, *HOD 2: B.Tech Mechanical*, *HOD 3: BBA*). There is no cross-stream pollution.
2. **Stream Onboarding & Flexibility:** 
   - When generating an HOD invite link, the inviter selects the **Target Stream**.
   - The Root / Super Admin can also reassign or update an HOD's stream at any time from the HOD directory.
3. **Dedicated "Assign Role" Tab:**
   - Consolidates all role delegations into one single tab (`assignRoles`), deprecating the old scattered selectors.
   - **Library In-Charge:** Select a faculty member to manage the Library.
   - **RFID Tokenization Lead:** Select a faculty member to manage RFID cards/tokens.
   - **Laboratory In-Charge & Room Allocation:** Each HOD assigns teachers to labs for their department with **Lab Name** and **Lab Number/Room**.
   - **Strict Constraint:** **No single teacher can be assigned to two labs.** (1-to-1 unique assignment rule).
4. **Stream-Scoped Classes & Batch Formation ("Badge / Batch"):**
   - When students sign up, they pick their academic course (e.g., B.Tech CSE).
   - Only the HOD responsible for that course will see those students in the **Classes** tab under "Unassigned Students".
   - The HOD creates the batch for their stream (e.g. *B.Tech CSE 2024-2028 - Section A*) and assigns students into the batch.

---

## 2. Multi-Department Stream Isolation Architecture

```
                                  ┌────────────────────────┐
                                  │   Root Administrator   │
                                  │ (Can manage HOD streams│
                                  │   and institution keys)│
                                  └───────────┬────────────┘
                                              │ Invites HOD with specific stream
                        ┌─────────────────────┼─────────────────────┐
                        ▼                     ▼                     ▼
             ┌─────────────────────┐┌─────────────────────┐┌─────────────────────┐
             │    HOD: B.Tech CSE  ││    HOD: B.Tech ME   ││      HOD: BBA       │
             │ (100% CSE Isolation)││  (100% ME Isolation)││ (100% BBA Isolation)│
             └──────────┬──────────┘└──────────┬──────────┘└──────────┬──────────┘
                        │                      │                      │
        ┌───────────────┼──────────────┐       │                      │
        ▼               ▼              ▼       ▼                      ▼
  ┌───────────┐   ┌───────────┐  ┌───────────┐
  │  Batch A  │   │  Batch B  │  │ Lab Roster│ (Scoped to ME)      (Scoped to BBA)
  │ (CSE 2028)│   │ (CSE 2027)│  │ & Roles   │
  └───────────┘   └───────────┘  └───────────┘
```

### 2.1 HOD Onboarding & Stream Binding
- When creating an HOD invite link (`generateHodInviteLink`), a dropdown lets the admin choose the **Target Academic Stream** (e.g. `B.Tech CSE`, `B.Tech ME`, `BBA`) from existing `academicPrograms`.
- The token stores `{ targetStream: string, targetProgramId?: string }`.
- When the HOD signs up using this invite token:
  - `user.role` = `'admin'`
  - `user.department` / `user.stream` = `link.targetStream`
- **Reassignment:** In the HOD Accounts list, the Root Admin has a "Change Stream" button to reassign an HOD's stream if department responsibilities change.

### 2.2 Strict Data Scoping Rules
| Entity | Stream HOD View |
|---|---|
| **Students** | Only students where `student.course === hod.stream`. Students from other streams are hidden. |
| **Batches** | Only batches where `batch.programName === hod.stream` or `batch.programId === hod.programId`. |
| **Classes Tab** | "Unassigned Students" pool only includes students from this HOD's stream. |
| **Subjects & Assignments**| Only subjects belonging to this HOD's stream curriculum. |
| **Lab Allotments** | Labs managed by this department stream. |

---

## 3. Dedicated "Assign Role" Tab Specification

The new tab **"Assign Role"** (`activeTab === 'assignRoles'`) organizes role management into three distinct sections:

```
┌────────────────────────────────────────────────────────────────────────┐
│  HOD CONTROL PANEL ── [Programs] [Classes] [Assign Role] [Faculty] ... │
├────────────────────────────────────────────────────────────────────────┤
│                                                                        │
│  🏛 Institutional & Departmental Role Assignments                      │
│                                                                        │
│  ┌──────────────────────────────┐    ┌──────────────────────────────┐  │
│  │ 📚 Library In-Charge         │    │ 🏷 RFID Tokenization Lead    │  │
│  │ Assigned Faculty:            │    │ Assigned Faculty:            │  │
│  │ [ Select Faculty Dropdown ▼] │    │ [ Select Faculty Dropdown ▼] │  │
│  │ [ Save Library In-Charge   ] │    │ [ Save RFID Lead           ] │  │
│  └──────────────────────────────┘    └──────────────────────────────┘  │
│                                                                        │
│  ┌──────────────────────────────────────────────────────────────────┐  │
│  │ 🔬 Department Laboratory Allocations                             │  │
│  │ Assign teachers to specific labs with physical room numbers.     │  │
│  │ Constraint: No single teacher can be assigned to two labs.       │  │
│  │                                          [ + Add New Lab Allot ] │  │
│  │ ──────────────────────────────────────────────────────────────── │  │
│  │ Lab Name         │ Lab / Room No. │ Assigned Teacher │ Actions   │  │
│  │ Operating Systems│ Lab 3 (CS-302) │ Prof. Sharma     │ Edit | Del│  │
│  │ AI & Robotics    │ Lab 1 (CS-101) │ Dr. Vikram       │ Edit | Del│  │
│  │ Network Security │ Lab 2 (CS-204) │ Er. Gurpreet     │ Edit | Del│  │
│  └──────────────────────────────────────────────────────────────────┘  │
└────────────────────────────────────────────────────────────────────────┘
```

### 3.1 Role 1: Library In-Charge
- **Function:** Assigns a teacher who will manage the Library portal (issue books, returns, inventory).
- **Storage:** `systemConfig.libraryTeacherId`.
- **Validation:** Teacher must be an active, approved faculty member.

### 3.2 Role 2: RFID Tokenization In-Charge
- **Function:** Assigns a teacher who will issue RFID cards to students and link them via the tokenization terminal.
- **Storage:** `systemConfig.tokenizationTeacherId`.
- **Validation:** Teacher must be an active, approved faculty member.

### 3.3 Role 3: Laboratory Allocations & In-Charges
- **Fields:**
  - `id`: Auto-generated UUID.
  - `labName`: Name of the lab (e.g., "Computer Networks Lab", "Fluid Mechanics Lab").
  - `labNumber`: Room / Lab number (e.g., "Lab 3", "Room 304", "Workshop-B").
  - `teacherId`: UID of assigned faculty member.
  - `teacherName`: Denormalized teacher name for fast lookup.
  - `stream`: Stream of the HOD (e.g., "B.Tech CSE").
  - `updatedAt`: ISO timestamp.
  - `updatedBy`: HOD UID.
- **Strict Rule Enforcement:**
  - **No single teacher can access/be assigned to two labs.**
  - Dropdown disables or hides faculty who are already assigned to an existing lab.
  - Form validation blocks submission with toast alert if duplicate teacher is attempted: *"Teacher is already assigned to [Existing Lab Name] ([Existing Lab Number])."*

---

## 4. Classes Tab & Batch Creation Workflow

### 4.1 Student Signup Routing
1. Student registers on `/login` and selects their Academic Program: `course = "B.Tech CSE"`.
2. Student document in Firestore:
   ```json
   {
     "uid": "xyz789",
     "name": "Aman Singh",
     "role": "student",
     "course": "B.Tech CSE",
     "batchId": null,
     "batchName": null
   }
   ```
3. When the B.Tech CSE HOD opens the **Classes** tab:
   - Queries `users` where `role == 'student'` and `course == hod.stream`.
   - Students with `batchId == null` appear in **"Unassigned Students (Pending Batch Assignment)"**.
   - HODs of other streams (Mechanical, BBA) do **not** see Aman Singh.

### 4.2 Batch Creation & Enrollment ("Make the Badge / Batch")
1. HOD clicks **"Create Batch"**:
   - Program: Auto-locked to HOD's stream (e.g. B.Tech CSE).
   - Batch Name: "B.Tech CSE 2024-2028 (Section A)"
   - Semester: 1
   - Academic Year: 2024-2025
   - Capacity: 60
2. Under the newly created batch, HOD clicks **"Manage Students"**:
   - List shows only the unassigned B.Tech CSE students.
   - HOD selects students and clicks **"Enroll into Batch"**.
   - `addStudentsToBatch` executes write batch:
     - Updates `batches/{batchId}.studentIds`
     - Updates each student's `user.batchId` & `user.batchName`.
3. In Course Assignments:
   - HOD assigns faculty to syllabus subjects for this batch.
   - Teacher receives notification and course is auto-provisioned.

---

## 5. Firestore Schema & Types Updates

### 5.1 Updated `UserProfile` (`src/types/index.ts`)
```typescript
export interface UserProfile {
  // ... existing fields
  stream?: string;          // Academic stream (e.g. 'B.Tech CSE')
  department?: string;      // Department name for HODs
  isRootAdmin?: boolean;    // First HOD / Master Admin
  assignedProgramId?: string;
}
```

### 5.2 Updated `InviteLink` (`src/types/index.ts`)
```typescript
export interface InviteLink {
  // ... existing fields
  targetStream?: string;    // Stream assigned to this HOD invite (e.g., 'B.Tech CSE')
  targetProgramId?: string; // AcademicProgram.id
}
```

### 5.3 New `LabAllocation` (`src/types/index.ts`)
```typescript
export interface LabAllocation {
  id: string;
  labName: string;          // e.g. "Computer Networks Lab"
  labNumber: string;        // e.g. "Lab 3 (Room 302)"
  teacherId: string;        // Assigned faculty UID
  teacherName: string;      // Denormalized faculty name
  stream: string;           // Academic stream (e.g. "B.Tech CSE")
  createdAt: string;
  updatedAt: string;
  updatedBy: string;        // HOD UID
}
```

### 5.4 Unified Roles Configuration (`systemConfig/roles`)
```typescript
export interface SystemConfig {
  tokenizationTeacherId: string;
  libraryTeacherId?: string;
  labAllocations?: LabAllocation[];
}
```

---

## 6. Execution Plan

| Step | Action | Files Affected |
|---|---|---|
| **1. Types & Schema** | Add `LabAllocation`, stream fields to `UserProfile` & `InviteLink`, update `SystemConfig`. | `src/types/index.ts` |
| **2. Role & Lab Service** | Create `src/lib/roleService.ts` to manage Library, RFID, and Lab allocations with 1-to-1 teacher uniqueness checks. | `src/lib/roleService.ts` |
| **3. HOD Invite Stream Binding** | Update `generateHodInviteLink` to accept `targetStream`, store it in Firestore, and apply it upon signup in `Login.tsx`. | `src/lib/inviteLinks.ts`, `src/pages/Login.tsx` |
| **4. "Assign Role" Tab UI** | Implement unified "Assign Role" tab in `AdminPanel.tsx` with Library card, RFID card, and Lab Allocation table with Add/Edit/Delete modals. | `src/pages/AdminPanel.tsx` |
| **5. Stream Scoping in Classes Tab** | Filter students and batch creation by `hod.stream`, ensuring each HOD only sees unassigned students of their stream. | `src/pages/AdminPanel.tsx` |
| **6. Verification** | Validate compilation with `npm run build` and verify end-to-end functionality. | Terminal / Vite |
