import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Database,
  FileSpreadsheet,
  Info,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
  XCircle
} from 'lucide-react';
import {
  computeLiveConsumableMetrics,
  getConsumableMasters,
  getItemUsageSummary,
  getRawMaterialMasters,
  getStandardForItem,
  getStandardProcessLabels,
  isConsumableMaterial,
  resolveConsumableInventoryPool
} from '../engine';
import { PROCESS_TYPES } from '../seed';
import type {
  ConfigSubTab,
  ERPState,
  ItemMaster,
  MaterialStandard,
  RouteId,
  StandardConsumableNorm,
  ToastMessage
} from '../types';
import { fmtCurr, fmtNum } from '../utils';

export interface NumericInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'onChange'> {
  value: number | string | undefined | null;
  onValueChange: (val: number) => void;
  emptyWhenZero?: boolean;
}

export const NumericInput: React.FC<NumericInputProps> = ({
  value,
  onValueChange,
  emptyWhenZero = true,
  placeholder,
  onFocus,
  onBlur,
  min,
  max,
  readOnly,
  disabled,
  required,
  ...rest
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const allowNegative = min === undefined || Number(min) < 0;

  const formatPropValue = (v: number | string | undefined | null): string => {
    if (v === '' || v === null || v === undefined) return '';
    const num = Number(v);
    if (!Number.isFinite(num)) return '';
    if (num === 0 && emptyWhenZero && !readOnly && !disabled) return '';
    return String(v);
  };

  const [focused, setFocused] = useState(false);
  const [text, setText] = useState<string>(() => formatPropValue(value));

  const syncValidity = (el: HTMLInputElement | null, rawText: string) => {
    if (!el) return;
    if (readOnly || disabled) {
      el.setCustomValidity('');
      return;
    }
    if (rawText === '' || rawText === '-' || rawText === '.' || rawText === '-.') {
      el.setCustomValidity('');
      return;
    }
    const num = Number(rawText);
    if (!Number.isFinite(num)) {
      el.setCustomValidity('Enter a valid number.');
      return;
    }
    if (min !== undefined && num < Number(min)) {
      el.setCustomValidity(`Value must be at least ${min}.`);
      return;
    }
    if (max !== undefined && num > Number(max)) {
      el.setCustomValidity(`Value must be at most ${max}.`);
      return;
    }
    el.setCustomValidity('');
  };

  useEffect(() => {
    if (!focused) {
      const nextText = formatPropValue(value);
      setText(nextText);
      syncValidity(inputRef.current, nextText);
      return;
    }
    const incomingNum = value === '' || value === null || value === undefined ? 0 : Number(value);
    const currentNum = text === '' || text === '-' || text === '.' || text === '-.' ? 0 : Number(text);
    if (Number.isFinite(incomingNum) && incomingNum !== currentNum) {
      const nextText = formatPropValue(value);
      setText(nextText);
      syncValidity(inputRef.current, nextText);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, focused, emptyWhenZero, readOnly, disabled]);

  const handleFocus = (e: React.FocusEvent<HTMLInputElement>) => {
    setFocused(true);
    if (!readOnly && !disabled && text === '0') {
      setText('');
      syncValidity(e.currentTarget, '');
    }
    onFocus?.(e);
  };

  const handleBlur = (e: React.FocusEvent<HTMLInputElement>) => {
    setFocused(false);
    if (!readOnly && !disabled) {
      if (text === '' || text === '-' || text === '.' || text === '-.') {
        onValueChange(0);
        const nextText = emptyWhenZero ? '' : '0';
        setText(nextText);
        syncValidity(e.currentTarget, nextText);
      } else {
        const parsed = Number(text);
        if (Number.isFinite(parsed)) {
          onValueChange(parsed);
          const nextText = parsed === 0 && emptyWhenZero ? '' : String(parsed);
          setText(nextText);
          syncValidity(e.currentTarget, nextText);
        } else {
          const nextText = formatPropValue(value);
          setText(nextText);
          syncValidity(e.currentTarget, nextText);
        }
      }
    }
    onBlur?.(e);
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value.trim();
    const pattern = allowNegative ? /^-?\d*\.?\d*$/ : /^\d*\.?\d*$/;
    if (!pattern.test(raw)) return;
    setText(raw);
    syncValidity(e.currentTarget, raw);
    if (raw === '' || raw === '-' || raw === '.' || raw === '-.') {
      onValueChange(0);
      return;
    }
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) {
      onValueChange(parsed);
    }
  };

  return (
    <input
      {...rest}
      ref={inputRef}
      type="text"
      inputMode="decimal"
      readOnly={readOnly}
      disabled={disabled}
      required={required}
      value={text}
      placeholder={placeholder ?? '0'}
      onFocus={handleFocus}
      onBlur={handleBlur}
      onChange={handleChange}
    />
  );
};

export const ToastContainer: React.FC<{ toasts: ToastMessage[]; onDismiss: (id: string) => void }> = ({
  toasts,
  onDismiss
}) => (
  <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-md pointer-events-none no-print">
    {toasts.map(t => {
      const colorMap = {
        success: 'bg-emerald-900 text-white border-emerald-700',
        error: 'bg-rose-900 text-white border-rose-700',
        warning: 'bg-amber-900 text-white border-amber-700',
        info: 'bg-slatebrand-900 text-white border-slatebrand-700'
      };
      const Icon =
        t.type === 'success'
          ? CheckCircle2
          : t.type === 'error'
            ? XCircle
            : t.type === 'warning'
              ? AlertTriangle
              : Info;
      return (
        <div
          key={t.id}
          onClick={() => onDismiss(t.id)}
          className={`pointer-events-auto cursor-pointer flex items-center gap-2.5 px-4 py-3 rounded-xl border shadow-lg text-sm transition-all duration-200 ${colorMap[t.type]}`}
        >
          <Icon className="w-4 h-4 shrink-0" />
          <span>{t.message}</span>
        </div>
      );
    })}
  </div>
);

export const ConfirmModal: React.FC<{
  open: boolean;
  title: string;
  message: string;
  okLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}> = ({ open, title, message, okLabel = 'Confirm', onConfirm, onCancel }) => {
  if (!open) return null;
  return (
    <div
      onClick={e => {
        if (e.target === e.currentTarget) onCancel();
      }}
      className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs z-50 flex items-center justify-center p-4 no-print"
    >
      <div className="bg-white rounded-xl shadow-2xl border border-slate-200 max-w-md w-full p-6">
        <div className="flex items-start gap-3">
          <div className="p-2 rounded-lg bg-amber-100 text-amber-600 shrink-0">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base font-semibold text-slate-900">{title}</h3>
            <p className="text-sm text-slate-600 mt-1">{message}</p>
          </div>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition whitespace-nowrap shrink-0"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="px-4 py-2 text-xs font-semibold text-white bg-slatebrand-700 hover:bg-slatebrand-800 rounded-lg transition whitespace-nowrap shrink-0"
          >
            {okLabel}
          </button>
        </div>
      </div>
    </div>
  );
};

export const ExportButtons: React.FC<{ onExport: (format: 'xls' | 'csv') => void }> = ({ onExport }) => (
  <div className="inline-flex items-center rounded-lg overflow-hidden border border-emerald-300 bg-white shadow-xs shrink-0">
    <button
      type="button"
      onClick={() => onExport('xls')}
      title="Export Filtered Data to Excel Spreadsheet (.xls)"
      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 whitespace-nowrap transition"
    >
      <FileSpreadsheet className="w-3.5 h-3.5" />
      <span>Export Spreadsheet (.xls)</span>
    </button>
    <button
      type="button"
      onClick={() => onExport('csv')}
      title="Export Filtered Data to CSV"
      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border-l border-emerald-200 whitespace-nowrap transition"
    >
      <span>CSV</span>
    </button>
  </div>
);

export interface FilterSelectConfig {
  field: string;
  label: string;
  options: Array<string | { value: string; label: string }>;
}

export const FilterBar: React.FC<{
  filterState: Record<string, string>;
  onChange: (field: string, value: string) => void;
  onReset: () => void;
  showDates?: boolean;
  selects?: FilterSelectConfig[];
  searchPlaceholder?: string;
  totalCount: number;
  filteredCount: number;
}> = ({
  filterState,
  onChange,
  onReset,
  showDates = true,
  selects = [],
  searchPlaceholder = 'Search records...',
  totalCount,
  filteredCount
}) => {
  const badRange = Boolean(
    showDates && filterState.dateFrom && filterState.dateTo && filterState.dateFrom > filterState.dateTo
  );
  return (
    <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 space-y-2">
      <div className="flex flex-wrap items-end gap-2.5">
        {showDates && (
          <>
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">From Date</label>
              <input
                type="date"
                value={filterState.dateFrom || ''}
                onChange={e => onChange('dateFrom', e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-800"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">To Date</label>
              <input
                type="date"
                value={filterState.dateTo || ''}
                onChange={e => onChange('dateTo', e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-800"
              />
            </div>
          </>
        )}
        {selects.map(sel => (
          <div key={sel.field}>
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">{sel.label}</label>
            <select
              value={filterState[sel.field] ?? 'All'}
              onChange={e => onChange(sel.field, e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-800 max-w-[190px]"
            >
              {sel.options.map(opt => {
                const val = typeof opt === 'string' ? opt : opt.value;
                const lbl = typeof opt === 'string' ? opt : opt.label;
                return (
                  <option key={val} value={val}>
                    {lbl}
                  </option>
                );
              })}
            </select>
          </div>
        ))}
        <div className="flex-1 min-w-[180px]">
          <label className="block text-[11px] font-semibold text-slate-500 mb-1">Filter / Search</label>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={filterState.search || ''}
              onChange={e => onChange('search', e.target.value)}
              placeholder={searchPlaceholder}
              className="w-full pl-8 pr-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white focus:ring-2 focus:ring-slatebrand-500 outline-none"
            />
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onReset}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-600 bg-white hover:bg-slate-100 rounded-lg border border-slate-300 whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Reset</span>
          </button>
          <span className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-mono tabular-nums font-semibold text-slate-700 whitespace-nowrap">
            {filteredCount} / {totalCount}
          </span>
        </div>
      </div>
      {badRange && (
        <div className="text-[11px] font-semibold text-rose-600">
          Warning: &quot;From Date&quot; ({filterState.dateFrom}) is later than &quot;To Date&quot; ({filterState.dateTo}).
        </div>
      )}
    </div>
  );
};

export const EmptySetupBanner: React.FC<{
  title: string;
  description: string;
  buttonLabel: string;
  onNavigate: (route: RouteId, subTab?: ConfigSubTab) => void;
  targetRoute: RouteId;
  targetSubTab?: ConfigSubTab;
}> = ({ title, description, buttonLabel, onNavigate, targetRoute, targetSubTab }) => (
  <div className="bg-amber-50 border border-amber-300 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
    <div className="flex items-start gap-3">
      <div className="p-2 rounded-lg bg-amber-600 text-white shrink-0">
        <Database className="w-4 h-4" />
      </div>
      <div>
        <div className="text-sm font-bold text-amber-950">{title}</div>
        <p className="text-xs text-amber-900 mt-0.5">{description}</p>
      </div>
    </div>
    <button
      type="button"
      onClick={() => onNavigate(targetRoute, targetSubTab)}
      className="px-3.5 py-2 text-xs font-semibold text-white bg-slatebrand-700 hover:bg-slatebrand-800 rounded-lg shadow-xs shrink-0 whitespace-nowrap transition"
    >
      {buttonLabel} →
    </button>
  </div>
);

export const LiveConsumablesPanel: React.FC<{
  state: ERPState;
  activeStdId: string;
  onChangeStdId: (id: string) => void;
  onEditStandard?: (std: MaterialStandard) => void;
  onNewStandard?: () => void;
}> = ({ state, activeStdId, onChangeStdId, onEditStandard, onNewStandard }) => {
  const stdList = state.standards || [];

  if (stdList.length === 0) {
    return (
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="p-1.5 rounded-lg bg-slatebrand-700 text-white">
              <Activity className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-xs sm:text-sm font-bold text-slate-900">
                Live Average Consumable Consumption vs. Configured Standard
              </h3>
              <p className="text-[11px] text-slate-500">No Material &amp; Process Standards configured yet.</p>
            </div>
          </div>
          {onNewStandard && (
            <button
              type="button"
              onClick={onNewStandard}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-slatebrand-700 hover:bg-slatebrand-800 rounded-lg transition"
            >
              <span>+ New Standard</span>
            </button>
          )}
        </div>
        <div className="p-6 text-center text-xs text-slate-500">
          Add a material in the <strong>Materials</strong> tab and create your first standard to monitor live wastage, oil, and tooling burn.
        </div>
      </div>
    );
  }

  const m = computeLiveConsumableMetrics(state, activeStdId || null);
  const rows = [m.furnaceOil, m.lubeOil, m.crucible];

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="p-1.5 rounded-lg bg-slatebrand-700 text-white">
            <Activity className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-xs sm:text-sm font-bold text-slate-900">
              Live Average Consumable Consumption vs. Configured Standard
            </h3>
            <p className="text-[11px] text-slate-500">
              Standard: <strong>{m.std.id} — {m.std.material}</strong> ({m.labels.processType}) ·{' '}
              <strong>{m.batchCount} batch(es)</strong> ({fmtNum(m.totalMeltedKg, 1)} kg processed)
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {stdList.length > 1 && (
            <select
              value={m.std.id}
              onChange={e => onChangeStdId(e.target.value)}
              className="px-2.5 py-1 text-xs font-semibold border border-slate-300 rounded-lg bg-white text-slate-700"
            >
              {stdList.map(s => (
                <option key={s.id} value={s.id}>
                  {s.id}: {s.material} ({s.processType})
                </option>
              ))}
            </select>
          )}
          <span className="font-mono tabular-nums text-[11px] px-2.5 py-1 rounded bg-slatebrand-50 text-slatebrand-800 border border-slatebrand-200">
            Basis: {fmtNum(m.basisKg)} kg charge
          </span>
          {onEditStandard && (
            <button
              type="button"
              onClick={() => onEditStandard(m.std)}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg transition"
            >
              <Pencil className="w-3 h-3" />
              <span>Edit {m.std.id}</span>
            </button>
          )}
          {onNewStandard && (
            <button
              type="button"
              onClick={onNewStandard}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-slatebrand-700 hover:bg-slatebrand-800 rounded-lg transition"
            >
              <span>+ New Standard</span>
            </button>
          )}
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead className="bg-slate-50/80 text-slate-600 border-b border-slate-200">
            <tr>
              <th className="px-4 py-2.5 font-semibold">Consumable / Tooling Norm</th>
              <th className="px-4 py-2.5 font-semibold text-right">Configured Standard</th>
              <th className="px-4 py-2.5 font-semibold text-right">Batch-Only Avg</th>
              <th className="px-4 py-2.5 font-semibold text-right">Audit True-Up Adj.</th>
              <th className="px-4 py-2.5 font-semibold text-right">Live Reconciled Avg</th>
              <th className="px-4 py-2.5 font-semibold text-right">Consumption Variance</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map(row => {
              const isHigherBurn = row.variancePct > 1.0;
              const isLowerBurn = row.variancePct < -1.0;
              const badgeClass = isHigherBurn
                ? 'bg-rose-100 text-rose-700 border border-rose-200'
                : isLowerBurn
                  ? 'bg-emerald-100 text-emerald-700 border border-emerald-200'
                  : 'bg-slate-100 text-slate-700';
              const decimals = row.stdField === 'crucibleLifeKg' ? 0 : 2;
              return (
                <tr key={row.materialId + row.label} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5">
                    <div className="font-bold text-slate-900">{row.label}</div>
                    <div className="text-[11px] text-slate-500">
                      Total Reconciled Used:{' '}
                      <span className="font-mono tabular-nums">
                        {fmtNum(row.actualTotal, row.stdField === 'crucibleLifeKg' ? 3 : 2)} {row.unit}
                      </span>
                    </div>
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold text-slate-700">
                    {fmtNum(row.defaultRate, decimals)}{' '}
                    <span className="text-[11px] text-slate-500">{row.rateUnitLabel}</span>
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-600">
                    {fmtNum(row.batchOnlyRate, decimals)}{' '}
                    <span className="text-[11px] text-slate-400">{row.rateUnitLabel}</span>
                  </td>
                  <td
                    className={`px-4 py-2.5 text-right font-mono tabular-nums ${
                      row.recAdjustment > 0
                        ? 'text-rose-600 font-semibold'
                        : row.recAdjustment < 0
                          ? 'text-emerald-700 font-semibold'
                          : 'text-slate-400'
                    }`}
                  >
                    {row.recAdjustment > 0 ? '+' : ''}
                    {fmtNum(row.recAdjustment, row.stdField === 'crucibleLifeKg' ? 3 : 2)} {row.unit}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums font-bold text-slatebrand-800">
                    {fmtNum(row.liveRate, decimals)}{' '}
                    <span className="text-[11px] font-normal text-slate-500">{row.rateUnitLabel}</span>
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-mono tabular-nums font-bold ${badgeClass}`}>
                      {row.variancePct > 0 ? '+' : ''}
                      {row.variancePct.toFixed(1)}%
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export const ItemQuickPopup: React.FC<{
  state: ERPState;
  item: ItemMaster | null;
  onClose: () => void;
  onEdit: (code: string) => void;
}> = ({ state, item, onClose, onEdit }) => {
  if (!item) return null;
  const itemStd = getStandardForItem(state, item);
  const usage = getItemUsageSummary(state, item);

  return (
    <div
      onClick={e => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 bg-slate-900/45 backdrop-blur-xs z-[45] flex items-center justify-center p-4 no-print"
    >
      <div className="bg-white rounded-xl shadow-2xl border border-slate-200 max-w-md w-full overflow-hidden">
        <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex items-start justify-between gap-3">
          <div>
            <div className="text-[11px] font-mono font-semibold text-slatebrand-700 mb-1 flex items-center gap-1.5">
              <span>{item.code} · {item.jobWorkId}</span>
              {item.category === 'Trading Item' && (
                <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 font-sans font-semibold text-[10px]">
                  Trading Item
                </span>
              )}
            </div>
            <h3 className="text-base font-bold text-slate-900 leading-snug">{item.name}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition"
            aria-label="Close popup"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3.5 text-xs">
          {item.category === 'Trading Item' ? (
            <div className="grid grid-cols-2 gap-2.5">
              <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                <div className="text-[11px] text-slate-500">Category &amp; Unit</div>
                <div className="font-semibold text-slate-900 mt-0.5">Trading Item · {item.unit || 'Pcs'}</div>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                <div className="text-[11px] text-slate-500">Unit Weight (Optional)</div>
                <div className="font-mono tabular-nums font-bold text-slate-900 mt-0.5">
                  {Number(item.unitWeightKg) > 0 ? `${item.unitWeightKg} kg / ${item.unit || 'pc'}` : 'Qty-based'}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                <div className="text-[11px] text-slate-500">Purchase Rate</div>
                <div className="font-mono tabular-nums font-bold text-slate-900 mt-0.5">{fmtCurr(item.purchaseRate || 0)}</div>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                <div className="text-[11px] text-slate-500">Selling Rate</div>
                <div className="font-mono tabular-nums font-bold text-emerald-700 mt-0.5">{fmtCurr(item.defaultOwnRate)}</div>
              </div>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-2.5">
                <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-[11px] text-slate-500">Unit Weight</div>
                  <div className="font-mono tabular-nums font-bold text-slate-900 mt-0.5">{item.unitWeightKg} kg / pc</div>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-[11px] text-slate-500">Material Standard</div>
                  <div className="font-semibold text-slate-900 mt-0.5 truncate" title={`${itemStd.id}: ${itemStd.material}`}>
                    {itemStd.id}: {itemStd.material}
                  </div>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-[11px] text-slate-500">Default Mode</div>
                  <div className="font-semibold text-slate-900 mt-0.5">{item.ownershipType}</div>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-[11px] text-slate-500">Customer / Scope</div>
                  <div className="font-semibold text-slate-900 mt-0.5 truncate">
                    {item.customerScope === 'Any Customer' ? 'Any Customer' : item.partyName}
                  </div>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-[11px] text-slate-500">Job-Work Rate</div>
                  <div className="font-mono tabular-nums font-bold text-slate-900 mt-0.5">{fmtCurr(item.defaultJobRate)}</div>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-[11px] text-slate-500">Own Sale Rate</div>
                  <div className="font-mono tabular-nums font-bold text-slate-900 mt-0.5">{fmtCurr(item.defaultOwnRate)}</div>
                </div>
                <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200">
                  <div className="text-[11px] text-amber-800">Operator Piece Rate</div>
                  <div className="font-mono tabular-nums font-bold text-amber-950 mt-0.5">{fmtCurr(item.pieceRate || 0)} / pc</div>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-[11px] text-slate-500">Assigned Machine</div>
                  <div className="font-semibold text-slate-900 mt-0.5 truncate">
                    {item.assignedMachine || 'Unassigned'}
                  </div>
                </div>
              </div>

              <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
                <span className="text-[11px] text-slate-500">Assigned Employee</span>
                <span className="font-semibold text-slate-800 text-right">{item.assignedEmployeeName || 'Unassigned'}</span>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
                <span className="text-[11px] text-slate-500">Linked Raw Material</span>
                <span className="font-semibold text-slate-800 text-right">{item.linkedRawMaterial || 'Unassigned'}</span>
              </div>
            </>
          )}

          <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-1.5 pt-0.5">
            <span>Activity:</span>
            <span className="font-mono text-slate-700">{usage.prodCount} batch(es)</span>
            <span>·</span>
            <span className="font-mono text-slate-700">{fmtNum(usage.fgPcs)} FG pcs</span>
            <span>·</span>
            <span className="font-mono text-slate-700">{usage.saleCount} sale(s)</span>
          </div>
        </div>

        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 rounded-lg border border-slate-300 transition"
          >
            Close
          </button>
          <button
            type="button"
            onClick={() => onEdit(item.code)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg shadow-xs transition"
          >
            <Pencil className="w-3.5 h-3.5" />
            <span>Edit Item Properties</span>
          </button>
        </div>
      </div>
    </div>
  );
};

export interface StandardEditorPayload {
  mode: 'edit' | 'new';
  standardId?: string;
  material: string;
  processType: string;
  batchBasisKg: number;
  wastagePct: number;
  furnaceOilLtr: number;
  lubeOilLtr: number;
  crucibleLifeKg: number;
  linkedConsumables: StandardConsumableNorm[];
  notes: string;
  isDefault: boolean;
}

export const StandardEditorPopup: React.FC<{
  open: boolean;
  mode: 'edit' | 'new';
  initialStd: MaterialStandard;
  state: ERPState;
  onClose: () => void;
  onGoToMaterials: () => void;
  onSave: (payload: StandardEditorPayload) => void;
}> = ({ open, mode, initialStd, state, onClose, onGoToMaterials, onSave }) => {
  const [material, setMaterial] = useState(initialStd.material || '');
  const [processType, setProcessType] = useState(initialStd.processType || 'Melting & Die-Casting');
  const [batchBasisKg, setBatchBasisKg] = useState(Number(initialStd.batchBasisKg) || 1000);
  const [wastagePct, setWastagePct] = useState(Number(initialStd.wastagePct) || 0);
  const [furnaceOilLtr, setFurnaceOilLtr] = useState(Number(initialStd.furnaceOilLtr) || 0);
  const [lubeOilLtr, setLubeOilLtr] = useState(Number(initialStd.lubeOilLtr) || 0);
  const [crucibleLifeKg, setCrucibleLifeKg] = useState(Number(initialStd.crucibleLifeKg) || 0);
  const [linkedConsumables, setLinkedConsumables] = useState<StandardConsumableNorm[]>([]);
  const [notes, setNotes] = useState(initialStd.notes || '');
  const [isDefault, setIsDefault] = useState(Boolean(initialStd.isDefault));

  const baseMaterials = getRawMaterialMasters(state);
  const consumableMasters = getConsumableMasters(state);
  const consumablePools = (state.rawMaterials || []).filter(
    r => r.category === 'Consumables' || isConsumableMaterial(r)
  );

  const buildLegacySeededConsumables = (std: MaterialStandard): StandardConsumableNorm[] => {
    const labels = getStandardProcessLabels(std);
    const list: StandardConsumableNorm[] = [];
    const matchCon = (subs: string[]) =>
      consumableMasters.find(c => subs.some(sub => c.name.toLowerCase().includes(sub)));

    if (Number(std.furnaceOilLtr) > 0) {
      const con = matchCon(['furnace', 'heat', 'fuel oil']);
      const pool = resolveConsumableInventoryPool(state, {
        consumableId: con?.id,
        consumableName: con?.name || labels.primaryOilLabel,
        standardId: std.id
      });
      list.push({
        id: 'SCN-1',
        consumableId: con?.id || '',
        consumableName: con?.name || labels.primaryOilLabel,
        unit: con?.unit || 'Ltr',
        rateType: 'per_basis',
        rateValue: Number(std.furnaceOilLtr),
        poolId: pool?.id || ''
      });
    }
    if (Number(std.lubeOilLtr) > 0) {
      const con = matchCon(['lubrication', 'lube', 'drawing', 'coolant']);
      const pool = resolveConsumableInventoryPool(state, {
        consumableId: con?.id,
        consumableName: con?.name || labels.secondaryOilLabel,
        standardId: std.id
      });
      list.push({
        id: 'SCN-2',
        consumableId: con?.id || '',
        consumableName: con?.name || labels.secondaryOilLabel,
        unit: con?.unit || 'Ltr',
        rateType: 'per_basis',
        rateValue: Number(std.lubeOilLtr),
        poolId: pool?.id || ''
      });
    }
    if (Number(std.crucibleLifeKg) > 0) {
      const con = matchCon(['crucible', 'die', 'tool']);
      const pool = resolveConsumableInventoryPool(state, {
        consumableId: con?.id,
        consumableName: con?.name || labels.toolingLabel,
        standardId: std.id
      });
      list.push({
        id: 'SCN-3',
        consumableId: con?.id || '',
        consumableName: con?.name || labels.toolingLabel,
        unit: con?.unit || labels.toolingShortUnit,
        rateType: 'life_kg',
        rateValue: Number(std.crucibleLifeKg),
        poolId: pool?.id || ''
      });
    }
    return list;
  };

  useEffect(() => {
    if (open) {
      setMaterial(initialStd.material || baseMaterials[0]?.name || '');
      setProcessType(initialStd.processType || 'Melting & Die-Casting');
      setBatchBasisKg(Number(initialStd.batchBasisKg) || 1000);
      setWastagePct(Number(initialStd.wastagePct) || 0);
      setFurnaceOilLtr(Number(initialStd.furnaceOilLtr) || 0);
      setLubeOilLtr(Number(initialStd.lubeOilLtr) || 0);
      setCrucibleLifeKg(Number(initialStd.crucibleLifeKg) || 0);
      setNotes(initialStd.notes || '');
      setIsDefault(Boolean(initialStd.isDefault));
      if (Array.isArray(initialStd.linkedConsumables) && initialStd.linkedConsumables.length > 0) {
        setLinkedConsumables(initialStd.linkedConsumables.map(lc => ({ ...lc })));
      } else if (mode === 'edit') {
        setLinkedConsumables(buildLegacySeededConsumables(initialStd));
      } else {
        setLinkedConsumables([]);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialStd, mode]);

  if (!open) return null;

  const selectedMatName = String(material || '').trim();
  const selectedMatInList = baseMaterials.some(m => m.name.toLowerCase() === selectedMatName.toLowerCase());
  const missingMaterialsForNew = mode === 'new' && baseMaterials.length === 0;
  const formLabels = getStandardProcessLabels({ processType });

  const makeRowId = () => `SCN-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

  const handleAddConsumableRow = () => {
    const usedIds = new Set(linkedConsumables.map(lc => lc.consumableId).filter(Boolean));
    const candidate = consumableMasters.find(c => !usedIds.has(c.id)) || consumableMasters[0];
    if (!candidate) {
      onGoToMaterials();
      return;
    }
    const pool = resolveConsumableInventoryPool(state, {
      consumableId: candidate.id,
      consumableName: candidate.name
    });
    const isLifeBased = candidate.unit === 'Pcs';
    setLinkedConsumables(prev => [
      ...prev,
      {
        id: makeRowId(),
        consumableId: candidate.id,
        consumableName: candidate.name,
        unit: candidate.unit || 'Ltr',
        rateType: isLifeBased ? 'life_kg' : 'per_basis',
        rateValue: isLifeBased ? 5000 : 10,
        poolId: pool?.id || ''
      }
    ]);
  };

  const handleUpdateConsumableRow = (rowId: string, patch: Partial<StandardConsumableNorm>) => {
    setLinkedConsumables(prev => prev.map(r => (r.id === rowId ? { ...r, ...patch } : r)));
  };

  const handleRemoveConsumableRow = (rowId: string) => {
    setLinkedConsumables(prev => prev.filter(r => r.id !== rowId));
  };

  const applyPreset = (presetKey: 'steel_deep_drawing' | 'silver_casting') => {
    const findCon = (subs: string[]) =>
      consumableMasters.find(c => subs.some(sub => c.name.toLowerCase().includes(sub)));

    if (presetKey === 'steel_deep_drawing') {
      if (!material) {
        const steelMatch = baseMaterials.find(m => /steel|sheet|crca|iron/i.test(m.name));
        if (steelMatch) setMaterial(steelMatch.name);
      }
      setProcessType('Cutting & Deep Drawing');
      setBatchBasisKg(1000);
      setWastagePct(10.0);
      setFurnaceOilLtr(0);
      setLubeOilLtr(5.0);
      setCrucibleLifeKg(25000);
      setNotes(
        'Blank shearing + deep drawing skeleton/trim scrap norm; cold press, drawing oil coat & press die wear'
      );
      const nextLinked: StandardConsumableNorm[] = [];
      const drawCon = findCon(['drawing', 'lube', 'lubrication', 'coolant']);
      if (drawCon) {
        const pool = resolveConsumableInventoryPool(state, { consumableId: drawCon.id, consumableName: drawCon.name });
        nextLinked.push({
          id: makeRowId(),
          consumableId: drawCon.id,
          consumableName: drawCon.name,
          unit: drawCon.unit || 'Ltr',
          rateType: 'per_basis',
          rateValue: 5.0,
          poolId: pool?.id || ''
        });
      }
      const dieCon = findCon(['die', 'tool', 'insert']);
      if (dieCon) {
        const pool = resolveConsumableInventoryPool(state, { consumableId: dieCon.id, consumableName: dieCon.name });
        nextLinked.push({
          id: makeRowId(),
          consumableId: dieCon.id,
          consumableName: dieCon.name,
          unit: dieCon.unit || 'Pcs',
          rateType: 'life_kg',
          rateValue: 25000,
          poolId: pool?.id || ''
        });
      }
      if (nextLinked.length > 0) setLinkedConsumables(nextLinked);
    } else {
      if (!material) {
        const silverMatch = baseMaterials.find(m => /silver|alum/i.test(m.name));
        if (silverMatch) setMaterial(silverMatch.name);
      }
      setProcessType('Melting & Die-Casting');
      setBatchBasisKg(1000);
      setWastagePct(6.0);
      setFurnaceOilLtr(200);
      setLubeOilLtr(3.0);
      setCrucibleLifeKg(5000);
      setNotes('Standard melting, furnace/lube oil & crucible wear norm per 1,000 kg charge');
      const nextLinked: StandardConsumableNorm[] = [];
      const fCon = findCon(['furnace', 'fuel']);
      if (fCon) {
        const pool = resolveConsumableInventoryPool(state, { consumableId: fCon.id, consumableName: fCon.name });
        nextLinked.push({
          id: makeRowId(),
          consumableId: fCon.id,
          consumableName: fCon.name,
          unit: fCon.unit || 'Ltr',
          rateType: 'per_basis',
          rateValue: 200,
          poolId: pool?.id || ''
        });
      }
      const lCon = findCon(['lubrication', 'lube']);
      if (lCon) {
        const pool = resolveConsumableInventoryPool(state, { consumableId: lCon.id, consumableName: lCon.name });
        nextLinked.push({
          id: makeRowId(),
          consumableId: lCon.id,
          consumableName: lCon.name,
          unit: lCon.unit || 'Ltr',
          rateType: 'per_basis',
          rateValue: 3.0,
          poolId: pool?.id || ''
        });
      }
      const cCon = findCon(['crucible', 'pot']);
      if (cCon) {
        const pool = resolveConsumableInventoryPool(state, { consumableId: cCon.id, consumableName: cCon.name });
        nextLinked.push({
          id: makeRowId(),
          consumableId: cCon.id,
          consumableName: cCon.name,
          unit: cCon.unit || 'Pcs',
          rateType: 'life_kg',
          rateValue: 5000,
          poolId: pool?.id || ''
        });
      }
      if (nextLinked.length > 0) setLinkedConsumables(nextLinked);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedLinked = linkedConsumables.filter(
      lc => lc.consumableName.trim().length > 0 && Number(lc.rateValue) >= 0
    );

    let derivedFurnace = furnaceOilLtr;
    let derivedLube = lubeOilLtr;
    let derivedCrucible = crucibleLifeKg;

    if (cleanedLinked.length > 0) {
      derivedFurnace = 0;
      derivedLube = 0;
      derivedCrucible = 0;
      for (const lc of cleanedLinked) {
        const n = lc.consumableName.toLowerCase();
        const val = Number(lc.rateValue) || 0;
        if (n.includes('furnace') || n.includes('heat') || n.includes('fuel oil')) {
          derivedFurnace += val;
        } else if (n.includes('lube') || n.includes('lubrication') || n.includes('drawing') || n.includes('coolant')) {
          derivedLube += val;
        } else if (n.includes('crucible') || n.includes('pot') || n.includes('die') || lc.unit === 'Pcs') {
          if (lc.rateType === 'life_kg') {
            derivedCrucible = val;
          } else if (val > 0) {
            derivedCrucible = Math.round((Number(batchBasisKg) || 1000) / val);
          }
        }
      }
    }

    onSave({
      mode,
      standardId: initialStd.id,
      material: material.trim(),
      processType,
      batchBasisKg,
      wastagePct,
      furnaceOilLtr: Number(derivedFurnace.toFixed(2)),
      lubeOilLtr: Number(derivedLube.toFixed(2)),
      crucibleLifeKg: Number(derivedCrucible),
      linkedConsumables: cleanedLinked,
      notes: notes.trim(),
      isDefault
    });
  };

  return (
    <div
      onClick={e => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs z-[46] flex items-center justify-center p-4 no-print"
    >
      <div className="bg-white rounded-xl shadow-2xl border border-slate-200 max-w-4xl w-full max-h-[90vh] overflow-y-auto">
        <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`font-mono text-xs font-bold px-2 py-0.5 rounded ${
                  mode === 'new' ? 'bg-emerald-600 text-white' : 'bg-slatebrand-700 text-white'
                }`}
              >
                {initialStd.id}
              </span>
              <h3 className="text-sm font-bold text-slate-900">
                {mode === 'new'
                  ? 'Create New Material & Process Standard'
                  : `Edit Material Standard: ${initialStd.material}`}
              </h3>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              {mode === 'new'
                ? 'Select a Base Raw Material, set wastage %, and link Process Consumables that will be automatically deducted during production.'
                : 'Update the base material, scrap/wastage %, or linked process consumables for this standard.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition shrink-0"
            aria-label="Close popup"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {missingMaterialsForNew && (
            <div className="bg-amber-50 border border-amber-300 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-950">
              <div>
                <div className="font-bold text-sm">No Base Raw Materials Found</div>
                <p className="mt-0.5 text-amber-900">
                  Please add at least one Base Raw Material in the <strong>Materials</strong> tab first, then select it here to create its standard.
                </p>
              </div>
              <button
                type="button"
                onClick={onGoToMaterials}
                className="px-3.5 py-2 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg whitespace-nowrap shrink-0"
              >
                Go to Materials Tab →
              </button>
            </div>
          )}

          {mode === 'new' && !missingMaterialsForNew && (
            <div className="flex flex-wrap items-center gap-2 pb-3 border-b border-slate-100">
              <span className="text-[11px] font-semibold text-slate-500 mr-1">Quick Norm Presets:</span>
              <button
                type="button"
                onClick={() => applyPreset('steel_deep_drawing')}
                className="px-2.5 py-1 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded-lg border border-indigo-200"
              >
                Steel Sheets (Cutting &amp; Deep Drawing)
              </button>
              <button
                type="button"
                onClick={() => applyPreset('silver_casting')}
                className="px-2.5 py-1 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg border border-slate-300"
              >
                Silver / Metal Casting
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="sm:col-span-2 lg:col-span-1">
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-semibold text-slate-700">1. Base Raw Material *</label>
                <button
                  type="button"
                  onClick={onGoToMaterials}
                  className="text-[11px] font-semibold text-slatebrand-700 hover:underline"
                >
                  Manage
                </button>
              </div>
              <select
                value={material}
                onChange={e => setMaterial(e.target.value)}
                required
                disabled={missingMaterialsForNew}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {mode === 'new' && <option value="">-- Select Base Material --</option>}
                {baseMaterials.map(m => (
                  <option key={m.id} value={m.name}>
                    {m.name} ({m.id})
                  </option>
                ))}
                {mode === 'edit' && selectedMatName && !selectedMatInList && (
                  <option value={selectedMatName}>{selectedMatName} (Unlisted)</option>
                )}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">2. Manufacturing Process</label>
              <select
                value={processType}
                onChange={e => setProcessType(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {PROCESS_TYPES.map(pt => (
                  <option key={pt} value={pt}>
                    {pt}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Batch Basis Weight (kg)</label>
              <NumericInput
                min={1}
                value={batchBasisKg}
                onValueChange={val => setBatchBasisKg(val)}
                required
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg bg-white"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">{formLabels.wastageLabel}</label>
              <NumericInput
                min={0}
                max={95}
                value={wastagePct}
                onValueChange={val => setWastagePct(val)}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg bg-white"
              />
            </div>
          </div>

          {/* SECTION 3: LINKED CONSUMABLES */}
          <div className="rounded-xl border border-amber-200 bg-amber-50/40 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-xs font-bold text-slate-900">
                  3. Linked Consumables for {material || 'this Base Material'} ({linkedConsumables.length})
                </h4>
                <p className="text-[11px] text-slate-600 mt-0.5">
                  Every consumable linked here calculates proportionally during Production and deducts from its Inventory Pool.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {consumableMasters.length > 0 && (
                  <button
                    type="button"
                    onClick={handleAddConsumableRow}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg shadow-xs transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Link Consumable</span>
                  </button>
                )}
              </div>
            </div>

            {consumableMasters.length === 0 ? (
              <div className="bg-white border border-amber-200 rounded-lg p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-slate-700">
                  No <strong>Process Consumables</strong> added yet in the Materials section. Add Furnace Oil, Lubrication Oil, Crucibles, or Flux first to link them here.
                </span>
                <button
                  type="button"
                  onClick={onGoToMaterials}
                  className="px-3 py-1.5 text-xs font-semibold text-amber-900 bg-amber-100 hover:bg-amber-200 rounded-lg border border-amber-300 whitespace-nowrap"
                >
                  Add Consumables in Materials →
                </button>
              </div>
            ) : linkedConsumables.length === 0 ? (
              <div className="bg-white border border-dashed border-amber-300 rounded-lg p-4 text-center text-xs text-slate-500">
                No consumables linked to this standard yet. Click <strong>+ Link Consumable</strong> above to connect consumables (e.g. Furnace Oil, Lubrication Oil, Crucibles).
              </div>
            ) : (
              <div className="space-y-2">
                {linkedConsumables.map(row => {
                  const matchedPool = row.poolId
                    ? consumablePools.find(p => p.id === row.poolId)
                    : resolveConsumableInventoryPool(state, {
                        consumableId: row.consumableId,
                        consumableName: row.consumableName,
                        standardId: initialStd.id
                      });
                  return (
                    <div
                      key={row.id}
                      className="bg-white border border-slate-200 rounded-lg p-2.5 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end"
                    >
                      <div className="sm:col-span-4">
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">Consumable *</label>
                        <select
                          value={row.consumableId || '__unlisted__'}
                          onChange={e => {
                            const nextIdVal = e.target.value;
                            const chosenCon = consumableMasters.find(c => c.id === nextIdVal);
                            if (!chosenCon) return;
                            const nextPool = resolveConsumableInventoryPool(state, {
                              consumableId: chosenCon.id,
                              consumableName: chosenCon.name
                            });
                            handleUpdateConsumableRow(row.id, {
                              consumableId: chosenCon.id,
                              consumableName: chosenCon.name,
                              unit: chosenCon.unit || 'Ltr',
                              rateType: chosenCon.unit === 'Pcs' ? 'life_kg' : 'per_basis',
                              poolId: nextPool?.id || ''
                            });
                          }}
                          className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                        >
                          {!row.consumableId && (
                            <option value="__unlisted__">
                              {row.consumableName} ({row.unit})
                            </option>
                          )}
                          {consumableMasters.map(c => (
                            <option key={c.id} value={c.id}>
                              {c.name} ({c.id} · {c.unit || 'Ltr'})
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="sm:col-span-3">
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">Deduction Formula</label>
                        <select
                          value={row.rateType}
                          onChange={e =>
                            handleUpdateConsumableRow(row.id, {
                              rateType: e.target.value as 'per_basis' | 'life_kg'
                            })
                          }
                          className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                        >
                          <option value="per_basis">Qty per {fmtNum(batchBasisKg)} kg raw</option>
                          <option value="life_kg">1 {row.unit} per N kg melt/wear</option>
                        </select>
                      </div>

                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          {row.rateType === 'life_kg' ? `Life (kg / ${row.unit})` : `Norm (${row.unit})`}
                        </label>
                        <NumericInput
                          min={0}
                          value={row.rateValue}
                          onValueChange={val =>
                            handleUpdateConsumableRow(row.id, {
                              rateValue: Math.max(0, val)
                            })
                          }
                          className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums border border-slate-300 rounded-lg bg-white"
                        />
                      </div>

                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">Inventory Pool</label>
                        <select
                          value={row.poolId || ''}
                          onChange={e => handleUpdateConsumableRow(row.id, { poolId: e.target.value })}
                          className="w-full px-2 py-1.5 text-[11px] border border-slate-300 rounded-lg bg-white"
                        >
                          <option value="">
                            {matchedPool ? `Auto (${matchedPool.id})` : 'Auto-Match'}
                          </option>
                          {consumablePools.map(p => (
                            <option key={p.id} value={p.id}>
                              {p.id}: {p.name} ({fmtNum(p.qty, 1)} {p.unit})
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="sm:col-span-1 flex justify-end">
                        <button
                          type="button"
                          onClick={() => handleRemoveConsumableRow(row.id)}
                          title={`Unlink ${row.consumableName}`}
                          className="p-1.5 text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg transition"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {linkedConsumables.length === 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-amber-200/60">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Fallback {formLabels.primaryOilLabel} (Ltr / {batchBasisKg} kg)
                  </label>
                  <NumericInput
                    min={0}
                    value={furnaceOilLtr}
                    onValueChange={val => setFurnaceOilLtr(val)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Fallback {formLabels.secondaryOilLabel} (Ltr / {batchBasisKg} kg)
                  </label>
                  <NumericInput
                    min={0}
                    value={lubeOilLtr}
                    onValueChange={val => setLubeOilLtr(val)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Fallback {formLabels.toolingLabel} ({formLabels.toolingUnit})
                  </label>
                  <NumericInput
                    min={0}
                    value={crucibleLifeKg}
                    onValueChange={val => setCrucibleLifeKg(val)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums border border-slate-300 rounded-lg bg-white"
                  />
                </div>
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Engineering &amp; Process Notes</label>
            <input
              type="text"
              value={notes}
              onChange={e => setNotes(e.target.value)}
              placeholder="e.g. Blank shearing + 2-stage deep drawing scrap norm, drawing oil coat & press die regrind life"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            />
          </div>

          {mode === 'edit' && (
            <div className="px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-900">
              <strong>Historical Protection:</strong> Editing these values applies to new entries only — existing posted
              production, cost, and audit entries keep their original values, and this change will be logged in Standard History.
            </div>
          )}

          <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={isDefault}
                onChange={e => setIsDefault(e.target.checked)}
                className="rounded border-slate-300 text-slatebrand-700 focus:ring-slatebrand-600"
              />
              <span>Set as fallback default standard when an item/material has no specific standard assigned</span>
            </label>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={missingMaterialsForNew}
                className="px-5 py-2 text-xs font-semibold text-white bg-slatebrand-700 hover:bg-slatebrand-800 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg shadow-xs transition"
              >
                {mode === 'new' ? 'Save New Material Standard' : 'Save Changes to Standard'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
