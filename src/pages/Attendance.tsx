import { useState, useEffect, useMemo, useRef, useCallback, memo } from 'react';
import { UserProfile, AttendanceRecord, Course } from '../types';
import { db } from '../lib/firebase';
import {
  collection, query, where, onSnapshot, orderBy,
  addDoc, getDocs, Timestamp, doc, updateDoc, deleteDoc
} from 'firebase/firestore';
import { getCourseStudents } from '../lib/studentsCache';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { AlertTriangle, Plus, BookOpen, GraduationCap, CalendarCheck } from 'lucide-react';
import { format, isValid, parseISO } from 'date-fns';
import { handleFirestoreError, OperationType } from '../lib/firebase';
import { useInstitutionConfig } from '../lib/institutionConfig';

// ─── Helpers ─────────────────────────────────────────────────────────────────
const toDateStr = (dateVal: any): string => {
  try {
    if (!dateVal) return '';
    const d = dateVal instanceof Timestamp ? dateVal.toDate() : new Date(dateVal);
    return isValid(d) ? format(d, 'yyyy-MM-dd') : '';
  } catch { return ''; }
};

type CellStatus = 'unmarked' | 'present' | 'absent';

// Wrapped in memo: re-renders only when its own props change.
// This is critical for 200-student grids — clicking one cell previously
// re-rendered all 200×N cells. Now only the affected cell re-renders.
const Cell = memo(function Cell({
  status,
  onClick,
  canEdit,
  optimistic,
}: {
  status: CellStatus;
  onClick: () => void;
  canEdit: boolean;
  optimistic?: boolean;
}) {
  const base =
    `w-9 h-9 rounded-xl text-xs font-black flex items-center justify-center transition-all select-none
     ${canEdit ? 'cursor-pointer active:scale-90' : 'cursor-default'}
     ${optimistic ? 'opacity-60 scale-95' : ''}`;

  if (status === 'present')
    return (
      <button type="button" onClick={canEdit ? onClick : undefined}
        className={`${base} bg-emerald-100 text-emerald-700 ${canEdit ? 'hover:bg-emerald-200' : ''}`}>
        P
      </button>
    );
  if (status === 'absent')
    return (
      <button type="button" onClick={canEdit ? onClick : undefined}
        className={`${base} bg-red-100 text-red-600 ${canEdit ? 'hover:bg-red-200' : ''}`}>
        A
      </button>
    );
  return (
    <button type="button" onClick={canEdit ? onClick : undefined}
      className={`${base} bg-neutral-100 text-neutral-300 ${canEdit ? 'hover:bg-neutral-200 hover:text-neutral-400' : ''}`}>
      –
    </button>
  );
});

interface AttendanceProps {
  profile: UserProfile | null;
}

export default function Attendance({ profile }: AttendanceProps) {
  const config = useInstitutionConfig();
  const [courses, setCourses] = useState<Course[]>([]);
  const [selectedCourse, setSelectedCourse] = useState<string>('');
  // Server state from Firestore
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([]);
  const [students, setStudents] = useState<UserProfile[]>([]);
  // Optimistic overlay: key = `${studentId}__${dateStr}__${periodIdx}`, value = CellStatus
  const [optimistic, setOptimistic] = useState<Record<string, CellStatus>>({});
  // Extra periods added via + button (local, per date)
  const [extraPeriods, setExtraPeriods] = useState<Record<string, number>>({});

  const tableRef = useRef<HTMLDivElement>(null);
  const isTeacher = profile?.role === 'teacher' || profile?.role === 'admin';
  const todayStr = format(new Date(), 'yyyy-MM-dd');

  // ─── Load courses ─────────────────────────────────────────────────────────
  useEffect(() => {
    let q;
    if (profile?.role === 'admin') {
      q = query(collection(db, 'courses'));
    } else if (profile?.role === 'teacher') {
      q = query(collection(db, 'courses'), where('teacherId', '==', profile?.uid));
    } else {
      if (profile?.courses && profile.courses.length > 0) {
        q = query(collection(db, 'courses'), where('id', 'in', profile.courses));
      } else {
        setCourses([]);
        return;
      }
    }
    const unsub = onSnapshot(
      q,
      snap => {
        const list = snap.docs.map(d => ({ id: d.id, ...d.data() } as Course));
        setCourses(list);
        if (!isTeacher && list.length > 0 && !selectedCourse) setSelectedCourse(list[0].id);
      },
      err => handleFirestoreError(err, OperationType.LIST, 'courses'),
    );
    return () => unsub();
  }, [profile]);

  // ─── Load attendance + students ───────────────────────────────────────────
  useEffect(() => {
    if (!selectedCourse) {
      setAttendance([]);
      setStudents([]);
      setExtraPeriods({});
      setOptimistic({});
      return;
    }

    // Only load the last 6 months — avoids reading 10,000+ old records.
    // Teachers can still see older data via date filter if needed.
    const cutoff = new Date();
    cutoff.setMonth(cutoff.getMonth() - 6);
    const cutoffISO = cutoff.toISOString();

    const attQ = isTeacher
      ? query(
          collection(db, 'attendance'),
          where('courseId', '==', selectedCourse),
          where('date', '>=', cutoffISO),
          orderBy('date', 'asc'),
        )
      : query(
          collection(db, 'attendance'),
          where('courseId', '==', selectedCourse),
          where('studentId', '==', profile?.uid),
          where('date', '>=', cutoffISO),
          orderBy('date', 'asc'),
        );

    const unsubAtt = onSnapshot(
      attQ,
      snap => {
        const recs = snap.docs.map(d => {
          const data = d.data();
          return {
            id: d.id,
            ...data,
            date: data.date instanceof Timestamp ? data.date.toDate().toISOString() : data.date,
          } as AttendanceRecord;
        });
        setAttendance(recs);
        // Clear optimistic overrides once server confirms
        setOptimistic({});
      },
      err => handleFirestoreError(err, OperationType.LIST, 'attendance'),
    );

    // Use studentsCache — instant on 2nd call (5-min TTL)
    getCourseStudents(selectedCourse).then(setStudents).catch(() => {});

    return () => unsubAtt();
  }, [selectedCourse]);

  // ─── Build columns: (dateStr × periodIdx) ────────────────────────────────
  const columns = useMemo(() => {
    const dateCounts: Record<string, number> = {};

    // Count periods per date from attendance records
    attendance.forEach(a => {
      const key = toDateStr(a.date);
      if (!key) return;
      const pi = typeof (a as any).sessionIdx === 'number' ? (a as any).sessionIdx : 0;
      dateCounts[key] = Math.max(dateCounts[key] || 0, pi + 1);
    });

    // Always show today for teachers
    if (isTeacher && selectedCourse) {
      dateCounts[todayStr] = Math.max(dateCounts[todayStr] || 0, 1);
    }

    // Apply extra periods added via + button
    Object.entries(extraPeriods).forEach(([key, count]) => {
      dateCounts[key] = Math.max(dateCounts[key] || 0, count as number);
    });

    // Flat list sorted oldest→newest
    const cols: { dateStr: string; periodIdx: number }[] = [];
    Object.keys(dateCounts)
      .sort()
      .forEach(dateStr => {
        const count = dateCounts[dateStr];
        for (let i = 0; i < count; i++) cols.push({ dateStr, periodIdx: i });
      });

    return cols;
  }, [attendance, selectedCourse, extraPeriods, todayStr]);

  // ─── Auto-scroll to rightmost (today) ────────────────────────────────────
  useEffect(() => {
    if (tableRef.current && columns.length > 0) {
      tableRef.current.scrollLeft = tableRef.current.scrollWidth;
    }
  }, [columns.length, selectedCourse]);

  // ─── Cell key ────────────────────────────────────────────────────────────
  const cellKey = (studentId: string, dateStr: string, periodIdx: number) =>
    `${studentId}__${dateStr}__${periodIdx}`;

  // ─── Server record lookup (by sessionIdx field) ───────────────────────────
  const getServerRecord = useCallback(
    (studentId: string, dateStr: string, periodIdx: number): AttendanceRecord | undefined =>
      attendance.find(
        a =>
          a.studentId === studentId &&
          toDateStr(a.date) === dateStr &&
          ((a as any).sessionIdx ?? 0) === periodIdx,
      ),
    [attendance],
  );

  // ─── Effective cell status (optimistic first, then server) ────────────────
  const getCellStatus = useCallback(
    (studentId: string, dateStr: string, periodIdx: number): CellStatus => {
      const key = cellKey(studentId, dateStr, periodIdx);
      if (optimistic[key] !== undefined) return optimistic[key];
      const rec = getServerRecord(studentId, dateStr, periodIdx);
      if (!rec) return 'unmarked';
      if (rec.status === 'present') return 'present';
      if (rec.status === 'absent') return 'absent';
      return 'unmarked';
    },
    [optimistic, getServerRecord],
  );

  // ─── Toggle: – → P → A → – ───────────────────────────────────────────────
  const handleCellClick = useCallback(
    async (studentId: string, dateStr: string, periodIdx: number) => {
      if (!isTeacher || profile?.suspended) return;

      const key = cellKey(studentId, dateStr, periodIdx);
      const current = getCellStatus(studentId, dateStr, periodIdx);
      const serverRec = getServerRecord(studentId, dateStr, periodIdx);

      // Compute next status
      const next: CellStatus =
        current === 'unmarked' ? 'present' : current === 'present' ? 'absent' : 'unmarked';

      // Optimistic update — instant visual feedback
      setOptimistic(prev => ({ ...prev, [key]: next }));

      try {
        if (current === 'unmarked') {
          await addDoc(collection(db, 'attendance'), {
            studentId,
            courseId: selectedCourse,
            status: 'present',
            date: new Date(`${dateStr}T12:00:00`).toISOString(),
            markedBy: profile?.uid,
            sessionIdx: periodIdx,
          });
        } else if (current === 'present' && serverRec) {
          await updateDoc(doc(db, 'attendance', serverRec.id), {
            status: 'absent',
            markedBy: profile?.uid,
          });
        } else if (current === 'absent' && serverRec) {
          await deleteDoc(doc(db, 'attendance', serverRec.id));
        }
      } catch (err) {
        console.error('Attendance toggle failed:', err);
        // Revert optimistic on error
        setOptimistic(prev => {
          const n = { ...prev };
          delete n[key];
          return n;
        });
      }
    },
    [isTeacher, profile, getCellStatus, getServerRecord, selectedCourse],
  );

  // ─── Add period for today ─────────────────────────────────────────────────
  const addPeriodForToday = () => {
    const current = columns.filter(c => c.dateStr === todayStr).length || 1;
    setExtraPeriods(prev => ({ ...prev, [todayStr]: current + 1 }));
  };

  const hasMultiPeriod = columns.some(c => c.periodIdx > 0);
  const displayStudents = isTeacher ? students : students.filter(s => s.uid === profile?.uid);

  // ─── Pre-compute ATT% for all students in one pass ───────────────────────
  // Without useMemo: getAttPct ran once per student × per render = 200+ recalcs
  // on every single cell click. With useMemo: computed once when attendance changes.
  const attPctMap = useMemo(() => {
    const map: Record<string, number | null> = {};
    if (!columns.length) return map;
    for (const student of displayStudents) {
      const presentKeys = new Set(
        attendance
          .filter(a => a.studentId === student.uid && a.status === 'present')
          .map(a => `${toDateStr(a.date)}__${(a as any).sessionIdx ?? 0}`)
          .filter(Boolean),
      );
      const present = columns.filter(col => presentKeys.has(`${col.dateStr}__${col.periodIdx}`)).length;
      map[student.uid] = Math.round((present / columns.length) * 100);
    }
    return map;
  }, [attendance, columns, displayStudents]);

  const getAttPct = (studentId: string): number | null => attPctMap[studentId] ?? null;



  // ─── Group columns by date for the header ────────────────────────────────
  const dateGroups = useMemo(() => {
    const groups: { dateStr: string; count: number }[] = [];
    columns.forEach(col => {
      const last = groups[groups.length - 1];
      if (last && last.dateStr === col.dateStr) last.count++;
      else groups.push({ dateStr: col.dateStr, count: 1 });
    });
    return groups;
  }, [columns]);



  // Fixed widths for frozen columns
  const COL_NAME = 165;   // px — student name
  const COL_ATT  = 64;    // px — ATT %
  const COL_CELL = 44;    // px — each data cell

  return (
    <div className="space-y-5">
      {/* Suspension Banner */}
      {isTeacher && profile?.suspended && (
        <div className="flex items-center gap-3 px-5 py-3 bg-orange-500 text-white rounded-2xl">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <p className="text-sm font-bold">Account suspended — view-only mode.</p>
        </div>
      )}

      <header className="flex flex-col gap-1">
        <h2 className="text-2xl md:text-3xl font-bold text-neutral-900">Attendance Management</h2>
        <p className="text-neutral-500 text-sm">
          Click any cell to mark <strong>P</strong> → <strong>A</strong> → remove. Synced live with Firestore.
        </p>
      </header>

      {/* Course selector */}
      <div className="bg-white rounded-2xl border border-neutral-100 shadow-sm p-4 flex items-center gap-3">
        <GraduationCap className="w-5 h-5 text-neutral-400 shrink-0" />
        <Select value={selectedCourse} onValueChange={v => setSelectedCourse(v)}>
          <SelectTrigger className="flex-1 border-neutral-200 bg-neutral-50 rounded-xl h-11 font-semibold">
            <SelectValue placeholder={isTeacher ? 'Select a classroom…' : 'Select Course'}>
              {selectedCourse
                ? courses.find(c => c.id === selectedCourse)?.name ?? 'Select Course'
                : isTeacher
                ? 'Select a classroom…'
                : 'Select Course'}
            </SelectValue>
          </SelectTrigger>
          <SelectContent className="bg-white">
            {courses.map(c => (
              <SelectItem key={c.id} value={c.id}>
                {c.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* Empty state */}
      {!selectedCourse && isTeacher && (
        <div className="py-16 text-center bg-white rounded-3xl border border-dashed border-neutral-200">
          <div className="inline-flex p-4 bg-primary/5 rounded-full mb-4">
            <CalendarCheck className="w-8 h-8 text-primary/40" />
          </div>
          <h3 className="text-lg font-bold text-neutral-800">Select a Classroom</h3>
          <p className="text-sm text-neutral-500 mt-1 max-w-xs mx-auto">
            Choose a classroom above to open the attendance register.
          </p>
        </div>
      )}

      {selectedCourse && (
        <Card className="border-none shadow-md rounded-3xl overflow-hidden">
          {/* Header */}
          <CardHeader className="bg-white border-b border-neutral-100 px-5 py-3 flex-row items-center justify-between">
            <CardTitle className="text-sm font-bold flex items-center gap-2 text-neutral-700">
              <BookOpen className="w-4 h-4 text-primary" />
              {courses.find(c => c.id === selectedCourse)?.name ?? 'Attendance Register'}
            </CardTitle>
            {isTeacher && (
              <button
                type="button"
                onClick={addPeriodForToday}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-primary text-white text-xs font-bold hover:bg-primary/90 transition-all shadow-sm"
              >
                <Plus className="w-3.5 h-3.5" /> Add Period
              </button>
            )}
          </CardHeader>

          <CardContent className="p-0">
            {/* ── Scrollable register ── */}
            <div
              ref={tableRef}
              style={{ overflowX: 'auto', overflowY: 'auto', maxHeight: 'calc(100vh - 270px)' }}
            >
              {columns.length === 0 ? (
                <div className="py-14 text-center text-neutral-400 text-sm">
                  No attendance records yet for this class.
                </div>
              ) : (
                <table
                  style={{
                    borderCollapse: 'collapse',
                    fontSize: 12,
                    tableLayout: 'auto',
                    width: '100%',
                    minWidth: COL_NAME + COL_ATT + columns.length * COL_CELL,
                  }}
                >
                  <thead>
                    {/* Row 1 — date groups */}
                    <tr style={{ borderBottom: '2px solid #e5e7eb' }}>
                      {/* STUDENT — frozen left + top */}
                      <th
                        style={{
                          position: 'sticky',
                          left: 0,
                          top: 0,
                          zIndex: 40,
                          width: COL_NAME,
                          minWidth: COL_NAME,
                          background: '#f1f5f9',
                          borderRight: '2px solid #cbd5e1',
                          padding: '10px 16px',
                          textAlign: 'left',
                          fontSize: 10,
                          fontWeight: 700,
                          color: '#64748b',
                          letterSpacing: '0.05em',
                          textTransform: 'uppercase',
                        }}
                      >
                        STUDENT
                      </th>

                      {/* ATT % — frozen (2nd col) + top */}
                      <th
                        style={{
                          position: 'sticky',
                          left: COL_NAME,
                          top: 0,
                          zIndex: 40,
                          width: COL_ATT,
                          minWidth: COL_ATT,
                          background: '#f1f5f9',
                          borderRight: '2px solid #e2e8f0',
                          padding: '10px 8px',
                          textAlign: 'center',
                          fontSize: 10,
                          fontWeight: 700,
                          color: '#64748b',
                          letterSpacing: '0.05em',
                          textTransform: 'uppercase',
                        }}
                      >
                        ATT %
                      </th>

                      {/* Date headers */}
                      {dateGroups.map(({ dateStr, count }) => {
                        const date = parseISO(dateStr);
                        const isToday = dateStr === todayStr;
                        return (
                          <th
                            key={dateStr}
                            colSpan={count}
                            style={{
                              position: 'sticky',
                              top: 0,
                              zIndex: 10,
                              width: count * COL_CELL,
                              minWidth: count * COL_CELL,
                              background: isToday ? '#eff6ff' : '#f8fafc',
                              borderLeft: '1px solid #e2e8f0',
                              padding: '6px 4px',
                              textAlign: 'center',
                              fontWeight: 800,
                              fontSize: 10,
                              color: isToday ? '#2563eb' : '#64748b',
                              textTransform: 'uppercase',
                              letterSpacing: '0.04em',
                            }}
                          >
                            <div style={{ fontSize: 9, fontWeight: 600, opacity: 0.6, marginBottom: 2 }}>
                              {format(date, 'EEE')}
                            </div>
                            {format(date, 'd MMM')}
                          </th>
                        );
                      })}
                    </tr>

                    {/* Row 2 — period sub-headers (only when multiple periods exist) */}
                    {hasMultiPeriod && (
                      <tr style={{ borderBottom: '1px solid #f1f5f9', background: '#f8fafc' }}>
                        <th
                          style={{
                            position: 'sticky',
                            left: 0,
                            top: hasMultiPeriod ? 43 : 0,
                            zIndex: 40,
                            width: COL_NAME,
                            minWidth: COL_NAME,
                            background: '#f1f5f9',
                            borderRight: '2px solid #cbd5e1',
                          }}
                        />
                        <th
                          style={{
                            position: 'sticky',
                            left: COL_NAME,
                            top: hasMultiPeriod ? 43 : 0,
                            zIndex: 40,
                            width: COL_ATT,
                            minWidth: COL_ATT,
                            background: '#f1f5f9',
                            borderRight: '2px solid #e2e8f0',
                          }}
                        />
                        {columns.map((col, i) => (
                          <th
                            key={i}
                            style={{
                              position: 'sticky',
                              top: hasMultiPeriod ? 43 : 0,
                              zIndex: 10,
                              width: COL_CELL,
                              minWidth: COL_CELL,
                              background: col.dateStr === todayStr ? '#eff6ff' : '#f8fafc',
                              borderLeft: '1px solid #f1f5f9',
                              padding: '3px 4px',
                              textAlign: 'center',
                              fontSize: 9,
                              fontWeight: 700,
                              color: '#94a3b8',
                            }}
                          >
                            P{col.periodIdx + 1}
                          </th>
                        ))}
                      </tr>
                    )}
                  </thead>

                  <tbody>
                    {displayStudents.length === 0 ? (
                      <tr>
                        <td
                          colSpan={2 + columns.length}
                          style={{ textAlign: 'center', padding: '48px 16px', color: '#94a3b8', fontSize: 13 }}
                        >
                          No students enrolled in this classroom yet.
                        </td>
                      </tr>
                    ) : (
                      displayStudents.map((student, rowIdx) => {
                        const pct = getAttPct(student.uid);
                        const rowBg = rowIdx % 2 === 0 ? '#ffffff' : '#f8fafc';
                        const pctColor =
                          pct === null ? '#94a3b8'
                          : pct >= config.minAttendancePercent ? '#16a34a'
                          : pct >= 60 ? '#d97706'
                          : '#dc2626';

                        return (
                          <tr
                            key={student.uid}
                            style={{
                              borderBottom: '1px solid #f1f5f9',
                              background: rowBg,
                              transition: 'background 0.15s',
                            }}
                            onMouseEnter={e => (e.currentTarget.style.background = '#eff6ff')}
                            onMouseLeave={e => (e.currentTarget.style.background = rowBg)}
                          >
                            {/* Frozen: Student name */}
                            <td
                              style={{
                                position: 'sticky',
                                left: 0,
                                zIndex: 20,
                                width: COL_NAME,
                                minWidth: COL_NAME,
                                background: 'inherit',
                                borderRight: '2px solid #cbd5e1',
                                padding: '10px 16px',
                              }}
                            >
                              <p style={{ fontWeight: 700, fontSize: 13, color: '#0f172a', lineHeight: 1.2 }}>
                                {student.name}
                              </p>
                              <p style={{ fontSize: 10, color: '#94a3b8', fontFamily: 'monospace', marginTop: 2 }}>
                                {student.studentId || 'No ID'}
                              </p>
                            </td>

                            {/* Frozen: ATT % */}
                            <td
                              style={{
                                position: 'sticky',
                                left: COL_NAME,
                                zIndex: 20,
                                width: COL_ATT,
                                minWidth: COL_ATT,
                                background: 'inherit',
                                borderRight: '2px solid #e2e8f0',
                                padding: '10px 8px',
                                textAlign: 'center',
                              }}
                            >
                              <span style={{ fontWeight: 900, fontSize: 13, color: pctColor }}>
                                {pct !== null ? `${pct}%` : '—'}
                              </span>
                            </td>

                            {/* Attendance cells */}
                            {columns.map((col, i) => {
                              const status = getCellStatus(student.uid, col.dateStr, col.periodIdx);
                              const isOptimistic =
                                optimistic[cellKey(student.uid, col.dateStr, col.periodIdx)] !== undefined;
                              const isToday = col.dateStr === todayStr;

                              return (
                                <td
                                  key={i}
                                  style={{
                                    width: COL_CELL,
                                    minWidth: COL_CELL,
                                    padding: '6px 4px',
                                    textAlign: 'center',
                                    borderLeft: '1px solid #f1f5f9',
                                    background: isToday ? 'rgba(239,246,255,0.5)' : 'transparent',
                                  }}
                                >
                                  <div style={{ display: 'flex', justifyContent: 'center' }}>
                                    <Cell
                                      status={status}
                                      canEdit={isTeacher && !profile?.suspended}
                                      optimistic={isOptimistic}
                                      onClick={() =>
                                        handleCellClick(student.uid, col.dateStr, col.periodIdx)
                                      }
                                    />
                                  </div>
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              )}
            </div>

            {/* Legend */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 16,
                flexWrap: 'wrap',
                padding: '10px 20px',
                borderTop: '1px solid #f1f5f9',
                background: '#f8fafc',
              }}
            >
              {[
                { letter: 'P', label: 'Present', bg: '#dcfce7', color: '#15803d' },
                { letter: 'A', label: 'Absent', bg: '#fee2e2', color: '#dc2626' },
                { letter: '–', label: 'Not Marked', bg: '#f1f5f9', color: '#94a3b8' },
              ].map(({ letter, label, bg, color }) => (
                <div key={label} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: '#64748b' }}>
                  <span
                    style={{
                      width: 22, height: 22, borderRadius: 6,
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      fontWeight: 900, fontSize: 10, background: bg, color,
                    }}
                  >
                    {letter}
                  </span>
                  {label}
                </div>
              ))}
              {isTeacher && (
                <span style={{ marginLeft: 'auto', fontSize: 11, color: '#2563eb', fontWeight: 600 }}>
                  Tap: – → P → A → remove
                </span>
              )}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
