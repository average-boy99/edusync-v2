import { useState, useMemo, useEffect } from 'react';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import {
  Brain, Sparkles, AlertCircle, CheckCircle2,
  Lock, ArrowRight, Info, ChevronDown, TableProperties, X,
} from 'lucide-react';
import {
  ColumnMapping, STANDARD_FIELDS, FORMULA_COLUMNS, PipelineResult,
  runImportPipeline,
} from '../lib/spreadsheetAI';

interface ImportMappingModalProps {
  isOpen: boolean;
  fileName: string;
  pipelineResult: PipelineResult;
  onConfirm: (confirmedMappings: ColumnMapping[]) => void;
  onCancel: () => void;
  /** Called when teacher picks a different header row — triggers re-analysis */
  onReanalyse: (newHeaderRowIndex: number) => Promise<void>;
}

// ─── Importance → visual styles ──────────────────────────────────────────────
const IMP = {
  critical: {
    row:    'border-red-200 bg-red-50/60',
    label:  'bg-red-100 text-red-700 border-red-300',
    select: 'border-red-300 bg-red-50 text-red-800 focus:ring-red-400',
  },
  support: {
    row:    'border-amber-200 bg-amber-50/40',
    label:  'bg-amber-100 text-amber-700 border-amber-300',
    select: 'border-amber-300 bg-amber-50 text-amber-800 focus:ring-amber-400',
  },
  derived: {
    row:    'border-emerald-200 bg-emerald-50/40',
    label:  'bg-emerald-100 text-emerald-700 border-emerald-300',
    select: 'border-emerald-300 bg-emerald-50 text-emerald-800 focus:ring-emerald-400',
  },
} as const;

const SRC = {
  local: { text: '🧠 Local',      cls: 'bg-blue-100   text-blue-700   border-blue-300'   },
  ai:    { text: '🤖 Gemini AI',  cls: 'bg-purple-100 text-purple-700 border-purple-300' },
  none:  { text: '⚪ Undetected', cls: 'bg-neutral-100 text-neutral-500 border-neutral-200' },
} as const;

const confColor = (c: number) =>
  c >= 0.85 ? 'text-emerald-600' : c >= 0.65 ? 'text-amber-500' : 'text-red-500';

export default function ImportMappingModal({
  isOpen, fileName, pipelineResult, onConfirm, onCancel, onReanalyse,
}: ImportMappingModalProps) {
  const [mappings, setMappings] = useState<ColumnMapping[]>(pipelineResult.mappings);
  const [showRowPicker, setShowRowPicker] = useState(false);
  const [isReanalysing, setIsReanalysing] = useState(false);

  // Keep mappings in sync when pipelineResult changes (after re-analyse)
  useEffect(() => {
    setMappings(pipelineResult.mappings);
  }, [pipelineResult]);

  const updateMapping = (rawHeader: string, val: string) =>
    setMappings(prev =>
      prev.map(m => m.rawHeader === rawHeader ? { ...m, standardField: val || null } : m),
    );

  const presentFields = useMemo(
    () => new Set(mappings.filter(m => m.standardField).map(m => m.standardField!)),
    [mappings],
  );

  const activeFx = FORMULA_COLUMNS.filter(fc =>
    fc.dependsOn.every(d => presentFields.has(d)),
  );

  const criticalFields = STANDARD_FIELDS.filter(sf => sf.importance === 'critical');
  const mappedCritical = criticalFields.filter(sf => presentFields.has(sf.name)).length;
  const isReady        = mappedCritical > 0;

  // ── Header row picker ───────────────────────────────────────────────────────
  const previewRows = pipelineResult.allRows.slice(0, 15);
  const maxCols     = previewRows.length === 0
    ? 0
    : Math.min(8, Math.max(...previewRows.map(r => r?.length ?? 0)));

  const handlePickRow = async (rowIdx: number) => {
    setShowRowPicker(false);
    setIsReanalysing(true);
    try {
      await onReanalyse(rowIdx);
    } finally {
      setIsReanalysing(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={open => !open && onCancel()}>
      <DialogContent
        style={{ maxWidth: 'min(96vw, 960px)', width: '96vw' }}
        className="flex flex-col max-h-[92vh] bg-white p-0 overflow-hidden rounded-2xl border-0 shadow-2xl"
      >

        {/* ── Gradient header ──────────────────────────────────────────────── */}
        <div className="bg-gradient-to-br from-indigo-600 via-indigo-700 to-purple-700 px-7 pt-5 pb-4 shrink-0">
          <div className="flex items-start gap-3 mb-3">
            <div className="w-11 h-11 rounded-xl bg-white/15 border border-white/20 flex items-center justify-center shrink-0">
              {pipelineResult.needsAI
                ? <Sparkles className="w-5 h-5 text-white" />
                : <Brain    className="w-5 h-5 text-white" />}
            </div>
            <div className="flex-1">
              <DialogTitle className="text-xl font-bold text-white leading-tight">
                Smart Import Analysis
              </DialogTitle>
              <p className="text-indigo-200 text-sm mt-0.5">
                {pipelineResult.needsAI ? '🤖 Gemini AI' : '🧠 Local Model'}{' '}analysed{' '}
                <span className="text-white font-semibold">"{fileName}"</span>
              </p>
            </div>
          </div>

          {/* Detection bar */}
          <div className="flex items-center justify-between gap-2 text-sm text-indigo-100
                          bg-white/10 border border-white/15 rounded-lg px-4 py-2 mb-3">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-indigo-300" />
              <span>
                Header detected at&nbsp;
                <strong className="text-white">row {pipelineResult.headerRowIndex + 1}</strong>
                {pipelineResult.headerRowIndex > 0 && (
                  <>&nbsp;({pipelineResult.headerRowIndex} intro row{pipelineResult.headerRowIndex > 1 ? 's' : ''} skipped)</>
                )}
                &nbsp;·&nbsp;
                <strong className="text-white">{pipelineResult.dataRows.length}</strong> data rows
                &nbsp;·&nbsp;
                <strong className="text-white">{pipelineResult.headers.length}</strong> columns found
              </span>
            </div>

            {/* ── Manual header row picker button ── */}
            <button
              onClick={() => setShowRowPicker(p => !p)}
              disabled={isReanalysing}
              className="flex items-center gap-1.5 text-xs font-semibold bg-white/20
                         hover:bg-white/30 text-white px-3 py-1.5 rounded-lg border
                         border-white/30 transition-all shrink-0 disabled:opacity-60"
            >
              <TableProperties className="w-3.5 h-3.5" />
              {isReanalysing ? 'Re-analysing…' : 'Change header row'}
            </button>
          </div>

          {/* ── Row picker panel ─────────────────────────────────────────── */}
          {showRowPicker && (
            <div className="mb-3 bg-white rounded-xl border border-white/20 overflow-hidden">
              <div className="flex items-center justify-between px-4 py-2 bg-neutral-50 border-b border-neutral-200">
                <p className="text-xs font-bold text-neutral-600 uppercase tracking-widest">
                  Click the correct header row
                </p>
                <button onClick={() => setShowRowPicker(false)} className="text-neutral-400 hover:text-neutral-700">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="overflow-x-auto max-h-64">
                <table className="w-full text-xs border-collapse">
                  <tbody>
                    {previewRows.map((row, ri) => {
                      const isCurrent = ri === pipelineResult.headerRowIndex;
                      return (
                        <tr
                          key={ri}
                          onClick={() => handlePickRow(ri)}
                          className={`group cursor-pointer border-b transition-colors
                            ${isCurrent
                              ? 'bg-indigo-50 border-l-[3px] border-l-indigo-500'
                              : 'hover:bg-emerald-50 border-l-[3px] border-l-transparent hover:border-l-emerald-400'
                            }`}
                        >
                          {/* Row number — always visible, never blank */}
                          <td className="px-3 py-2.5 font-mono text-neutral-400 text-[10px] w-8 text-right shrink-0 select-none">
                            {ri + 1}
                          </td>

                          {/* Data cells — guaranteed min height even if empty */}
                          {Array.from({ length: maxCols }, (_, ci) => (
                            <td
                              key={ci}
                              className="px-3 py-2.5 border-r border-neutral-100 font-mono
                                         text-neutral-700 max-w-[110px] truncate min-w-[60px]"
                            >
                              {row?.[ci] != null && row[ci] !== '' ? String(row[ci]) : (
                                <span className="text-neutral-300 select-none">·</span>
                              )}
                            </td>
                          ))}

                          {/* Action badge */}
                          <td className="px-3 py-2.5 shrink-0 w-24 text-right">
                            {isCurrent ? (
                              <span className="text-[10px] font-bold text-indigo-600 bg-indigo-100 px-2 py-0.5 rounded-full">
                                ✓ Current
                              </span>
                            ) : (
                              <span className="text-[10px] text-white font-bold bg-emerald-500
                                               px-2 py-0.5 rounded-full opacity-0 group-hover:opacity-100
                                               transition-opacity whitespace-nowrap">
                                Select →
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <p className="text-[11px] text-neutral-400 px-4 py-2 bg-neutral-50 border-t border-neutral-200">
                Showing first {previewRows.length} rows · highlighted row is currently selected
              </p>
            </div>
          )}

          {/* Critical field pills */}
          <div className="flex flex-wrap gap-2">
            {criticalFields.map(sf => {
              const ok = presentFields.has(sf.name);
              return (
                <span key={sf.name}
                  className={`inline-flex items-center gap-1.5 text-xs font-semibold
                               px-3 py-1 rounded-full border ${
                    ok ? 'bg-white/20 text-white border-white/30'
                       : 'bg-red-400/20 text-red-200 border-red-400/30'
                  }`}>
                  {ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                  {sf.name}
                </span>
              );
            })}
          </div>
        </div>

        {/* ── Body (scrollable) ─────────────────────────────────────────────── */}
        <div className="flex-1 overflow-y-auto px-7 py-5 space-y-2.5">

          {/* Table header labels */}
          <div className="grid gap-4 px-1 mb-1"
               style={{ gridTemplateColumns: '2fr 28px 2.5fr 80px 130px' }}>
            {['Your Column', '', 'Standard Field', 'Conf.', 'Source'].map((h, i) => (
              <span key={i} className="text-[11px] font-bold uppercase tracking-widest text-neutral-400 text-center first:text-left">
                {h}
              </span>
            ))}
          </div>

          {/* Mapping rows */}
          {mappings.map(m => {
            const sf  = STANDARD_FIELDS.find(f => f.name === m.standardField);
            const imp = (sf?.importance ?? 'support') as keyof typeof IMP;
            const src = SRC[m.source];
            const conf = Math.round(m.confidence * 100);

            return (
              <div key={m.rawHeader}
                   className={`grid gap-4 items-center px-4 py-3 rounded-xl border transition-all ${
                     m.standardField ? IMP[imp].row : 'border-dashed border-neutral-200 bg-neutral-50/60'
                   }`}
                   style={{ gridTemplateColumns: '2fr 28px 2.5fr 80px 130px' }}>

                {/* Raw header */}
                <div className="font-mono text-sm font-semibold text-neutral-800
                                bg-white border border-neutral-200 rounded-lg px-3 py-2
                                shadow-sm break-all leading-snug">
                  "{m.rawHeader}"
                </div>

                {/* Arrow */}
                <div className="flex justify-center">
                  <ArrowRight className="w-5 h-5 text-neutral-300" />
                </div>

                {/* Dropdown */}
                <div className="relative">
                  <select
                    value={m.standardField ?? ''}
                    onChange={e => updateMapping(m.rawHeader, e.target.value)}
                    className={`w-full text-sm font-semibold rounded-lg pl-3 pr-8 py-2
                                border appearance-none cursor-pointer shadow-sm
                                focus:outline-none focus:ring-2 transition-all ${
                      sf ? IMP[imp].select
                         : 'border-neutral-300 bg-white text-neutral-600 focus:ring-neutral-300'
                    }`}
                  >
                    <option value="">(Skip / Ignore)</option>
                    {STANDARD_FIELDS.map(f => (
                      <option key={f.name} value={f.name}>
                        {f.name}  [{f.importance}]
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="absolute right-2.5 top-1/2 -translate-y-1/2 w-4 h-4
                                          pointer-events-none text-neutral-400" />
                </div>

                {/* Confidence */}
                <div className="text-center">
                  {m.standardField
                    ? <span className={`text-sm font-bold tabular-nums ${confColor(m.confidence)}`}>{conf}%</span>
                    : <span className="text-neutral-300">—</span>}
                </div>

                {/* Source badge */}
                <div className="flex justify-center">
                  <span className={`text-xs font-semibold px-3 py-1 rounded-full border whitespace-nowrap ${src.cls}`}>
                    {src.text}
                  </span>
                </div>
              </div>
            );
          })}

          {/* Formula columns */}
          {activeFx.length > 0 && (
            <div className="mt-2 p-4 bg-emerald-50 border border-emerald-200 rounded-xl">
              <p className="text-sm font-bold text-emerald-700 mb-2 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4" />
                Auto-generated formula columns
              </p>
              {activeFx.map(fc => (
                <div key={fc.name} className="flex items-center gap-3 text-sm text-emerald-700 mb-1">
                  <code className="font-mono font-bold bg-emerald-100 border border-emerald-200 px-2.5 py-1 rounded-lg">
                    {fc.name}
                  </code>
                  <span className="text-emerald-400 font-bold">=</span>
                  <span>{fc.description}</span>
                  <span className="ml-auto text-xs px-2 py-0.5 bg-emerald-100 border border-emerald-200
                                   text-emerald-600 rounded-full font-semibold">🟢 DERIVED</span>
                </div>
              ))}
            </div>
          )}

          {/* Two-tab notice */}
          <div className="flex items-start gap-3 p-4 bg-amber-50 border border-amber-200 rounded-xl">
            <Lock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <p className="text-sm text-amber-700 leading-relaxed">
              <strong>Two tabs will be created:</strong> A locked <strong>[Raw]</strong> tab preserving
              your original data exactly as uploaded, and an <strong>[Org]</strong> tab with normalised
              columns + formula fields (like <em>Final MST</em>) applied to every row.
            </p>
          </div>

          {/* Learning notice */}
          <div className="flex items-start gap-3 p-4 bg-blue-50 border border-blue-200 rounded-xl">
            <Info className="w-4 h-4 text-blue-500 shrink-0 mt-0.5" />
            <p className="text-sm text-blue-600 leading-relaxed">
              <strong>Your local model is learning.</strong> Every import you confirm trains the local
              brain. Next time you import a file with similar column names, it will be handled
              automatically — no AI call needed.
            </p>
          </div>

        </div>

        {/* ── Footer ───────────────────────────────────────────────────────── */}
        <div className="flex items-center justify-between px-7 py-4
                        border-t border-neutral-100 bg-neutral-50/80 shrink-0">
          <div className="flex items-center gap-2 text-sm text-neutral-500">
            <span className={`text-base font-bold leading-none ${
              mappedCritical === criticalFields.length ? 'text-emerald-600' : 'text-amber-600'
            }`}>
              {mappedCritical}/{criticalFields.length}
            </span>
            critical fields mapped
          </div>

          <div className="flex items-center gap-3">
            <Button variant="outline" size="sm" onClick={onCancel}
              className="h-10 px-6 text-sm rounded-lg">
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={!isReady || isReanalysing}
              onClick={() => onConfirm(mappings)}
              className="h-10 px-6 text-sm rounded-lg font-semibold gap-2
                         bg-indigo-600 hover:bg-indigo-700 text-white
                         disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <CheckCircle2 className="w-4 h-4" />
              Confirm &amp; Import
            </Button>
          </div>
        </div>

      </DialogContent>
    </Dialog>
  );
}
