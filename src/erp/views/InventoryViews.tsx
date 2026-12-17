import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  ChevronDown,
  ChevronUp,
  Flag,
  Gauge,
  Pencil,
  Plus,
  PlusCircle,
  ShieldAlert,
  Sliders,
  Trash2,
  X
} from 'lucide-react';
import { EmptySetupBanner, ExportButtons, FilterBar, LiveConsumablesPanel, NumericInput } from '../components/SharedUI';
import { postPhysicalReconciliation, resolveSaleAudit, updateReconciliationEntry } from '../actions';
import {
  computePeriodOverheadSuggestion,
  computeUnitCostBreakdown,
  getConsumableMetricForMaterial,
  getDefaultStandard,
  getRawMaterialUsageSummary,
  getStandardById,
  getStandardForItem,
  getStandardProcessLabels,
  getStockPoolCatalogOptions,
  isConsumablePool
} from '../engine';
import type { ConfigSubTab, ERPState, OwnershipType, RouteId, ToastType } from '../types';
import {
  computePrevMonthSameDay,
  downloadSpreadsheet,
  fmtCurr,
  fmtNum,
  matchesDateRange,
  matchesSearch,
  nextId
} from '../utils';

interface CommonViewProps {
  state: ERPState;
  updateState: (updater: (prev: ERPState) => ERPState) => void;
  onNavigate: (route: RouteId, subTab?: ConfigSubTab) => void;
  onOpenMaterialLedger?: (poolId: string) => void;
  onOpenConsumableAllocation?: (poolId: string) => void;
  showToast: (msg: string, type?: ToastType) => void;
  onConfirmAction?: (opts: { title: string; message: string; okLabel?: string; onConfirm: () => void }) => void;
}

// ---------------------------------------------------------------------------
// FINISHED GOODS VIEW
// ---------------------------------------------------------------------------
export const FinishedGoodsView: React.FC<CommonViewProps> = ({
  state,
  updateState,
  onNavigate,
  showToast,
  onConfirmAction
}) => {
  const [ownershipFilter, setOwnershipFilter] = useState<'All' | 'Party Material' | 'Own Material'>('All');
  const [partyFilter, setPartyFilter] = useState('All');
  const [search, setSearch] = useState('');

  // Opening Finished Good / Trading Item stock form
  const [showOpeningForm, setShowOpeningForm] = useState(false);
  const [fgOpeningDate, setFgOpeningDate] = useState(new Date().toISOString().slice(0, 10));
  const [fgItemCode, setFgItemCode] = useState(state.items[0]?.code || '');
  const [fgOwnership, setFgOwnership] = useState<'Own Material' | 'Party Material'>(
    state.items[0]?.ownershipType || 'Own Material'
  );
  const [fgParty, setFgParty] = useState('Internal');
  const [fgQty, setFgQty] = useState(0);

  const selectedFgItem = state.items.find(i => i.code === fgItemCode) || state.items[0];

  useEffect(() => {
    if (!fgItemCode && state.items[0]) {
      const it = state.items[0];
      setFgItemCode(it.code);
      const isTrd = it.category === 'Trading Item';
      const own = isTrd ? 'Own Material' : it.ownershipType;
      setFgOwnership(own);
      setFgParty(own === 'Own Material' ? 'Internal' : it.partyName && it.partyName !== 'Any Customer' ? it.partyName : state.customers[0]?.name || '');
    }
  }, [state.items, state.customers, fgItemCode]);

  const handleSelectFgItem = (code: string) => {
    setFgItemCode(code);
    const it = state.items.find(i => i.code === code);
    if (!it) return;
    const isTrd = it.category === 'Trading Item';
    const own = isTrd ? 'Own Material' : it.ownershipType;
    setFgOwnership(own);
    setFgParty(own === 'Own Material' ? 'Internal' : it.partyName && it.partyName !== 'Any Customer' ? it.partyName : state.customers[0]?.name || '');
  };

  const handleAddOpeningFg = (e: React.FormEvent) => {
    e.preventDefault();
    const it = state.items.find(i => i.code === fgItemCode);
    if (!it) {
      showToast('Please configure an Item or Trading Item first.', 'error');
      return;
    }
    const q = Number(fgQty) || 0;
    if (q <= 0) {
      showToast('Opening stock quantity must be greater than zero.', 'error');
      return;
    }
    const isTrd = it.category === 'Trading Item';
    const resolvedOwn: 'Own Material' | 'Party Material' = isTrd ? 'Own Material' : fgOwnership;
    const resolvedParty = resolvedOwn === 'Own Material' ? 'Internal' : fgParty;
    if (resolvedOwn === 'Party Material' && (!resolvedParty || resolvedParty === 'Internal')) {
      showToast('Please select a Customer / Party for Party Material stock.', 'warning');
      return;
    }

    updateState(prev => {
      const next = structuredClone(prev);
      const existingIdx = next.finishedGoods.findIndex(
        f => f.itemCode === it.code && f.ownershipType === resolvedOwn && f.partyName === resolvedParty
      );
      if (existingIdx >= 0) {
        next.finishedGoods[existingIdx].qty = Number((Number(next.finishedGoods[existingIdx].qty) + q).toFixed(2));
        if (fgOpeningDate) next.finishedGoods[existingIdx].openingDate = fgOpeningDate;
      } else {
        next.finishedGoods.unshift({
          id: nextId('FG', next.finishedGoods),
          itemCode: it.code,
          itemName: it.name,
          ownershipType: resolvedOwn,
          partyName: resolvedParty,
          qty: q,
          unitWeightKg: Number(it.unitWeightKg) || 0,
          openingDate: fgOpeningDate || undefined
        });
      }
      return next;
    });

    showToast(`Added opening stock: ${fmtNum(q)} ${it.unit || 'pcs'} of ${it.name} (${fgOpeningDate}).`, 'success');
    setFgQty(0);
    setShowOpeningForm(false);
  };

  const handleRemoveFinishedGood = (fg: ERPState['finishedGoods'][number]) => {
    const usedInProd = state.productions.some(
      p => p.itemCode === fg.itemCode && p.ownershipType === fg.ownershipType && p.partyName === fg.partyName
    );
    const usedInSales = state.sales.some(s => {
      const ownMatch =
        s.ownershipType === fg.ownershipType &&
        (fg.ownershipType === 'Own Material' || s.customerName === fg.partyName);
      if (!ownMatch) return false;
      if (s.itemCode === fg.itemCode) return true;
      return Array.isArray(s.assemblyComponents) && s.assemblyComponents.some(c => c.itemCode === fg.itemCode);
    });
    if (usedInProd || usedInSales) {
      showToast(`Cannot remove "${fg.itemName}" stock pool — referenced in Production or Sales entries.`, 'error');
      return;
    }
    const doDelete = () => {
      updateState(prev => ({
        ...prev,
        finishedGoods: prev.finishedGoods.filter(f => f.id !== fg.id)
      }));
      showToast(`Removed opening stock entry ${fg.itemName} (${fg.id}).`, 'info');
    };
    if (onConfirmAction) {
      onConfirmAction({
        title: `Remove Stock Pool "${fg.itemName}"?`,
        message: `Remove ${fg.itemName} (${fg.partyName}) from Finished Goods & Trading Stock?`,
        okLabel: 'Remove Stock',
        onConfirm: doDelete
      });
    } else {
      doDelete();
    }
  };

  const parties = ['All', ...Array.from(new Set(state.finishedGoods.map(f => f.partyName)))];
  const effectiveParty = parties.includes(partyFilter) ? partyFilter : 'All';

  const filtered = (state.finishedGoods || []).filter(item => {
    if (ownershipFilter !== 'All' && item.ownershipType !== ownershipFilter) return false;
    if (effectiveParty !== 'All' && item.partyName !== effectiveParty) return false;
    const meta = state.items.find(i => i.code === item.itemCode);
    return matchesSearch(search, [item.itemCode, item.itemName, item.ownershipType, item.partyName, meta?.jobWorkId, item.openingDate]);
  });

  const totalPcs = filtered.reduce((s, f) => s + Number(f.qty), 0);
  const totalWt = filtered.reduce((s, f) => s + Number(f.qty) * Number(f.unitWeightKg), 0);

  const handleExport = (format: 'xls' | 'csv') => {
    downloadSpreadsheet(
      'Finished_Goods_Inventory',
      'Finished Goods',
      ['Code', 'Job-Work ID', 'Item Name', 'Type', 'Opening Date', 'Ownership', 'Party', 'Qty Pcs', 'Unit Weight kg', 'Total Weight kg'],
      filtered.map(f => {
        const meta = state.items.find(i => i.code === f.itemCode);
        return [
          f.itemCode,
          meta?.jobWorkId || '',
          f.itemName,
          meta?.category || 'Finished Good',
          f.openingDate || '',
          f.ownershipType,
          f.partyName,
          Number(f.qty),
          Number(f.unitWeightKg),
          Number((f.qty * f.unitWeightKg).toFixed(2))
        ];
      }),
      format,
      msg => showToast(msg, 'success')
    );
  };

  return (
    <div className="space-y-6">
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">Ownership Pool</label>
            <div className="inline-flex rounded-lg bg-slate-100 p-1">
              {(['All', 'Party Material', 'Own Material'] as const).map(opt => (
                <button
                  key={opt}
                  type="button"
                  onClick={() => setOwnershipFilter(opt)}
                  className={`px-3 py-1 text-xs font-semibold rounded-md transition whitespace-nowrap ${
                    ownershipFilter === opt
                      ? 'bg-white text-slatebrand-800 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">Party / Customer</label>
            <select
              value={effectiveParty}
              onChange={e => setPartyFilter(e.target.value)}
              className="px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-lg bg-white"
            >
              {parties.map(p => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <div className="text-right">
            <div className="text-[11px] font-semibold text-slate-500">Filtered Stock (Pcs)</div>
            <div className="text-lg font-bold text-slate-900 font-mono tabular-nums">{fmtNum(totalPcs)} pcs</div>
          </div>
          <div className="text-right">
            <div className="text-[11px] font-semibold text-slate-500">Total Net Weight (kg)</div>
            <div className="text-lg font-bold text-slatebrand-700 font-mono tabular-nums">{fmtNum(totalWt, 2)} kg</div>
          </div>
          <button
            type="button"
            onClick={() => setShowOpeningForm(prev => !prev)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slatebrand-700 hover:bg-slatebrand-800 rounded-lg shadow-xs whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Opening Stock</span>
          </button>
          <ExportButtons onExport={handleExport} />
        </div>
      </div>

      {showOpeningForm && (
        <form onSubmit={handleAddOpeningFg} className="bg-white p-5 rounded-xl border border-slatebrand-200 shadow-xs space-y-3.5">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Add Opening Stock — Finished Goods &amp; Trading Items</h3>
              <p className="text-xs text-slate-500">
                Record opening balances on any specific date for manufactured castings or ready-made trading items.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowOpeningForm(false)}
              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Opening Stock Date *</label>
              <input
                type="date"
                value={fgOpeningDate}
                onChange={e => setFgOpeningDate(e.target.value)}
                required
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Item / Trading Item *</label>
              <select
                value={fgItemCode}
                onChange={e => handleSelectFgItem(e.target.value)}
                required
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                {state.items.length === 0 ? (
                  <option value="">-- Configure Items First --</option>
                ) : (
                  state.items.map(it => (
                    <option key={it.code} value={it.code}>
                      {it.code}: {it.name} ({it.category === 'Trading Item' ? 'Trading' : `${it.unitWeightKg} kg/pc`})
                    </option>
                  ))
                )}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Ownership Type</label>
              <select
                value={selectedFgItem?.category === 'Trading Item' ? 'Own Material' : fgOwnership}
                disabled={selectedFgItem?.category === 'Trading Item'}
                onChange={e => {
                  const own = e.target.value as 'Own Material' | 'Party Material';
                  setFgOwnership(own);
                  setFgParty(own === 'Own Material' ? 'Internal' : state.customers[0]?.name || '');
                }}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white disabled:bg-slate-100"
              >
                <option value="Own Material">Own Material / Trading</option>
                <option value="Party Material">Party Material (Job-Work)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Party / Custody</label>
              <select
                value={selectedFgItem?.category === 'Trading Item' || fgOwnership === 'Own Material' ? 'Internal' : fgParty}
                disabled={selectedFgItem?.category === 'Trading Item' || fgOwnership === 'Own Material'}
                onChange={e => setFgParty(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white disabled:bg-slate-100"
              >
                <option value="Internal">Internal (Own Store)</option>
                {state.customers.map(c => (
                  <option key={c.id} value={c.name}>{c.name}</option>
                ))}
              </select>
            </div>
            <div className="flex items-end gap-2">
              <div className="flex-1">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Qty ({selectedFgItem?.unit || 'Pcs'}) *
                </label>
                <NumericInput
                  min={1}
                  step="1"
                  value={fgQty}
                  onValueChange={setFgQty}
                  required
                  className="w-full px-2.5 py-2 text-xs font-mono tabular-nums border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg shrink-0 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Stock</span>
              </button>
            </div>
          </div>
        </form>
      )}

      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900">Finished Goods &amp; Trading Stock Register</h3>
          <span className="text-xs text-slate-500">Rule: Total Weight (kg) = Qty (Pcs) × Unit Weight (kg)</span>
        </div>
        <FilterBar
          filterState={{ search }}
          onChange={(_f, v) => setSearch(v)}
          onReset={() => {
            setSearch('');
            setOwnershipFilter('All');
            setPartyFilter('All');
          }}
          showDates={false}
          searchPlaceholder="Search item code, Job-Work ID, item name, opening date, or party..."
          totalCount={state.finishedGoods.length}
          filteredCount={filtered.length}
        />

        {filtered.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            {state.finishedGoods.length === 0 ? (
              <>
                No finished goods or trading stock available yet. Click <strong>Add Opening Stock</strong> above or record a casting batch in{' '}
                <button
                  type="button"
                  onClick={() => onNavigate('production')}
                  className="text-slatebrand-700 font-semibold hover:underline"
                >
                  Production
                </button>.
              </>
            ) : (
              'No finished goods match your active filters.'
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-semibold">Item Code</th>
                  <th className="px-4 py-3 font-semibold">Item Name</th>
                  <th className="px-4 py-3 font-semibold">Opening Date</th>
                  <th className="px-4 py-3 font-semibold">Ownership Type</th>
                  <th className="px-4 py-3 font-semibold">Party Name</th>
                  <th className="px-4 py-3 font-semibold text-right">Qty (Pcs)</th>
                  <th className="px-4 py-3 font-semibold text-right">Unit Weight (kg)</th>
                  <th className="px-4 py-3 font-semibold text-right">Total Weight (kg)</th>
                  <th className="px-4 py-3 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map(fg => {
                  const totWt = Number(fg.qty) * Number(fg.unitWeightKg);
                  const itemMeta = state.items.find(i => i.code === fg.itemCode);
                  const isTrading = itemMeta?.category === 'Trading Item';
                  return (
                    <tr key={fg.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-mono font-semibold text-slatebrand-700">
                        {fg.itemCode}
                        {fg.ownershipType === 'Party Material' && itemMeta?.jobWorkId && (
                          <span className="ml-1.5 text-[11px] font-mono text-indigo-700">
                            · {itemMeta.jobWorkId}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 font-semibold text-slate-900">
                        <span>{fg.itemName}</span>
                        {isTrading && (
                          <span className="ml-1.5 px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 text-[10px] font-semibold">
                            Trading
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-slate-600">
                        {fg.openingDate || '—'}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`text-[11px] font-medium ${
                            fg.ownershipType === 'Party Material' ? 'text-indigo-700' : 'text-emerald-700'
                          }`}
                        >
                          {fg.ownershipType}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-slate-700 font-medium">{fg.partyName}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-slate-900">
                        {fmtNum(fg.qty)} {itemMeta?.unit || ''}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-600">
                        {Number(fg.unitWeightKg) > 0
                          ? `${Number(fg.unitWeightKg).toFixed(6).replace(/\.?0+$/, '')} kg`
                          : '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-slatebrand-800">
                        {Number(fg.unitWeightKg) > 0 ? `${fmtNum(totWt, 2)} kg` : '—'}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleRemoveFinishedGood(fg)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Remove</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// RAW MATERIALS VIEW
// ---------------------------------------------------------------------------
export interface RawMaterialsViewProps extends CommonViewProps {
  mode?: 'raw' | 'consumables' | 'all';
}

export const RawMaterialsView: React.FC<RawMaterialsViewProps> = ({
  state,
  updateState,
  onNavigate,
  onOpenMaterialLedger,
  onOpenConsumableAllocation,
  showToast,
  onConfirmAction,
  mode = 'all'
}) => {
  const showRaw = mode !== 'consumables';
  const showConsumables = mode !== 'raw';
  const [ownershipFilter, setOwnershipFilter] = useState<'All' | 'Own Material' | 'Party Material'>('All');
  const [rawFilters, setRawFilters] = useState<Record<string, string>>({ unit: 'All', search: '' });
  const [consFilters, setConsFilters] = useState<Record<string, string>>({ unit: 'All', search: '' });

  // + New / Edit Material modal state & form
  const todayStr = new Date().toISOString().slice(0, 10);
  const [showNewMaterialModal, setShowNewMaterialModal] = useState(false);
  const [editingPoolId, setEditingPoolId] = useState<string | null>(null);
  const [newMatName, setNewMatName] = useState('');
  const [newMatOwnership, setNewMatOwnership] = useState<OwnershipType>('Own Material');
  const [newMatParty, setNewMatParty] = useState('Internal');
  const [newMatQty, setNewMatQty] = useState<number>(0);
  const [newMatUnit, setNewMatUnit] = useState<'KG' | 'Pcs'>('KG');
  const [newMatOpeningDate, setNewMatOpeningDate] = useState(todayStr);
  const [newMatAvgRate, setNewMatAvgRate] = useState<number>(0);
  const [newMatWastage, setNewMatWastage] = useState<number>(6.0);

  // Process Consumables Form State
  const [consCatalogKey, setConsCatalogKey] = useState('');
  const [consName, setConsName] = useState('');
  const [consMaterialId, setConsMaterialId] = useState('');
  const [consQty, setConsQty] = useState<number>(0);
  const [consUnit, setConsUnit] = useState<'Ltr' | 'KG' | 'Pcs'>('Ltr');
  const [consOpeningDate, setConsOpeningDate] = useState(todayStr);
  const [consAvgRate, setConsAvgRate] = useState<number>(0);

  const stockPoolCatalog = useMemo(() => getStockPoolCatalogOptions(state), [state]);
  const consumableCatalog = useMemo(
    () =>
      stockPoolCatalog.filter(
        o => o.group === 'Consumables & Supplies' || (o.group === 'Existing Pools' && o.category === 'Consumables')
      ),
    [stockPoolCatalog]
  );

  const baseMaterialMasters = useMemo(
    () => (state.materials || []).filter(m => (m.kind || 'Raw Material') === 'Raw Material'),
    [state.materials]
  );

  const handleOpenNewMaterialModal = () => {
    setEditingPoolId(null);
    setNewMatName('');
    setNewMatOwnership('Own Material');
    setNewMatParty('Internal');
    setNewMatQty(0);
    setNewMatUnit('KG');
    setNewMatOpeningDate(new Date().toISOString().slice(0, 10));
    setNewMatAvgRate(0);
    setNewMatWastage(6.0);
    setShowNewMaterialModal(true);
  };

  const handleOpenEditProperties = (rm: ERPState['rawMaterials'][number]) => {
    setEditingPoolId(rm.id);
    setNewMatName(rm.name);
    setNewMatOwnership(rm.ownershipType);
    setNewMatParty(rm.partyName || (rm.ownershipType === 'Party Material' ? (state.customers[0]?.name || '') : 'Internal'));
    setNewMatQty(Number(rm.qty) || 0);
    setNewMatUnit((rm.unit === 'Pcs' ? 'Pcs' : 'KG') as 'KG' | 'Pcs');
    setNewMatOpeningDate(rm.openingDate || new Date().toISOString().slice(0, 10));
    setNewMatAvgRate(Number(rm.avgRate) || 0);

    const linkedStd = rm.standardId
      ? (state.standards || []).find(s => s.id === rm.standardId)
      : (state.standards || []).find(s => s.material.toLowerCase() === rm.name.toLowerCase());
    setNewMatWastage(linkedStd ? Number(linkedStd.wastagePct) : 6.0);

    setShowNewMaterialModal(true);
  };

  const handleCloseMaterialModal = () => {
    setShowNewMaterialModal(false);
    setEditingPoolId(null);
  };

  const handleNewMatNameChange = (nameVal: string) => {
    setNewMatName(nameVal);
    if (!editingPoolId) {
      const matchedMat = baseMaterialMasters.find(
        m => m.name.toLowerCase() === nameVal.trim().toLowerCase()
      );
      if (matchedMat) {
        if (matchedMat.unit === 'KG' || matchedMat.unit === 'Pcs') {
          setNewMatUnit(matchedMat.unit);
        }
        const matchedStd = (state.standards || []).find(
          s => (s.materialId && s.materialId === matchedMat.id) || s.material.toLowerCase() === matchedMat.name.toLowerCase()
        );
        if (matchedStd && Number(matchedStd.wastagePct) >= 0) {
          setNewMatWastage(Number(matchedStd.wastagePct));
        }
      }
    }
  };

  const handleNewMatOwnerChange = (nextOwn: OwnershipType) => {
    setNewMatOwnership(nextOwn);
    if (nextOwn === 'Party Material') {
      if (state.customers.length > 0) {
        setNewMatParty(state.customers[0].name);
      } else {
        setNewMatParty('');
      }
      setNewMatAvgRate(0);
    } else {
      setNewMatParty('Internal');
    }
  };

  const handleCreateNewMaterial = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newMatName.trim();
    if (!trimmed) {
      showToast('Material Name is required.', 'error');
      return;
    }
    const resolvedParty = newMatOwnership === 'Party Material' ? (newMatParty.trim() || 'Party Customer') : 'Internal';
    const resolvedRate = newMatOwnership === 'Own Material' ? Number(newMatAvgRate) || 0 : 0;
    const resolvedQty = Number(newMatQty) || 0;
    const resolvedWastage = Math.max(0, Math.min(99, Number(newMatWastage) || 0));

    if (resolvedQty < 0 || resolvedRate < 0) {
      showToast('Opening stock quantity and rate cannot be negative.', 'error');
      return;
    }
    if (newMatOwnership === 'Party Material' && (!resolvedParty || resolvedParty === 'Internal')) {
      showToast('Please select or specify a Customer / Party owner for Party Material.', 'warning');
      return;
    }

    if (editingPoolId) {
      updateState(prev => {
        const next = structuredClone(prev);
        const pool = next.rawMaterials.find(r => r.id === editingPoolId);
        if (!pool) return next;

        const oldName = pool.name;
        pool.name = trimmed;
        pool.ownershipType = newMatOwnership;
        pool.partyName = resolvedParty;
        pool.qty = resolvedQty;
        pool.unit = newMatUnit;
        pool.avgRate = resolvedRate;
        pool.openingDate = newMatOpeningDate || undefined;

        // 1. Update or resolve MaterialMaster
        let mat = pool.materialId ? next.materials.find(m => m.id === pool.materialId) : null;
        if (!mat) {
          mat = next.materials.find(
            m => (m.kind || 'Raw Material') === 'Raw Material' &&
                 (m.name.toLowerCase() === oldName.toLowerCase() || m.name.toLowerCase() === trimmed.toLowerCase())
          );
        }
        if (mat) {
          mat.name = trimmed;
          mat.unit = newMatUnit;
        } else {
          const newMatId = nextId('MAT', next.materials);
          mat = { id: newMatId, name: trimmed, kind: 'Raw Material', unit: newMatUnit };
          next.materials.push(mat);
        }
        pool.materialId = mat.id;

        // 2. Update or resolve MaterialStandard
        let std = pool.standardId ? next.standards.find(s => s.id === pool.standardId) : null;
        if (!std && mat) {
          std = next.standards.find(s => s.materialId === mat.id);
        }
        if (!std) {
          std = next.standards.find(
            s => s.material.toLowerCase() === oldName.toLowerCase() || s.material.toLowerCase() === trimmed.toLowerCase()
          );
        }
        if (std) {
          std.material = trimmed;
          std.materialId = mat.id;
          std.wastagePct = resolvedWastage;
          pool.standardId = std.id;
        } else {
          const newStdId = nextId('STD', next.standards);
          std = {
            id: newStdId,
            materialId: mat.id,
            material: trimmed,
            processType: 'Melting & Die-Casting',
            isDefault: next.standards.length === 0,
            batchBasisKg: 1000,
            wastagePct: resolvedWastage,
            furnaceOilLtr: 0,
            lubeOilLtr: 0,
            crucibleLifeKg: 0,
            linkedConsumables: [],
            notes: 'Standard created via Raw Material edit'
          };
          next.standards.push(std);
          pool.standardId = std.id;
        }

        // 3. Record history entry
        const nowDate = new Date().toISOString().slice(0, 10);
        const nowTs = new Date().toISOString().slice(0, 16).replace('T', ' ');
        next.materialHistory.unshift({
          id: nextId('MH', next.materialHistory),
          date: nowDate,
          timestamp: nowTs,
          materialId: mat.id,
          materialName: trimmed,
          eventType: 'Material Properties Updated',
          standardId: std.id,
          details: `Updated pool ${editingPoolId} (${resolvedQty} ${newMatUnit}, ${newMatOwnership}${newMatOwnership === 'Party Material' ? ` - ${resolvedParty}` : ''}, Rate: Rs. ${resolvedRate}, Wastage: ${resolvedWastage}%)`
        });

        return next;
      });

      setShowNewMaterialModal(false);
      setEditingPoolId(null);
      showToast(`Updated properties for ${trimmed} (${editingPoolId}).`, 'success');
      return;
    }

    let addedPoolId = '';
    updateState(prev => {
      const next = structuredClone(prev);

      // 1. Resolve or create MaterialMaster
      let mat = next.materials.find(
        m => (m.kind || 'Raw Material') === 'Raw Material' && m.name.toLowerCase() === trimmed.toLowerCase()
      );
      if (!mat) {
        const newMatId = nextId('MAT', next.materials);
        mat = {
          id: newMatId,
          name: trimmed,
          kind: 'Raw Material',
          unit: newMatUnit
        };
        next.materials.push(mat);
      } else {
        mat.unit = newMatUnit;
      }

      // 2. Resolve or create/update MaterialStandard with entered wastage %
      let std = next.standards.find(
        s => (s.materialId && s.materialId === mat?.id) || s.material.toLowerCase() === trimmed.toLowerCase()
      );
      if (!std) {
        const newStdId = nextId('STD', next.standards);
        std = {
          id: newStdId,
          materialId: mat.id,
          material: trimmed,
          processType: 'Melting & Die-Casting',
          isDefault: next.standards.length === 0,
          batchBasisKg: 1000,
          wastagePct: resolvedWastage,
          furnaceOilLtr: 0,
          lubeOilLtr: 0,
          crucibleLifeKg: 0,
          linkedConsumables: [],
          notes: 'Standard created via Raw Material Inventory'
        };
        next.standards.push(std);
      } else {
        std.wastagePct = resolvedWastage;
        if (!std.materialId && mat.id) {
          std.materialId = mat.id;
        }
      }

      // 3. Create RawMaterialPool
      addedPoolId = nextId('RM', next.rawMaterials);
      next.rawMaterials.push({
        id: addedPoolId,
        name: trimmed,
        category: 'Raw Material',
        standardId: std.id,
        materialId: mat.id,
        ownershipType: newMatOwnership,
        partyName: resolvedParty,
        qty: resolvedQty,
        unit: newMatUnit,
        avgRate: resolvedRate,
        openingDate: newMatOpeningDate || undefined
      });

      // 4. Record history entry
      const nowDate = new Date().toISOString().slice(0, 10);
      const nowTs = new Date().toISOString().slice(0, 16).replace('T', ' ');
      next.materialHistory.unshift({
        id: nextId('MH', next.materialHistory),
        date: nowDate,
        timestamp: nowTs,
        materialId: mat.id,
        materialName: trimmed,
        eventType: 'Material & Pool Created',
        standardId: std.id,
        details: `Created pool ${addedPoolId} (${resolvedQty} ${newMatUnit}, ${newMatOwnership}${newMatOwnership === 'Party Material' ? ` - ${resolvedParty}` : ''}, Rate: Rs. ${resolvedRate}, Wastage: ${resolvedWastage}%)`
      });

      return next;
    });

    setNewMatName('');
    setNewMatOwnership('Own Material');
    setNewMatParty('Internal');
    setNewMatQty(0);
    setNewMatUnit('KG');
    setNewMatOpeningDate(new Date().toISOString().slice(0, 10));
    setNewMatAvgRate(0);
    setNewMatWastage(6.0);
    setShowNewMaterialModal(false);
    setEditingPoolId(null);

    showToast(
      `Added New Material ${addedPoolId}: ${trimmed} (${resolvedQty} ${newMatUnit}, ${resolvedWastage}% Wastage).`,
      'success'
    );
  };

  const handleOpenNewConsumableModal = () => {
    setEditingPoolId(null);
    setNewMatName('');
    setNewMatOwnership('Own Material');
    setNewMatParty('Internal');
    setNewMatQty(0);
    setNewMatUnit('Ltr');
    setNewMatOpeningDate(new Date().toISOString().slice(0, 10));
    setNewMatAvgRate(0);
    setNewMatWastage(0);
    setShowNewMaterialModal(true);
  };

  const handleOpenEditConsumableProperties = (rm: ERPState['rawMaterials'][number]) => {
    setEditingPoolId(rm.id);
    setNewMatName(rm.name);
    setNewMatOwnership('Own Material');
    setNewMatParty('Internal');
    setNewMatQty(Number(rm.qty) || 0);
    setNewMatUnit((rm.unit === 'KG' ? 'KG' : rm.unit === 'Pcs' ? 'Pcs' : 'Ltr') as any);
    setNewMatOpeningDate(rm.openingDate || new Date().toISOString().slice(0, 10));
    setNewMatAvgRate(Number(rm.avgRate) || 0);
    setNewMatWastage(0);
    setShowNewMaterialModal(true);
  };

  const handleCreateConsumableMaterial = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newMatName.trim();
    if (!trimmed) {
      showToast('Consumable Name is required.', 'error');
      return;
    }
    const resolvedRate = Number(newMatAvgRate) || 0;
    const resolvedQty = Number(newMatQty) || 0;

    if (resolvedQty < 0 || resolvedRate < 0) {
      showToast('Opening stock quantity and rate cannot be negative.', 'error');
      return;
    }

    if (editingPoolId) {
      updateState(prev => {
        const next = structuredClone(prev);
        const pool = next.rawMaterials.find(r => r.id === editingPoolId);
        if (!pool) return next;

        pool.name = trimmed;
        pool.qty = resolvedQty;
        pool.unit = newMatUnit;
        pool.avgRate = resolvedRate;
        pool.openingDate = newMatOpeningDate || undefined;

        const nowDate = new Date().toISOString().slice(0, 10);
        const nowTs = new Date().toISOString().slice(0, 16).replace('T', ' ');
        next.materialHistory.unshift({
          id: nextId('MH', next.materialHistory),
          date: nowDate,
          timestamp: nowTs,
          materialId: pool.materialId || 'MAT-CONS',
          materialName: trimmed,
          eventType: 'Consumable Pool Updated',
          standardId: pool.standardId || '',
          details: `Updated consumable pool ${editingPoolId} (${resolvedQty} ${newMatUnit}, Rate: Rs. ${resolvedRate})`
        });

        return next;
      });

      setShowNewMaterialModal(false);
      setEditingPoolId(null);
      showToast(`Updated consumable pool ${trimmed} (${editingPoolId}).`, 'success');
      return;
    }

    let addedId = '';
    updateState(prev => {
      const next = structuredClone(prev);
      addedId = nextId('RM', next.rawMaterials);
      next.rawMaterials.push({
        id: addedId,
        name: trimmed,
        category: 'Consumables',
        standardId: '',
        materialId: '',
        ownershipType: 'Own Material',
        partyName: 'Internal',
        qty: resolvedQty,
        unit: newMatUnit,
        avgRate: resolvedRate,
        openingDate: newMatOpeningDate || undefined
      });
      return next;
    });

    setNewMatName('');
    setNewMatQty(0);
    setNewMatAvgRate(0);
    setShowNewMaterialModal(false);
    setEditingPoolId(null);
    showToast(`Added Consumable Pool ${addedId}: ${trimmed} (${fmtNum(resolvedQty, 2)} ${newMatUnit}).`, 'success');
  };

  const allRawMaterialPools = useMemo(
    () => (state.rawMaterials || []).filter(rm => !isConsumablePool(state, rm)),
    [state]
  );
  const allConsumablePools = useMemo(
    () => (state.rawMaterials || []).filter(rm => isConsumablePool(state, rm)),
    [state]
  );

  const filteredRawPools = allRawMaterialPools.filter(rm => {
    if (ownershipFilter !== 'All' && rm.ownershipType !== ownershipFilter) return false;
    if (rawFilters.unit !== 'All' && rm.unit !== rawFilters.unit) return false;
    return matchesSearch(rawFilters.search, [rm.id, rm.name, rm.category, rm.ownershipType, rm.partyName, rm.standardId]);
  });

  const filteredConsumablePools = allConsumablePools.filter(rm => {
    if (consFilters.unit !== 'All' && rm.unit !== consFilters.unit) return false;
    return matchesSearch(consFilters.search, [rm.id, rm.name, rm.category, rm.standardId]);
  });

  const totalRawKg = filteredRawPools.filter(r => r.unit === 'KG').reduce((s, r) => s + Number(r.qty), 0);
  const totalRawPcs = filteredRawPools.filter(r => r.unit === 'Pcs').reduce((s, r) => s + Number(r.qty), 0);
  const totalConsLtr = filteredConsumablePools.filter(r => r.unit === 'Ltr').reduce((s, r) => s + Number(r.qty), 0);
  const totalConsPcs = filteredConsumablePools.filter(r => r.unit === 'Pcs').reduce((s, r) => s + Number(r.qty), 0);
  const totalConsKg = filteredConsumablePools.filter(r => r.unit === 'KG').reduce((s, r) => s + Number(r.qty), 0);

  const exportRows = (pools: typeof allRawMaterialPools, filePrefix: string, sheetTitle: string, format: 'xls' | 'csv') => {
    downloadSpreadsheet(
      filePrefix,
      sheetTitle,
      ['ID', 'Pool Name', 'Pool Type', 'Opening Date', 'Standard ID', 'Wastage %', 'Ownership', 'Party', 'Stock Qty', 'Unit', 'Avg Rate', 'Own Book Value'],
      pools.map(r => {
        const linkedStd = r.standardId ? (state.standards || []).find(s => s.id === r.standardId) : null;
        return [
          r.id,
          r.name,
          isConsumablePool(state, r) ? 'Consumable Pool' : 'Raw Material Pool',
          r.openingDate || '',
          r.standardId || '',
          linkedStd ? `${Number(linkedStd.wastagePct).toFixed(1)}%` : '',
          r.ownershipType,
          r.partyName,
          Number(r.qty),
          r.unit,
          r.ownershipType === 'Own Material' ? Number(r.avgRate || 0) : 0,
          r.ownershipType === 'Own Material' ? Number((Number(r.qty) * Number(r.avgRate || 0)).toFixed(2)) : 0
        ];
      }),
      format,
      msg => showToast(msg, 'success')
    );
  };

  const renderRemoveButton = (rm: ERPState['rawMaterials'][number], labelType: string) => {
    const usage = getRawMaterialUsageSummary(state, rm);
    const handleRemovePool = () => {
      if (usage.totalEntries > 0) {
        showToast(`Cannot remove "${rm.name}" — referenced in ${usage.breakdown.join(', ')}.`, 'error');
        return;
      }
      const doDelete = () => {
        updateState(prev => ({
          ...prev,
          rawMaterials: prev.rawMaterials.filter(r => r.id !== rm.id)
        }));
        showToast(`Removed ${labelType} ${rm.name} (${rm.id}).`, 'info');
      };
      if (onConfirmAction) {
        onConfirmAction({
          title: `Remove Pool "${rm.name}"?`,
          message: `Remove ${rm.name} (${rm.id}) permanently from ${labelType}s?`,
          okLabel: 'Remove Pool',
          onConfirm: doDelete
        });
      } else {
        doDelete();
      }
    };
    return (
      <button
        type="button"
        onClick={handleRemovePool}
        title={
          usage.totalEntries > 0
            ? `Referenced in: ${usage.breakdown.join(', ')}`
            : `Remove ${rm.name}`
        }
        className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-lg transition ${
          usage.totalEntries === 0
            ? 'text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200'
            : 'text-rose-700/50 bg-rose-50/60 hover:bg-rose-50 border border-rose-100'
        }`}
      >
        <Trash2 className="w-3 h-3" />
        <span>Remove</span>
      </button>
    );
  };

  return (
    <div className="space-y-6">
      {/* + NEW / EDIT MATERIAL MODAL */}
      {showNewMaterialModal && (
        <div
          onClick={e => {
            if (e.target === e.currentTarget) handleCloseMaterialModal();
          }}
          className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs z-[46] flex items-center justify-center p-4 no-print"
        >
          <div className="bg-white rounded-xl shadow-2xl border border-slate-200 max-w-xl w-full max-h-[90vh] overflow-y-auto">
            <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-lg bg-slatebrand-700 text-white">
                  {editingPoolId ? <Pencil className="w-5 h-5" /> : <PlusCircle className="w-5 h-5" />}
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    {editingPoolId ? `Edit Material Properties (${editingPoolId})` : '+ New Raw Material'}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {editingPoolId
                      ? 'Modify material specifications, ownership custody, opening stock, rate, and wastage norm.'
                      : 'Define material properties, custody ownership, opening stock, rate, and production wastage norm.'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleCloseMaterialModal}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition shrink-0"
                aria-label="Close popup"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateNewMaterial} className="p-5 space-y-4">
              <datalist id="existing-raw-materials-list">
                {baseMaterialMasters.map(m => (
                  <option key={m.id} value={m.name} />
                ))}
              </datalist>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  1. Material Name *
                </label>
                <input
                  type="text"
                  list="existing-raw-materials-list"
                  value={newMatName}
                  onChange={e => handleNewMatNameChange(e.target.value)}
                  placeholder="e.g. Pure Silver 99.9, Brass Scrap, Copper Wire"
                  required
                  autoFocus
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    2. Ownership Type *
                  </label>
                  <select
                    value={newMatOwnership}
                    onChange={e => handleNewMatOwnerChange(e.target.value as OwnershipType)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white font-medium"
                  >
                    <option value="Own Material">Own Material</option>
                    <option value="Party Material">Party Material (Customer Custody)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    3. Party / Owner *
                  </label>
                  {newMatOwnership === 'Own Material' ? (
                    <input
                      type="text"
                      value="Internal (Own Company)"
                      disabled
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-slate-100 text-slate-600 cursor-not-allowed"
                    />
                  ) : (
                    <select
                      value={newMatParty}
                      onChange={e => setNewMatParty(e.target.value)}
                      required
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white font-medium"
                    >
                      {state.customers.length === 0 ? (
                        <option value="">No customers found — add one in Configurations</option>
                      ) : (
                        state.customers.map(c => (
                          <option key={c.id} value={c.name}>
                            {c.name}
                          </option>
                        ))
                      )}
                    </select>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    4. Opening Stock Quantity &amp; Unit *
                  </label>
                  <div className="flex gap-2">
                    <NumericInput
                      min={0}
                      step="0.01"
                      value={newMatQty}
                      onValueChange={setNewMatQty}
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg bg-white"
                    />
                    <select
                      value={newMatUnit}
                      onChange={e => setNewMatUnit(e.target.value as any)}
                      className="w-24 px-2 py-2 text-sm border border-slate-300 rounded-lg bg-white font-medium"
                    >
                      <option value="KG">KG</option>
                      <option value="Pcs">Pcs</option>
                      <option value="Ltr">Ltr</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    5. Opening Stock Date
                  </label>
                  <input
                    type="date"
                    value={newMatOpeningDate}
                    onChange={e => setNewMatOpeningDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    6. Rate {newMatOwnership === 'Own Material' ? `(Rs. / ${newMatUnit})` : '(Party Material)'}
                  </label>
                  {newMatOwnership === 'Own Material' ? (
                    <NumericInput
                      min={0}
                      step="any"
                      value={newMatAvgRate}
                      onValueChange={setNewMatAvgRate}
                      placeholder="0.00"
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg bg-white"
                    />
                  ) : (
                    <input
                      type="text"
                      value="Rs. 0 (Party Custody)"
                      disabled
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-slate-100 text-slate-500 cursor-not-allowed"
                    />
                  )}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    7. Process Wastage (%) *
                  </label>
                  <div className="relative">
                    <NumericInput
                      min={0}
                      max={99}
                      step="0.1"
                      value={newMatWastage}
                      onValueChange={setNewMatWastage}
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg bg-white pr-8"
                    />
                    <span className="absolute right-3 top-2 text-xs font-semibold text-slate-400 pointer-events-none">
                      %
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Expected scrap % norm configured automatically for production.
                  </p>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={handleCloseMaterialModal}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold text-white bg-slatebrand-700 hover:bg-slatebrand-800 rounded-lg shadow-xs transition"
                >
                  {editingPoolId ? (
                    <>
                      <Pencil className="w-3.5 h-3.5" />
                      <span>Update Properties</span>
                    </>
                  ) : (
                    <>
                      <Plus className="w-4 h-4" />
                      <span>Save Material</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}



      {/* Summary KPI & Controls Bar */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs flex flex-wrap items-center justify-between gap-4">
        {showRaw ? (
          <div>
            <div className="text-xs font-bold text-slate-900">Base Raw Material Inventory</div>
            <div className="text-[11px] text-slate-500">
              {allRawMaterialPools.length} stock pool{allRawMaterialPools.length === 1 ? '' : 's'} tracked across own &amp; party custody
            </div>
          </div>
        ) : (
          <div>
            <div className="text-xs font-bold text-slate-900">Consumable &amp; Tooling Inventory Summary</div>
            <div className="text-[11px] text-slate-500">
              {allConsumablePools.length} stock pool{allConsumablePools.length === 1 ? '' : 's'} tracked in own company store
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-5">
          {showConsumables && (
            <>
              <div className="text-right">
                <div className="text-[11px] font-semibold text-slate-500">Consumable Oils</div>
                <div className="text-lg font-bold text-amber-700 font-mono tabular-nums">{fmtNum(totalConsLtr, 1)} Ltr</div>
              </div>
              <div className="text-right">
                <div className="text-[11px] font-semibold text-slate-500">Crucibles / Tooling</div>
                <div className="text-lg font-bold text-indigo-700 font-mono tabular-nums">
                  {fmtNum(totalConsPcs, 2)} Pcs
                  {totalConsKg > 0 ? <span className="text-xs font-semibold text-slate-500 ml-1.5">+ {fmtNum(totalConsKg, 1)} KG</span> : null}
                </div>
              </div>
            </>
          )}
          {showRaw && (
            <button
              type="button"
              onClick={handleOpenNewMaterialModal}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-slatebrand-700 hover:bg-slatebrand-800 rounded-lg shadow-xs transition whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>+ New Raw Material</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate('audit')}
            className="px-3 py-2 text-xs font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 rounded-lg border border-amber-200 whitespace-nowrap"
          >
            Reconcile Physical Stock
          </button>
          {!showRaw && (
            <ExportButtons
              onExport={fmt => {
                if (mode === 'consumables') {
                  exportRows(filteredConsumablePools, 'Consumable_Stock_Pools', 'Consumable Stock Pools', fmt);
                } else {
                  exportRows([...filteredRawPools, ...filteredConsumablePools], 'All_Stock_Pools_Inventory', 'All Stock Pools', fmt);
                }
              }}
            />
          )}
        </div>
      </div>

      {/* Section 1: Base Raw Material Stock Pools */}
      {showRaw && (
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Base Raw Material Stock Pools ({allRawMaterialPools.length})
            </h3>
            <p className="text-[11px] text-slate-500">
              Party material is strictly isolated from Own P&amp;L valuation · Linked to Finished Good Items &amp; Production melting
            </p>
          </div>
          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-semibold text-slate-500">Ownership:</span>
              <div className="inline-flex rounded-lg bg-slate-100 p-0.5">
                {(['All', 'Own Material', 'Party Material'] as const).map(opt => (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => setOwnershipFilter(opt)}
                    className={`px-3 py-1 text-xs font-semibold rounded-md transition whitespace-nowrap ${
                      ownershipFilter === opt
                        ? 'bg-white text-slatebrand-800 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt}
                  </button>
                ))}
              </div>
            </div>
            <ExportButtons
              onExport={fmt => exportRows(filteredRawPools, 'Raw_Material_Stock_Pools', 'Raw Material Pools', fmt)}
            />
          </div>
        </div>
        <FilterBar
          filterState={rawFilters}
          onChange={(f, v) => setRawFilters(prev => ({ ...prev, [f]: v }))}
          onReset={() => setRawFilters({ unit: 'All', search: '' })}
          showDates={false}
          selects={[{ field: 'unit', label: 'Unit', options: ['All', 'KG', 'Pcs'] }]}
          searchPlaceholder="Search raw material ID, name, standard, or party..."
          totalCount={allRawMaterialPools.length}
          filteredCount={filteredRawPools.length}
        />

        {filteredRawPools.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 space-y-3">
            <div>
              {allRawMaterialPools.length === 0
                ? 'No base raw material pools found. Click "+ New Raw Material" above to configure a material with ownership, rate, and wastage.'
                : 'No raw material pools match the selected filters.'}
            </div>
            {allRawMaterialPools.length === 0 && (
              <div>
                <button
                  type="button"
                  onClick={handleOpenNewMaterialModal}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slatebrand-700 hover:bg-slatebrand-800 rounded-lg shadow-xs transition"
                >
                  <Plus className="w-4 h-4" />
                  <span>+ New Raw Material</span>
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-semibold">Pool ID / Open Date</th>
                  <th className="px-4 py-3 font-semibold">Base Material Pool</th>
                  <th className="px-4 py-3 font-semibold">Standard &amp; Wastage</th>
                  <th className="px-4 py-3 font-semibold">Ownership Type</th>
                  <th className="px-4 py-3 font-semibold">Party / Owner</th>
                  <th className="px-4 py-3 font-semibold text-right">Current Book Stock</th>
                  <th className="px-4 py-3 font-semibold text-right">Own Avg Rate</th>
                  <th className="px-4 py-3 font-semibold text-right">Own Book Value</th>
                  <th className="px-4 py-3 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRawPools.map(rm => {
                  const bookVal = rm.ownershipType === 'Own Material' ? Number(rm.qty) * Number(rm.avgRate || 0) : 0;
                  const linkedStd = rm.standardId ? (state.standards || []).find(s => s.id === rm.standardId) : null;
                  return (
                    <tr key={rm.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-mono font-semibold text-slatebrand-700">
                        <div>{rm.id}</div>
                        {rm.openingDate && <div className="text-[10px] font-normal text-slate-500">Open: {rm.openingDate}</div>}
                      </td>
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => handleOpenEditProperties(rm)}
                          title={`Edit properties of ${rm.name} (${rm.id})`}
                          className="inline-flex items-center gap-1.5 font-semibold text-slatebrand-700 hover:text-slatebrand-900 hover:underline text-left group"
                        >
                          <span>{rm.name}</span>
                          <Pencil className="w-3 h-3 text-slate-400 group-hover:text-slatebrand-700 shrink-0 transition-colors opacity-75" />
                        </button>
                      </td>
                      <td className="px-4 py-3 text-slate-600">
                        {linkedStd ? (
                          <div className="space-y-0.5">
                            <div className="text-[11px] font-mono text-slatebrand-700 font-semibold">
                              {linkedStd.id}
                            </div>
                            <div className="text-[11px] font-mono tabular-nums text-slate-700 font-medium">
                              {Number(linkedStd.wastagePct || 0).toFixed(1)}% Wastage
                            </div>
                          </div>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`text-[11px] font-medium ${
                            rm.ownershipType === 'Party Material' ? 'text-indigo-700' : 'text-emerald-700'
                          }`}
                        >
                          {rm.ownershipType}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-medium text-slate-700">{rm.partyName}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-slate-900">
                        {fmtNum(rm.qty, rm.unit === 'KG' ? 1 : 2)} {rm.unit}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-600">
                        {rm.ownershipType === 'Own Material' ? fmtCurr(rm.avgRate) : '— (Party)'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-slate-800">
                        {rm.ownershipType === 'Own Material' ? fmtCurr(bookVal) : 'Rs. 0 (Custody)'}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onOpenMaterialLedger?.(rm.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-slatebrand-700 bg-slatebrand-50 hover:bg-slatebrand-100 border border-slatebrand-200 rounded-lg transition"
                          >
                            <BookOpen className="w-3 h-3" />
                            <span>Ledger</span>
                          </button>
                          {renderRemoveButton(rm, 'Raw Material Pool')}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      )}

      {/* Section 2: Process Consumables & Tooling Stock Pools */}
      {showConsumables && (
      <div className="bg-white rounded-xl border border-amber-200/80 shadow-xs overflow-hidden">
        <div className="px-4 py-3 border-b border-amber-200/80 bg-amber-50/60 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Process Consumables &amp; Tooling Stock Pools ({allConsumablePools.length})
            </h3>
            <p className="text-[11px] text-slate-600">
              Furnace oil, drawing/lube oil, crucibles &amp; flux tanks — deducted when physically consumed and allocated across production batches by weight
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleOpenNewConsumableModal}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-amber-700 hover:bg-amber-800 rounded-lg shadow-xs transition whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>+ New Consumable</span>
            </button>
            <ExportButtons
              onExport={fmt => exportRows(filteredConsumablePools, 'Consumable_Stock_Pools', 'Consumable Stock Pools', fmt)}
            />
          </div>
        </div>
        <FilterBar
          filterState={consFilters}
          onChange={(f, v) => setConsFilters(prev => ({ ...prev, [f]: v }))}
          onReset={() => setConsFilters({ unit: 'All', search: '' })}
          showDates={false}
          selects={[{ field: 'unit', label: 'Unit', options: ['All', 'Ltr', 'KG', 'Pcs'] }]}
          searchPlaceholder="Search consumable ID, tank/pool name, or standard..."
          totalCount={allConsumablePools.length}
          filteredCount={filteredConsumablePools.length}
        />

        {filteredConsumablePools.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            {allConsumablePools.length === 0
              ? 'No consumable or tooling pools found. Use "+ Add Consumable & Tooling Stock Pool" above to add oil tanks, crucibles, and supplies.'
              : 'No consumable pools match the selected filters.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-semibold">Pool ID / Open Date</th>
                  <th className="px-4 py-3 font-semibold">Consumable / Tank Name</th>
                  <th className="px-4 py-3 font-semibold">Custody</th>
                  <th className="px-4 py-3 font-semibold text-right">Current Book Stock</th>
                  <th className="px-4 py-3 font-semibold text-right">Avg Rate</th>
                  <th className="px-4 py-3 font-semibold text-right">Book Value</th>
                  <th className="px-4 py-3 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredConsumablePools.map(rm => {
                  const bookVal = Number(rm.qty) * Number(rm.avgRate || 0);
                  return (
                    <tr key={rm.id} className="hover:bg-amber-50/30">
                      <td className="px-4 py-3 font-mono font-semibold text-amber-800">
                        <div>{rm.id}</div>
                        {rm.openingDate && <div className="text-[10px] font-normal text-slate-500">Open: {rm.openingDate}</div>}
                      </td>
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => handleOpenEditConsumableProperties(rm)}
                          title={`Edit properties of ${rm.name} (${rm.id})`}
                          className="inline-flex items-center gap-1.5 font-semibold text-amber-800 hover:text-amber-950 hover:underline text-left group"
                        >
                          <span>{rm.name}</span>
                          <Pencil className="w-3 h-3 text-slate-400 group-hover:text-amber-800 shrink-0 transition-colors opacity-75" />
                        </button>
                      </td>
                      <td className="px-4 py-3 text-slate-600">Own Store · Internal</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-slate-900">
                        {fmtNum(rm.qty, rm.unit === 'KG' ? 1 : 2)} {rm.unit}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-600">{fmtCurr(rm.avgRate)}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-slate-800">
                        {fmtCurr(bookVal)}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {onOpenConsumableAllocation && (
                            <button
                              type="button"
                              onClick={() => onOpenConsumableAllocation(rm.id)}
                              title={`Record physical consumption & allocate ${rm.name} across production batches`}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg transition"
                            >
                              <span>Consume / Allocate</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onOpenMaterialLedger?.(rm.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg transition"
                          >
                            <BookOpen className="w-3 h-3" />
                            <span>Ledger</span>
                          </button>
                          {renderRemoveButton(rm, 'Consumable Pool')}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      )}
    </div>
  );
};

export const ConsumablesInventoryView: React.FC<CommonViewProps> = props => (
  <RawMaterialsView {...props} mode="consumables" />
);

// ---------------------------------------------------------------------------
// COST PER UNIT VIEW
// ---------------------------------------------------------------------------
export const CostPerUnitView: React.FC<CommonViewProps> = ({ state, updateState, onNavigate, showToast }) => {
  const firstItem = state.items[0];
  const initStd = getStandardForItem(state, firstItem || null);
  const latestOhExp = (state.expenses || []).find(ex => ex.allocationType === 'Factory Overhead (Allocatable)');
  const defTo = latestOhExp?.periodTo || latestOhExp?.date || '2026-12-09';
  const defFrom = latestOhExp?.periodFrom || computePrevMonthSameDay(defTo) || '2026-11-09';

  const [itemCode, setItemCode] = useState(firstItem?.code || '');
  const [stdId, setStdId] = useState(initStd.id);
  const [mode, setMode] = useState<string>(
    firstItem?.ownershipType === 'Own Material' ? 'Own Material Sale' : 'Job-Work (Party Material)'
  );
  const [unitWeightKg, setUnitWeightKg] = useState(firstItem ? Number(firstItem.unitWeightKg) : 0.5);
  const [sellingRatePerPc, setSellingRatePerPc] = useState(firstItem ? Number(firstItem.defaultJobRate) : 120);
  const [rawMetalRatePerKg, setRawMetalRatePerKg] = useState(680);
  const [wastagePct, setWastagePct] = useState(Number(initStd.wastagePct));
  const [furnaceOilCostPerPc, setFurnaceOilCostPerPc] = useState(27.56);
  const [lubeOilCostPerPc, setLubeOilCostPerPc] = useState(1.35);
  const [crucibleCostPerPc, setCrucibleCostPerPc] = useState(1.97);
  const [directLaborPerPc, setDirectLaborPerPc] = useState(12.0);
  const [factoryOverheadPerPc, setFactoryOverheadPerPc] = useState(14.5);
  const [ohFrom, setOhFrom] = useState(defFrom);
  const [ohTo, setOhTo] = useState(defTo);
  const [ohAllocNote, setOhAllocNote] = useState(
    'Pulls allocated Factory Overhead (e.g., 8th-to-8th electricity bills) from production batches in the chosen billing dates.'
  );
  const [filters, setFilters] = useState<Record<string, string>>({ mode: 'All', search: '' });

  const autoFillNorms = (targetCode: string, targetStdId: string, targetWt: number, targetMode: string) => {
    const item = state.items.find(i => i.code === targetCode);
    const std = targetStdId ? getStandardById(state, targetStdId) : getStandardForItem(state, item || null);
    const basisKg = Number(std.batchBasisKg) || 1000;
    const crucLife = Number(std.crucibleLifeKg) || 0;

    const findCostRate = (predicate: (r: (typeof state.rawMaterials)[0]) => boolean, fallback: number) =>
      (state.rawMaterials.find(r => r.standardId === std.id && predicate(r)) || state.rawMaterials.find(predicate))
        ?.avgRate || fallback;
    const fOilRate = findCostRate(r => r.name.toLowerCase().includes('furnace oil'), 260);
    const lOilRate = findCostRate(r => {
      const n = r.name.toLowerCase();
      return n.includes('lubrication oil') || n.includes('lube oil') || n.includes('drawing oil');
    }, 850);
    const crucibleRate = findCostRate(r => r.name.toLowerCase().includes('crucible'), 18500);
    const linkedRm = item
      ? state.rawMaterials.find(r => r.id === item.linkedRawMaterialId || r.name === item.linkedRawMaterial)
      : null;
    const ownRawRate =
      linkedRm && linkedRm.ownershipType === 'Own Material' && Number(linkedRm.avgRate) > 0
        ? Number(linkedRm.avgRate)
        : state.rawMaterials.find(
            r => r.ownershipType === 'Own Material' && r.unit === 'KG' && r.standardId === std.id && Number(r.avgRate) > 0
          )?.avgRate ||
          state.rawMaterials.find(r => r.ownershipType === 'Own Material' && r.unit === 'KG')?.avgRate ||
          680;

    const rawReqPerPc = targetWt / Math.max(0.01, 1 - Number(std.wastagePct) / 100);
    setRawMetalRatePerKg(ownRawRate);
    setWastagePct(Number(std.wastagePct));
    setFurnaceOilCostPerPc(Number((rawReqPerPc * (Number(std.furnaceOilLtr || 0) / basisKg) * fOilRate).toFixed(2)));
    setLubeOilCostPerPc(Number((rawReqPerPc * (Number(std.lubeOilLtr || 0) / basisKg) * lOilRate).toFixed(2)));
    setCrucibleCostPerPc(crucLife > 0 ? Number(((rawReqPerPc / crucLife) * crucibleRate).toFixed(2)) : 0);
    if (item) {
      setSellingRatePerPc(targetMode === 'Own Material Sale' ? item.defaultOwnRate : item.defaultJobRate);
      setDirectLaborPerPc(Number(item.pieceRate) > 0 ? Number(item.pieceRate) : 12.0);
    }
  };

  useEffect(() => {
    if (firstItem) {
      autoFillNorms(firstItem.code, initStd.id, Number(firstItem.unitWeightKg), mode);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleItemChange = (nextCode: string) => {
    setItemCode(nextCode);
    const it = state.items.find(i => i.code === nextCode);
    if (!it) return;
    const resolvedStd = getStandardForItem(state, it);
    const nextMode = it.ownershipType === 'Own Material' ? 'Own Material Sale' : 'Job-Work (Party Material)';
    setUnitWeightKg(Number(it.unitWeightKg));
    setStdId(resolvedStd.id);
    setMode(nextMode);
    autoFillNorms(nextCode, resolvedStd.id, Number(it.unitWeightKg), nextMode);
  };

  const handleModeChange = (nextMode: string) => {
    setMode(nextMode);
    const it = state.items.find(i => i.code === itemCode);
    if (it) {
      setSellingRatePerPc(nextMode === 'Own Material Sale' ? it.defaultOwnRate : it.defaultJobRate);
    }
  };

  const handleApplyPeriodOh = () => {
    if (!ohFrom || !ohTo || ohFrom > ohTo) {
      showToast('Please select a valid Billing Period Start and End date.', 'error');
      return;
    }
    const res = computePeriodOverheadSuggestion(state, itemCode, ohFrom, ohTo, unitWeightKg);
    if (!res.ok) {
      setOhAllocNote(res.reason);
      showToast(res.reason, 'warning');
      return;
    }
    setFactoryOverheadPerPc(Number(res.ohPerPc.toFixed(2)));
    setOhAllocNote(
      `Applied (${res.method}): ${fmtCurr(Math.round(res.windowAllocatedRs))} across ${res.windowBatchCount} batch(es) (${fmtNum(
        res.windowWtKg,
        1
      )} kg) = Rs. ${res.ohPerKg.toFixed(2)}/kg → Rs. ${res.ohPerPc.toFixed(2)}/pc`
    );
    showToast(`Factory OH updated to Rs. ${res.ohPerPc.toFixed(2)}/pc from ${ohFrom} to ${ohTo}.`, 'success');
  };

  const handleSaveCost = (e: React.FormEvent) => {
    e.preventDefault();
    const item = state.items.find(i => i.code === itemCode);
    if (!item) return;
    const savedCode = mode === 'Own Material Sale' ? `${itemCode}-OWN` : itemCode;
    const savedName = mode === 'Own Material Sale' ? `${item.name} (Own Metal)` : item.name;
    const std = stdId ? getStandardById(state, stdId) : getStandardForItem(state, item);

    updateState(prev => {
      const next = structuredClone(prev);
      const entry = {
        id: nextId('CST', next.unitCosts),
        itemCode: savedCode,
        itemName: savedName,
        mode,
        standardId: std?.id || '',
        standardMaterial: std?.material || '',
        unitWeightKg,
        rawMetalRatePerKg,
        wastagePct,
        furnaceOilCostPerPc,
        lubeOilCostPerPc,
        crucibleCostPerPc,
        directLaborPerPc,
        factoryOverheadPerPc,
        sellingRatePerPc
      };
      const existingIdx = next.unitCosts.findIndex(c => c.itemCode === savedCode);
      if (existingIdx >= 0) {
        next.unitCosts[existingIdx] = { ...next.unitCosts[existingIdx], ...entry };
      } else {
        next.unitCosts.push(entry);
      }
      return next;
    });

    showToast(`Saved cost sheet for ${savedName}.`, 'success');
  };

  const activeStd = getStandardById(state, stdId);
  const labels = getStandardProcessLabels(activeStd);
  const preview = computeUnitCostBreakdown({
    mode,
    unitWeightKg,
    rawMetalRatePerKg,
    wastagePct,
    furnaceOilCostPerPc,
    lubeOilCostPerPc,
    crucibleCostPerPc,
    directLaborPerPc,
    factoryOverheadPerPc,
    sellingRatePerPc
  });

  const filteredCosts = (state.unitCosts || []).filter(c => {
    if (filters.mode !== 'All' && c.mode !== filters.mode) return false;
    return matchesSearch(filters.search, [c.itemCode, c.itemName, c.mode]);
  });

  const handleExport = (format: 'xls' | 'csv') => {
    downloadSpreadsheet(
      'Cost_Per_Unit',
      'Unit Cost Matrix',
      [
        'Code',
        'Item',
        'Mode',
        'Unit Wt kg',
        'Metal/Pc',
        'Wastage/Pc',
        'Primary Oil/Pc',
        'Lube Oil/Pc',
        'Tooling/Pc',
        'Labor/Pc',
        'Overhead/Pc',
        'Total Cost/Pc',
        'Total Cost/Kg',
        'Sale Rate/Pc',
        'Gross Profit/Pc',
        'Margin %'
      ],
      filteredCosts.map(c => {
        const b = computeUnitCostBreakdown(c);
        return [
          c.itemCode,
          c.itemName,
          c.mode,
          Number(c.unitWeightKg),
          Number(b.rawMetalCost.toFixed(2)),
          Number(b.wastageCost.toFixed(2)),
          Number(c.furnaceOilCostPerPc || 0),
          Number(c.lubeOilCostPerPc || 0),
          Number(c.crucibleCostPerPc || 0),
          Number(c.directLaborPerPc || 0),
          Number(c.factoryOverheadPerPc || 0),
          Number(b.totalCostPerPc.toFixed(2)),
          Number(b.totalCostPerKg.toFixed(2)),
          Number(c.sellingRatePerPc || 0),
          Number(b.grossProfitPerPc.toFixed(2)),
          Number(b.grossMarginPct.toFixed(1))
        ];
      }),
      format,
      msg => showToast(msg, 'success')
    );
  };

  return (
    <div className="space-y-6">
      {state.items.length === 0 && (
        <EmptySetupBanner
          title="No Production Items Configured Yet"
          description="Add your finished items in Configurations & Masters first to calculate Job-Work vs. Own Material unit costs and gross margins."
          buttonLabel="Add Production Items"
          onNavigate={onNavigate}
          targetRoute="configurations"
          targetSubTab="items"
        />
      )}

      <form onSubmit={handleSaveCost} className="bg-white p-5 rounded-xl border border-slate-200 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Unit Cost &amp; Gross Margin Calculator</h2>
            <p className="text-xs text-slate-500">
              Uses each item&apos;s Material Standard for Wastage/Scrap %, Fuel/Drawing Oil &amp; Tooling/Crucible
              amortization; zeroes Raw Material &amp; Wastage when Mode = Job-Work
            </p>
          </div>
          <button
            type="button"
            onClick={() => autoFillNorms(itemCode, stdId, unitWeightKg, mode)}
            className="px-3 py-1.5 text-xs font-semibold text-slatebrand-700 bg-slatebrand-50 hover:bg-slatebrand-100 rounded-lg border border-slatebrand-200 whitespace-nowrap"
          >
            Auto-Fill Norms from Standard
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Select Item</label>
            <select
              value={itemCode}
              onChange={e => handleItemChange(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              {state.items.filter(i => i.category !== 'Trading Item').length === 0 ? (
                <option value="">— Add Items in Configurations First —</option>
              ) : (
                state.items
                  .filter(i => i.category !== 'Trading Item')
                  .map(it => (
                    <option key={it.code} value={it.code}>
                      {it.code} — {it.name} ({it.unitWeightKg} kg)
                    </option>
                  ))
              )}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Material Standard</label>
            <select
              value={stdId}
              onChange={e => {
                setStdId(e.target.value);
                autoFillNorms(itemCode, e.target.value, unitWeightKg, mode);
              }}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              {(state.standards || []).map(s => (
                <option key={s.id} value={s.id}>
                  {s.id}: {s.material}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Production / Sale Mode</label>
            <select
              value={mode}
              onChange={e => handleModeChange(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="Job-Work (Party Material)">Job-Work (Party Material)</option>
              <option value="Own Material Sale">Own Material Sale</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Unit Weight (kg/pc)</label>
            <NumericInput
              min={0.000001}
              step="0.000001"
              value={unitWeightKg}
              onValueChange={setUnitWeightKg}
              required
              className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Selling / Labor Rate (Rs./pc)</label>
            <NumericInput
              min={0}
              step="0.01"
              value={sellingRatePerPc}
              onValueChange={setSellingRatePerPc}
              className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Raw Material (Rs./kg)</label>
            <NumericInput
              min={0}
              step="0.01"
              value={rawMetalRatePerKg}
              onValueChange={setRawMetalRatePerKg}
              className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">{labels.wastageShort} (%)</label>
            <NumericInput
              min={0}
              step="0.1"
              value={wastagePct}
              onValueChange={setWastagePct}
              className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">{labels.primaryOilShort} (Rs./pc)</label>
            <NumericInput
              min={0}
              step="0.01"
              value={furnaceOilCostPerPc}
              onValueChange={setFurnaceOilCostPerPc}
              className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">{labels.secondaryOilShort} (Rs./pc)</label>
            <NumericInput
              min={0}
              step="0.01"
              value={lubeOilCostPerPc}
              onValueChange={setLubeOilCostPerPc}
              className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">{labels.toolingWearLabel} (Rs./pc)</label>
            <NumericInput
              min={0}
              step="0.01"
              value={crucibleCostPerPc}
              onValueChange={setCrucibleCostPerPc}
              className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Direct Labor (Rs./pc)</label>
            <NumericInput
              min={0}
              step="any"
              value={directLaborPerPc}
              onValueChange={setDirectLaborPerPc}
              className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Factory OH (Rs./pc)</label>
            <NumericInput
              min={0}
              step="0.01"
              value={factoryOverheadPerPc}
              onValueChange={setFactoryOverheadPerPc}
              className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
            />
          </div>
        </div>

        <div className="p-3 rounded-lg bg-indigo-50/60 border border-indigo-200 flex flex-wrap items-end justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-end gap-2.5">
            <div>
              <label className="block text-[11px] font-semibold text-indigo-900 mb-1">Billing Period Start</label>
              <input
                type="date"
                value={ohFrom}
                onChange={e => setOhFrom(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-indigo-200 rounded-lg bg-white text-slate-800"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-indigo-900 mb-1">Billing Period End</label>
              <input
                type="date"
                value={ohTo}
                onChange={e => setOhTo(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-indigo-200 rounded-lg bg-white text-slate-800"
              />
            </div>
            <button
              type="button"
              onClick={handleApplyPeriodOh}
              className="px-3 py-1.5 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-lg shadow-2xs whitespace-nowrap"
            >
              Allocate Period Expenses → Factory OH/pc
            </button>
          </div>
          <div className="text-[11px] text-indigo-900 font-medium">{ohAllocNote}</div>
        </div>

        <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-4 text-xs">
          <div className="flex flex-wrap gap-4">
            <span>
              Metal + Wastage:{' '}
              <strong className="font-mono tabular-nums">
                Rs. {preview.rawMetalCost.toFixed(2)} + Rs. {preview.wastageCost.toFixed(2)}
              </strong>
            </span>
            <span>
              Total Cost / Pc:{' '}
              <strong className="font-mono tabular-nums text-slate-900">Rs. {preview.totalCostPerPc.toFixed(2)}</strong>
            </span>
            <span>
              Total Cost / Kg:{' '}
              <strong className="font-mono tabular-nums text-slate-700">Rs. {preview.totalCostPerKg.toFixed(2)}</strong>
            </span>
          </div>
          <div>
            Gross Profit:{' '}
            <strong
              className={`font-mono tabular-nums ${
                preview.grossProfitPerPc >= 0 ? 'text-emerald-700' : 'text-rose-600'
              }`}
            >
              Rs. {preview.grossProfitPerPc.toFixed(2)} / pc ({preview.grossMarginPct.toFixed(1)}%)
            </strong>
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={state.items.length === 0}
            className="px-5 py-2 text-sm font-semibold text-white bg-slatebrand-700 hover:bg-slatebrand-800 disabled:bg-slate-400 rounded-lg shadow-xs transition whitespace-nowrap"
          >
            Save Cost Sheet Row
          </button>
        </div>
      </form>

      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900">Standard Item Unit Costing &amp; Margin Matrix</h3>
          <ExportButtons onExport={handleExport} />
        </div>
        <FilterBar
          filterState={filters}
          onChange={(f, v) => setFilters(prev => ({ ...prev, [f]: v }))}
          onReset={() => setFilters({ mode: 'All', search: '' })}
          showDates={false}
          selects={[
            {
              field: 'mode',
              label: 'Production / Sale Mode',
              options: ['All', 'Job-Work (Party Material)', 'Own Material Sale']
            }
          ]}
          searchPlaceholder="Search item code, item name, or mode..."
          totalCount={state.unitCosts.length}
          filteredCount={filteredCosts.length}
        />

        {state.unitCosts.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">No unit cost sheets saved yet.</div>
        ) : filteredCosts.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">No unit cost sheets match your active filters.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-3 py-2.5 font-semibold">Code</th>
                  <th className="px-3 py-2.5 font-semibold">Item &amp; Mode</th>
                  <th className="px-3 py-2.5 font-semibold text-right">Wt (kg)</th>
                  <th className="px-3 py-2.5 font-semibold text-right">Material + Wastage</th>
                  <th className="px-3 py-2.5 font-semibold text-right">Oils + Tooling</th>
                  <th className="px-3 py-2.5 font-semibold text-right">Labor + OH</th>
                  <th className="px-3 py-2.5 font-semibold text-right">Cost / Pc</th>
                  <th className="px-3 py-2.5 font-semibold text-right">Cost / Kg</th>
                  <th className="px-3 py-2.5 font-semibold text-right">Sale Rate</th>
                  <th className="px-3 py-2.5 font-semibold text-right">Profit / Pc</th>
                  <th className="px-3 py-2.5 font-semibold text-right">Margin %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredCosts.map(c => {
                  const b = computeUnitCostBreakdown(c);
                  const consTotal =
                    Number(c.furnaceOilCostPerPc) + Number(c.lubeOilCostPerPc) + Number(c.crucibleCostPerPc || 0);
                  return (
                    <tr key={c.id + c.itemCode} className="hover:bg-slate-50">
                      <td className="px-3 py-2.5 font-mono font-semibold text-slatebrand-700">{c.itemCode}</td>
                      <td className="px-3 py-2.5">
                        <div className="font-semibold text-slate-900">{c.itemName}</div>
                        <div
                          className={`text-[11px] font-medium mt-0.5 ${
                            c.mode === 'Own Material Sale' ? 'text-emerald-700' : 'text-indigo-700'
                          }`}
                        >
                          {c.mode}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">{c.unitWeightKg}</td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        {fmtNum(b.rawMetalCost + b.wastageCost, 2)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">{fmtNum(consTotal, 2)}</td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        {fmtNum(Number(c.directLaborPerPc) + Number(c.factoryOverheadPerPc), 2)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums font-bold text-slate-900">
                        Rs. {fmtNum(b.totalCostPerPc, 2)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-600">
                        Rs. {fmtNum(b.totalCostPerKg, 2)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold text-slatebrand-700">
                        Rs. {fmtNum(c.sellingRatePerPc, 2)}
                      </td>
                      <td
                        className={`px-3 py-2.5 text-right font-mono tabular-nums font-bold ${
                          b.grossProfitPerPc >= 0 ? 'text-emerald-700' : 'text-rose-600'
                        }`}
                      >
                        Rs. {fmtNum(b.grossProfitPerPc, 2)}
                      </td>
                      <td
                        className={`px-3 py-2.5 text-right font-mono tabular-nums font-bold ${
                          b.grossMarginPct >= 20 ? 'text-emerald-700' : 'text-amber-700'
                        }`}
                      >
                        {b.grossMarginPct.toFixed(1)}%
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// AUDIT AND ADJUSTMENTS VIEW
// ---------------------------------------------------------------------------
export const AuditView: React.FC<CommonViewProps> = ({
  state,
  updateState,
  onNavigate,
  onOpenMaterialLedger,
  showToast
}) => {
  const reconcilableItems = state.rawMaterials.filter(
    r => r.category === 'Consumables' || r.ownershipType === 'Own Material'
  );
  const defaultRecItem = reconcilableItems[0];

  const [activeLiveStdId, setActiveLiveStdId] = useState(getDefaultStandard(state).id);
  const [showLiveSection, setShowLiveSection] = useState(false);
  const [showRecSection, setShowRecSection] = useState(false);
  const [showTheftSection, setShowTheftSection] = useState(false);
  const [showRecForm, setShowRecForm] = useState(false);
  const [selectedPostedAuditId, setSelectedPostedAuditId] = useState<string | null>(null);
  const auditPanelRef = useRef<HTMLDivElement | null>(null);
  const [recDate, setRecDate] = useState('2026-12-09');
  const [recMatId, setRecMatId] = useState(defaultRecItem?.id || '');
  const [recPhysQty, setRecPhysQty] = useState(defaultRecItem ? Number(defaultRecItem.qty) : 0);
  const [recReason, setRecReason] = useState('');

  const [recFilters, setRecFilters] = useState<Record<string, string>>({
    dateFrom: '',
    dateTo: '',
    materialId: 'All',
    search: ''
  });
  const [auditFilters, setAuditFilters] = useState<Record<string, string>>({
    dateFrom: '',
    dateTo: '',
    status: 'All',
    party: 'All',
    search: ''
  });
  const [adjFilters, setAdjFilters] = useState<Record<string, string>>({
    dateFrom: '',
    dateTo: '',
    direction: 'All',
    party: 'All',
    search: ''
  });

  // Draft values per open audit card
  type SplitAllocDraft = { itemCode: string; itemName: string; materialId: string; absQtyKg: number };
  type AuditDraftState = {
    verifiedQty: number;
    componentVerifiedQtys: Record<string, number>;
    reasonCode: string;
    adjustmentTarget: string;
    allocationMode: 'single_pool' | 'split_pools';
    targetItemCode: string;
    targetMaterialId: string;
    splitAllocations: SplitAllocDraft[];
    reviewerNotes: string;
  };
  const [auditDrafts, setAuditDrafts] = useState<Record<string, AuditDraftState>>({});
  const [editRecDraft, setEditRecDraft] = useState<{
    id: string;
    date: string;
    materialName: string;
    unit: string;
    bookStock: number;
    physicalStock: number;
    rate: number;
    reason: string;
    postedBy: string;
  } | null>(null);

  useEffect(() => {
    if (!recMatId && defaultRecItem) {
      setRecMatId(defaultRecItem.id);
      setRecPhysQty(Number(defaultRecItem.qty));
    }
  }, [defaultRecItem, recMatId]);

  const selectedRecRm = reconcilableItems.find(r => r.id === recMatId) || defaultRecItem;
  const bookQty = selectedRecRm ? Number(selectedRecRm.qty) : 0;
  const recDiff = Number((recPhysQty - bookQty).toFixed(3));
  const recValImpact = selectedRecRm ? Math.abs(recDiff) * (Number(selectedRecRm.avgRate) || 0) : 0;
  const recMetric = selectedRecRm ? getConsumableMetricForMaterial(state, selectedRecRm) : null;

  const handleRecMatChange = (id: string) => {
    setRecMatId(id);
    const rm = reconcilableItems.find(r => r.id === id);
    if (rm) setRecPhysQty(Number(rm.qty));
  };

  const handlePostReconciliation = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRecRm) return;

    let errMsg = '';
    let flagCreatedMsg = '';
    let postedDiff = recDiff;

    updateState(prev => {
      const res = postPhysicalReconciliation(prev, {
        date: recDate,
        materialId: selectedRecRm.id,
        physicalQty: recPhysQty,
        reason: recReason,
        postedBy: 'Audit Reviewer'
      });
      if (!res.ok) {
        errMsg = res.error;
        return prev;
      }
      postedDiff = res.varianceQty;
      if (res.flagId) {
        flagCreatedMsg = ` Flag ${res.flagId} raised in Configurations to update default rate or skip.`;
      }
      return res.state;
    });

    if (errMsg) {
      showToast(errMsg, errMsg.includes('No variance') ? 'info' : 'error');
      return;
    }

    setRecReason('');
    setShowRecForm(false);
    showToast(
      `Reconciled ${selectedRecRm.name}: ${postedDiff > 0 ? '+' : ''}${postedDiff} ${selectedRecRm.unit} posted to P&L COGS.${flagCreatedMsg}`,
      flagCreatedMsg ? 'warning' : 'success'
    );
  };

  const kgRawPools = useMemo(
    () => (state.rawMaterials || []).filter(r => !isConsumablePool(state, r) && r.unit === 'KG'),
    [state]
  );

  const findDefaultPoolForAuditItem = (
    itemCodeHint: string | undefined,
    partyName: string,
    ownType: 'Own Material' | 'Party Material'
  ) => {
    const item = itemCodeHint ? state.items.find(i => i.code === itemCodeHint) : undefined;
    if (item) {
      const linked = kgRawPools.find(
        r =>
          r.ownershipType === ownType &&
          (ownType === 'Own Material' || r.partyName === partyName) &&
          ((item.linkedRawMaterialId && r.id === item.linkedRawMaterialId) || r.name === item.linkedRawMaterial)
      );
      if (linked) return linked.id;
      const anyLinked = kgRawPools.find(
        r => (item.linkedRawMaterialId && r.id === item.linkedRawMaterialId) || r.name === item.linkedRawMaterial
      );
      if (anyLinked) return anyLinked.id;
    }
    const partyMatch =
      ownType === 'Own Material'
        ? kgRawPools.find(r => r.ownershipType === 'Own Material')
        : kgRawPools.find(r => r.ownershipType === 'Party Material' && r.partyName === partyName);
    return partyMatch?.id || kgRawPools[0]?.id || '';
  };

  const buildSplitAllocations = (
    a: (typeof state.audits)[0],
    compQtys: Record<string, number>,
    totalAbsKg: number,
    existing?: SplitAllocDraft[]
  ): SplitAllocDraft[] => {
    const sale = state.sales.find(s => s.id === a.sourceRef);
    const ownType = sale?.ownershipType || 'Party Material';
    const comps = a.assemblyComponents || [];
    if (comps.length === 0) return [];
    const totalWt = comps.reduce(
      (s, c) => s + Number(compQtys[c.itemCode] ?? c.verifiedQty ?? c.qty) * Number(c.unitWeightKg),
      0
    );
    let remaining = Number(totalAbsKg.toFixed(3));
    return comps.map((c, idx) => {
      const prevRow = existing?.find(e => e.itemCode === c.itemCode);
      const matId = prevRow?.materialId || findDefaultPoolForAuditItem(c.itemCode, a.partyName, ownType);
      let share = 0;
      if (idx === comps.length - 1) {
        share = Math.max(0, Number(remaining.toFixed(3)));
      } else {
        const compWt = Number(compQtys[c.itemCode] ?? c.verifiedQty ?? c.qty) * Number(c.unitWeightKg);
        const ratio = totalWt > 0 ? compWt / totalWt : 1 / comps.length;
        share = Number((totalAbsKg * ratio).toFixed(3));
        remaining = Number((remaining - share).toFixed(3));
      }
      return {
        itemCode: c.itemCode,
        itemName: c.itemName,
        materialId: matId,
        absQtyKg: share
      };
    });
  };

  const getDraft = (a: (typeof state.audits)[0]): AuditDraftState => {
    if (auditDrafts[a.id]) return auditDrafts[a.id];

    const normalizeTarget = (raw: string) => {
      if (
        raw === 'Raw Material Inventory Adjustment' ||
        raw === 'Raw Material Consumption (Excess Weight)' ||
        raw === 'Raw Material (Return Difference)'
      ) {
        return 'Raw Material Inventory Adjustment';
      }
      return 'Hold - Do Not Adjust';
    };

    const sale = state.sales.find(s => s.id === a.sourceRef);
    const ownType = sale?.ownershipType || 'Party Material';
    const compQtys: Record<string, number> = {};
    if (a.isAssembly && Array.isArray(a.assemblyComponents)) {
      for (const c of a.assemblyComponents) {
        compQtys[c.itemCode] = Number(c.verifiedQty ?? c.qty);
      }
    }
    const defaultItemCode = a.isAssembly && a.assemblyComponents?.length ? a.assemblyComponents[0].itemCode : sale?.itemCode || '';
    const defaultMatId = a.adjustmentMaterialId || findDefaultPoolForAuditItem(defaultItemCode, a.partyName, ownType);
    const initAbsKg = Math.abs(Number(a.varianceKg) || 0);

    return {
      verifiedQty: a.verifiedQty ?? a.qtyDispatched,
      componentVerifiedQtys: compQtys,
      reasonCode: a.reasonCode,
      adjustmentTarget: normalizeTarget(a.adjustmentTarget),
      allocationMode: 'single_pool',
      targetItemCode: defaultItemCode,
      targetMaterialId: defaultMatId,
      splitAllocations: a.isAssembly ? buildSplitAllocations(a, compQtys, initAbsKg) : [],
      reviewerNotes: a.reviewerNotes
    };
  };

  const updateDraft = (audit: (typeof state.audits)[0], updater: (cur: AuditDraftState) => AuditDraftState) => {
    const cur = getDraft(audit);
    setAuditDrafts(prev => ({
      ...prev,
      [audit.id]: updater(cur)
    }));
  };

  const setDraftField = <K extends keyof AuditDraftState>(
    audit: (typeof state.audits)[0],
    field: K,
    value: AuditDraftState[K]
  ) => {
    updateDraft(audit, cur => ({ ...cur, [field]: value }));
  };

  const handleResolveAudit = (auditId: string, decision: 'Approved' | 'Rejected') => {
    const a = state.audits.find(x => x.id === auditId);
    if (!a) return;
    const draft = getDraft(a);
    const sale = state.sales.find(s => s.id === a.sourceRef);
    const isReturn = sale?.entryType === 'Return';
    const isAsm = Boolean(a.isAssembly && a.assemblyComponents?.length);

    let verifiedBookWeight = Number(draft.verifiedQty) * Number(a.unitWeightKg);
    if (isAsm && a.assemblyComponents) {
      verifiedBookWeight = Number(
        a.assemblyComponents
          .reduce(
            (sum, c) =>
              sum + Number(draft.componentVerifiedQtys[c.itemCode] ?? c.qty) * Number(c.unitWeightKg),
            0
          )
          .toFixed(3)
      );
    }
    const recalcVar = Number((Number(a.customerScaleWeightKg) - verifiedBookWeight).toFixed(3));
    const rawAdjKg = Number((isReturn ? recalcVar : -recalcVar).toFixed(3));
    const adjSign = rawAdjKg < 0 ? -1 : 1;

    let postingError = '';
    let postingEffect = '';

    updateState(prev => {
      const res = resolveSaleAudit(prev, {
        auditId,
        decision,
        verifiedQty: Number(draft.verifiedQty),
        componentVerifiedQtys: isAsm ? draft.componentVerifiedQtys : undefined,
        reasonCode: draft.reasonCode,
        adjustmentTarget: draft.adjustmentTarget,
        targetItemCode: isAsm && draft.allocationMode === 'single_pool' ? draft.targetItemCode : undefined,
        targetMaterialId:
          draft.adjustmentTarget === 'Raw Material Inventory Adjustment' && draft.allocationMode === 'single_pool'
            ? draft.targetMaterialId
            : undefined,
        varianceAllocations:
          isAsm &&
          draft.adjustmentTarget === 'Raw Material Inventory Adjustment' &&
          draft.allocationMode === 'split_pools'
            ? draft.splitAllocations.map(sp => ({
                itemCode: sp.itemCode,
                itemName: sp.itemName,
                materialId: sp.materialId,
                adjustmentQtyKg: Number((adjSign * (Number(sp.absQtyKg) || 0)).toFixed(3))
              }))
            : undefined,
        reviewerNotes: draft.reviewerNotes
      });
      if (!res.ok) {
        postingError = res.error;
        return prev;
      }
      postingEffect = res.postingEffect;
      return res.state;
    });

    if (postingError) {
      showToast(postingError, postingError.includes('already been posted') ? 'warning' : 'error');
      return;
    }
    showToast(`Audit ${auditId}: ${postingEffect}.`, 'success');
  };

  const pendingFlags = (state.consumptionFlags || []).filter(f => f.status === 'Pending');
  const pendingWeightFlags = (state.itemWeightFlags || []).filter(f => f.status === 'Pending');
  const filteredRecs = (state.reconciliations || []).filter(r => {
    if (!matchesDateRange(r.date, recFilters.dateFrom, recFilters.dateTo)) return false;
    if (recFilters.materialId !== 'All' && r.materialId !== recFilters.materialId) return false;
    return matchesSearch(recFilters.search, [r.id, r.date, r.materialName, r.reason, r.postedBy]);
  });

  const openAudits = (state.audits || []).filter(a => a.status === 'Open Investigation');
  const postedAudits = (state.audits || []).filter(a => a.status !== 'Open Investigation');

  const filteredOpenAudits = openAudits.filter(a => {
    if (!matchesDateRange(a.date, auditFilters.dateFrom, auditFilters.dateTo)) return false;
    if (auditFilters.party !== 'All' && a.partyName !== auditFilters.party) return false;
    return matchesSearch(auditFilters.search, [
      a.id,
      a.date,
      a.sourceRef,
      a.partyName,
      a.itemName,
      ...(a.assemblyComponents || []).map(c => `${c.itemCode} ${c.itemName}`),
      a.reasonCode,
      a.adjustmentTarget,
      a.reviewerNotes
    ]);
  });

  const selectedPostedAudit = selectedPostedAuditId
    ? postedAudits.find(a => a.id === selectedPostedAuditId) || null
    : null;

  const getAdjustmentPoolName = (a: (typeof state.audits)[0]) => {
    if (Array.isArray(a.adjustmentAllocations) && a.adjustmentAllocations.length > 0) {
      if (a.adjustmentAllocations.length === 1) {
        return a.adjustmentAllocations[0].materialName;
      }
      return a.adjustmentAllocations
        .map(al => `${al.materialName} (${al.adjustmentQtyKg > 0 ? '+' : ''}${fmtNum(al.adjustmentQtyKg, 2)} kg)`)
        .join(' + ');
    }
    if (a.adjustmentMaterialId) {
      const rm = state.rawMaterials.find(r => r.id === a.adjustmentMaterialId);
      if (rm) return rm.name;
    }
    return Number(a.adjustmentQtyKg) === 0 ? 'No Stock Change' : 'Raw Material Pool';
  };

  const filteredPostedEntries = postedAudits.filter(a => {
    if (!matchesDateRange(a.date, adjFilters.dateFrom, adjFilters.dateTo)) return false;
    if (adjFilters.direction === 'Positive (+)' && Number(a.adjustmentQtyKg) <= 0) return false;
    if (adjFilters.direction === 'Negative (-)' && Number(a.adjustmentQtyKg) >= 0) return false;
    if (adjFilters.direction === 'No Adjustment (0 kg)' && Number(a.adjustmentQtyKg) !== 0) return false;
    if (adjFilters.party !== 'All' && a.partyName !== adjFilters.party) return false;
    return matchesSearch(adjFilters.search, [
      a.id,
      a.date,
      a.sourceRef,
      a.partyName,
      a.itemName,
      a.status,
      getAdjustmentPoolName(a),
      a.postingEffect,
      a.reviewerNotes
    ]);
  });

  const totalPositiveAdjKg = filteredPostedEntries.reduce(
    (sum, a) => sum + (Number(a.adjustmentQtyKg) > 0 ? Number(a.adjustmentQtyKg) : 0),
    0
  );
  const totalNegativeAdjKg = filteredPostedEntries.reduce(
    (sum, a) => sum + (Number(a.adjustmentQtyKg) < 0 ? Math.abs(Number(a.adjustmentQtyKg)) : 0),
    0
  );
  const netAdjKg = Number((totalPositiveAdjKg - totalNegativeAdjKg).toFixed(3));

  const handleOpenPostedAudit = (auditId: string) => {
    setSelectedPostedAuditId(prev => (prev === auditId ? null : auditId));
    setTimeout(() => {
      auditPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 30);
  };

  return (
    <div className="space-y-6">
      {pendingFlags.length > 0 && (
        <div className="bg-amber-50 border border-amber-300 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-amber-950">
            <span className="p-1.5 rounded-lg bg-amber-600 text-white">
              <Flag className="w-4 h-4" />
            </span>
            <span>
              <strong>{pendingFlags.length} Consumable Default Rate Flag(s)</strong> pending in Configurations &amp;
              Masters. Compare live average consumption and choose to update default rates or skip.
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('configurations', 'standards')}
            className="px-3.5 py-1.5 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg shadow-xs whitespace-nowrap"
          >
            Configure Consumption Rates →
          </button>
        </div>
      )}

      {pendingWeightFlags.length > 0 && (
        <div className="bg-amber-50 border border-amber-300 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-amber-950">
            <span className="p-1.5 rounded-lg bg-amber-600 text-white">
              <Flag className="w-4 h-4" />
            </span>
            <span>
              <strong>{pendingWeightFlags.length} Item Weight Adjustment Notification(s)</strong> pending in Item
              Properties to prevent future sale scale variances.
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('configurations', 'items')}
            className="px-3.5 py-1.5 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg shadow-xs whitespace-nowrap"
          >
            Review Item Weights →
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <button
          type="button"
          onClick={() => setShowLiveSection(prev => !prev)}
          className={`w-full min-h-[68px] px-4 py-3 rounded-xl border shadow-xs transition-all flex items-center justify-between gap-3 text-left ${
            showLiveSection
              ? 'bg-slatebrand-700 text-white border-slatebrand-700'
              : 'bg-white text-slate-900 border-slate-200 hover:border-slatebrand-400 hover:bg-slate-50'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`p-2 rounded-lg shrink-0 ${
                showLiveSection ? 'bg-white/15 text-white' : 'bg-slatebrand-50 text-slatebrand-700'
              }`}
            >
              <Sliders className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-bold truncate">Live Average Consumption</div>
              <div className={`text-[11px] truncate ${showLiveSection ? 'text-slatebrand-100' : 'text-slate-500'}`}>
                Consumable burn vs norms
              </div>
            </div>
          </div>
          {showLiveSection ? (
            <ChevronUp className="w-4 h-4 shrink-0" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
          )}
        </button>

        <button
          type="button"
          onClick={() => setShowRecSection(prev => !prev)}
          className={`w-full min-h-[68px] px-4 py-3 rounded-xl border shadow-xs transition-all flex items-center justify-between gap-3 text-left ${
            showRecSection
              ? 'bg-amber-600 text-white border-amber-600'
              : 'bg-white text-slate-900 border-slate-200 hover:border-amber-400 hover:bg-amber-50/40'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`p-2 rounded-lg shrink-0 ${
                showRecSection ? 'bg-white/20 text-white' : 'bg-amber-50 text-amber-700'
              }`}
            >
              <Gauge className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-bold truncate">Physical Stock Reconciliation</div>
              <div className={`text-[11px] truncate ${showRecSection ? 'text-amber-100' : 'text-slate-500'}`}>
                {(state.reconciliations || []).length} reconciliation entry(s)
              </div>
            </div>
          </div>
          {showRecSection ? (
            <ChevronUp className="w-4 h-4 shrink-0" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
          )}
        </button>

        <button
          type="button"
          onClick={() => setShowTheftSection(prev => !prev)}
          className={`w-full min-h-[68px] px-4 py-3 rounded-xl border shadow-xs transition-all flex items-center justify-between gap-3 text-left ${
            showTheftSection
              ? 'bg-rose-900 text-white border-rose-900'
              : 'bg-white text-slate-900 border-slate-200 hover:border-rose-400 hover:bg-rose-50/40'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`p-2 rounded-lg shrink-0 ${
                showTheftSection ? 'bg-white/15 text-white' : 'bg-rose-50 text-rose-700'
              }`}
            >
              <ShieldAlert className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-bold truncate">Theft &amp; Dual-Scale Variance Control</div>
              <div
                className={`text-[11px] truncate ${
                  showTheftSection
                    ? 'text-rose-100'
                    : openAudits.length > 0
                      ? 'text-rose-700 font-semibold'
                      : 'text-slate-500'
                }`}
              >
                {openAudits.length} pending · {postedAudits.length} posted
              </div>
            </div>
          </div>
          {showTheftSection ? (
            <ChevronUp className="w-4 h-4 shrink-0" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
          )}
        </button>
      </div>

      {showLiveSection && (
        <LiveConsumablesPanel state={state} activeStdId={activeLiveStdId} onChangeStdId={setActiveLiveStdId} />
      )}

      {showRecSection && (
      <div className="bg-white rounded-xl border border-amber-300 shadow-xs overflow-hidden">
        <div className="px-4 py-3 border-b border-amber-200 bg-amber-50 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-lg bg-amber-600 text-white">
              <Gauge className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-amber-950">
                Physical Stock &amp; Tank Dip-Stick Reconciliation (Estimate vs. Reality True-Up)
              </h2>
              <p className="text-xs text-amber-800">
                Posting a consumable reconciliation with variance updates live average consumption and raises a{' '}
                <strong>Rate Review Flag</strong> in Configurations.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowRecForm(prev => !prev)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg shadow-xs transition whitespace-nowrap ${
              showRecForm
                ? 'text-slate-700 bg-white hover:bg-slate-100 border border-slate-300'
                : 'text-white bg-amber-600 hover:bg-amber-700'
            }`}
          >
            {showRecForm ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
            <span>{showRecForm ? 'Hide Reconciliation Form' : 'Open Reconciliation Form'}</span>
          </button>
        </div>

        {showRecForm && (
          <form onSubmit={handlePostReconciliation} className="p-4 space-y-3 border-b border-slate-200">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Reconciliation Date</label>
                <input
                  type="date"
                  value={recDate}
                  onChange={e => setRecDate(e.target.value)}
                  required
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <div className="lg:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">Consumable / Own Stock Pool</label>
                <select
                  value={selectedRecRm?.id || ''}
                  onChange={e => handleRecMatChange(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  {reconcilableItems.length === 0 ? (
                    <option value="">— No Own Stock / Consumable Pools Available —</option>
                  ) : (
                    reconcilableItems.map(r => (
                      <option key={r.id} value={r.id}>
                        {r.name} (Book Est: {fmtNum(r.qty, 2)} {r.unit} @ {fmtCurr(r.avgRate)})
                      </option>
                    ))
                  )}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">System Book Stock (Est.)</label>
                <input
                  type="text"
                  value={fmtNum(bookQty, 2)}
                  readOnly
                  className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-slate-100 text-slate-700 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Actual Physical Count</label>
                <NumericInput
                  min={0}
                  step="0.01"
                  value={recPhysQty}
                  onValueChange={setRecPhysQty}
                  className="w-full px-3 py-2 text-xs font-mono tabular-nums border border-slate-300 rounded-lg focus:ring-2 focus:ring-amber-500"
                />
              </div>
            </div>

            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs flex flex-wrap items-center justify-between gap-2">
              {!selectedRecRm ? (
                <span>Add Own Stock or Consumable pools to reconcile physical dip-stick counts.</span>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-3">
                    {recDiff === 0 ? (
                      <span className="text-slate-600">
                        Physical count matches estimated book balance ({fmtNum(bookQty, 2)} {selectedRecRm.unit}). Zero
                        variance.
                      </span>
                    ) : recDiff < 0 ? (
                      <span>
                        Shortfall / Extra Burn:{' '}
                        <strong className="font-mono tabular-nums text-rose-600">
                          {recDiff} {selectedRecRm.unit}
                        </strong>{' '}
                        (Actual usage exceeded batch estimate)
                      </span>
                    ) : (
                      <span>
                        Surplus / Efficiency Gain:{' '}
                        <strong className="font-mono tabular-nums text-emerald-700">
                          +{recDiff} {selectedRecRm.unit}
                        </strong>{' '}
                        (Actual usage was lower than estimate)
                      </span>
                    )}
                    {recMetric && (
                      <span className="text-slate-600">
                        Default:{' '}
                        <strong className="font-mono">
                          {fmtNum(recMetric.defaultRate, recMetric.stdField === 'crucibleLifeKg' ? 0 : 2)}{' '}
                          {recMetric.rateUnitLabel}
                        </strong>{' '}
                        · Live Avg:{' '}
                        <strong className="font-mono text-slatebrand-800">
                          {fmtNum(recMetric.liveRate, recMetric.stdField === 'crucibleLifeKg' ? 0 : 2)}{' '}
                          {recMetric.rateUnitLabel}
                        </strong>
                      </span>
                    )}
                  </div>
                  {recDiff !== 0 && (
                    <span className={`font-semibold ${recDiff < 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
                      P&amp;L True-Up: {recDiff < 0 ? `+${fmtCurr(recValImpact)} COGS` : `-${fmtCurr(recValImpact)} Saving`}
                    </span>
                  )}
                </>
              )}
            </div>

            <div className="flex flex-col sm:flex-row gap-3">
              <input
                type="text"
                value={recReason}
                onChange={e => setRecReason(e.target.value)}
                placeholder="Reason for variance (e.g. Furnace burner ran hot, premature crucible crack, dip-stick audit)..."
                required
                className="flex-1 px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
              <button
                type="button"
                onClick={() => setShowRecForm(false)}
                className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg border border-slate-300 shrink-0 whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={reconcilableItems.length === 0}
                className="px-4 py-2 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 disabled:bg-slate-400 rounded-lg shadow-xs shrink-0 whitespace-nowrap"
              >
                Post Physical True-Up &amp; Update COGS
              </button>
            </div>
          </form>
        )}

        {(state.reconciliations || []).length > 0 && (
          <div className="border-t border-slate-200">
            <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-bold text-slate-700">
                Physical Stock &amp; Dip-Stick Reconciliation Log ({state.reconciliations.length})
              </h3>
              <ExportButtons
                onExport={format =>
                  downloadSpreadsheet(
                    'Physical_Stock_Reconciliations',
                    'Stock Reconciliations',
                    [
                      'Rec ID',
                      'Date',
                      'Material',
                      'Unit',
                      'Book Est Qty',
                      'Physical Actual Qty',
                      'Variance Qty',
                      'P&L Impact (Rs.)',
                      'Reason',
                      'Posted By'
                    ],
                    filteredRecs.map(r => [
                      r.id,
                      r.date,
                      r.materialName,
                      r.unit,
                      Number(r.bookStock),
                      Number(r.physicalStock),
                      Number(r.varianceQty),
                      Number(
                        (r.varianceQty < 0 ? Math.abs(r.varianceValue) : -Math.abs(r.varianceValue)).toFixed(2)
                      ),
                      r.reason,
                      r.postedBy || ''
                    ]),
                    format,
                    msg => showToast(msg, 'success')
                  )
                }
              />
            </div>
            <FilterBar
              filterState={recFilters}
              onChange={(f, v) => setRecFilters(prev => ({ ...prev, [f]: v }))}
              onReset={() => setRecFilters({ dateFrom: '', dateTo: '', materialId: 'All', search: '' })}
              showDates
              selects={[
                {
                  field: 'materialId',
                  label: 'Material / Consumable',
                  options: [{ value: 'All', label: 'All Materials' }, ...reconcilableItems.map(r => ({ value: r.id, label: r.name }))]
                }
              ]}
              searchPlaceholder="Rec ID, material, or variance reason..."
              totalCount={state.reconciliations.length}
              filteredCount={filteredRecs.length}
            />
            {filteredRecs.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                No physical reconciliations match the selected date range or filters.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-2 font-semibold">Rec ID</th>
                      <th className="px-4 py-2 font-semibold">Date</th>
                      <th className="px-4 py-2 font-semibold">Material / Consumable</th>
                      <th className="px-4 py-2 font-semibold text-right">Book (Est.)</th>
                      <th className="px-4 py-2 font-semibold text-right">Physical (Actual)</th>
                      <th className="px-4 py-2 font-semibold text-right">Variance Qty</th>
                      <th className="px-4 py-2 font-semibold text-right">P&amp;L Cost Impact</th>
                      <th className="px-4 py-2 font-semibold">Root Cause / Notes</th>
                      <th className="px-4 py-2 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredRecs.map(r => (
                      <tr key={r.id} className="hover:bg-slate-50">
                        <td className="px-4 py-2 font-mono font-semibold text-amber-800">{r.id}</td>
                        <td className="px-4 py-2 text-slate-600">{r.date}</td>
                        <td className="px-4 py-2 font-semibold text-slate-900">
                          {r.materialId && onOpenMaterialLedger ? (
                            <button
                              type="button"
                              onClick={() => onOpenMaterialLedger(r.materialId)}
                              title={`Open ${r.materialName} Stock Ledger`}
                              className="inline-flex items-center gap-1 text-slatebrand-700 hover:underline text-left"
                            >
                              <span>{r.materialName}</span>
                              <BookOpen className="w-3 h-3 opacity-65 shrink-0" />
                            </button>
                          ) : (
                            r.materialName
                          )}
                        </td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums">
                          {fmtNum(r.bookStock, 2)} {r.unit}
                        </td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums font-semibold">
                          {fmtNum(r.physicalStock, 2)} {r.unit}
                        </td>
                        <td
                          className={`px-4 py-2 text-right font-mono tabular-nums font-bold ${
                            r.varianceQty < 0 ? 'text-rose-600' : 'text-emerald-700'
                          }`}
                        >
                          {r.varianceQty > 0 ? '+' : ''}
                          {fmtNum(r.varianceQty, 2)} {r.unit}
                        </td>
                        <td
                          className={`px-4 py-2 text-right font-mono tabular-nums font-semibold ${
                            r.varianceQty < 0 ? 'text-rose-700' : 'text-emerald-700'
                          }`}
                        >
                          {r.varianceQty < 0
                            ? `+${fmtCurr(Math.abs(r.varianceValue))} COGS`
                            : `-${fmtCurr(Math.abs(r.varianceValue))} Saving`}
                        </td>
                        <td className="px-4 py-2 text-slate-600">{r.reason}</td>
                        <td className="px-4 py-2 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() =>
                              setEditRecDraft({
                                id: r.id,
                                date: r.date,
                                materialName: r.materialName,
                                unit: r.unit,
                                bookStock: Number(r.bookStock) || 0,
                                physicalStock: Number(r.physicalStock) || 0,
                                rate: Number(r.rate) || 0,
                                reason: r.reason || '',
                                postedBy: r.postedBy || ''
                              })
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-slatebrand-700 bg-slatebrand-50 hover:bg-slatebrand-100 border border-slatebrand-200 rounded-md"
                          >
                            <Pencil className="w-3 h-3" />
                            <span>Edit</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {editRecDraft && (() => {
          const d = editRecDraft;
          const editDiff = Number(((Number(d.physicalStock) || 0) - d.bookStock).toFixed(3));
          const editImpact = Math.abs(editDiff) * (Number(d.rate) || 0);

          const handleSaveRecEdit = (e: React.FormEvent) => {
            e.preventDefault();
            let errMsg = '';
            updateState(prev => {
              const res = updateReconciliationEntry(prev, {
                id: d.id,
                date: d.date,
                physicalStock: d.physicalStock,
                reason: d.reason,
                postedBy: d.postedBy
              });
              if (!res.ok) {
                errMsg = res.error;
                return prev;
              }
              return res.state;
            });
            if (errMsg) {
              showToast(errMsg, 'error');
              return;
            }
            showToast(`Updated reconciliation ${d.id} (${d.date}).`, 'success');
            setEditRecDraft(null);
          };

          return (
            <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
              <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-lg overflow-hidden my-auto">
                <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
                  <h4 className="text-sm font-bold text-slate-900">Edit Stock Reconciliation — {d.id}</h4>
                  <button
                    type="button"
                    onClick={() => setEditRecDraft(null)}
                    className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <form onSubmit={handleSaveRecEdit} className="p-5 space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Reconciliation Date</label>
                      <input
                        type="date"
                        value={d.date}
                        onChange={e => setEditRecDraft(prev => (prev ? { ...prev, date: e.target.value } : prev))}
                        required
                        className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Material / Consumable</label>
                      <input
                        type="text"
                        value={d.materialName}
                        readOnly
                        className="w-full px-3 py-2 text-xs bg-slate-100 text-slate-700 border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">System Book Stock ({d.unit})</label>
                      <input
                        type="text"
                        value={fmtNum(d.bookStock, 2)}
                        readOnly
                        className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-slate-100 text-slate-700 border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Actual Physical Count ({d.unit})</label>
                      <NumericInput
                        min={0}
                        step="0.01"
                        value={d.physicalStock}
                        onValueChange={val => setEditRecDraft(prev => (prev ? { ...prev, physicalStock: val } : prev))}
                        className="w-full px-3 py-2 text-xs font-mono tabular-nums border border-slate-300 rounded-lg bg-white"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Root Cause / Reason</label>
                      <input
                        type="text"
                        value={d.reason}
                        onChange={e => setEditRecDraft(prev => (prev ? { ...prev, reason: e.target.value } : prev))}
                        required
                        className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Posted By</label>
                      <input
                        type="text"
                        value={d.postedBy}
                        onChange={e => setEditRecDraft(prev => (prev ? { ...prev, postedBy: e.target.value } : prev))}
                        className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                      />
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between text-xs">
                    <span>
                      Variance:{' '}
                      <strong className={`font-mono ${editDiff < 0 ? 'text-rose-600' : 'text-emerald-700'}`}>
                        {editDiff > 0 ? '+' : ''}
                        {editDiff} {d.unit}
                      </strong>
                    </span>
                    <span className={`font-semibold ${editDiff < 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
                      {editDiff < 0 ? `+${fmtCurr(editImpact)} COGS` : `-${fmtCurr(editImpact)} Saving`}
                    </span>
                  </div>
                  <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => setEditRecDraft(null)}
                      className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="px-4 py-2 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg"
                    >
                      Save Changes
                    </button>
                  </div>
                </form>
              </div>
            </div>
          );
        })()}
      </div>
      )}

      {showTheftSection && (
      <>
      <div className="bg-rose-950 text-white p-4 rounded-xl border border-rose-800 flex items-start gap-3">
        <div className="p-2 rounded-lg bg-rose-900 text-rose-300 shrink-0">
          <ShieldAlert className="w-5 h-5" />
        </div>
        <div>
          <div className="text-sm font-bold">Theft &amp; Dual-Scale Weight Variance Control Gate</div>
          <p className="text-xs text-rose-100/90 mt-0.5">
            <strong>Audit Rule:</strong> Verify the physical piece count first, then choose{' '}
            <strong>Raw Material Inventory</strong> to post a positive (underweight return) or negative (overweight
            consumption) raw-material adjustment based on the variance. Every adjustment automatically sends a weight
            review notification to <strong>Item Properties</strong> to prevent future variances.
          </p>
        </div>
      </div>

      {openAudits.length > 0 && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Dual-Scale Dispatch Audit Cases ({openAudits.length} Pending)
              </h3>
              <p className="text-xs text-slate-500">
                Unapproved sale audits awaiting verification. Once approved or rejected, each entry moves to the bottom
                register.
              </p>
            </div>
            <ExportButtons
              onExport={format =>
                downloadSpreadsheet(
                  'Dual_Scale_Pending_Audits',
                  'Pending Audits',
                  [
                    'Audit ID',
                    'Date',
                    'Source Ref',
                    'Party',
                    'Item',
                    'Qty Dispatched',
                    'Verified Pcs',
                    'Book Wt kg',
                    'Customer Scale kg',
                    'Variance kg',
                    'Status',
                    'Reason Code',
                    'Adjustment Target',
                    'Notes'
                  ],
                  filteredOpenAudits.map(a => [
                    a.id,
                    a.date,
                    a.sourceRef,
                    a.partyName,
                    a.itemName,
                    Number(a.qtyDispatched),
                    Number(a.verifiedQty ?? a.qtyDispatched),
                    Number(a.bookWeightKg),
                    Number(a.customerScaleWeightKg),
                    Number(a.varianceKg),
                    a.status,
                    a.reasonCode || '',
                    a.adjustmentTarget || '',
                    a.reviewerNotes || ''
                  ]),
                  format,
                  msg => showToast(msg, 'success')
                )
              }
            />
          </div>

          <FilterBar
            filterState={auditFilters}
            onChange={(f, v) => setAuditFilters(prev => ({ ...prev, [f]: v }))}
            onReset={() => setAuditFilters({ dateFrom: '', dateTo: '', status: 'All', party: 'All', search: '' })}
            showDates
            selects={[
              {
                field: 'party',
                label: 'Party / Customer',
                options: ['All', ...Array.from(new Set(openAudits.map(a => a.partyName).filter(Boolean)))]
              }
            ]}
            searchPlaceholder="Audit ID, sale ref, party, item, or notes..."
            totalCount={openAudits.length}
            filteredCount={filteredOpenAudits.length}
          />

          <div className="p-4">
            {filteredOpenAudits.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                No pending audit cases match the selected date range or filters.
              </div>
            ) : (
              <div className="space-y-4">
                {filteredOpenAudits.map(a => {
                  const isAsm = Boolean(a.isAssembly && Array.isArray(a.assemblyComponents) && a.assemblyComponents.length > 0);
                  const expectedMissingPcs = a.unitWeightKg > 0 ? Math.abs(Math.round(a.varianceKg / a.unitWeightKg)) : 0;
                  const draft = getDraft(a);
                  const sale = state.sales.find(s => s.id === a.sourceRef);
                  const isReturn = sale?.entryType === 'Return';
                  const saleOwn = sale?.ownershipType || 'Party Material';

                  const verifiedBookWeight = isAsm && a.assemblyComponents
                    ? Number(
                        a.assemblyComponents
                          .reduce(
                            (sum, c) =>
                              sum +
                              Number(draft.componentVerifiedQtys[c.itemCode] ?? c.verifiedQty ?? c.qty) *
                                Number(c.unitWeightKg),
                            0
                          )
                          .toFixed(3)
                      )
                    : Number((Number(draft.verifiedQty) * Number(a.unitWeightKg)).toFixed(3));

                  const recalcVar = Number((Number(a.customerScaleWeightKg) - verifiedBookWeight).toFixed(3));
                  const rawAdjustmentKg = Number((isReturn ? recalcVar : -recalcVar).toFixed(3));
                  const neededAbsKg = Math.abs(rawAdjustmentKg);
                  const splitAllocatedAbs = Number(
                    draft.splitAllocations.reduce((s, r) => s + (Number(r.absQtyKg) || 0), 0).toFixed(3)
                  );
                  const splitRemainingAbs = Number((neededAbsKg - splitAllocatedAbs).toFixed(3));

                  const eligiblePools = kgRawPools.filter(
                    r => r.ownershipType === saleOwn && (saleOwn === 'Own Material' || r.partyName === a.partyName)
                  );
                  const poolChoices = eligiblePools.length > 0 ? eligiblePools : kgRawPools;

                  return (
                    <div key={a.id} className="bg-white rounded-xl border border-rose-300 shadow-sm overflow-hidden">
                      <div className="px-4 py-3 border-b bg-rose-50/70 border-rose-200 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-mono font-bold px-2 py-0.5 rounded bg-slate-800 text-white">{a.id}</span>
                          {isAsm && (
                            <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 text-[10px] font-bold uppercase tracking-wide">
                              Assembly Set
                            </span>
                          )}
                          <span className="text-slate-700">
                            Source: <span className="font-mono font-semibold text-slatebrand-700">{a.sourceRef}</span>
                          </span>
                          <span className="text-slate-400">·</span>
                          <span className="text-slate-500">{a.date}</span>
                          <span className="text-slate-400">·</span>
                          <span className="font-bold text-slate-900">
                            {a.partyName} — {a.itemName}
                          </span>
                        </div>
                        <span className="text-xs font-bold text-rose-700">{a.status}</span>
                      </div>

                      <div className="p-4 grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                        <div className="lg:col-span-5 space-y-2">
                          <div className="grid grid-cols-3 gap-2 bg-slate-50 p-3 rounded-lg border border-slate-200 text-xs">
                            <div>
                              <div className="text-slate-500">Book Weight</div>
                              <div className="font-mono tabular-nums font-bold text-slate-900 mt-0.5">
                                {fmtNum(a.bookWeightKg, 2)} kg
                              </div>
                              <div className="text-[11px] text-slate-500">
                                {isAsm
                                  ? `${fmtNum(a.qtyDispatched)} sets collective`
                                  : `${fmtNum(a.qtyDispatched)} pcs × ${a.unitWeightKg}`}
                              </div>
                            </div>
                            <div>
                              <div className="text-slate-500">Customer Scale</div>
                              <div className="font-mono tabular-nums font-bold text-slate-900 mt-0.5">
                                {fmtNum(a.customerScaleWeightKg, 2)} kg
                              </div>
                              <div className="text-[11px] text-slate-500">Governing weight</div>
                            </div>
                            <div>
                              <div className="text-slate-500">Variance</div>
                              <div
                                className={`font-mono tabular-nums font-bold mt-0.5 ${
                                  a.varianceKg < 0 ? 'text-rose-600' : 'text-emerald-600'
                                }`}
                              >
                                {a.varianceKg > 0 ? '+' : ''}
                                {fmtNum(a.varianceKg, 2)} kg
                              </div>
                              <div className="text-[11px] text-rose-700 font-medium">
                                {a.varianceKg < 0
                                  ? isAsm
                                    ? 'Short Weight'
                                    : `≈ ${expectedMissingPcs} pcs equiv.`
                                  : 'Surplus'}
                              </div>
                            </div>
                          </div>

                          {isAsm && a.assemblyComponents && (
                            <div className="bg-indigo-50/50 border border-indigo-200 rounded-lg p-2.5 text-[11px] text-indigo-950 space-y-1">
                              <div className="font-bold">Assembly Breakdown:</div>
                              {a.assemblyComponents.map(c => (
                                <div key={c.itemCode} className="flex justify-between font-mono tabular-nums">
                                  <span className="font-sans font-medium">{c.itemName}</span>
                                  <span>
                                    {fmtNum(c.qty)} pcs × {c.unitWeightKg} kg = {fmtNum(c.bookWeightKg, 2)} kg
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                          {isAsm && a.assemblyComponents ? (
                            <div className="sm:col-span-3 bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-semibold text-slate-800">
                                  Physically Verified Piece Count (Per Component)
                                </span>
                                <span className="text-[11px] text-indigo-800 font-medium">
                                  Verified Book Wt: <strong className="font-mono">{fmtNum(verifiedBookWeight, 3)} kg</strong> ·
                                  Recalc Variance:{' '}
                                  <strong className="font-mono">
                                    {recalcVar > 0 ? '+' : ''}
                                    {fmtNum(recalcVar, 3)} kg
                                  </strong>
                                </span>
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                                {a.assemblyComponents.map(comp => {
                                  const cq = draft.componentVerifiedQtys[comp.itemCode] ?? comp.verifiedQty ?? comp.qty;
                                  return (
                                    <div key={comp.itemCode} className="bg-white p-2 rounded-lg border border-slate-200">
                                      <label className="block text-[11px] font-semibold text-slate-700 mb-1 truncate">
                                        {comp.itemName} (Book: {fmtNum(comp.qty)} pcs)
                                      </label>
                                      <NumericInput
                                        min={0}
                                        step="1"
                                        value={cq}
                                        onValueChange={v =>
                                          updateDraft(a, cur => {
                                            const nextMap = { ...cur.componentVerifiedQtys, [comp.itemCode]: v };
                                            return { ...cur, componentVerifiedQtys: nextMap };
                                          })
                                        }
                                        className="w-full px-2.5 py-1.5 font-mono tabular-nums border border-slate-300 rounded-md bg-white"
                                      />
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          ) : (
                            <>
                              <div>
                                <label className="block font-semibold text-slate-700 mb-1">
                                  Physically Verified Piece Count
                                </label>
                                <NumericInput
                                  min={0}
                                  step="1"
                                  value={draft.verifiedQty}
                                  onValueChange={v => setDraftField(a, 'verifiedQty', v)}
                                  className="w-full px-2.5 py-2 font-mono tabular-nums border border-slate-300 rounded-lg bg-white"
                                />
                                <p className="text-[10px] text-slate-500 mt-1">
                                  Book dispatch: {fmtNum(a.qtyDispatched)} pcs
                                </p>
                              </div>

                              <div className="sm:col-span-2 rounded-lg border border-indigo-200 bg-indigo-50 p-3">
                                <div className="font-semibold text-indigo-900">Audit Calculation</div>
                                <div className="text-[11px] text-indigo-800 mt-0.5">
                                  Verified count: <strong>{fmtNum(draft.verifiedQty)} pcs</strong> · Scale variance vs
                                  original book:{' '}
                                  <strong>
                                    {a.varianceKg > 0 ? '+' : ''}
                                    {fmtNum(a.varianceKg, 3)} kg
                                  </strong>{' '}
                                  · Recalculated variance after count:{' '}
                                  <strong>
                                    {recalcVar > 0 ? '+' : ''}
                                    {fmtNum(recalcVar, 3)} kg
                                  </strong>
                                </div>
                              </div>
                            </>
                          )}

                          <div>
                            <label className="block font-semibold text-slate-700 mb-1">Reason Code</label>
                            <select
                              value={draft.reasonCode}
                              onChange={e => setDraftField(a, 'reasonCode', e.target.value)}
                              className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
                            >
                              {[
                                'Suspected Theft / Short Dispatch',
                                'Excess Piece Weight',
                                'Minor Piece Weight Variance',
                                'Scale / Tare Calibration Error',
                                'Production Scrap / Rework',
                                'Incorrect Piece Count'
                              ].map(r => (
                                <option key={r} value={r}>
                                  {r}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="sm:col-span-2">
                            <label className="block font-semibold text-slate-700 mb-1">
                              Inventory Adjustment Target
                            </label>
                            <select
                              value={draft.adjustmentTarget}
                              onChange={e => setDraftField(a, 'adjustmentTarget', e.target.value)}
                              className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
                            >
                              <option value="Hold - Do Not Adjust">Hold - Do Not Adjust</option>
                              <option value="Raw Material Inventory Adjustment">
                                {rawAdjustmentKg > 0
                                  ? `Raw Material Inventory (+${fmtNum(rawAdjustmentKg, 3)} kg Positive Adjustment)`
                                  : rawAdjustmentKg < 0
                                    ? `Raw Material Inventory (${fmtNum(rawAdjustmentKg, 3)} kg Negative Adjustment)`
                                    : 'Raw Material Inventory (0.000 kg — No Variance)'}
                              </option>
                            </select>
                          </div>

                          {draft.adjustmentTarget === 'Raw Material Inventory Adjustment' && recalcVar !== 0 && (
                            <div className="sm:col-span-3 rounded-lg border border-amber-300 bg-amber-50/70 p-3 space-y-2.5">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div>
                                  <div className="font-bold text-amber-950">
                                    Where to Adjust Variance ({rawAdjustmentKg > 0 ? '+' : ''}
                                    {fmtNum(rawAdjustmentKg, 3)} kg{' '}
                                    {rawAdjustmentKg > 0 ? 'Add to RM' : 'Deduct from RM'})
                                  </div>
                                  <div className="text-[11px] text-amber-900">
                                    {isAsm
                                      ? 'Choose whether to post the full variance to one component/raw-material pool or split it across components.'
                                      : 'Choose the Raw Material pool to receive this weight adjustment.'}
                                  </div>
                                </div>

                                {isAsm && (
                                  <div className="inline-flex rounded-lg bg-amber-200/60 p-0.5 text-[11px] font-semibold">
                                    <button
                                      type="button"
                                      onClick={() => setDraftField(a, 'allocationMode', 'single_pool')}
                                      className={`px-2.5 py-1 rounded-md transition ${
                                        draft.allocationMode === 'single_pool'
                                          ? 'bg-white text-amber-950 shadow-2xs'
                                          : 'text-amber-900 hover:text-amber-950'
                                      }`}
                                    >
                                      100% to One Pool
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateDraft(a, cur => ({
                                          ...cur,
                                          allocationMode: 'split_pools',
                                          splitAllocations: buildSplitAllocations(
                                            a,
                                            cur.componentVerifiedQtys,
                                            neededAbsKg,
                                            cur.splitAllocations
                                          )
                                        }))
                                      }
                                      className={`px-2.5 py-1 rounded-md transition ${
                                        draft.allocationMode === 'split_pools'
                                          ? 'bg-white text-amber-950 shadow-2xs'
                                          : 'text-amber-900 hover:text-amber-950'
                                      }`}
                                    >
                                      Split Across Components
                                    </button>
                                  </div>
                                )}
                              </div>

                              {!isAsm || draft.allocationMode === 'single_pool' ? (
                                <div className={`grid grid-cols-1 ${isAsm ? 'sm:grid-cols-2' : ''} gap-2.5`}>
                                  {isAsm && a.assemblyComponents && (
                                    <div>
                                      <label className="block text-[11px] font-semibold text-amber-950 mb-1">
                                        Attribute Variance To Component
                                      </label>
                                      <select
                                        value={draft.targetItemCode}
                                        onChange={e => {
                                          const code = e.target.value;
                                          const matchedPoolId = findDefaultPoolForAuditItem(code, a.partyName, saleOwn);
                                          updateDraft(a, cur => ({
                                            ...cur,
                                            targetItemCode: code,
                                            targetMaterialId: matchedPoolId || cur.targetMaterialId
                                          }));
                                        }}
                                        className="w-full px-2.5 py-1.5 text-xs border border-amber-300 rounded-lg bg-white"
                                      >
                                        {a.assemblyComponents.map(c => (
                                          <option key={c.itemCode} value={c.itemCode}>
                                            {c.itemCode} — {c.itemName} (Weight review flag)
                                          </option>
                                        ))}
                                      </select>
                                    </div>
                                  )}
                                  <div>
                                    <label className="block text-[11px] font-semibold text-amber-950 mb-1">
                                      Target Raw Material Pool (KG)
                                    </label>
                                    <select
                                      value={draft.targetMaterialId}
                                      onChange={e => setDraftField(a, 'targetMaterialId', e.target.value)}
                                      className="w-full px-2.5 py-1.5 text-xs border border-amber-300 rounded-lg bg-white"
                                    >
                                      {poolChoices.length === 0 && <option value="">-- No KG Raw Material Pool --</option>}
                                      {poolChoices.map(r => (
                                        <option key={r.id} value={r.id}>
                                          {r.name} ({r.ownershipType} · {r.partyName}) — Avail: {fmtNum(r.qty, 2)} kg
                                        </option>
                                      ))}
                                    </select>
                                  </div>
                                </div>
                              ) : (
                                <div className="space-y-2">
                                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                    <span className="font-medium text-amber-950">
                                      Needed: <strong className="font-mono">{fmtNum(neededAbsKg, 3)} kg</strong> ·
                                      Allocated: <strong className="font-mono">{fmtNum(splitAllocatedAbs, 3)} kg</strong> ·{' '}
                                      <span
                                        className={`font-bold ${
                                          Math.abs(splitRemainingAbs) <= 0.015 ? 'text-emerald-700' : 'text-rose-700'
                                        }`}
                                      >
                                        Remaining: {fmtNum(splitRemainingAbs, 3)} kg
                                      </span>
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateDraft(a, cur => ({
                                          ...cur,
                                          splitAllocations: buildSplitAllocations(
                                            a,
                                            cur.componentVerifiedQtys,
                                            neededAbsKg,
                                            cur.splitAllocations
                                          )
                                        }))
                                      }
                                      className="px-2.5 py-1 text-[11px] font-semibold text-amber-950 bg-white hover:bg-amber-100 border border-amber-300 rounded-md"
                                    >
                                      Auto-Split by Weight
                                    </button>
                                  </div>

                                  {draft.splitAllocations.map((sp, idx) => (
                                    <div
                                      key={sp.itemCode}
                                      className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center bg-white p-2 rounded-lg border border-amber-200"
                                    >
                                      <div className="sm:col-span-3 font-semibold text-slate-800 truncate">
                                        {sp.itemName}
                                      </div>
                                      <div className="sm:col-span-6">
                                        <select
                                          value={sp.materialId}
                                          onChange={e =>
                                            updateDraft(a, cur => ({
                                              ...cur,
                                              splitAllocations: cur.splitAllocations.map((row, i) =>
                                                i === idx ? { ...row, materialId: e.target.value } : row
                                              )
                                            }))
                                          }
                                          className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                                        >
                                          {poolChoices.map(r => (
                                            <option key={r.id} value={r.id}>
                                              {r.name} ({r.partyName} · {fmtNum(r.qty, 1)} kg)
                                            </option>
                                          ))}
                                        </select>
                                      </div>
                                      <div className="sm:col-span-3 flex items-center gap-1">
                                        <span className="font-mono font-bold text-slate-600">
                                          {rawAdjustmentKg < 0 ? '-' : '+'}
                                        </span>
                                        <NumericInput
                                          min={0}
                                          step="0.001"
                                          value={sp.absQtyKg}
                                          onValueChange={val =>
                                            updateDraft(a, cur => ({
                                              ...cur,
                                              splitAllocations: cur.splitAllocations.map((row, i) =>
                                                i === idx ? { ...row, absQtyKg: val } : row
                                              )
                                            }))
                                          }
                                          className="w-full px-2 py-1 text-xs font-mono tabular-nums border border-slate-300 rounded-md bg-white"
                                        />
                                        <span className="text-[11px] text-slate-500">kg</span>
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}

                          <div className="sm:col-span-2">
                            <input
                              type="text"
                              value={draft.reviewerNotes}
                              onChange={e => setDraftField(a, 'reviewerNotes', e.target.value)}
                              placeholder="Investigation remarks..."
                              className="w-full px-3 py-1.5 border border-slate-300 rounded-lg"
                            />
                          </div>

                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => handleResolveAudit(a.id, 'Rejected')}
                              className="px-3 py-1.5 font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg border border-slate-300 whitespace-nowrap"
                            >
                              Reject
                            </button>
                            <button
                              type="button"
                              onClick={() => handleResolveAudit(a.id, 'Approved')}
                              className="px-3.5 py-1.5 font-semibold text-white bg-slatebrand-700 hover:bg-slatebrand-800 rounded-lg shadow-xs whitespace-nowrap"
                            >
                              Approve &amp; Post
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {selectedPostedAudit && (() => {
        const a = selectedPostedAudit;
        const isAsm = Boolean(a.isAssembly && Array.isArray(a.assemblyComponents) && a.assemblyComponents.length > 0);
        const expectedMissingPcs = a.unitWeightKg > 0 ? Math.abs(Math.round(a.varianceKg / a.unitWeightKg)) : 0;
        const verifiedCount = Number(a.verifiedQty ?? a.qtyDispatched);
        const verifiedBookWt =
          a.verifiedBookWeightKg ??
          (isAsm && a.assemblyComponents
            ? Number(
                a.assemblyComponents
                  .reduce((s, c) => s + Number(c.verifiedQty ?? c.qty) * Number(c.unitWeightKg), 0)
                  .toFixed(3)
              )
            : Number((verifiedCount * Number(a.unitWeightKg)).toFixed(3)));
        const recalcVar = Number((Number(a.customerScaleWeightKg) - Number(verifiedBookWt)).toFixed(3));
        return (
          <div ref={auditPanelRef} className="bg-white rounded-xl border border-amber-300 shadow-xs overflow-hidden">
            <div className="px-4 py-3 border-b border-amber-200 bg-amber-50 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-amber-950">
                  Dual-Scale Dispatch Audit Case — {a.id}
                </h3>
                <p className="text-xs text-amber-900">
                  Posted audit record opened from the bottom register.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedPostedAuditId(null)}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg"
              >
                <X className="w-3.5 h-3.5" />
                <span>Close</span>
              </button>
            </div>
            <div className="p-4">
              <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
                <div className="px-4 py-3 border-b bg-slate-50 border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-mono font-bold px-2 py-0.5 rounded bg-slate-800 text-white">{a.id}</span>
                    {isAsm && (
                      <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 text-[10px] font-bold uppercase tracking-wide">
                        Assembly Set
                      </span>
                    )}
                    <span className="text-slate-700">
                      Source: <span className="font-mono font-semibold text-slatebrand-700">{a.sourceRef}</span>
                    </span>
                    <span className="text-slate-400">·</span>
                    <span className="text-slate-500">{a.date}</span>
                    <span className="text-slate-400">·</span>
                    <span className="font-bold text-slate-900">
                      {a.partyName} — {a.itemName}
                    </span>
                  </div>
                  <span
                    className={`text-xs font-bold ${
                      a.status === 'Approved' ? 'text-emerald-700' : 'text-slate-600'
                    }`}
                  >
                    {a.status}
                  </span>
                </div>

                <div className="p-4 grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
                  <div className="lg:col-span-5 grid grid-cols-3 gap-2 bg-slate-50 p-3 rounded-lg border border-slate-200 text-xs">
                    <div>
                      <div className="text-slate-500">Book Weight</div>
                      <div className="font-mono tabular-nums font-bold text-slate-900 mt-0.5">
                        {fmtNum(a.bookWeightKg, 2)} kg
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {isAsm ? `${fmtNum(a.qtyDispatched)} sets collective` : `${fmtNum(a.qtyDispatched)} pcs × ${a.unitWeightKg}`}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">Customer Scale</div>
                      <div className="font-mono tabular-nums font-bold text-slate-900 mt-0.5">
                        {fmtNum(a.customerScaleWeightKg, 2)} kg
                      </div>
                      <div className="text-[11px] text-slate-500">Governing weight</div>
                    </div>
                    <div>
                      <div className="text-slate-500">Variance</div>
                      <div
                        className={`font-mono tabular-nums font-bold mt-0.5 ${
                          a.varianceKg < 0 ? 'text-rose-600' : 'text-emerald-600'
                        }`}
                      >
                        {a.varianceKg > 0 ? '+' : ''}
                        {fmtNum(a.varianceKg, 2)} kg
                      </div>
                      <div className="text-[11px] text-rose-700 font-medium">
                        {a.varianceKg < 0 ? (isAsm ? 'Short Weight' : `≈ ${expectedMissingPcs} pcs equiv.`) : 'Surplus'}
                      </div>
                    </div>
                  </div>

                  <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Physically Verified Count</label>
                      <input
                        type="text"
                        value={
                          isAsm && a.assemblyComponents
                            ? a.assemblyComponents.map(c => `${c.verifiedQty ?? c.qty} ${c.itemName}`).join(' + ')
                            : fmtNum(verifiedCount)
                        }
                        disabled
                        className="w-full px-2.5 py-2 font-mono tabular-nums border border-slate-300 rounded-lg bg-slate-100"
                      />
                      <p className="text-[10px] text-slate-500 mt-1">
                        Book dispatch: {fmtNum(a.qtyDispatched)} {isAsm ? 'sets' : 'pcs'}
                      </p>
                    </div>

                    <div className="sm:col-span-2 rounded-lg border border-indigo-200 bg-indigo-50 p-3">
                      <div className="font-semibold text-indigo-900">Audit Calculation</div>
                      <div className="text-[11px] text-indigo-800 mt-0.5">
                        Verified book wt: <strong>{fmtNum(verifiedBookWt, 3)} kg</strong> · Scale variance vs original book:{' '}
                        <strong>
                          {a.varianceKg > 0 ? '+' : ''}
                          {fmtNum(a.varianceKg, 3)} kg
                        </strong>{' '}
                        · Recalculated variance:{' '}
                        <strong>
                          {recalcVar > 0 ? '+' : ''}
                          {fmtNum(recalcVar, 3)} kg
                        </strong>
                      </div>
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Reason Code</label>
                      <input
                        type="text"
                        value={a.reasonCode || ''}
                        disabled
                        className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-slate-100"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block font-semibold text-slate-700 mb-1">Inventory Adjustment Target</label>
                      <input
                        type="text"
                        value={a.adjustmentTarget || ''}
                        disabled
                        className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-slate-100"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <input
                        type="text"
                        value={a.reviewerNotes || ''}
                        disabled
                        placeholder="Investigation remarks..."
                        className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-slate-100"
                      />
                    </div>

                    <div className="flex items-center justify-end">
                      <div className="text-right space-y-1">
                        <div className="text-[11px] font-medium text-slate-500">Posted: {getAdjustmentPoolName(a)}</div>
                        <div className="text-[11px] font-semibold text-emerald-700 mt-0.5">
                          {a.postingEffect || 'No posting detail recorded'}
                        </div>
                        {onOpenMaterialLedger && Number(a.adjustmentQtyKg) !== 0 && (
                          <div className="flex flex-wrap justify-end gap-1.5 pt-1">
                            {(Array.isArray(a.adjustmentAllocations) && a.adjustmentAllocations.length > 0
                              ? a.adjustmentAllocations
                              : a.adjustmentMaterialId
                                ? [
                                    {
                                      materialId: a.adjustmentMaterialId,
                                      materialName:
                                        state.rawMaterials.find(r => r.id === a.adjustmentMaterialId)?.name ||
                                        'Material Pool'
                                    }
                                  ]
                                : []
                            )
                              .filter((item, idx, arr) => arr.findIndex(x => x.materialId === item.materialId) === idx)
                              .map(al => (
                                <button
                                  key={al.materialId}
                                  type="button"
                                  onClick={() => onOpenMaterialLedger(al.materialId)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-slatebrand-700 bg-slatebrand-50 hover:bg-slatebrand-100 border border-slatebrand-200 rounded-lg"
                                >
                                  <BookOpen className="w-3 h-3" />
                                  <span>Open {al.materialName} Ledger →</span>
                                </button>
                              ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Posted Audit &amp; Inventory Adjustment Entries ({postedAudits.length})
            </h3>
            <p className="text-xs text-slate-500">
              All posted sale audits and raw-material adjustments. Click any entry to open its Dual-Scale Dispatch Audit
              Case.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {filteredPostedEntries.length > 0 && (
              <div className="flex flex-wrap items-center gap-3 text-xs font-mono tabular-nums">
                <span className="text-emerald-700 font-semibold">+{fmtNum(totalPositiveAdjKg, 3)} kg</span>
                <span className="text-rose-700 font-semibold">-{fmtNum(totalNegativeAdjKg, 3)} kg</span>
                <span className="text-slate-700 font-bold">
                  Net: {netAdjKg > 0 ? '+' : ''}
                  {fmtNum(netAdjKg, 3)} kg
                </span>
              </div>
            )}
            <ExportButtons
              onExport={format =>
                downloadSpreadsheet(
                  'Audit_Inventory_Adjustments',
                  'Audit Adjustments',
                  [
                    'Audit ID',
                    'Date',
                    'Posted At',
                    'Sale Ref',
                    'Party',
                    'Item',
                    'Status',
                    'Verified Pcs',
                    'Raw Material Pool',
                    'Direction',
                    'Adjustment kg',
                    'Reason Code',
                    'Posting Effect',
                    'Remarks'
                  ],
                  filteredPostedEntries.map(a => [
                    a.id,
                    a.date,
                    a.adjustmentPostedAt ? a.adjustmentPostedAt.slice(0, 16).replace('T', ' ') : a.date,
                    a.sourceRef,
                    a.partyName,
                    a.itemName,
                    a.status,
                    Number(a.verifiedQty ?? a.qtyDispatched),
                    getAdjustmentPoolName(a),
                    Number(a.adjustmentQtyKg) > 0
                      ? 'Positive (+)'
                      : Number(a.adjustmentQtyKg) < 0
                        ? 'Negative (-)'
                        : 'No Adjustment',
                    Number(a.adjustmentQtyKg),
                    a.reasonCode || '',
                    a.postingEffect || '',
                    a.reviewerNotes || ''
                  ]),
                  format,
                  msg => showToast(msg, 'success')
                )
              }
            />
          </div>
        </div>

        <FilterBar
          filterState={adjFilters}
          onChange={(f, v) => setAdjFilters(prev => ({ ...prev, [f]: v }))}
          onReset={() => setAdjFilters({ dateFrom: '', dateTo: '', direction: 'All', party: 'All', search: '' })}
          showDates
          selects={[
            {
              field: 'direction',
              label: 'Adjustment Type',
              options: ['All', 'Positive (+)', 'Negative (-)', 'No Adjustment (0 kg)']
            },
            {
              field: 'party',
              label: 'Party / Customer',
              options: ['All', ...Array.from(new Set(postedAudits.map(a => a.partyName).filter(Boolean)))]
            }
          ]}
          searchPlaceholder="Audit ID, sale ref, material pool, item, or effect..."
          totalCount={postedAudits.length}
          filteredCount={filteredPostedEntries.length}
        />

        {postedAudits.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            No posted audit entries yet. Approve or reject pending sale audits above to see posted entries here.
          </div>
        ) : filteredPostedEntries.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            No posted audit entries match the selected filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Audit ID / Date</th>
                  <th className="px-4 py-2.5 font-semibold">Sale Ref</th>
                  <th className="px-4 py-2.5 font-semibold">Party &amp; Item</th>
                  <th className="px-4 py-2.5 font-semibold">Raw Material Pool</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Verified Pcs</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Adjustment (kg)</th>
                  <th className="px-4 py-2.5 font-semibold">Status &amp; Effect</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredPostedEntries.map(a => {
                  const adjKg = Number(a.adjustmentQtyKg) || 0;
                  const isPos = adjKg > 0;
                  const isNeg = adjKg < 0;
                  const isSelected = selectedPostedAuditId === a.id;
                  return (
                    <tr
                      key={a.id}
                      onClick={() => handleOpenPostedAudit(a.id)}
                      className={`cursor-pointer transition ${
                        isSelected ? 'bg-amber-50/90' : 'hover:bg-slate-50'
                      }`}
                    >
                      <td className="px-4 py-2.5">
                        <div className="font-mono font-bold text-slatebrand-700 underline decoration-dotted">
                          {a.id}
                        </div>
                        <div className="text-[11px] text-slate-500">{a.date}</div>
                      </td>
                      <td className="px-4 py-2.5 font-mono font-semibold text-slate-800">{a.sourceRef}</td>
                      <td className="px-4 py-2.5">
                        <div className="font-semibold text-slate-900">{a.itemName}</div>
                        <div className="text-[11px] text-slate-500">{a.partyName}</div>
                      </td>
                      <td className="px-4 py-2.5 font-medium text-slate-800">
                        {onOpenMaterialLedger && Number(a.adjustmentQtyKg) !== 0 ? (
                          Array.isArray(a.adjustmentAllocations) && a.adjustmentAllocations.length > 0 ? (
                            <div className="flex flex-wrap gap-1">
                              {a.adjustmentAllocations.map((al, idx) => (
                                <button
                                  key={`${al.materialId}-${idx}`}
                                  type="button"
                                  onClick={e => {
                                    e.stopPropagation();
                                    onOpenMaterialLedger(al.materialId);
                                  }}
                                  title={`Open ${al.materialName} Stock Ledger`}
                                  className="inline-flex items-center gap-1 text-slatebrand-700 hover:underline font-semibold text-left"
                                >
                                  <span>
                                    {al.materialName}
                                    {a.adjustmentAllocations!.length > 1
                                      ? ` (${al.adjustmentQtyKg > 0 ? '+' : ''}${fmtNum(al.adjustmentQtyKg, 2)} kg)`
                                      : ''}
                                  </span>
                                  <BookOpen className="w-3 h-3 opacity-65 shrink-0" />
                                </button>
                              ))}
                            </div>
                          ) : a.adjustmentMaterialId ? (
                            <button
                              type="button"
                              onClick={e => {
                                e.stopPropagation();
                                onOpenMaterialLedger(a.adjustmentMaterialId!);
                              }}
                              title="Open Material Stock Ledger"
                              className="inline-flex items-center gap-1 text-slatebrand-700 hover:underline font-semibold text-left"
                            >
                              <span>{getAdjustmentPoolName(a)}</span>
                              <BookOpen className="w-3 h-3 opacity-65 shrink-0" />
                            </button>
                          ) : (
                            getAdjustmentPoolName(a)
                          )
                        ) : (
                          getAdjustmentPoolName(a)
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                        {fmtNum(a.verifiedQty ?? a.qtyDispatched)} pcs
                      </td>
                      <td
                        className={`px-4 py-2.5 text-right font-mono tabular-nums font-bold ${
                          isPos ? 'text-emerald-700' : isNeg ? 'text-rose-700' : 'text-slate-600'
                        }`}
                      >
                        {isPos ? '+' : ''}
                        {fmtNum(adjKg, 3)} kg
                        <div className="text-[10px] font-semibold uppercase tracking-wide">
                          {isPos ? 'Positive Add' : isNeg ? 'Negative Deduct' : 'No Adjustment'}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-slate-600">
                        <div className="font-medium text-slate-800">
                          <span className={a.status === 'Approved' ? 'text-emerald-700 font-semibold' : 'text-slate-700 font-semibold'}>
                            {a.status}
                          </span>
                          {' · '}
                          {a.postingEffect || a.adjustmentTarget}
                        </div>
                        {a.reviewerNotes && <div className="text-[11px] text-slate-500 mt-0.5">{a.reviewerNotes}</div>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      </>
      )}
    </div>
  );
};
