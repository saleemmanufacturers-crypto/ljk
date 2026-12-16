import React, { useEffect, useState } from 'react';
import { BellRing, Pencil, Scale, X } from 'lucide-react';
import { EmptySetupBanner, ExportButtons, FilterBar, NumericInput } from '../components/SharedUI';
import { postProductionBatch, updateProductionEntry } from '../actions';
import {
  computeExpenseAllocations,
  computeStandardLinkedConsumables,
  getDefaultStandard,
  getStandardById,
  getStandardForItem,
  getStandardProcessLabels,
  isConsumableMaterial
} from '../engine';
import type { ConfigSubTab, ERPState, MaterialStandard, ProductionBatch, ProductionConsumableUsage, RouteId, ToastType } from '../types';
import { downloadSpreadsheet, fmtCurr, fmtNum, matchesDateRange, matchesSearch } from '../utils';

interface ProductionViewProps {
  state: ERPState;
  updateState: (updater: (prev: ERPState) => ERPState) => void;
  onNavigate: (route: RouteId, subTab?: ConfigSubTab) => void;
  showToast: (msg: string, type?: ToastType) => void;
}

export const ProductionView: React.FC<ProductionViewProps> = ({
  state,
  updateState,
  onNavigate,
  showToast
}) => {
  const kgRawMaterials = state.rawMaterials.filter(r => r.unit === 'KG');
  const consumableInventoryPools = state.rawMaterials.filter(
    r => r.category === 'Consumables' || isConsumableMaterial(r)
  );
  const defaultStd = getDefaultStandard(state);
  const manufacturedItems = state.items.filter(i => i.category !== 'Trading Item');
  const firstItem = manufacturedItems[0];

  const resolveItemOperatorName = (it?: (typeof state.items)[number] | null) => {
    if (!it) return '';
    if (it.assignedEmployeeId) {
      const emp = state.employees.find(e => e.id === it.assignedEmployeeId);
      if (emp) return emp.name;
    }
    return it.assignedEmployeeName || '';
  };

  const firstMatchedRm = firstItem
    ? kgRawMaterials.find(
        r => r.id === firstItem.linkedRawMaterialId || r.name === firstItem.linkedRawMaterial
      ) || null
    : null;
  const firstResolvedStd = firstItem
    ? getStandardForItem(state, firstItem, firstMatchedRm)
    : defaultStd;

  const [date, setDate] = useState('2026-12-09');
  const [stdId, setStdId] = useState(firstResolvedStd.id);
  const [rawId, setRawId] = useState(firstMatchedRm?.id || kgRawMaterials[0]?.id || '');
  const [itemCode, setItemCode] = useState(firstItem?.code || '');
  const [operatorName, setOperatorName] = useState(() => resolveItemOperatorName(firstItem));
  const [qtyProduced, setQtyProduced] = useState(500);
  const [rawUsedKg, setRawUsedKg] = useState(265);
  const [furnaceOilUsed, setFurnaceOilUsed] = useState(53);
  const [lubeOilUsed, setLubeOilUsed] = useState(0.8);
  const [crucibleUsedPcs, setCrucibleUsedPcs] = useState(0.053);
  const [consumableInputs, setConsumableInputs] = useState<ProductionConsumableUsage[]>(() =>
    computeStandardLinkedConsumables(state, firstResolvedStd, 265).map(({ norm, stdQty, pool }) => ({
      consumableId: norm.consumableId,
      consumableName: norm.consumableName,
      poolId: pool?.id || norm.poolId || '',
      poolName: pool?.name || '',
      unit: norm.unit || pool?.unit || 'Ltr',
      stdQty,
      usedQty: stdQty
    }))
  );
  const [notes, setNotes] = useState('');
  const [editBatchDraft, setEditBatchDraft] = useState<{
    id: string;
    date: string;
    stdId: string;
    rawId: string;
    itemCode: string;
    operatorName: string;
    qtyProduced: number;
    rawUsedKg: number;
    furnaceOilUsed: number;
    lubeOilUsed: number;
    crucibleUsedPcs: number;
    linkedConsumablesUsed: ProductionConsumableUsage[];
    notes: string;
  } | null>(null);

  const [filters, setFilters] = useState<Record<string, string>>({
    dateFrom: '',
    dateTo: '',
    ownership: 'All',
    standardId: 'All',
    operator: 'All',
    search: ''
  });

  const buildConsumableRows = (targetStd: MaterialStandard, rawKg: number): ProductionConsumableUsage[] => {
    return computeStandardLinkedConsumables(state, targetStd, rawKg).map(({ norm, stdQty, pool }) => ({
      consumableId: norm.consumableId,
      consumableName: norm.consumableName,
      poolId: pool?.id || norm.poolId || '',
      poolName: pool?.name || '',
      unit: norm.unit || pool?.unit || 'Ltr',
      stdQty,
      usedQty: stdQty
    }));
  };

  const syncLegacyConsumablesForRaw = (targetStd: MaterialStandard, rawKg: number) => {
    const basisKg = Number(targetStd.batchBasisKg) || 1000;
    const crucLife = Number(targetStd.crucibleLifeKg) || 0;
    setFurnaceOilUsed(Number(((rawKg / basisKg) * Number(targetStd.furnaceOilLtr || 0)).toFixed(1)));
    setLubeOilUsed(Number(((rawKg / basisKg) * Number(targetStd.lubeOilLtr || 0)).toFixed(2)));
    setCrucibleUsedPcs(crucLife > 0 ? Number((rawKg / crucLife).toFixed(3)) : 0);
    setConsumableInputs(buildConsumableRows(targetStd, rawKg));
  };

  const applySuggestedConsumables = (nextQty: number, nextItemCode: string, nextStdId: string) => {
    const it = state.items.find(i => i.code === nextItemCode);
    const std = getStandardById(state, nextStdId);
    if (!it) {
      syncLegacyConsumablesForRaw(std, rawUsedKg);
      return;
    }
    const finWt = nextQty * Number(it.unitWeightKg);
    const denom = Math.max(0.01, 1 - Number(std.wastagePct) / 100);
    const suggestedRaw = Number((finWt / denom).toFixed(2));
    setRawUsedKg(suggestedRaw);
    syncLegacyConsumablesForRaw(std, suggestedRaw);
  };

  useEffect(() => {
    const targetItem = manufacturedItems.find(i => i.code === itemCode) || firstItem;
    if (!targetItem) return;
    if (!itemCode) {
      setItemCode(targetItem.code);
      const matchedRm = kgRawMaterials.find(
        r => r.id === targetItem.linkedRawMaterialId || r.name === targetItem.linkedRawMaterial
      );
      if (matchedRm) setRawId(matchedRm.id);
      const resolvedStd = getStandardForItem(state, targetItem, matchedRm || null);
      setStdId(resolvedStd.id);
      setOperatorName(resolveItemOperatorName(targetItem));
      applySuggestedConsumables(qtyProduced, targetItem.code, resolvedStd.id);
      return;
    }
    const assignedOp = resolveItemOperatorName(targetItem);
    if (assignedOp && !operatorName) {
      setOperatorName(assignedOp);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.items.length, state.rawMaterials.length, firstItem?.code, firstItem?.assignedEmployeeId, firstItem?.assignedEmployeeName]);

  useEffect(() => {
    const currentStd = getStandardById(state, stdId);
    setConsumableInputs(buildConsumableRows(currentStd, rawUsedKg));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.standards, state.rawMaterials.length]);

  useEffect(() => {
    if (firstItem) {
      applySuggestedConsumables(qtyProduced, firstItem.code, firstResolvedStd.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleItemChange = (nextCode: string) => {
    setItemCode(nextCode);
    const it = state.items.find(i => i.code === nextCode);
    let matchedRm = null;
    if (it) {
      matchedRm = kgRawMaterials.find(
        r => r.id === it.linkedRawMaterialId || r.name === it.linkedRawMaterial
      );
      if (matchedRm) setRawId(matchedRm.id);
      setOperatorName(resolveItemOperatorName(it));
    } else {
      setOperatorName('');
    }
    const resolvedStd = getStandardForItem(state, it || null, matchedRm || null);
    setStdId(resolvedStd.id);
    applySuggestedConsumables(qtyProduced, nextCode, resolvedStd.id);
  };

  const handleRawChange = (nextRawId: string) => {
    setRawId(nextRawId);
    const rm = state.rawMaterials.find(r => r.id === nextRawId);
    if (rm?.standardId && state.standards.some(s => s.id === rm.standardId)) {
      setStdId(rm.standardId);
      applySuggestedConsumables(qtyProduced, itemCode, rm.standardId);
    }
  };

  const handleStdChange = (nextStdId: string) => {
    setStdId(nextStdId);
    applySuggestedConsumables(qtyProduced, itemCode, nextStdId);
  };

  const handleQtyChange = (nextQty: number) => {
    setQtyProduced(nextQty);
    applySuggestedConsumables(nextQty, itemCode, stdId);
  };

  const handleRawUsedChange = (nextRawKg: number) => {
    setRawUsedKg(nextRawKg);
    const std = getStandardById(state, stdId);
    syncLegacyConsumablesForRaw(std, nextRawKg);
  };

  const activeStd = getStandardById(state, stdId);
  const labels = getStandardProcessLabels(activeStd);
  const activeItem = state.items.find(i => i.code === itemCode);
  const finWt = activeItem ? qtyProduced * Number(activeItem.unitWeightKg) : 0;
  const basisKg = Number(activeStd.batchBasisKg) || 1000;
  const crucLife = Number(activeStd.crucibleLifeKg) || 0;
  const wastageKg = rawUsedKg - finWt;
  const wastagePct = rawUsedKg > 0 ? (wastageKg / rawUsedKg) * 100 : 0;
  const stdFOil = (rawUsedKg / basisKg) * Number(activeStd.furnaceOilLtr || 0);
  const stdLOil = (rawUsedKg / basisKg) * Number(activeStd.lubeOilLtr || 0);
  const stdCruc = crucLife > 0 ? rawUsedKg / crucLife : 0;
  const invalidMass = wastageKg < 0;
  const highWastage = wastagePct > Number(activeStd.wastagePct) + 0.05;
  const highConsumable =
    consumableInputs.length > 0
      ? consumableInputs.some(c => c.stdQty > 0 && c.usedQty > c.stdQty * 1.05)
      : (stdFOil > 0 && furnaceOilUsed > stdFOil * 1.05) ||
        (stdLOil > 0 && lubeOilUsed > stdLOil * 1.05) ||
        (stdCruc > 0 && crucibleUsedPcs > stdCruc * 1.05);

  const missingPrereqs = kgRawMaterials.length === 0 || manufacturedItems.length === 0;

  const handleAddProduction = (e: React.FormEvent) => {
    e.preventDefault();
    const rawMat = state.rawMaterials.find(r => r.id === rawId);
    const item = state.items.find(i => i.code === itemCode);
    const std = getStandardById(state, stdId);

    let errMsg = '';
    let createdBatchId = '';
    let wageFlagMsg = '';
    let deductedSummary: string[] = [];

    updateState(prev => {
      const res = postProductionBatch(prev, {
        date,
        stdId,
        rawId,
        itemCode,
        operatorName,
        qtyProduced,
        rawUsedKg,
        furnaceOilUsed,
        lubeOilUsed,
        crucibleUsedPcs,
        consumablesUsed: consumableInputs.length > 0 ? consumableInputs : undefined,
        notes
      });
      if (!res.ok) {
        errMsg = res.error;
        return prev;
      }
      createdBatchId = res.batchId;
      wageFlagMsg = res.wageFlagMsg;
      deductedSummary = res.deductedConsumablesSummary || [];
      return res.state;
    });

    if (errMsg) {
      showToast(errMsg, 'error');
      return;
    }

    setNotes('');
    const consMsg =
      deductedSummary.length > 0 ? ` · Inventory deducted: ${deductedSummary.join(', ')}` : '';
    showToast(
      `Batch ${createdBatchId} (${std.material}) posted: +${qtyProduced} pcs ${item?.name || itemCode}, -${rawUsedKg} kg ${rawMat?.name || ''}${consMsg}.${wageFlagMsg}`,
      'success'
    );
  };

  const filteredProductions = (state.productions || []).filter(p => {
    if (!matchesDateRange(p.date, filters.dateFrom, filters.dateTo)) return false;
    if (filters.ownership !== 'All' && p.ownershipType !== filters.ownership) return false;
    if (filters.standardId !== 'All' && (p.standardId || '') !== filters.standardId) return false;
    if (filters.operator !== 'All' && (p.operatorName || '') !== filters.operator) return false;
    return matchesSearch(filters.search, [
      p.id,
      p.date,
      p.itemCode,
      p.itemName,
      p.rawMaterialName,
      p.partyName,
      p.operatorName,
      p.machine,
      p.standardId,
      p.standardMaterial,
      p.notes
    ]);
  });

  const handleExport = (format: 'xls' | 'csv') => {
    const expAlloc = computeExpenseAllocations(state);
    downloadSpreadsheet(
      'Production_Batches',
      'Production Batches',
      [
        'Batch ID',
        'Date',
        'Standard',
        'Ownership',
        'Party',
        'Raw Material',
        'Item Code',
        'Item Name',
        'Operator',
        'Qty Pcs',
        'Unit Wt kg',
        'Raw Used kg',
        'Finished kg',
        'Wastage kg',
        'Wastage %',
        'Linked Consumables Used',
        'Primary Oil Ltr',
        'Secondary Oil Ltr',
        'Tool/Pot Used',
        'Allocated Period OH (Rs.)',
        'Allocated OH / Pc (Rs.)',
        'Payroll Ref',
        'Notes'
      ],
      filteredProductions.map(p => {
        const payRef = (state.payrolls || []).find(pay => pay.batchRef === p.id);
        const batchAlloc = expAlloc.byBatchId[p.id]?.totalAllocatedRs || 0;
        const ohPc = (Number(p.qtyProduced) || 0) > 0 ? batchAlloc / Number(p.qtyProduced) : 0;
        const linkedSummary =
          Array.isArray(p.linkedConsumablesUsed) && p.linkedConsumablesUsed.length > 0
            ? p.linkedConsumablesUsed
                .map(c => `${c.consumableName}: ${c.usedQty} ${c.unit}${c.poolId ? ` (${c.poolId})` : ''}`)
                .join('; ')
            : `Primary Oil ${p.furnaceOilUsed} Ltr, Lube ${p.lubeOilUsed} Ltr, Tool ${p.crucibleUsedPcs || 0}`;
        return [
          p.id,
          p.date,
          p.standardId || '',
          p.ownershipType,
          p.partyName,
          p.rawMaterialName,
          p.itemCode || '',
          p.itemName,
          p.operatorName || '',
          Number(p.qtyProduced),
          Number(p.unitWeightKg),
          Number(p.rawUsedKg),
          Number(p.finishedWeightKg),
          Number(p.wastageKg),
          Number((p.wastagePct || 0).toFixed(2)),
          linkedSummary,
          Number(p.furnaceOilUsed),
          Number(p.lubeOilUsed),
          Number(p.crucibleUsedPcs || 0),
          Number(batchAlloc.toFixed(2)),
          Number(ohPc.toFixed(2)),
          payRef ? `${payRef.id} (${payRef.paymentStatus})` : 'None',
          p.notes || ''
        ];
      }),
      format,
      msg => showToast(msg, 'success')
    );
  };

  const expAlloc = computeExpenseAllocations(state);
  const pendingWageReferrals = (state.payrolls || []).filter(p => p.paymentStatus === 'Pending Approval');

  return (
    <div className="space-y-6">
      {kgRawMaterials.length === 0 && (
        <EmptySetupBanner
          title="No Raw Material Pools (KG) Found"
          description="Before recording production, create at least one KG Raw Material pool (e.g. Own Silver Stock, Party Silver, or Steel Sheets) in Raw Material Inventory."
          buttonLabel="Add Raw Material Pools"
          onNavigate={onNavigate}
          targetRoute="raw_materials"
        />
      )}
      {manufacturedItems.length === 0 && (
        <EmptySetupBanner
          title="No Finished Production Items Configured"
          description="Define your finished items (unit weight in kg, piece rate, default rates, Material Standard & Job-Work IDs) in Configurations & Masters first."
          buttonLabel="Add Production Items"
          onNavigate={onNavigate}
          targetRoute="configurations"
          targetSubTab="items"
        />
      )}

      <div className="bg-slatebrand-900 text-white p-4 rounded-xl shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="p-2 rounded-lg bg-slatebrand-700 text-sky-300 shrink-0">
            <Scale className="w-5 h-5" />
          </div>
          <div>
            <div className="text-sm font-bold">
              Enforced Material Mass-Balance, Wastage/Scrap &amp; Consumable Norms
            </div>
            <p className="text-xs text-slate-300 mt-0.5">
              Formula:{' '}
              <span className="font-mono text-sky-300">
                Raw Used (kg) = Finished Weight (kg) + Wastage/Scrap (kg)
              </span>{' '}
              · Active ({activeStd.material} — {labels.processType}): {labels.wastageShort} ≤{' '}
              <strong>{activeStd.wastagePct}%</strong>
              {Array.isArray(activeStd.linkedConsumables) && activeStd.linkedConsumables.length > 0 ? (
                <>
                  {activeStd.linkedConsumables.map(lc => (
                    <span key={lc.id}>
                      {', '}
                      {lc.consumableName}:{' '}
                      <strong>
                        {lc.rateType === 'life_kg'
                          ? `1 ${lc.unit}/${fmtNum(lc.rateValue)} kg`
                          : `${fmtNum(lc.rateValue, 2)} ${lc.unit}/${fmtNum(activeStd.batchBasisKg)} kg`}
                      </strong>
                    </span>
                  ))}
                </>
              ) : (
                <>
                  {', '}
                  {labels.primaryOilShort} ≤ <strong>{activeStd.furnaceOilLtr} Ltr</strong>, {labels.secondaryOilShort} ≤{' '}
                  <strong>{activeStd.lubeOilLtr} Ltr</strong>, {labels.toolingLabel} ={' '}
                  <strong>
                    {Number(activeStd.crucibleLifeKg) > 0
                      ? `${fmtNum(activeStd.crucibleLifeKg)} ${labels.toolingUnit}`
                      : 'N/A'}
                  </strong>
                </>
              )}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0 self-start md:self-center">
          <button
            type="button"
            onClick={() => onNavigate('configurations', 'materials')}
            className="px-3 py-1.5 text-xs font-semibold text-white bg-slatebrand-700 hover:bg-slatebrand-600 rounded-lg whitespace-nowrap"
          >
            Material Standards
          </button>
          <button
            type="button"
            onClick={() => onNavigate('audit')}
            className="px-3 py-1.5 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg whitespace-nowrap"
          >
            Tank Dip-Stick True-Up
          </button>
        </div>
      </div>

      <form onSubmit={handleAddProduction} className="bg-white p-5 rounded-xl border border-slate-200 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <h2 className="text-sm font-bold text-slate-900">
            Record New Production Batch (Die-Casting / Cutting &amp; Deep Drawing)
          </h2>
          <span className="text-xs font-mono text-slate-500">
            Auto-deducts Raw Material + Process Oils/Tooling &amp; adds Finished Goods
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* LEFT SIDE: Primary Entry Fields */}
          <div className="lg:col-span-4 bg-slatebrand-50/40 border border-slatebrand-200/80 rounded-xl p-4 space-y-3.5">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slatebrand-800">
              Batch Entry
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Batch Date</label>
              <input
                type="date"
                value={date}
                onChange={e => setDate(e.target.value)}
                required
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:ring-2 focus:ring-slatebrand-600"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Finished Production Item</label>
              <select
                value={itemCode}
                onChange={e => handleItemChange(e.target.value)}
                required
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:ring-2 focus:ring-slatebrand-600"
              >
                {manufacturedItems.length === 0 ? (
                  <option value="">— Add Manufactured Items First —</option>
                ) : (
                  manufacturedItems.map(it => (
                    <option key={it.code} value={it.code}>
                      {it.name} ({it.unitWeightKg} kg/pc) — {it.linkedRawMaterial || 'Unassigned'}
                    </option>
                  ))
                )}
              </select>
              {activeItem && Number(activeItem.pieceRate) > 0 && (
                <p className="text-[11px] text-amber-800 mt-1">
                  Item Piece Rate: <span className="font-mono font-semibold">{fmtCurr(activeItem.pieceRate)}/pc</span>
                </p>
              )}
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Qty Produced (Pcs)</label>
              <NumericInput
                min={1}
                step="1"
                value={qtyProduced}
                onValueChange={handleQtyChange}
                required
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg bg-white focus:ring-2 focus:ring-slatebrand-600"
              />
            </div>
          </div>

          {/* RIGHT SIDE: Auto-Filled Defaults & Norms */}
          <div className="lg:col-span-8 bg-slate-50/80 border border-slate-200 rounded-xl p-4 space-y-3.5">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
              Auto-Filled Defaults &amp; Consumption Norms
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Material &amp; Process Standard</label>
                <select
                  value={stdId}
                  onChange={e => handleStdChange(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:ring-2 focus:ring-slatebrand-600"
                >
                  {(state.standards || []).map(s => (
                    <option key={s.id} value={s.id}>
                      {s.id}: {s.material} ({s.processType || 'Melting & Die-Casting'})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Source Raw Material Pool</label>
                <select
                  value={rawId}
                  onChange={e => handleRawChange(e.target.value)}
                  required
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:ring-2 focus:ring-slatebrand-600"
                >
                  {kgRawMaterials.length === 0 ? (
                    <option value="">— Add KG Raw Material Pool First —</option>
                  ) : (
                    kgRawMaterials.map(rm => (
                      <option key={rm.id} value={rm.id}>
                        {rm.name} ({rm.ownershipType === 'Party Material' ? rm.partyName : 'Own'} — Avail:{' '}
                        {fmtNum(rm.qty, 1)} kg)
                      </option>
                    ))
                  )}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Machine / Operator</label>
                <select
                  value={operatorName}
                  onChange={e => setOperatorName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">— Unassigned / General Floor —</option>
                  {state.employees.map(emp => (
                    <option key={emp.id} value={emp.name}>
                      {emp.name} — {emp.machine}
                    </option>
                  ))}
                </select>
                {activeItem?.assignedMachine && (
                  <p className="text-[11px] text-slate-500 mt-1">
                    Item Machine: <span className="font-semibold text-slate-700">{activeItem.assignedMachine}</span>
                  </p>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Finished Weight (kg)</label>
                <input
                  type="text"
                  value={finWt.toFixed(3)}
                  readOnly
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-100 text-slate-700 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Raw Material Used (kg)</label>
                <NumericInput
                  min={0.1}
                  step="0.01"
                  value={rawUsedKg}
                  onValueChange={handleRawUsedChange}
                  required
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {labels.wastageShort} Quantity (kg)
                </label>
                <input
                  type="text"
                  value={wastageKg.toFixed(3)}
                  readOnly
                  className={`w-full px-3 py-2 text-sm font-mono tabular-nums border rounded-lg ${
                    invalidMass
                      ? 'bg-rose-50 text-rose-700 border-rose-300'
                      : highWastage
                        ? 'bg-amber-50 text-amber-800 border-amber-300'
                        : 'bg-slate-100 text-slate-700 border-slate-300'
                  }`}
                />
              </div>
            </div>

            {consumableInputs.length > 0 ? (
              <div className="pt-2 border-t border-slate-200 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-amber-800">
                    Standard-Linked Consumables (Deducted from Inventory Pool)
                  </span>
                  <button
                    type="button"
                    onClick={() => setConsumableInputs(buildConsumableRows(activeStd, rawUsedKg))}
                    className="text-[11px] font-semibold text-slatebrand-700 hover:underline"
                  >
                    Reset to Standard Norms
                  </button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {consumableInputs.map((row, idx) => {
                    const matchedPool = state.rawMaterials.find(r => r.id === row.poolId);
                    const insufficientPool = Boolean(matchedPool && row.usedQty > Number(matchedPool.qty));
                    const overStd = row.stdQty > 0 && row.usedQty > row.stdQty * 1.05;
                    const poolOptions = state.rawMaterials.filter(
                      r => r.id !== rawId && (r.category === 'Consumables' || isConsumableMaterial(r) || r.id === row.poolId || r.unit === row.unit)
                    );
                    const poolSelectList = poolOptions.length > 0 ? poolOptions : consumableInventoryPools;
                    return (
                      <div
                        key={`${row.consumableId || row.consumableName}-${idx}`}
                        className={`p-2.5 rounded-lg border bg-white space-y-2 ${
                          insufficientPool
                            ? 'border-rose-300 bg-rose-50/40'
                            : !matchedPool
                              ? 'border-amber-300 bg-amber-50/30'
                              : 'border-slate-200'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-slate-900">{row.consumableName}</span>
                          <span className="text-[11px] font-mono tabular-nums text-slate-500">
                            Std: {fmtNum(row.stdQty, row.unit === 'Pcs' ? 3 : 2)} {row.unit}
                          </span>
                        </div>
                        <div className="grid grid-cols-12 gap-2 items-end">
                          <div className="col-span-7">
                            <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">Inventory Pool</label>
                            <select
                              value={row.poolId || ''}
                              onChange={e => {
                                const nextPoolId = e.target.value;
                                const nextPool = state.rawMaterials.find(r => r.id === nextPoolId);
                                setConsumableInputs(prev =>
                                  prev.map((c, i) =>
                                    i === idx
                                      ? { ...c, poolId: nextPoolId, poolName: nextPool?.name || '' }
                                      : c
                                  )
                                );
                              }}
                              className="w-full px-2 py-1.5 text-[11px] border border-slate-300 rounded-md bg-white"
                            >
                              <option value="">
                                {matchedPool ? `${matchedPool.name} (${matchedPool.id})` : '— No Pool Found —'}
                              </option>
                              {poolSelectList.map(p => (
                                <option key={p.id} value={p.id}>
                                  {p.name} ({p.id} · Avail: {fmtNum(p.qty, 2)} {p.unit})
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="col-span-5">
                            <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                              Used ({row.unit})
                            </label>
                            <NumericInput
                              min={0}
                              step={row.unit === 'Pcs' ? '0.001' : '0.01'}
                              value={row.usedQty}
                              onValueChange={val => {
                                const safeVal = Math.max(0, val);
                                setConsumableInputs(prev =>
                                  prev.map((c, i) => (i === idx ? { ...c, usedQty: safeVal } : c))
                                );
                              }}
                              className={`w-full px-2 py-1.5 text-xs font-mono tabular-nums border rounded-md bg-white ${
                                insufficientPool
                                  ? 'border-rose-400 text-rose-700'
                                  : overStd
                                    ? 'border-amber-400 text-amber-800'
                                    : 'border-slate-300'
                              }`}
                            />
                          </div>
                        </div>
                        <div className="flex items-center justify-between text-[10px]">
                          {matchedPool ? (
                            <span className={insufficientPool ? 'font-bold text-rose-700' : 'text-slate-500'}>
                              {insufficientPool
                                ? `Insufficient stock (Avail: ${fmtNum(matchedPool.qty, 2)} ${matchedPool.unit})`
                                : `Pool Avail: ${fmtNum(matchedPool.qty, 2)} ${matchedPool.unit} → After: ${fmtNum(
                                    Math.max(0, Number(matchedPool.qty) - row.usedQty),
                                    2
                                  )} ${matchedPool.unit}`}
                            </span>
                          ) : (
                            <span className="text-amber-800">
                              No inventory pool yet —{' '}
                              <button
                                type="button"
                                onClick={() => onNavigate('raw_materials')}
                                className="font-semibold underline"
                              >
                                Add Stock Pool →
                              </button>
                            </span>
                          )}
                          {overStd && !insufficientPool && (
                            <span className="font-semibold text-amber-700">Over std norm</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 pt-2 border-t border-slate-200">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">{labels.primaryOilShort} (Ltr)</label>
                  <NumericInput
                    min={0}
                    step="0.1"
                    value={furnaceOilUsed}
                    onValueChange={setFurnaceOilUsed}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">{labels.secondaryOilShort} (Ltr)</label>
                  <NumericInput
                    min={0}
                    step="0.01"
                    value={lubeOilUsed}
                    onValueChange={setLubeOilUsed}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {labels.toolingWearLabel} ({labels.toolingShortUnit})
                  </label>
                  <NumericInput
                    min={0}
                    step="0.001"
                    value={crucibleUsedPcs}
                    onValueChange={setCrucibleUsedPcs}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-4 text-xs">
          {!activeItem ? (
            <span className="text-slate-500">Select a raw material pool and finished item to preview batch mass-balance.</span>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-4">
                <span>
                  Mass Balance ({activeStd.id}):{' '}
                  <strong className={`font-mono tabular-nums ${invalidMass ? 'text-rose-600' : 'text-slate-900'}`}>
                    {rawUsedKg.toFixed(2)} kg Raw = {finWt.toFixed(2)} kg Finished + {wastageKg.toFixed(2)} kg{' '}
                    {labels.wastageShort}
                  </strong>
                </span>
                <span>
                  {labels.wastageShort} %:{' '}
                  <strong className={`font-mono tabular-nums ${highWastage ? 'text-rose-600' : 'text-emerald-700'}`}>
                    {wastagePct.toFixed(2)}%
                  </strong>{' '}
                  (Std ≤ {activeStd.wastagePct}%)
                </span>
                <span>
                  Est. Norms:{' '}
                  <strong className={`font-mono tabular-nums ${highConsumable ? 'text-amber-700' : 'text-slate-700'}`}>
                    {consumableInputs.length > 0
                      ? consumableInputs
                          .map(
                            c =>
                              `${fmtNum(c.stdQty, c.unit === 'Pcs' ? 3 : 2)} ${c.unit} ${c.consumableName}`
                          )
                          .join(' · ')
                      : `${stdFOil.toFixed(1)} Ltr ${labels.primaryOilShort} · ${stdLOil.toFixed(2)} Ltr ${labels.secondaryOilShort} · ${stdCruc.toFixed(3)} ${labels.toolingShortUnit}`}
                  </strong>
                </span>
              </div>
              <span
                className={`px-2.5 py-1 rounded-md font-semibold ${
                  invalidMass
                    ? 'bg-rose-100 text-rose-700'
                    : highWastage
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-emerald-100 text-emerald-700'
                }`}
              >
                {invalidMass
                  ? 'Error: Finished Weight > Raw Used'
                  : highWastage
                    ? `Warning: ${labels.wastageShort} Exceeds Standard`
                    : 'Mass Balance Valid'}
              </span>
            </>
          )}
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
          <input
            type="text"
            value={notes}
            onChange={e => setNotes(e.target.value)}
            placeholder="Shift remarks / tooling, die & press or furnace observations..."
            className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
          <button
            type="submit"
            disabled={missingPrereqs}
            className="px-5 py-2.5 text-sm font-semibold text-white bg-slatebrand-700 hover:bg-slatebrand-800 disabled:bg-slate-400 rounded-lg shadow-xs transition shrink-0 whitespace-nowrap"
          >
            Post Production Batch
          </button>
        </div>
      </form>

      {pendingWageReferrals.length > 0 && (
        <div className="bg-amber-50 border border-amber-300 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3 shadow-xs">
          <div className="flex items-center gap-2.5 text-xs text-amber-950">
            <span className="p-1.5 rounded-lg bg-amber-600 text-white shrink-0">
              <BellRing className="w-4 h-4" />
            </span>
            <div>
              <div className="font-bold">
                Payroll Notification Active: {pendingWageReferrals.length} Production Batch(es) Referred for Pending Wages
                Review
              </div>
              <div className="text-amber-800 mt-0.5">
                Referred batches:{' '}
                {pendingWageReferrals.slice(0, 4).map((r, i) => (
                  <span key={r.id}>
                    {i > 0 && ', '}
                    <span className="font-mono font-semibold">{r.batchRef || r.id}</span> ({r.employeeName})
                  </span>
                ))}
                {pendingWageReferrals.length > 4 && ` +${pendingWageReferrals.length - 4} more`}.
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('payroll')}
            className="px-3.5 py-1.5 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg shadow-xs shrink-0"
          >
            Review &amp; Post in Payroll →
          </button>
        </div>
      )}

      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900">Production Batch Ledger ({state.productions.length} Batches)</h3>
          <ExportButtons onExport={handleExport} />
        </div>
        <FilterBar
          filterState={filters}
          onChange={(f, v) => setFilters(prev => ({ ...prev, [f]: v }))}
          onReset={() =>
            setFilters({ dateFrom: '', dateTo: '', ownership: 'All', standardId: 'All', operator: 'All', search: '' })
          }
          showDates
          selects={[
            { field: 'ownership', label: 'Ownership', options: ['All', 'Own Material', 'Party Material'] },
            {
              field: 'standardId',
              label: 'Material Standard',
              options: [
                { value: 'All', label: 'All Standards' },
                ...(state.standards || []).map(s => ({ value: s.id, label: `${s.id}: ${s.material}` }))
              ]
            },
            {
              field: 'operator',
              label: 'Operator',
              options: ['All', ...Array.from(new Set((state.productions || []).map(p => p.operatorName).filter(Boolean)))]
            }
          ]}
          searchPlaceholder="Batch ID, item, material, party, operator, notes..."
          totalCount={state.productions.length}
          filteredCount={filteredProductions.length}
        />

        {state.productions.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">No production batches posted yet.</div>
        ) : filteredProductions.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            No production batches match the selected date range or filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-3.5 py-2.5 font-semibold">Batch ID</th>
                  <th className="px-3.5 py-2.5 font-semibold">Date</th>
                  <th className="px-3.5 py-2.5 font-semibold">Ownership / Material Std</th>
                  <th className="px-3.5 py-2.5 font-semibold">Finished Item</th>
                  <th className="px-3.5 py-2.5 font-semibold text-right">Qty (Pcs)</th>
                  <th className="px-3.5 py-2.5 font-semibold text-right">Raw Used (kg)</th>
                  <th className="px-3.5 py-2.5 font-semibold text-right">Finished (kg)</th>
                  <th className="px-3.5 py-2.5 font-semibold text-right">Wastage / Scrap</th>
                  <th className="px-3.5 py-2.5 font-semibold">Consumables Deducted</th>
                  <th className="px-3.5 py-2.5 font-semibold text-right">Period OH</th>
                  <th className="px-3.5 py-2.5 font-semibold">Norm Check</th>
                  <th className="px-3.5 py-2.5 font-semibold">Payroll Referral</th>
                  <th className="px-3.5 py-2.5 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredProductions.map(p => {
                  const overWastage = p.wastagePct > p.stdWastagePct + 0.05;
                  const batchStdLabel = p.standardMaterial ? `${p.standardId || ''} · ${p.standardMaterial}` : '';
                  const payRef = (state.payrolls || []).find(pay => pay.batchRef === p.id);
                  const batchAlloc = expAlloc.byBatchId[p.id]?.totalAllocatedRs || 0;
                  const batchOhPc = (Number(p.qtyProduced) || 0) > 0 ? batchAlloc / Number(p.qtyProduced) : 0;

                  return (
                    <tr key={p.id} className="hover:bg-slate-50">
                      <td className="px-3.5 py-2.5 font-mono font-semibold text-slatebrand-700">{p.id}</td>
                      <td className="px-3.5 py-2.5 text-slate-600">{p.date}</td>
                      <td className="px-3.5 py-2.5">
                        <div className="font-medium text-slate-800">
                          {p.ownershipType === 'Party Material' ? `Party · ${p.partyName}` : 'Own Stock'}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">{p.rawMaterialName}</div>
                        {batchStdLabel && <div className="text-[10px] font-mono text-slatebrand-700">{batchStdLabel}</div>}
                      </td>
                      <td className="px-3.5 py-2.5 font-medium text-slate-900">
                        {p.itemName} <span className="text-slate-400">({p.unitWeightKg} kg)</span>
                      </td>
                      <td className="px-3.5 py-2.5 text-right font-mono tabular-nums font-semibold">
                        {fmtNum(p.qtyProduced)}
                      </td>
                      <td className="px-3.5 py-2.5 text-right font-mono tabular-nums">{fmtNum(p.rawUsedKg, 2)}</td>
                      <td className="px-3.5 py-2.5 text-right font-mono tabular-nums text-emerald-700 font-semibold">
                        {fmtNum(p.finishedWeightKg, 2)}
                      </td>
                      <td
                        className={`px-3.5 py-2.5 text-right font-mono tabular-nums ${
                          overWastage ? 'text-rose-600 font-bold' : 'text-slate-700'
                        }`}
                      >
                        {fmtNum(p.wastageKg, 2)} kg ({p.wastagePct.toFixed(2)}%)
                      </td>
                      <td className="px-3.5 py-2.5 text-slate-600">
                        {Array.isArray(p.linkedConsumablesUsed) && p.linkedConsumablesUsed.length > 0 ? (
                          <div className="space-y-0.5 text-[11px]">
                            {p.linkedConsumablesUsed.map((c, idx) => (
                              <div key={`${c.consumableName}-${idx}`} className="font-mono tabular-nums">
                                <span className="font-sans text-slate-700 font-medium">{c.consumableName}:</span>{' '}
                                {fmtNum(c.usedQty, c.unit === 'Pcs' ? 3 : 2)} {c.unit}
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="font-mono tabular-nums text-[11px]">
                            {fmtNum(p.furnaceOilUsed, 1)} / {fmtNum(p.lubeOilUsed, 2)} Ltr · {fmtNum(p.crucibleUsedPcs || 0, 3)} Pcs
                          </div>
                        )}
                      </td>
                      <td className="px-3.5 py-2.5 text-right font-mono tabular-nums">
                        {batchAlloc > 0 ? (
                          <div>
                            <div className="font-semibold text-slatebrand-700">{fmtCurr(Math.round(batchAlloc))}</div>
                            <div className="text-[10px] text-slate-500">Rs. {batchOhPc.toFixed(2)}/pc</div>
                          </div>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-3.5 py-2.5">
                        <span
                          className={`text-[11px] font-semibold ${
                            overWastage ? 'text-rose-700' : 'text-emerald-700'
                          }`}
                        >
                          {overWastage ? 'High Wastage Alert' : 'Within Standard'}
                        </span>
                      </td>
                      <td className="px-3.5 py-2.5">
                        {!payRef ? (
                          <span className="text-[11px] text-slate-500">No Wage Ref</span>
                        ) : payRef.paymentStatus === 'Pending Approval' ? (
                          <button
                            type="button"
                            onClick={() => onNavigate('payroll')}
                            className="px-2 py-0.5 rounded text-[11px] font-semibold bg-amber-100 text-amber-800 border border-amber-300 hover:bg-amber-200 whitespace-nowrap"
                          >
                            Pending Review ({payRef.id}) →
                          </button>
                        ) : (
                          <span className="text-[11px] font-semibold text-emerald-700">Posted ({payRef.id})</span>
                        )}
                      </td>
                      <td className="px-3.5 py-2.5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() =>
                            setEditBatchDraft({
                              id: p.id,
                              date: p.date,
                              stdId: p.standardId || getDefaultStandard(state).id,
                              rawId:
                                p.rawMaterialId ||
                                kgRawMaterials.find(r => r.name === p.rawMaterialName)?.id ||
                                '',
                              itemCode: p.itemCode || '',
                              operatorName: p.operatorName === 'Floor Operator' ? '' : p.operatorName || '',
                              qtyProduced: Number(p.qtyProduced) || 0,
                              rawUsedKg: Number(p.rawUsedKg) || 0,
                              furnaceOilUsed: Number(p.furnaceOilUsed) || 0,
                              lubeOilUsed: Number(p.lubeOilUsed) || 0,
                              crucibleUsedPcs: Number(p.crucibleUsedPcs) || 0,
                              linkedConsumablesUsed: Array.isArray(p.linkedConsumablesUsed)
                                ? p.linkedConsumablesUsed.map(c => ({ ...c }))
                                : [],
                              notes: p.notes || ''
                            })
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-slatebrand-700 bg-slatebrand-50 hover:bg-slatebrand-100 border border-slatebrand-200 rounded-md"
                        >
                          <Pencil className="w-3 h-3" />
                          <span>Edit</span>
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

      {editBatchDraft && (() => {
        const d = editBatchDraft;
        const editStd = getStandardById(state, d.stdId);
        const editLabels = getStandardProcessLabels(editStd);
        const editItem = state.items.find(i => i.code === d.itemCode);
        const editFinWt = editItem ? (Number(d.qtyProduced) || 0) * Number(editItem.unitWeightKg) : 0;
        const editWastageKg = (Number(d.rawUsedKg) || 0) - editFinWt;
        const editWastagePct = d.rawUsedKg > 0 ? (editWastageKg / d.rawUsedKg) * 100 : 0;
        const editInvalidMass = editWastageKg < 0;

        const handleSaveBatchEdit = (e: React.FormEvent) => {
          e.preventDefault();
          let errMsg = '';
          updateState(prev => {
            const res = updateProductionEntry(prev, {
              id: d.id,
              date: d.date,
              stdId: d.stdId,
              rawId: d.rawId,
              itemCode: d.itemCode,
              operatorName: d.operatorName,
              qtyProduced: d.qtyProduced,
              rawUsedKg: d.rawUsedKg,
              furnaceOilUsed: d.furnaceOilUsed,
              lubeOilUsed: d.lubeOilUsed,
              crucibleUsedPcs: d.crucibleUsedPcs,
              consumablesUsed: d.linkedConsumablesUsed.length > 0 ? d.linkedConsumablesUsed : undefined,
              notes: d.notes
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
          showToast(`Updated batch ${d.id} (${d.date}).`, 'success');
          setEditBatchDraft(null);
        };

        return (
          <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
            <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-2xl overflow-hidden my-auto">
              <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
                <h4 className="text-sm font-bold text-slate-900">Edit Production Batch — {d.id}</h4>
                <button
                  type="button"
                  onClick={() => setEditBatchDraft(null)}
                  className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <form onSubmit={handleSaveBatchEdit} className="p-5 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Batch Date</label>
                    <input
                      type="date"
                      value={d.date}
                      onChange={e => setEditBatchDraft(prev => (prev ? { ...prev, date: e.target.value } : prev))}
                      required
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Finished Item</label>
                    <select
                      value={d.itemCode}
                      onChange={e => setEditBatchDraft(prev => (prev ? { ...prev, itemCode: e.target.value } : prev))}
                      required
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      {manufacturedItems.map(it => (
                        <option key={it.code} value={it.code}>
                          {it.name} ({it.unitWeightKg} kg/pc)
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Qty Produced (Pcs)</label>
                    <NumericInput
                      min={1}
                      step="1"
                      value={d.qtyProduced}
                      onValueChange={val => setEditBatchDraft(prev => (prev ? { ...prev, qtyProduced: val } : prev))}
                      required
                      className="w-full px-3 py-2 text-xs font-mono tabular-nums border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Material Standard</label>
                    <select
                      value={d.stdId}
                      onChange={e => {
                        const nextStd = getStandardById(state, e.target.value);
                        const nextCons = buildConsumableRows(nextStd, d.rawUsedKg);
                        setEditBatchDraft(prev =>
                          prev ? { ...prev, stdId: e.target.value, linkedConsumablesUsed: nextCons } : prev
                        );
                      }}
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      {(state.standards || []).map(s => (
                        <option key={s.id} value={s.id}>
                          {s.id}: {s.material}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Source Raw Material</label>
                    <select
                      value={d.rawId}
                      onChange={e => setEditBatchDraft(prev => (prev ? { ...prev, rawId: e.target.value } : prev))}
                      required
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      {kgRawMaterials.map(rm => (
                        <option key={rm.id} value={rm.id}>
                          {rm.name} ({rm.ownershipType === 'Party Material' ? rm.partyName : 'Own'})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Operator</label>
                    <select
                      value={d.operatorName}
                      onChange={e => setEditBatchDraft(prev => (prev ? { ...prev, operatorName: e.target.value } : prev))}
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="">— Unassigned / General Floor —</option>
                      {state.employees.map(emp => (
                        <option key={emp.id} value={emp.name}>
                          {emp.name} — {emp.machine}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Raw Material Used (kg)</label>
                    <NumericInput
                      min={0.1}
                      step="0.01"
                      value={d.rawUsedKg}
                      onValueChange={val => setEditBatchDraft(prev => (prev ? { ...prev, rawUsedKg: val } : prev))}
                      required
                      className="w-full px-3 py-2 text-xs font-mono tabular-nums border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Finished Weight (kg)</label>
                    <input
                      type="text"
                      value={editFinWt.toFixed(3)}
                      readOnly
                      className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-slate-100 border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">{editLabels.wastageShort} (kg)</label>
                    <input
                      type="text"
                      value={`${editWastageKg.toFixed(3)} (${editWastagePct.toFixed(2)}%)`}
                      readOnly
                      className={`w-full px-3 py-2 text-xs font-mono tabular-nums border rounded-lg ${
                        editInvalidMass ? 'bg-rose-50 text-rose-700 border-rose-300' : 'bg-slate-100 border-slate-300'
                      }`}
                    />
                  </div>
                </div>

                {d.linkedConsumablesUsed.length > 0 ? (
                  <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
                    <div className="text-[11px] font-bold uppercase text-amber-800">Linked Consumables Used</div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {d.linkedConsumablesUsed.map((c, idx) => (
                        <div key={`${c.consumableId || c.consumableName}-${idx}`} className="flex items-center justify-between gap-2 bg-white p-2 rounded border border-slate-200">
                          <span className="text-xs font-semibold text-slate-800">{c.consumableName} ({c.unit})</span>
                          <NumericInput
                            min={0}
                            step={c.unit === 'Pcs' ? '0.001' : '0.01'}
                            value={c.usedQty}
                            onValueChange={val =>
                              setEditBatchDraft(prev =>
                                prev
                                  ? {
                                      ...prev,
                                      linkedConsumablesUsed: prev.linkedConsumablesUsed.map((row, i) =>
                                        i === idx ? { ...row, usedQty: Math.max(0, val) } : row
                                      )
                                    }
                                  : prev
                              )
                            }
                            className="w-24 px-2 py-1 text-xs font-mono tabular-nums border border-slate-300 rounded"
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">{editLabels.primaryOilShort} (Ltr)</label>
                      <NumericInput
                        min={0}
                        step="0.1"
                        value={d.furnaceOilUsed}
                        onValueChange={val => setEditBatchDraft(prev => (prev ? { ...prev, furnaceOilUsed: val } : prev))}
                        className="w-full px-3 py-2 text-xs font-mono tabular-nums border border-slate-300 rounded-lg bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">{editLabels.secondaryOilShort} (Ltr)</label>
                      <NumericInput
                        min={0}
                        step="0.01"
                        value={d.lubeOilUsed}
                        onValueChange={val => setEditBatchDraft(prev => (prev ? { ...prev, lubeOilUsed: val } : prev))}
                        className="w-full px-3 py-2 text-xs font-mono tabular-nums border border-slate-300 rounded-lg bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">{editLabels.toolingWearLabel}</label>
                      <NumericInput
                        min={0}
                        step="0.001"
                        value={d.crucibleUsedPcs}
                        onValueChange={val => setEditBatchDraft(prev => (prev ? { ...prev, crucibleUsedPcs: val } : prev))}
                        className="w-full px-3 py-2 text-xs font-mono tabular-nums border border-slate-300 rounded-lg bg-white"
                      />
                    </div>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Notes</label>
                  <input
                    type="text"
                    value={d.notes}
                    onChange={e => setEditBatchDraft(prev => (prev ? { ...prev, notes: e.target.value } : prev))}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  />
                </div>

                <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setEditBatchDraft(null)}
                    className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={editInvalidMass}
                    className="px-4 py-2 text-xs font-semibold text-white bg-slatebrand-700 hover:bg-slatebrand-800 disabled:bg-slate-400 rounded-lg"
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
  );
};
