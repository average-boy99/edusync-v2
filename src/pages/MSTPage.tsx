import React, { useState, useEffect, useRef } from "react";
import { useSearchParams, useNavigate } from "react-router-dom";
import { UserProfile, Course, InternalGrade } from "../types";
import { db } from "../lib/firebase";
import { collection, query, where, getDocs, doc, setDoc, onSnapshot } from "firebase/firestore";
import { cn } from "@/lib/utils";
import { ChevronLeft, Save, Check, Loader2, BookOpen, Users, AlertCircle, Search, GraduationCap, CheckCircle2 } from "lucide-react";
import { useInstitutionConfig } from "../lib/institutionConfig";

interface MSTPageProps { profile: UserProfile | null; }

interface StudentRow {
  uid: string; name: string; rollNo: string; marks: string;
  saved: boolean; saving: boolean; error: string;
  gradeId: string; existingGrade: InternalGrade | null;
}

const MAX_MST_FALLBACK = 24; // used only before config loads

export default function MSTPage({ profile }: MSTPageProps) {
  const config = useInstitutionConfig();
  const MAX_MST = config.maxMarksPerExam;
  const MAX_TOTAL = config.maxTotalInternal;
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const courseId = searchParams.get("course") || "";
  const mstNum   = searchParams.get("mst") === "2" ? 2 : 1;
  const field    = mstNum === 1 ? "msg1" : "msg2";

  const [course,  setCourse]  = useState<Course | null>(null);
  const [rows,    setRows]    = useState<StudentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search,  setSearch]  = useState("");
  const [saveAll, setSaveAll] = useState<"idle" | "saving" | "done">("idle");

  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);

  useEffect(() => {
    if (!courseId) return;
    const unsub = onSnapshot(doc(db, "courses", courseId), snap => {
      if (snap.exists()) setCourse({ id: snap.id, ...snap.data() } as Course);
    });
    return unsub;
  }, [courseId]);

  useEffect(() => {
    if (!courseId) return;
    setLoading(true);
    const load = async () => {
      const studSnap = await getDocs(query(collection(db, "users"), where("role", "==", "student")));
      const allStudents = studSnap.docs
        .map(d => ({ ...(d.data() as UserProfile), uid: d.id }))
        .filter(s => Array.isArray(s.courses) && s.courses.includes(courseId));

      const gradeSnap = await getDocs(query(collection(db, "internalGrades"), where("courseId", "==", courseId)));
      const grades: Record<string, InternalGrade> = {};
      gradeSnap.docs.forEach(d => {
        const g = { id: d.id, ...d.data() } as InternalGrade;
        grades[g.studentId] = g;
      });

      const built: StudentRow[] = allStudents.map((s, i) => {
        const g = grades[s.uid] || null;
        return {
          uid: s.uid,
          name: (s as any).name || (s as any).displayName || "Unknown",
          rollNo: (s as any).rollNo || (s as any).enrollmentNo || String(i + 1),
          marks: g ? String((g as any)[field] ?? "") : "",
          saved: false, saving: false, error: "",
          gradeId: g?.id || "temp_" + s.uid,
          existingGrade: g,
        };
      });
      built.sort((a, b) => a.rollNo.localeCompare(b.rollNo, undefined, { numeric: true }));
      setRows(built);
      setLoading(false);
    };
    load();
  }, [courseId, field]);

  const saveRow = async (idx: number) => {
    const row = rows[idx];
    const val = Number(row.marks);
    if (row.marks === "") return;
    if (isNaN(val) || val < 0 || val > MAX_MST) {
      setRows(prev => prev.map((r, i) => i === idx ? { ...r, error: "Must be 0-" + MAX_MST } : r));
      return;
    }
    setRows(prev => prev.map((r, i) => i === idx ? { ...r, saving: true, error: "" } : r));
    try {
      const clamp = (v: number, mn: number, mx: number) => Math.min(Math.max(Number.isFinite(v) ? v : 0, mn), mx);
      const existing = row.existingGrade || {
        id: row.gradeId, studentId: row.uid, courseId,
        msg1: 0, msg2: 0, attendanceMarks: 0, assignmentMarks: 0,
        otherInternal: 0, totalInternal: 0, updatedAt: "",
      } as InternalGrade;
      const updated: InternalGrade = { ...existing, [field]: clamp(val, 0, MAX_MST), updatedAt: new Date().toISOString() };
      updated.totalInternal = clamp(
        Math.round((Number(updated.msg1) + Number(updated.msg2)) / 2) +
        Number(updated.attendanceMarks) + Number(updated.assignmentMarks), 0, MAX_TOTAL
      );
      const finalId = row.gradeId.startsWith("temp_") ? doc(collection(db, "internalGrades")).id : row.gradeId;
      updated.id = finalId;
      await setDoc(doc(db, "internalGrades", finalId), updated);
      setRows(prev => prev.map((r, i) => i === idx ? { ...r, saving: false, saved: true, gradeId: finalId, existingGrade: updated, error: "" } : r));
      setTimeout(() => setRows(prev => prev.map((r, i) => i === idx ? { ...r, saved: false } : r)), 2000);
    } catch {
      setRows(prev => prev.map((r, i) => i === idx ? { ...r, saving: false, error: "Save failed" } : r));
    }
  };

  const handleSaveAll = async () => {
    setSaveAll("saving");
    await Promise.all(rows.map((_, i) => saveRow(i)));
    setSaveAll("done");
    setTimeout(() => setSaveAll("idle"), 2500);
  };

  const handleKeyDown = (e: React.KeyboardEvent, idx: number) => {
    if (e.key === "Enter") {
      e.preventDefault();
      saveRow(idx);
      const next = inputRefs.current[idx + 1];
      if (next) next.focus();
    }
  };

  const filtered = rows.filter(r =>
    r.name.toLowerCase().includes(search.toLowerCase()) ||
    r.rollNo.toLowerCase().includes(search.toLowerCase())
  );

  const entered  = rows.filter(r => r.marks !== "").length;
  const avgMarks = entered > 0
    ? (rows.filter(r => r.marks !== "").reduce((s, r) => s + Number(r.marks), 0) / entered).toFixed(1)
    : "—";

  if (!courseId) return (
    <div className="flex items-center justify-center h-64 text-neutral-400">
      No course selected. Go back and choose a subject.
    </div>
  );

  return (
    <div className="min-h-screen bg-[#f7f8fc]">
      {/* Header */}
      <div className="bg-white border-b border-neutral-100 sticky top-0 z-10 shadow-sm">
        <div className="max-w-4xl mx-auto px-4 md:px-6 py-4">
          <div className="flex items-center gap-4">
            <button onClick={() => navigate(-1)} className="w-9 h-9 rounded-xl border border-neutral-200 flex items-center justify-center text-neutral-500 hover:bg-neutral-50 transition-all">
              <ChevronLeft className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-3 flex-1 min-w-0">
              <div className={cn("w-10 h-10 rounded-xl flex items-center justify-center shrink-0", mstNum === 1 ? "bg-blue-50" : "bg-violet-50")}>
                <GraduationCap className={cn("w-5 h-5", mstNum === 1 ? "text-blue-600" : "text-violet-600")} />
              </div>
              <div className="min-w-0">
                <h1 className="text-base font-black text-neutral-900 leading-tight">MST {mstNum} Marks</h1>
                <p className="text-xs text-neutral-400 font-medium flex items-center gap-1 truncate">
                  <BookOpen className="w-3 h-3 shrink-0" />
                  {course?.name || courseId}
                  <span className="text-neutral-300">·</span>
                  <span>Max {MAX_MST} marks</span>
                </p>
              </div>
            </div>
            <button
              onClick={handleSaveAll}
              disabled={saveAll === "saving" || loading}
              className={cn("flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-bold transition-all shrink-0",
                saveAll === "done" ? "bg-emerald-500 text-white" : "bg-primary text-white hover:bg-primary/90 shadow-lg shadow-primary/20 disabled:opacity-50"
              )}
            >
              {saveAll === "saving" && <Loader2 className="w-4 h-4 animate-spin" />}
              {saveAll === "done"   && <CheckCircle2 className="w-4 h-4" />}
              {saveAll === "idle"   && <Save className="w-4 h-4" />}
              {saveAll === "saving" ? "Saving…" : saveAll === "done" ? "Saved!" : "Save All"}
            </button>
          </div>
          {/* Stats */}
          <div className="flex items-center gap-6 mt-3 px-1">
            <div className="flex items-center gap-1.5 text-xs text-neutral-400">
              <Users className="w-3.5 h-3.5" />
              <span className="font-bold text-neutral-700">{rows.length}</span> students
            </div>
            <div className="flex items-center gap-1.5 text-xs text-neutral-400">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span className="font-bold text-neutral-700">{entered}</span> marks entered
            </div>
            <div className="flex items-center gap-1.5 text-xs text-neutral-400">
              Class avg:&nbsp;<span className="font-bold text-neutral-700">{avgMarks}</span>
              {entered > 0 && <span>/ {MAX_MST}</span>}
            </div>
          </div>
        </div>
      </div>

      <div className="max-w-4xl mx-auto px-4 md:px-6 py-6 space-y-4">
        {/* Search */}
        <div className="relative">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-neutral-400" />
          <input
            type="text" placeholder="Search by name or roll no…"
            value={search} onChange={e => setSearch(e.target.value)}
            className="w-full h-11 pl-10 pr-4 border border-neutral-200 rounded-xl text-sm bg-white focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/10"
          />
        </div>

        {/* Table */}
        <div className="bg-white rounded-2xl border border-neutral-100 overflow-hidden shadow-sm">
          {loading ? (
            <div className="flex items-center justify-center py-20 gap-3 text-neutral-400">
              <Loader2 className="w-5 h-5 animate-spin" /> Loading students…
            </div>
          ) : filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 gap-3 text-neutral-400">
              <Users className="w-10 h-10 text-neutral-200" />
              <div className="text-center">
                <p className="font-bold">No students found</p>
                <p className="text-sm mt-1">{rows.length === 0 ? "No students are enrolled in this course yet." : "No results match your search."}</p>
              </div>
            </div>
          ) : (
            <table className="w-full">
              <thead>
                <tr className="border-b border-neutral-100 bg-neutral-50/70">
                  <th className="text-left px-5 py-3.5 text-xs font-black text-neutral-500 uppercase tracking-widest w-14">No.</th>
                  <th className="text-left px-4 py-3.5 text-xs font-black text-neutral-500 uppercase tracking-widest">Student Name</th>
                  <th className="text-center px-4 py-3.5 text-xs font-black uppercase tracking-widest w-52" style={{ color: mstNum === 1 ? "#2563EB" : "#7C3AED" }}>
                    Marks of MST {mstNum}
                    <span className="text-neutral-400 normal-case font-semibold"> (max {MAX_MST})</span>
                  </th>
                  <th className="w-10" />
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-50">
                {filtered.map((row, visIdx) => {
                  const realIdx = rows.findIndex(r => r.uid === row.uid);
                  return (
                    <tr key={row.uid} className={cn("group transition-colors", row.saved ? "bg-emerald-50/60" : "hover:bg-neutral-50/60", row.error ? "bg-red-50/40" : "")}>
                      <td className="px-5 py-3 text-sm font-mono font-bold text-neutral-400">{visIdx + 1}</td>
                      <td className="px-4 py-3">
                        <p className="text-sm font-bold text-neutral-900 leading-tight">{row.name}</p>
                        <p className="text-[11px] text-neutral-400 font-mono mt-0.5">Roll: {row.rollNo}</p>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-col items-center gap-1">
                          <div className="relative">
                            <input
                              ref={el => { inputRefs.current[realIdx] = el; }}
                              type="number" min={0} max={MAX_MST}
                              value={row.marks} placeholder="—"
                              onChange={e => setRows(prev => prev.map((r, i) => i === realIdx ? { ...r, marks: e.target.value, saved: false, error: "" } : r))}
                              onBlur={() => saveRow(realIdx)}
                              onKeyDown={e => handleKeyDown(e, realIdx)}
                              className={cn(
                                "w-24 h-10 text-center text-sm font-bold rounded-xl border-2 transition-all focus:outline-none",
                                row.error  ? "border-red-300 bg-red-50 text-red-700"
                                  : row.saved  ? "border-emerald-300 bg-emerald-50 text-emerald-700"
                                  : row.marks !== "" ? "border-primary/40 bg-primary/5 text-primary focus:border-primary focus:ring-2 focus:ring-primary/20"
                                  : "border-neutral-200 bg-white text-neutral-900 focus:border-primary focus:ring-2 focus:ring-primary/20"
                              )}
                            />
                            <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-neutral-300 font-mono pointer-events-none">/{MAX_MST}</span>
                          </div>
                          {row.error && (
                            <p className="text-[10px] text-red-500 flex items-center gap-1">
                              <AlertCircle className="w-2.5 h-2.5" /> {row.error}
                            </p>
                          )}
                        </div>
                      </td>
                      <td className="pr-4 py-3">
                        {row.saving && <Loader2 className="w-4 h-4 animate-spin text-primary mx-auto" />}
                        {row.saved  && <Check    className="w-4 h-4 text-emerald-500 mx-auto" />}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* Footer hint */}
        {!loading && rows.length > 0 && (
          <p className="text-xs text-center text-neutral-400">
            Marks auto-save when you leave the field or press Enter. Click Save All to batch-save.
          </p>
        )}
      </div>
    </div>
  );
}
