import { useState, useEffect, useRef, useCallback, ChangeEvent } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { UserProfile, Course, InternalGrade, Assignment, AssignmentSubmission } from '../types';
import { Download, Upload, FileText, Plus, X, Loader2, Printer, Undo, Redo, Bold, Italic, ChevronDown, AlertCircle, Lock, Brain, Sparkles, Clock } from 'lucide-react';
import * as XLSX from 'xlsx';
import { db } from '../lib/firebase';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import {
  runImportPipeline, rewardLocalModel, buildOrganizedRows,
  PipelineResult, ColumnMapping, LOCKED_COLUMN_NAMES, recomputeRow,
} from '../lib/spreadsheetAI';
import { RateLimitError } from '../lib/rateLimiter';
import ImportMappingModal from './ImportMappingModal';
import { useInstitutionConfig } from '../lib/institutionConfig';

interface SpreadsheetModalProps {
  isOpen: boolean;
  onClose: () => void;
  course: Course | null;
  students: UserProfile[];
  reportData: {
    attendanceByStudent: { name: string; rate: number; studentId: string }[];
    internalGrades: { studentId: string; attendanceMarks: number; msg1: number; msg2: number; assignmentMarks: number; totalInternal: number }[];
  } | null;
  onUpdateGrade: (studentId: string, field: keyof InternalGrade, value: number) => Promise<void>;
  assignments?: Assignment[];
  submissions?: AssignmentSubmission[];
}

interface CustomColumn { id: string; name: string; }

interface ImportedSheet {
  id: string;
  name: string;
  headers: string[];
  rows: any[][];
  /** true = original untouched data (locked, read-only display) */
  isRaw?: boolean;
  /** true = teacher has manually edited at least one cell in this sheet */
  hasEdits?: boolean;
}

export default function SpreadsheetModal({
  isOpen, onClose, course, students, reportData, onUpdateGrade, assignments = [], submissions = []
}: SpreadsheetModalProps) {
  const config = useInstitutionConfig();
  const maxAssignMarks = config.maxAssignmentMarks || 10;
  const [customColumns, setCustomColumns] = useState<CustomColumn[]>([]);
  const [cellData, setCellData] = useState<Record<string, string>>({});
  const [cellFormats, setCellFormats] = useState<Record<string, { bold?: boolean; italic?: boolean }>>({});
  const [selectedCell, setSelectedCell] = useState<{ studentId: string; colId: string } | null>(null);
  const [history, setHistory] = useState<{ cells: Record<string, string>; formats: Record<string, any>; columns: CustomColumn[] }[]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving' | 'error' | ''>('');

  // Multi-sheet state
  const [importedSheets, setImportedSheets] = useState<ImportedSheet[]>([]);
  const [activeSheetId, setActiveSheetId] = useState<string>('main');
  const [showExportPicker, setShowExportPicker] = useState(false);
  /** Shared "Lectures Delivered" value — teacher sets it once, fills all rows */
  const [lectDeliveredGlobal, setLectDeliveredGlobal] = useState<string>('');

  // Smart import — holds the pending pipeline result until teacher confirms
  const [pendingImport, setPendingImport] = useState<{
    fileName: string;
    allRows: any[][];
    pipelineResult: PipelineResult;
  } | null>(null);
  const [isAnalysing, setIsAnalysing] = useState(false);

  // Rate-limit error state
  // Stores the error message (string) while throttled, or null when clear.
  const [rateLimitError, setRateLimitError] = useState<string | null>(null);
  // Countdown in seconds remaining on the rate-limit window
  const [rateLimitCountdown, setRateLimitCountdown] = useState(0);

  // Auto-decrement the countdown every second and clear when it hits 0
  useEffect(() => {
    if (rateLimitCountdown <= 0) {
      if (rateLimitError) setRateLimitError(null);
      return;
    }
    const timer = setTimeout(() => setRateLimitCountdown(c => c - 1), 1000);
    return () => clearTimeout(timer);
  }, [rateLimitCountdown, rateLimitError]);

  const fileInputRef = useRef<HTMLInputElement>(null);

  // ── Smart Import pipeline ───────────────────────────────────────────────
  const handleSmartImport = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.name.match(/\.(xlsx|xls)$/i)) {
      alert('Only .xlsx and .xls files are supported for smart import.');
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    const reader = new FileReader();
    reader.onload = async (event) => {
      try {
        setIsAnalysing(true);
        setRateLimitError(null);
        const data = new Uint8Array(event.target?.result as ArrayBuffer);
        const workbook = XLSX.read(data, { type: 'array' });
        const worksheet = workbook.Sheets[workbook.SheetNames[0]];
        const allRows: any[][] = XLSX.utils.sheet_to_json(worksheet, { header: 1 });

        if (allRows.length < 1) { alert('Imported file is empty.'); return; }

        const apiKey = (import.meta as any).env?.VITE_GEMINI_API_KEY as string | undefined;
        const pipelineResult = await runImportPipeline(allRows, apiKey);

        setPendingImport({
          fileName: file.name.replace(/\.[^.]+$/, ''),
          allRows,
          pipelineResult,
        });
      } catch (err: any) {
        console.error('[SmartImport] error:', err);
        if (err instanceof RateLimitError || err?.name === 'RateLimitError') {
          const secs = Math.ceil((err.resetInMs ?? 60_000) / 1000);
          setRateLimitError(err.message);
          setRateLimitCountdown(secs);
        } else {
          alert('Failed to analyse the file. Please try again.');
        }
      } finally {
        setIsAnalysing(false);
        if (fileInputRef.current) fileInputRef.current.value = '';
      }
    };
    reader.readAsArrayBuffer(file);
  };

  // Called when teacher clicks "Confirm & Import" in the mapping modal
  const handleConfirmImport = (confirmedMappings: ColumnMapping[]) => {
    if (!pendingImport) return;
    const { fileName, allRows, pipelineResult } = pendingImport;

    // ── Teach the local model from this confirmation ──────────────────
    confirmedMappings.forEach(confirmed => {
      if (!confirmed.standardField) return;
      const prediction = pipelineResult.mappings.find(m => m.rawHeader === confirmed.rawHeader);

      // Always positively reinforce the confirmed correct mapping
      rewardLocalModel(confirmed.rawHeader, confirmed.standardField, true).catch(console.warn);

      // Penalise the local/AI prediction if it was wrong
      if (
        prediction?.standardField &&
        prediction.standardField !== confirmed.standardField &&
        prediction.source !== 'none'
      ) {
        rewardLocalModel(prediction.rawHeader, prediction.standardField, false).catch(console.warn);
      }
    });

    // ── Create Raw tab (original data, locked) ─────────────────────────
    const baseId = Date.now();
    const { headerRowIndex, headers, dataRows } = pipelineResult;
    const rawHeaders = (allRows[headerRowIndex] ?? []).map(
      h => (h != null ? String(h) : ''),
    );

    const rawSheet: ImportedSheet = {
      id: `sheet_${baseId}_raw`,
      name: `${fileName} [Raw]`,
      headers: rawHeaders,
      rows: dataRows,
      isRaw: true,
    };

    // ── Create Organised tab (cleaned, with formula columns) ───────────
    const { headers: orgHeaders, rows: orgRows } =
      buildOrganizedRows(dataRows, headers, confirmedMappings);

    const organizedSheet: ImportedSheet = {
      id: `sheet_${baseId}_org`,
      name: `${fileName} [Org]`,
      headers: orgHeaders,
      rows: orgRows,
      isRaw: false,
    };

    // ✅ State update only — auto-save useEffect persists to Firestore
    setImportedSheets(prev => [...prev, rawSheet, organizedSheet]);
    setActiveSheetId(organizedSheet.id);
    setPendingImport(null);
  };

  // Called when teacher manually picks a different header row in the mapping modal
  const handleReanalyse = async (newHeaderRowIndex: number) => {
    if (!pendingImport) return;
    const { fileName, allRows } = pendingImport;
    try {
      const apiKey = (import.meta as any).env?.VITE_GEMINI_API_KEY as string | undefined;
      const fresh = await runImportPipeline(allRows, apiKey, newHeaderRowIndex);
      setPendingImport({ fileName, allRows, pipelineResult: fresh });
    } catch (err: any) {
      console.error('[SmartImport] re-analyse error:', err);
      if (err instanceof RateLimitError || err?.name === 'RateLimitError') {
        const secs = Math.ceil((err.resetInMs ?? 60_000) / 1000);
        setRateLimitError(err.message);
        setRateLimitCountdown(secs);
      }
    }
  };

  // ── Editable cell handler for [Org] imported sheets ───────────────────────
  // When a teacher edits a cell, formula columns in that row auto-recalculate.
  const handleImportedCellChange = (
    sheetId: string,
    rowIdx: number,
    colIdx: number,
    newValue: string,
  ) => {
    setImportedSheets(prev => prev.map(sheet => {
      if (sheet.id !== sheetId || sheet.isRaw) return sheet;
      const newRows = sheet.rows.map((row, ri) => {
        if (ri !== rowIdx) return row;
        const updated = [...row];
        updated[colIdx] = newValue;
        // Recompute all formula columns for this row
        return recomputeRow(sheet.headers, updated);
      });
      return { ...sheet, rows: newRows, hasEdits: true };
    }));
  };

  const deleteSheet = (sheetId: string) => {
    if (!window.confirm('Delete this sheet? Data will be lost.')) return;
    setImportedSheets(prev => prev.filter(s => s.id !== sheetId));
    if (activeSheetId === sheetId) setActiveSheetId('main');
  };

  // ── Assignment score formula ────────────────────────────────────────────
  const computedAssignmentScore = useCallback((studentId: string): number => {
    const courseAssignments = assignments.filter(a => a.courseId === course?.id);
    const total = courseAssignments.length;
    if (total === 0) return 0;
    const gradedSubs = submissions.filter(
      s => s.studentId === studentId && courseAssignments.some(a => a.id === s.assignmentId) && s.status === 'graded'
    );
    const sum = gradedSubs.reduce((acc, s) => acc + (s.marks || 0), 0);
    return Math.min(maxAssignMarks, Math.round((sum / total) * 10) / 10);
  }, [assignments, submissions, course, maxAssignMarks]);

  useEffect(() => {
    if (!isOpen || !course || !reportData || assignments.length === 0) return;
    const courseAssignments = assignments.filter(a => a.courseId === course.id);
    if (courseAssignments.length === 0) return;
    const enrolled = students.filter(s => s.courses?.includes(course.id));
    enrolled.forEach(student => {
      const score = computedAssignmentScore(student.uid);
      const current = reportData.internalGrades.find(g => g.studentId === student.uid)?.assignmentMarks ?? -1;
      if (score !== current) onUpdateGrade(student.uid, 'assignmentMarks', score);
    });
  }, [isOpen, assignments, submissions]);

  // ── Firestore load ──────────────────────────────────────────────────────
  const fetchSpreadsheetData = useCallback(async () => {
    if (!course) return;
    setIsLoading(true);
    try {
      const docSnap = await getDoc(doc(db, 'course_spreadsheets', course.id));
      if (docSnap.exists()) {
        const d = docSnap.data();
        const cols = d.columns || [];
        const cells = d.cells || {};
        const formats = d.formats || {};
        const sheets = d.importedSheets || [];
        setCustomColumns(cols);
        setCellData(cells);
        setCellFormats(formats);
        setImportedSheets(sheets);
        setHistory([{ cells, formats, columns: cols }]);
        setHistoryIndex(0);
      } else {
        setCustomColumns([]); setCellData({}); setCellFormats({});
        setImportedSheets([]);
        setHistory([{ cells: {}, formats: {}, columns: [] }]);
        setHistoryIndex(0);
      }
    } catch (e) { console.error(e); } finally { setIsLoading(false); }
  }, [course]);

  useEffect(() => { if (isOpen && course) fetchSpreadsheetData(); }, [isOpen, course]);

  // ── Auto-save ───────────────────────────────────────────────────────────
  useEffect(() => {
    if (!isOpen || !course || isLoading) return;
    const t = setTimeout(async () => {
      setIsSaving(true); setSaveStatus('saving');
      try {
        await setDoc(doc(db, 'course_spreadsheets', course.id), {
          columns: customColumns, cells: cellData, formats: cellFormats,
          importedSheets, updatedAt: new Date().toISOString()
        });
        setSaveStatus('saved');
        setTimeout(() => setSaveStatus(''), 2000);
      } catch { setSaveStatus('error'); } finally { setIsSaving(false); }
    }, 1500);
    return () => clearTimeout(t);
  }, [cellData, customColumns, importedSheets, isOpen, course, isLoading]);

  // ── History ─────────────────────────────────────────────────────────────
  const commitToHistory = (cells: Record<string, string>, formats: Record<string, any>, cols: CustomColumn[]) => {
    setHistory(prev => {
      const next = prev.slice(0, historyIndex + 1);
      next.push({ cells: { ...cells }, formats: { ...formats }, columns: [...cols] });
      return next;
    });
    setHistoryIndex(i => i + 1);
  };

  const handleCellChange = (studentId: string, colId: string, value: string) =>
    setCellData(prev => ({ ...prev, [`${studentId}_${colId}`]: value }));

  const handleCellBlur = () => {
    if (selectedCell) {
      const key = `${selectedCell.studentId}_${selectedCell.colId}`;
      const val = cellData[key];
      if (val?.startsWith('=')) {
        try {
          const math = val.substring(1).replace(/[^0-9+\-*/().]/g, '');
          if (math) {
            const result = new Function(`return ${math}`)();
            if (!isNaN(result)) setCellData(prev => ({ ...prev, [key]: String(result) }));
          }
        } catch { }
      }
    }
    const cur = history[historyIndex];
    if (cur && JSON.stringify(cur.cells) !== JSON.stringify(cellData))
      commitToHistory(cellData, cellFormats, customColumns);
  };

  const handleUndo = () => {
    if (historyIndex > 0) {
      const s = history[historyIndex - 1];
      setHistoryIndex(i => i - 1);
      setCellData(s.cells); setCellFormats(s.formats); setCustomColumns(s.columns);
    }
  };

  const handleRedo = () => {
    if (historyIndex < history.length - 1) {
      const s = history[historyIndex + 1];
      setHistoryIndex(i => i + 1);
      setCellData(s.cells); setCellFormats(s.formats); setCustomColumns(s.columns);
    }
  };

  const toggleFormat = (fmt: 'bold' | 'italic') => {
    if (!selectedCell) return;
    const key = `${selectedCell.studentId}_${selectedCell.colId}`;
    setCellFormats(prev => {
      const cur = prev[key] || {};
      const updated = { ...prev, [key]: { ...cur, [fmt]: !cur[fmt] } };
      commitToHistory(cellData, updated, customColumns);
      return updated;
    });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey) {
        if (e.key === 'z') { e.preventDefault(); handleUndo(); }
        else if (e.key === 'y') { e.preventDefault(); handleRedo(); }
        else if (e.key === 'b') { e.preventDefault(); toggleFormat('bold'); }
        else if (e.key === 'i') { e.preventDefault(); toggleFormat('italic'); }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [historyIndex, history, selectedCell, cellData, cellFormats, customColumns]);

  const addColumn = () => {
    const name = prompt('Enter new column name:');
    if (name?.trim()) {
      const id = `col_${Date.now()}`;
      setCustomColumns(prev => {
        const next = [...prev, { id, name }];
        commitToHistory(cellData, cellFormats, next);
        return next;
      });
    }
  };

  const removeColumn = (colId: string) => {
    if (!window.confirm('Delete this column? Data will be lost.')) return;
    setCustomColumns(prev => {
      const next = prev.filter(c => c.id !== colId);
      commitToHistory(cellData, cellFormats, next);
      return next;
    });
  };

  // ── Export ──────────────────────────────────────────────────────────────
  const exportSheet = (sheetId: string) => {
    if (!course) return;
    const wb = XLSX.utils.book_new();

    if (sheetId === 'main') {
      if (!reportData) return;
      const courseAssignments = assignments.filter(a => a.courseId === course.id)
        .sort((a, b) => new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime());
      const data = enrolledStudents.map(student => {
        const att = reportData.attendanceByStudent.find(a => a.studentId === student.uid);
        const grade = reportData.internalGrades.find(g => g.studentId === student.uid);
        const row: any = {
          'Roll No': student.studentId || 'N/A', 'Name': student.name,
          'Attendance %': att?.rate || 0, 'Att (6)': grade?.attendanceMarks || 0,
          'MST 1': grade?.msg1 || 0, 'MST 2': grade?.msg2 || 0,
        };
        courseAssignments.forEach(a => {
          const sub = submissions.find(s => s.studentId === student.uid && s.assignmentId === a.id && s.status === 'graded');
          row[a.title] = sub ? (sub.marks ?? '—') : '—';
        });
        row[`Assign. (${maxAssignMarks})`] = grade?.assignmentMarks || 0;
        row[`Final (${config.maxTotalInternal || 40})`] = grade?.totalInternal || 0;
        customColumns.forEach(col => { row[col.name] = cellData[`${student.uid}_${col.id}`] || ''; });
        return row;
      });
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(data), 'Main Sheet');
      XLSX.writeFile(wb, `${course.name}_Main.xlsx`);
    } else {
      const sheet = importedSheets.find(s => s.id === sheetId);
      if (!sheet) return;
      const ws = XLSX.utils.aoa_to_sheet([sheet.headers, ...sheet.rows]);
      XLSX.utils.book_append_sheet(wb, ws, sheet.name.slice(0, 31));
      XLSX.writeFile(wb, `${course.name}_${sheet.name}.xlsx`);
    }
    setShowExportPicker(false);
  };

  // ── Enrolled & sorted ───────────────────────────────────────────────────
  const enrolledStudents = students
    .filter(s => s.courses?.includes(course?.id || ''))
    .sort((a, b) => {
      const aNum = parseInt(a.studentId || '');
      const bNum = parseInt(b.studentId || '');
      if (!isNaN(aNum) && !isNaN(bNum)) return aNum - bNum;
      return (a.studentId || '').localeCompare(b.studentId || '');
    });

  if (!course) return null;

  const activeImportedSheet = importedSheets.find(s => s.id === activeSheetId);

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-[100vw] sm:max-w-[95vw] w-full h-[100vh] sm:h-[95vh] flex flex-col bg-white p-0 overflow-hidden hide-print-modal rounded-none sm:rounded-xl">

        {/* ── Toolbar ── */}
        <DialogHeader className="p-3 border-b border-neutral-200 flex-col sm:flex-row items-start sm:items-center justify-between shadow-sm bg-neutral-50 gap-3 sm:gap-0 print:hidden">
          <div>
            <DialogTitle className="text-lg font-bold flex items-center gap-2 text-neutral-900">
              <FileText className="w-4 h-4 text-indigo-600" />
              Class Spreadsheet
            </DialogTitle>
            <p className="text-[11px] text-neutral-400 font-mono mt-0.5">{course.name} • {saveStatus === 'saving' ? '⏳ Saving...' : saveStatus === 'saved' ? '✓ Saved' : 'Live Autosave'}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            {/* Undo/Redo/Format — only show on main sheet */}
            {activeSheetId === 'main' && (
              <div className="flex items-center bg-white rounded-lg p-1 border border-neutral-200 gap-0.5">
                <Button variant="ghost" size="icon" className="h-7 w-7 rounded" onClick={handleUndo} disabled={historyIndex <= 0}><Undo className="w-3.5 h-3.5 text-neutral-500" /></Button>
                <Button variant="ghost" size="icon" className="h-7 w-7 rounded" onClick={handleRedo} disabled={historyIndex >= history.length - 1}><Redo className="w-3.5 h-3.5 text-neutral-500" /></Button>
                <div className="h-4 w-px bg-neutral-200 mx-1" />
                <Button variant="ghost" size="icon" className={`h-7 w-7 rounded ${selectedCell && cellFormats[`${selectedCell.studentId}_${selectedCell.colId}`]?.bold ? 'bg-neutral-200' : ''}`} onClick={() => toggleFormat('bold')}><Bold className="w-3.5 h-3.5 text-neutral-700" /></Button>
                <Button variant="ghost" size="icon" className={`h-7 w-7 rounded ${selectedCell && cellFormats[`${selectedCell.studentId}_${selectedCell.colId}`]?.italic ? 'bg-neutral-200' : ''}`} onClick={() => toggleFormat('italic')}><Italic className="w-3.5 h-3.5 text-neutral-700" /></Button>
              </div>
            )}

            <input type="file" ref={fileInputRef} accept=".xlsx,.xls" className="hidden" onChange={handleSmartImport} />
            <div className="relative group">
              <Button
                variant="outline" size="sm"
                onClick={() => fileInputRef.current?.click()}
                disabled={isAnalysing}
                className="gap-2 h-8 bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100 font-semibold text-xs disabled:opacity-60"
              >
                {isAnalysing
                  ? <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Analysing…</>
                  : <><Upload className="w-3.5 h-3.5" /> Import</>}
              </Button>
              {/* Dark tooltip — drops DOWN over the table, not clipped by overflow-hidden */}
              <div className="absolute top-full right-0 mt-2 w-72 bg-neutral-900 text-white text-xs p-3 rounded-xl opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all z-[200] pointer-events-none shadow-2xl">
                <div className="flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <p>Imported files appear as new sheet tabs below — they do <strong className="text-red-400 font-bold">NOT</strong> overwrite grades. File must have a <code className="bg-neutral-800 px-1.5 py-0.5 rounded text-emerald-300 font-mono border border-neutral-700">Roll No</code> column.</p>
                </div>
              </div>
            </div>

            {/* Export — picker if multiple sheets */}
            <div className="relative">
              <Button variant="outline" size="sm"
                className="gap-2 h-8 text-xs font-semibold"
                onClick={() => importedSheets.length > 0 ? setShowExportPicker(p => !p) : exportSheet('main')}>
                <Download className="w-3.5 h-3.5 text-indigo-600" />
                Export
                {importedSheets.length > 0 && <ChevronDown className="w-3 h-3 ml-0.5" />}
              </Button>
              {showExportPicker && (
                <div className="absolute right-0 top-full mt-1 w-52 bg-white border border-neutral-200 rounded-xl shadow-xl z-50 overflow-hidden">
                  <p className="text-[10px] text-neutral-400 font-bold uppercase tracking-widest px-3 pt-2 pb-1">Select Sheet to Export</p>
                  <button onClick={() => exportSheet('main')}
                    className="w-full text-left px-3 py-2 text-sm font-semibold text-indigo-700 hover:bg-indigo-50 flex items-center gap-2">
                    <FileText className="w-3.5 h-3.5" /> Main Sheet
                  </button>
                  {importedSheets.map(s => (
                    <button key={s.id} onClick={() => exportSheet(s.id)}
                      className="w-full text-left px-3 py-2 text-sm text-neutral-700 hover:bg-neutral-50 flex items-center gap-2">
                      <FileText className="w-3.5 h-3.5 text-neutral-400" /> {s.name}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <Button variant="outline" size="sm" onClick={() => window.print()} className="gap-2 h-8 text-xs hidden sm:flex">
              <Printer className="w-3.5 h-3.5 text-blue-600" /> Print
            </Button>
          </div>
        </DialogHeader>

        {/* ── Rate-limit warning banner ── */}
        {rateLimitError && (
          <div className="flex items-center gap-3 px-4 py-2.5 bg-amber-50 border-b border-amber-200 text-amber-800 text-sm print:hidden">
            <Clock className="w-4 h-4 text-amber-500 shrink-0" />
            <span className="flex-1 font-medium">{rateLimitError}</span>
            {rateLimitCountdown > 0 && (
              <span className="font-mono text-xs bg-amber-100 text-amber-700 border border-amber-200 px-2 py-0.5 rounded-full">
                {rateLimitCountdown}s
              </span>
            )}
            <button
              onClick={() => { setRateLimitError(null); setRateLimitCountdown(0); }}
              className="text-amber-400 hover:text-amber-600 transition-colors"
              aria-label="Dismiss"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* ── Table area ── */}
        <div className="flex-1 overflow-auto bg-neutral-50/50 print:bg-white" onClick={() => showExportPicker && setShowExportPicker(false)}>
          {isLoading || !reportData ? (
            <div className="flex items-center justify-center h-full">
              <Loader2 className="w-7 h-7 text-indigo-500 animate-spin" />
            </div>
          ) : activeImportedSheet ? (
            /* ── Imported Sheet View ── */
            <div className="bg-white border border-neutral-200 shadow-sm overflow-x-auto m-2 sm:m-4 rounded-lg">

              {/* Legend bar for Org sheets */}
              {!activeImportedSheet.isRaw && (
                <div className="flex items-center gap-4 px-4 py-2 bg-neutral-50 border-b border-neutral-200 text-[11px] text-neutral-500">
                  <span className="flex items-center gap-1.5">
                    <span className="inline-block w-3 h-3 rounded bg-yellow-100 border border-yellow-300" />
                    Editable
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="inline-block w-3 h-3 rounded bg-teal-100 border border-teal-300" />
                    <span className="font-mono text-[10px] font-bold text-teal-600">fx</span>
                    Auto-calculated (read-only)
                  </span>
                  {activeImportedSheet.hasEdits && (
                    <span className="ml-auto flex items-center gap-1 text-amber-600 font-semibold">
                      ✏️ Unsaved edits — will auto-save
                    </span>
                  )}
                </div>
              )}

              {activeImportedSheet.rows.length === 0 ? (
                <div className="flex items-center justify-center py-20 text-neutral-400 font-medium">This sheet is empty.</div>
              ) : (
                <>
                  {/* ── Lectures Delivered global setter ─────────────────────────── */}
                  {(() => {
                    const ldIdx = activeImportedSheet.headers.indexOf('Lectures Delivered');
                    if (ldIdx === -1 || activeImportedSheet.isRaw) return null;
                    const applyToAll = (val: string) => {
                      if (!val.trim()) return;
                      activeImportedSheet.rows.forEach((_, ri) => {
                        handleImportedCellChange(activeImportedSheet.id, ri, ldIdx, val);
                      });
                    };
                    return (
                      <div className="flex items-center gap-3 px-4 py-2.5 bg-indigo-50 border-b border-indigo-200">
                        <span className="text-[11px] font-bold text-indigo-600 uppercase tracking-widest whitespace-nowrap">
                          📊 Lectures Delivered
                        </span>
                        <span className="text-[11px] text-indigo-400">(same for all students)</span>
                        <input
                          type="number" min="0"
                          placeholder="Enter total…"
                          value={lectDeliveredGlobal}
                          onChange={e => setLectDeliveredGlobal(e.target.value)}
                          onKeyDown={e => {
                            if (e.key === 'Enter') { applyToAll(lectDeliveredGlobal); e.currentTarget.blur(); }
                          }}
                          className="w-28 px-2.5 py-1 rounded-lg border border-indigo-300 bg-white text-sm font-mono
                                     text-indigo-900 outline-none focus:ring-2 focus:ring-indigo-400 text-center"
                        />
                        <button
                          onClick={() => applyToAll(lectDeliveredGlobal)}
                          disabled={!lectDeliveredGlobal.trim()}
                          className="px-3 py-1 text-xs font-bold rounded-lg bg-indigo-600 text-white
                                     hover:bg-indigo-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                        >
                          Apply to all rows ✓
                        </button>
                        <span className="text-[10px] text-indigo-400 ml-1">or edit cells individually below</span>
                      </div>
                    );
                  })()}

                  <table className="w-full border-collapse whitespace-nowrap text-xs sm:text-sm">
                  <thead>
                    <tr className="border-b-2 border-neutral-200 text-left">
                      <th className="bg-neutral-100 border-r border-neutral-200 p-2 text-center text-neutral-400 w-10 font-semibold print:hidden">#</th>
                      {activeImportedSheet.headers.map((h, i) => {
                        const isLocked = activeImportedSheet.isRaw || LOCKED_COLUMN_NAMES.has(h);
                        return (
                          <th key={i} className={`border-r border-neutral-200 p-2 font-bold min-w-[110px] ${
                            isLocked && !activeImportedSheet.isRaw
                              ? 'bg-teal-50 text-teal-700'
                              : h === 'Lectures Delivered' ? 'bg-indigo-50 text-indigo-700'
                              : 'bg-neutral-50 text-neutral-700'
                          }`}>
                            <div className="flex items-center gap-1.5">
                              {isLocked && !activeImportedSheet.isRaw && (
                                <span className="text-[9px] bg-teal-100 text-teal-600 px-1 py-px rounded font-mono font-bold border border-teal-200">fx</span>
                              )}
                              {h}
                            </div>
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {activeImportedSheet.rows.map((row, ri) => (
                      <tr key={ri} className={`border-b border-neutral-100 ${
                        ri % 2 === 0 ? 'bg-white' : 'bg-neutral-50/30'
                      } hover:bg-yellow-50/30 transition-colors`}>
                        <td className="border-r border-neutral-100 p-2 text-center text-[10px] text-neutral-400 print:hidden">{ri + 1}</td>
                        {activeImportedSheet.headers.map((h, ci) => {
                          const isLocked = activeImportedSheet.isRaw || LOCKED_COLUMN_NAMES.has(h);
                          const val = row[ci] ?? '';

                          if (isLocked) {
                            return (
                              <td key={ci} className={`border-r border-neutral-100 p-2 font-mono text-xs sm:text-sm ${
                                LOCKED_COLUMN_NAMES.has(h) && !activeImportedSheet.isRaw
                                  ? 'bg-teal-50/60 text-teal-800 font-semibold'
                                  : 'text-neutral-800'
                              }`}>
                                {val}
                              </td>
                            );
                          }

                          return (
                            <td key={ci} className="border-r border-neutral-100 p-0">
                              <input
                                key={String(val)}
                                type="text"
                                defaultValue={String(val)}
                                data-row={ri}
                                data-col={ci}
                                data-sheetid={activeImportedSheet.id}
                                onBlur={e => handleImportedCellChange(
                                  activeImportedSheet.id, ri, ci, e.target.value
                                )}
                                onKeyDown={e => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    // Commit current cell first
                                    handleImportedCellChange(activeImportedSheet.id, ri, ci, e.currentTarget.value);
                                    // Move focus to the next row, same column
                                    const next = document.querySelector<HTMLInputElement>(
                                      `input[data-row="${ri + 1}"][data-col="${ci}"][data-sheetid="${activeImportedSheet.id}"]`
                                    );
                                    next?.focus();
                                    next?.select();
                                  }
                                }}
                                className={`w-full min-h-[34px] px-2 bg-transparent outline-none
                                           text-center font-mono text-neutral-800 text-xs sm:text-sm
                                           focus:ring-2 focus:ring-inset focus:ring-amber-400
                                           ${ h === 'Lectures Delivered' ? 'focus:bg-indigo-50' : 'focus:bg-yellow-50' }`}
                              />
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
                </>
              )}
            </div>
          ) : (
            /* ── Main Grade Sheet ── */
            <div className="bg-white border border-neutral-200 shadow-sm overflow-x-auto m-2 sm:m-4 rounded-lg print:border-none print:shadow-none print:m-0">
              {(() => {
                const courseAssignments = assignments
                  .filter(a => a.courseId === course.id)
                  .sort((a, b) => new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime());

                const getAssignmentMark = (studentId: string, assignmentId: string): number | null => {
                  const sub = submissions.find(s => s.studentId === studentId && s.assignmentId === assignmentId && s.status === 'graded');
                  return sub ? (sub.marks ?? null) : null;
                };

                const getAssignScore = (studentId: string): number => {
                  if (courseAssignments.length === 0) return 0;
                  const marks = courseAssignments.map(a => getAssignmentMark(studentId, a.id)).filter((m): m is number => m !== null);
                  if (marks.length === 0) return 0;
                  return Math.min(maxAssignMarks, Math.round((marks.reduce((s, m) => s + m, 0) / courseAssignments.length) * 10) / 10);
                };

                return (
                  <table className="w-full border-collapse whitespace-nowrap text-xs sm:text-sm">
                    <thead>
                      <tr className="bg-neutral-50 border-b border-neutral-200 text-left">
                        <th className="border-r border-neutral-200 p-2 text-center text-neutral-400 font-semibold w-10 print:hidden">#</th>
                        <th className="border-r border-neutral-200 p-2 font-bold text-neutral-700 min-w-[90px]">Roll No</th>
                        <th className="border-r border-neutral-200 p-2 font-bold text-neutral-700 min-w-[150px]">Student Name</th>
                        <th className="border-r border-neutral-200 p-2 font-bold text-neutral-700 text-center">Att. %</th>
                        <th className="border-r border-neutral-200 p-2 font-bold text-neutral-700 text-center">Att (6)</th>
                        <th className="border-r border-neutral-200 p-2 font-bold text-neutral-700 text-center">MST 1</th>
                        <th className="border-r border-neutral-200 p-2 font-bold text-neutral-700 text-center">MST 2</th>
                        {courseAssignments.map(a => (
                          <th key={a.id} className="border-r border-neutral-200 p-2 font-semibold text-neutral-700 text-center min-w-[90px]" title={a.title}>
                            <span className="block max-w-[88px] truncate">{a.title}</span>
                          </th>
                        ))}
                        <th className="border-r border-neutral-200 p-2 font-bold text-neutral-700 text-center">Assign. ({maxAssignMarks})</th>
                        <th className="border-r border-neutral-800 p-2 font-bold text-primary text-center bg-primary/5">Final ({config.maxTotalInternal || 40})</th>
                        {customColumns.map(col => (
                          <th key={col.id} className="border-r border-neutral-200 p-2 font-semibold text-neutral-700 text-center group relative min-w-[100px]">
                            {col.name}
                            <button onClick={() => removeColumn(col.id)}
                              className="absolute right-1 top-1.5 opacity-0 group-hover:opacity-100 text-red-400 hover:text-red-600 p-0.5 rounded print:hidden">
                              <X className="w-3 h-3" />
                            </button>
                          </th>
                        ))}
                        <th className="bg-neutral-50 p-2 print:hidden">
                          <Button variant="ghost" size="sm" onClick={addColumn} className="h-6 text-[10px] gap-1 text-neutral-600 hover:bg-neutral-100 font-semibold">
                            <Plus className="w-3 h-3" /> Add Col
                          </Button>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {enrolledStudents.map((student, idx) => {
                        const grade = reportData!.internalGrades.find(g => g.studentId === student.uid);
                        const att = reportData!.attendanceByStudent.find(a => a.studentId === student.uid);
                        const assignScore = getAssignScore(student.uid);

                        return (
                          <tr key={student.uid} className="border-b border-neutral-100 hover:bg-neutral-50/50 transition-colors print:break-inside-avoid">
                            <td className="border-r border-neutral-200 p-2 text-center text-[10px] text-neutral-400 bg-neutral-50 print:hidden">{idx + 1}</td>
                            <td className="border-r border-neutral-200 p-2 font-mono text-neutral-600 text-[10px] sm:text-xs">{student.studentId || 'N/A'}</td>
                            <td className="border-r border-neutral-200 p-2 font-medium text-neutral-900">{student.name}</td>

                            {/* Att % */}
                            <td className="border-r border-neutral-200 p-2 text-center text-neutral-600 font-mono">{att?.rate || 0}%</td>

                            {/* Att(6) — editable */}
                            <td className="border-r border-neutral-200 p-0 bg-yellow-50/30">
                              <input type="number" min="0" max="6"
                                className="w-full min-h-[34px] bg-transparent outline-none px-2 text-center focus:ring-2 focus:ring-inset focus:ring-primary font-mono text-neutral-800 text-xs sm:text-sm"
                                defaultValue={grade?.attendanceMarks || 0}
                                onBlur={e => onUpdateGrade(student.uid, 'attendanceMarks', parseInt(e.target.value) || 0)} />
                            </td>
                            {/* MST1 */}
                            <td className="border-r border-neutral-200 p-0 bg-yellow-50/30">
                              <input type="number" min="0"
                                className="w-full min-h-[34px] bg-transparent outline-none px-2 text-center focus:ring-2 focus:ring-inset focus:ring-primary font-mono text-neutral-800 text-xs sm:text-sm"
                                defaultValue={grade?.msg1 || 0}
                                onBlur={e => onUpdateGrade(student.uid, 'msg1', parseInt(e.target.value) || 0)} />
                            </td>
                            {/* MST2 */}
                            <td className="border-r border-neutral-200 p-0 bg-yellow-50/30">
                              <input type="number" min="0"
                                className="w-full min-h-[34px] bg-transparent outline-none px-2 text-center focus:ring-2 focus:ring-inset focus:ring-primary font-mono text-neutral-800 text-xs sm:text-sm"
                                defaultValue={grade?.msg2 || 0}
                                onBlur={e => onUpdateGrade(student.uid, 'msg2', parseInt(e.target.value) || 0)} />
                            </td>
                            {/* Per-assignment read-only */}
                            {courseAssignments.map(a => {
                              const mark = getAssignmentMark(student.uid, a.id);
                              const sub = submissions.find(s => s.studentId === student.uid && s.assignmentId === a.id);
                              return (
                                <td key={a.id} className="border-r border-neutral-200 p-2 text-center font-mono text-xs sm:text-sm">
                                  {mark !== null
                                    ? <span className="text-neutral-800 font-semibold">{mark}</span>
                                    : sub
                                      ? <span className="text-[10px] text-amber-600 bg-amber-50 px-1.5 py-0.5 rounded-full font-medium">pending</span>
                                      : <span className="text-neutral-300">—</span>}
                                </td>
                              );
                            })}
                            {/* Assign. */}
                            <td className="border-r border-neutral-200 p-0 bg-yellow-50/30">
                              <input type="number" min="0" max="10" step="0.1"
                                key={`${student.uid}_as_${assignScore}`}
                                className="w-full min-h-[34px] bg-transparent outline-none px-2 text-center focus:ring-2 focus:ring-inset focus:ring-primary font-mono text-neutral-800 text-xs sm:text-sm"
                                defaultValue={assignScore}
                                onBlur={e => onUpdateGrade(student.uid, 'assignmentMarks', parseFloat(e.target.value) || 0)} />
                            </td>
                            {/* Final */}
                            <td className="border-r border-neutral-800 p-2 text-center font-bold text-primary bg-primary/5 text-xs sm:text-sm">{grade?.totalInternal || 0}</td>
                            {/* Custom cols */}
                            {customColumns.map(col => {
                              const cellKey = `${student.uid}_${col.id}`;
                              const fmt = cellFormats[cellKey] || {};
                              return (
                                <td key={col.id} className="border-r border-neutral-200 p-0 hover:bg-white transition-colors">
                                  <input type="text"
                                    value={cellData[cellKey] || ''}
                                    onFocus={() => setSelectedCell({ studentId: student.uid, colId: col.id })}
                                    onChange={e => handleCellChange(student.uid, col.id, e.target.value)}
                                    onBlur={handleCellBlur}
                                    style={{ fontWeight: fmt.bold ? 'bold' : 'normal', fontStyle: fmt.italic ? 'italic' : 'normal' }}
                                    className="w-full min-h-[34px] bg-transparent outline-none px-2 text-center focus:ring-2 focus:ring-inset focus:ring-primary font-mono text-neutral-800 text-xs sm:text-sm" />
                                </td>
                              );
                            })}
                            <td className="print:hidden" />
                          </tr>
                        );
                      })}
                      {enrolledStudents.length === 0 && (
                        <tr><td colSpan={99} className="text-center py-16 text-neutral-400 font-medium">No students enrolled in this course yet.</td></tr>
                      )}
                    </tbody>
                  </table>
                );
              })()}
            </div>
          )}
        </div>

        {/* ── Sheet tabs at bottom ── */}
        <div className="flex items-center gap-0 border-t border-neutral-200 bg-neutral-50 px-2 py-1 overflow-x-auto print:hidden">
          {/* Main tab */}
          <button
            onClick={() => setActiveSheetId('main')}
            className={`flex items-center gap-2 px-4 py-1.5 text-xs font-semibold rounded-t-lg border border-b-0 transition-all mr-1 ${activeSheetId === 'main'
              ? 'bg-white border-neutral-300 text-indigo-700 shadow-sm'
              : 'bg-neutral-100 border-transparent text-neutral-500 hover:text-neutral-700'}`}>
            <FileText className="w-3 h-3" /> Main Sheet
          </button>

          {/* Imported sheet tabs */}
          {importedSheets.map(sheet => (
            <button
              key={sheet.id}
              onClick={() => setActiveSheetId(sheet.id)}
              className={`flex items-center gap-2 px-3 py-1.5 text-xs font-semibold rounded-t-lg border border-b-0 transition-all mr-1 group ${
                activeSheetId === sheet.id
                  ? 'bg-white border-neutral-300 text-neutral-800 shadow-sm'
                  : 'bg-neutral-100 border-transparent text-neutral-400 hover:text-neutral-700'
              }`}
            >
              {sheet.isRaw
                ? <Lock className="w-3 h-3 text-amber-500 shrink-0" />
                : <FileText className="w-3 h-3 shrink-0" />}
              <span className="max-w-[120px] truncate">{sheet.name}</span>
              {/* Edited badge — shows when teacher has manually changed values */}
              {sheet.hasEdits && !sheet.isRaw && (
                <span className="text-[9px] bg-amber-100 text-amber-600 border border-amber-200 px-1 py-px rounded font-bold leading-none shrink-0">
                  ✏️
                </span>
              )}
              {/* Raw sheets cannot be deleted individually */}
              {!sheet.isRaw && (
                <span
                  onClick={e => { e.stopPropagation(); deleteSheet(sheet.id); }}
                  className="opacity-0 group-hover:opacity-100 ml-1 text-neutral-400 hover:text-red-500 transition-all cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </span>
              )}
            </button>
          ))}

          <button
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs text-neutral-400 hover:text-indigo-600 transition-colors ml-1">
            <Plus className="w-3 h-3" /> Import sheet
          </button>
        </div>

        {/* ── Import Mapping Modal (elder-child confirmation gate) ── */}
        {pendingImport && (
          <ImportMappingModal
            isOpen={!!pendingImport}
            fileName={pendingImport.fileName}
            pipelineResult={pendingImport.pipelineResult}
            onConfirm={handleConfirmImport}
            onCancel={() => setPendingImport(null)}
            onReanalyse={handleReanalyse}
          />
        )}

      </DialogContent>
    </Dialog>
  );
}
