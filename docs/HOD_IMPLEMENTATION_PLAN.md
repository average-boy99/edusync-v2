# Implementation Plan: HOD Control Panel, Stream Isolation & Role Delegation
# IKGPTU Attendance System Pro (EduSync)

> **Document Type:** Technical Implementation Plan  
> **Status:** Ready for Execution (Awaiting User "Proceed")  
> **Target Systems:** `AdminPanel.tsx`, `batchService.ts`, `inviteLinks.ts`, `Login.tsx`, `types/index.ts`  
> **Based on Clarified Requirements:** 
> - 100% Strict stream isolation for HODs (B.Tech CSE, B.Tech ME, BBA, etc.).
> - Stream pre-assignment via HOD invite link + Root Admin reassignment capability.
> - Dedicated "Assign Role" tab (Library In-Charge, RFID Lead, Lab In-Charges with Lab Name & Number).
> - Strict 1-to-1 rule: No single teacher can access or be assigned to two labs.
> - Stream-filtered unassigned student pool for batch creation in the Classes tab.

---

## 1. Architecture & Execution Overview

```mermaid
graph TD
    A[Super Admin / Root HOD] -->|1. Generate Invite with Target Stream| B[HOD Invite Link]
    B -->|2. Register via Token| C[Stream HOD Account]
    
    subgraph "Stream Isolation Boundary (e.g., B.Tech CSE)"
        C --> D[Classes Tab]
        C --> E[Assign Role Tab]
        C --> F[Faculty Management]
        
        D -->|Filters course === 'B.Tech CSE'| G[Unassigned Students Pool]
        G -->|Enroll| H[Batch Formation & Badges]
        
        E --> I[Library In-Charge]
        E --> J[RFID Tokenization Lead]
        E --> K[Lab Allocations Table]
        
        K -->|Enforces 1-to-1 Teacher Rule| L[Lab Name + Room No. + Unique Teacher]
    end
    
    subgraph "Student Signup"
        M[New Student] -->|Selects Program: B.Tech CSE| N[Student Firestore Doc]
        N -->|course: 'B.Tech CSE'| G
    end
```

---

## 2. File-by-File Implementation Breakdown

### 2.1 File 1: [`src/types/index.ts`](file:///c:/Users/sabri786/Downloads/Edusync-main%20%281%29/IKGPTU_Attendance_System-main/src/types/index.ts)
#### Changes:
1. **Extend `UserProfile`:**
   ```typescript
   export interface UserProfile {
     // ... existing fields
     stream?: string;          // Academic stream (e.g. 'B.Tech CSE', 'B.Tech Mechanical', 'BBA')
     department?: string;      // Department title for display
     isRootAdmin?: boolean;    // First HOD / Master Admin with cross-stream authority
     assignedProgramId?: string;
   }
   ```
2. **Extend `InviteLink`:**
   ```typescript
   export interface InviteLink {
     // ... existing fields
     targetStream?: string;    // Stream assigned to this HOD invite (e.g. 'B.Tech CSE')
     targetProgramId?: string;
   }
   ```
3. **Add `LabAllocation` Interface:**
   ```typescript
   export interface LabAllocation {
     id: string;
     labName: string;          // e.g. "Data Structures & Algorithms Lab"
     labNumber: string;        // e.g. "Lab 3" or "CS-302"
     teacherId: string;        // Assigned faculty UID (Must be unique across all labs)
     teacherName: string;      // Denormalized teacher name for fast lookup
     stream?: string;          // Academic stream of the lab (e.g. 'B.Tech CSE')
     createdAt: string;
     updatedAt: string;
     updatedBy: string;        // HOD UID
   }
   ```
4. **Update `SystemConfig`:**
   ```typescript
   export interface SystemConfig {
     tokenizationTeacherId: string;
     libraryTeacherId?: string;
     labAllocations?: LabAllocation[];
   }
   ```

---

### 2.2 File 2: [`src/lib/roleService.ts`](file:///c:/Users/sabri786/Downloads/Edusync-main%20%281%29/IKGPTU_Attendance_System-main/src/lib/roleService.ts) *(New File)*
#### Responsibilities:
- Encapsulate all reads, writes, and real-time listeners for institutional and departmental roles.
- Implement strict validation: **"No single teacher can access or be assigned to two labs."**

#### Key Methods:
- `subscribeToRoleConfig(onUpdate, onError)`: Real-time Firestore snapshot on `system/config`.
- `saveLibraryLead(teacherId: string)`: Updates `libraryTeacherId` in `system/config`.
- `saveRfidLead(teacherId: string)`: Updates `tokenizationTeacherId` in `system/config`.
- `validateTeacherLabAssignment(teacherId, currentLabId, allocations)`:
  - Iterates through existing `labAllocations`.
  - If any allocation already has `allocation.teacherId === teacherId` (and `allocation.id !== currentLabId`), returns `{ valid: false, conflictLab: allocation }`.
- `saveLabAllocation(allocation: LabAllocation)`: Runs validation, then adds or updates the entry in `system/config.labAllocations`.
- `deleteLabAllocation(labId: string)`: Removes the allocation by ID from `system/config.labAllocations`.

---

### 2.3 File 3: [`src/lib/inviteLinks.ts`](file:///c:/Users/sabri786/Downloads/Edusync-main%20%281%29/IKGPTU_Attendance_System-main/src/lib/inviteLinks.ts)
#### Changes:
1. **Update `generateHodInviteLink`:**
   ```typescript
   export async function generateHodInviteLink(
     adminUid: string,
     targetStream?: string,
     targetProgramId?: string
   ): Promise<{ url: string; link: InviteLink }> {
     const token = uuid();
     const now = new Date();
     const expires = new Date(now.getTime() + HOD_TTL_MS);
     const id = `hod_invite_${token}`;
     const link: InviteLink = {
       id,
       token,
       createdBy: adminUid,
       createdAt: now.toISOString(),
       expiresAt: expires.toISOString(),
       status: 'active',
       ...(targetStream ? { targetStream } : {}),
       ...(targetProgramId ? { targetProgramId } : {}),
     };
     await setDoc(doc(db, HOD_COL, id), link);
     const url = `${window.location.origin}/login?hod_invite=${token}`;
     return { url, link };
   }
   ```

---

### 2.4 File 4: [`src/pages/Login.tsx`](file:///c:/Users/sabri786/Downloads/Edusync-main%20%281%29/IKGPTU_Attendance_System-main/src/pages/Login.tsx)
#### Changes:
1. **Capture `targetStream` from HOD Invite:**
   - When validating an HOD invite token via `validateHodInviteToken(token)`, also retrieve `targetStream` from the invite document.
   - Pre-fill and lock the Department / Stream input for the signing-up HOD.
2. **Save Stream to Profile on Signup:**
   - In Firestore user document write (`setDoc(doc(db, 'users', fbUser.uid), ...)`):
     ```typescript
     ...(finalRole === 'admin' ? {
       department: assignedStream || department.trim(),
       stream: assignedStream || department.trim(),
     } : {})
     ```

---

### 2.5 File 5: [`src/pages/AdminPanel.tsx`](file:///c:/Users/sabri786/Downloads/Edusync-main%20%281%29/IKGPTU_Attendance_System-main/src/pages/AdminPanel.tsx)
#### Changes:
1. **Tab Structure Reorganization:**
   - Add new tab `'assignRoles'` ("Assign Role") with an intuitive badge.
   - Remove redundant legacy `'library'` tab from the top navigation.
   - Remove standalone RFID duty selector from `'teachers'` tab.
2. **"Assign Role" Tab Implementation:**
   - **Section A: Library In-Charge Card**
     - Faculty dropdown, current assigned officer avatar/name, Save button with toast.
   - **Section B: RFID Tokenization Lead Card**
     - Faculty dropdown, current assigned officer avatar/name, Save button with toast.
   - **Section C: Laboratory Allocations & In-Charges**
     - Header: "Department Laboratory Allocations" + "[+ Add Lab]" button.
     - Table / Card Grid:
       - Columns: **Lab Name**, **Lab Room / Number**, **Assigned Teacher**, **Stream**, **Actions (Edit / Delete)**.
     - Add / Edit Lab Modal:
       - Input 1: Lab Name (e.g. *Operating Systems Lab*)
       - Input 2: Lab / Room Number (e.g. *Lab 3 (Room 302)*)
       - Select: Faculty Member (Dropdown dynamically marks teachers who are already assigned to another lab as disabled: `"(Already assigned to Lab 1)"`).
       - Validation: If teacher is already assigned to another lab, display error: *"Teacher is already assigned to [Lab Name] ([Lab Number]). Each teacher can only be assigned to one lab."*
3. **Classes Tab Stream Filtering ("Make the Batch / Badge"):**
   - Identify HOD's active stream: `const hodStream = profile?.stream || profile?.department;`
   - **Unassigned Students Query:**
     - Filter `allStudents`:
       ```typescript
       const unassignedStreamStudents = allStudents.filter(s => 
         !s.batchId && (!hodStream || s.course === hodStream)
       );
       ```
     - Displays badge count: `📌 {unassignedStreamStudents.length} Unassigned {hodStream} Students waiting for Batch assignment`.
   - **Batch Creation Modal:**
     - Pre-select and lock Academic Program to `hodStream`.
     - Name generation helper (e.g., `"${hodStream} 2024-2028 - Section A"`).
   - **Batch Student Enrollment:**
     - When clicking "Manage Students" on a batch, only students matching `hodStream` are offered for enrollment.
4. **HOD Accounts & Invites Stream Support:**
   - In "Generate HOD Invite" card:
     - Add a dropdown: "Select Stream for this HOD" (options populated from `programs.map(p => p.name)`).
     - Passes selected stream to `generateHodInviteLink(profile.uid, selectedStream)`.
   - In "Current HOD Accounts" list:
     - Display the HOD's assigned stream tag (e.g., `B.Tech CSE`).
     - If current user is `isRootAdmin`, show a "Reassign Stream" button to update an HOD's stream at any time.

---

## 3. Strict 1-to-1 Teacher-to-Lab Rule Implementation

```typescript
// Validation function executed before saving any lab allocation
function validateTeacherAvailability(
  teacherId: string, 
  currentLabId: string | null, 
  labs: LabAllocation[]
): { available: boolean; conflictLab?: LabAllocation } {
  if (!teacherId || teacherId === 'none') return { available: true };
  
  const existing = labs.find(
    lab => lab.teacherId === teacherId && lab.id !== currentLabId
  );
  
  if (existing) {
    return {
      available: false,
      conflictLab: existing,
    };
  }
  return { available: true };
}
```

UI Feedback:
1. In the teacher select dropdown:
   ```tsx
   <SelectItem 
     key={t.uid} 
     value={t.uid} 
     disabled={isAlreadyAssigned(t.uid, editingLabId)}
   >
     {t.name} {isAlreadyAssigned(t.uid, editingLabId) ? '(Already assigned to another Lab)' : ''}
   </SelectItem>
   ```
2. If attempted via form submission:
   `toast.error("No single teacher can access two labs. Er. Sharma is already assigned to Lab 2 (Room 204).")`

---

## 4. Verification & Testing Matrix

| Test Case | Expected Behavior |
|---|---|
| **1. HOD Invite with Stream** | Generating invite with "B.Tech CSE" sets `targetStream: 'B.Tech CSE'`. HOD registration locks profile to this stream. |
| **2. Stream Isolation in Classes** | Student registers for "B.Tech CSE". Only B.Tech CSE HOD sees student in unassigned pool. B.Tech Mechanical HOD sees 0 unassigned students. |
| **3. Batch Formation** | B.Tech CSE HOD creates batch "B.Tech CSE 2024-2028 (A)" and enrolls unassigned students. Student gets `batchId` and `batchName`. |
| **4. Library & RFID in Assign Role** | Selecting Library officer and RFID lead saves to `system/config` with real-time feedback. |
| **5. Lab Creation** | Creating "Network Security Lab" Room "CS-304" assigned to Prof. Sharma succeeds. |
| **6. Duplicate Teacher Lab Block** | Attempting to assign Prof. Sharma to a second lab ("AI Lab Room CS-101") is blocked in dropdown and form submit. |
| **7. Reassign HOD Stream** | Root Admin reassigns HOD 2 from "B.Tech ME" to "BBA". HOD 2's dashboard immediately updates to BBA scope. |
| **8. TypeScript Compilation** | `npm run build` passes with zero errors. |

---

## 5. Execution State

- This plan is documented in [`docs/HOD_IMPLEMENTATION_PLAN.md`](file:///c:/Users/sabri786/Downloads/Edusync-main%20%281%29/IKGPTU_Attendance_System-main/docs/HOD_IMPLEMENTATION_PLAN.md).
- Referenced in master index [`info.md`](file:///c:/Users/sabri786/Downloads/Edusync-main%20%281%29/IKGPTU_Attendance_System-main/info.md).
- Ready for implementation upon confirmation.
