import type {
  AccountMaster,
  CustomerMaster,
  EmployeeMaster,
  ERPState,
  ItemMaster,
  MaterialMaster,
  MaterialStandard,
  ProductionConsumableUsage,
  RawMaterialPool,
  StandardConsumableNorm,
  UnitCostEntry,
  VendorMaster
} from './types';
import { fmtNum, matchesDateRange } from './utils';

export function getDefaultStandard(state: ERPState): MaterialStandard {
  const list = Array.isArray(state?.standards) ? state.standards : [];
  return (
    list.find(s => s.isDefault) ||
    list[0] || {
      id: 'STD-001',
      material: 'Silver (Aluminum Alloy)',
      processType: 'Melting & Die-Casting',
      isDefault: true,
      batchBasisKg: 1000,
      wastagePct: 6.0,
      furnaceOilLtr: 200,
      lubeOilLtr: 3.0,
      crucibleLifeKg: 5000,
      notes: ''
    }
  );
}

export function getStandardById(state: ERPState, stdId?: string): MaterialStandard {
  if (!stdId) return getDefaultStandard(state);
  return (state.standards || []).find(s => s.id === stdId) || getDefaultStandard(state);
}

export function getStandardProcessLabels(std?: Partial<MaterialStandard> | null) {
  const pType = std?.processType || 'Melting & Die-Casting';
  if (pType === 'Cutting & Deep Drawing') {
    return {
      processType: pType,
      wastageLabel: 'Sheet Cutting & Trim Scrap (%)',
      wastageShort: 'Trim Scrap',
      primaryOilLabel: 'Heating / Annealing Fuel Oil',
      primaryOilShort: 'Heat / Fuel Oil',
      secondaryOilLabel: 'Drawing & Cutting Oil',
      secondaryOilShort: 'Drawing Oil',
      toolingLabel: 'Die / Punch Tool Life',
      toolingUnit: 'kg / set',
      toolingShortUnit: 'Sets',
      toolingWearLabel: 'Die / Tool Wear'
    };
  }
  if (pType === 'Machining & Fabrication') {
    return {
      processType: pType,
      wastageLabel: 'Machining / Process Scrap (%)',
      wastageShort: 'Process Scrap',
      primaryOilLabel: 'Pre-Heat / Fuel Oil',
      primaryOilShort: 'Fuel Oil',
      secondaryOilLabel: 'Coolant & Cutting Oil',
      secondaryOilShort: 'Coolant Oil',
      toolingLabel: 'Tooling / Insert Life',
      toolingUnit: 'kg / set',
      toolingShortUnit: 'Sets',
      toolingWearLabel: 'Tooling Wear'
    };
  }
  return {
    processType: 'Melting & Die-Casting',
    wastageLabel: 'Standard Melting Wastage (%)',
    wastageShort: 'Wastage',
    primaryOilLabel: 'Furnace Oil',
    primaryOilShort: 'Furnace Oil',
    secondaryOilLabel: 'Lubrication Oil',
    secondaryOilShort: 'Lube Oil',
    toolingLabel: 'Crucible Pot Melt Life',
    toolingUnit: 'kg / pot',
    toolingShortUnit: 'Pcs',
    toolingWearLabel: 'Crucible Wear'
  };
}

export function getStandardForItem(
  state: ERPState,
  item?: ItemMaster | null,
  fallbackRm?: RawMaterialPool | null
): MaterialStandard {
  if (item?.standardId && (state.standards || []).some(s => s.id === item.standardId)) {
    return getStandardById(state, item.standardId);
  }
  if (fallbackRm?.standardId && (state.standards || []).some(s => s.id === fallbackRm.standardId)) {
    return getStandardById(state, fallbackRm.standardId);
  }
  if (item) {
    const matchedRm = state.rawMaterials.find(
      r => r.id === item.linkedRawMaterialId || r.name === item.linkedRawMaterial
    );
    if (matchedRm?.standardId) return getStandardById(state, matchedRm.standardId);
  }
  return getDefaultStandard(state);
}

export function isConsumableMaterial(rm?: RawMaterialPool | null): boolean {
  if (!rm) return false;
  const n = (rm.name || '').toLowerCase();
  return (
    rm.category === 'Consumables' ||
    rm.id === 'RM-006' ||
    rm.id === 'RM-007' ||
    rm.id === 'RM-008' ||
    n.includes('furnace oil') ||
    n.includes('lubrication oil') ||
    n.includes('lube oil') ||
    n.includes('drawing oil') ||
    n.includes('crucible')
  );
}

export function isConsumablePool(state: ERPState, rm?: RawMaterialPool | null): boolean {
  if (!rm) return false;
  if (isConsumableMaterial(rm)) return true;
  if (rm.materialId) {
    const mat = (state.materials || []).find(m => m.id === rm.materialId);
    if (mat?.kind === 'Consumable') return true;
  }
  return false;
}

export interface ConsumableMetricRow {
  standardId: string;
  materialId: string;
  label: string;
  unit: string;
  rateUnitLabel: string;
  defaultRate: number;
  batchOnlyRate: number;
  liveRate: number;
  batchTotal: number;
  recAdjustment: number;
  actualTotal: number;
  variancePct: number;
  stdField: 'furnaceOilLtr' | 'lubeOilLtr' | 'crucibleLifeKg';
  defaultPotsPerBasis?: number;
  livePotsPerBasis?: number;
}

export function computeLiveConsumableMetrics(state: ERPState, stdId: string | null = null) {
  const defaultStd = getDefaultStandard(state);
  const std = stdId ? getStandardById(state, stdId) : defaultStd;
  const labels = getStandardProcessLabels(std);
  const basisKg = Number(std.batchBasisKg) || 1000;

  const matchingProductions = state.productions.filter(p => {
    if (!p.standardId) return std.id === defaultStd.id;
    return p.standardId === std.id;
  });

  const totalMeltedKg = matchingProductions.reduce((s, p) => s + (Number(p.rawUsedKg) || 0), 0);
  const batchFurnaceOil = matchingProductions.reduce((s, p) => s + (Number(p.furnaceOilUsed) || 0), 0);
  const batchLubeOil = matchingProductions.reduce((s, p) => s + (Number(p.lubeOilUsed) || 0), 0);
  const batchCruciblePcs = matchingProductions.reduce((s, p) => s + (Number(p.crucibleUsedPcs) || 0), 0);

  const recs = state.reconciliations || [];
  const sumExtraConsumption = (matId: string, nameSubs: string[]) => {
    return recs
      .filter(r => {
        const rmObj = state.rawMaterials.find(rm => rm.id === r.materialId);
        const recStdId = r.standardId || rmObj?.standardId || '';
        const matchesStd = recStdId ? recStdId === std.id : std.id === defaultStd.id || state.standards.length === 1;
        const matchesMat =
          r.materialId === matId || nameSubs.some(sub => (r.materialName || '').toLowerCase().includes(sub));
        return matchesStd && matchesMat;
      })
      .reduce((s, r) => s + (-Number(r.varianceQty) || 0), 0);
  };

  const recExtraFurnaceOil = sumExtraConsumption('RM-006', ['furnace oil']);
  const recExtraLubeOil = sumExtraConsumption('RM-007', ['lubrication oil', 'lube oil', 'drawing oil']);
  const recExtraCrucible = sumExtraConsumption('RM-008', ['crucible']);

  const actualFurnaceOil = Math.max(0, batchFurnaceOil + recExtraFurnaceOil);
  const actualLubeOil = Math.max(0, batchLubeOil + recExtraLubeOil);
  const actualCruciblePcs = Math.max(0, batchCruciblePcs + recExtraCrucible);

  const furnaceBatchRate = totalMeltedKg > 0 ? (batchFurnaceOil / totalMeltedKg) * basisKg : Number(std.furnaceOilLtr);
  const furnaceLiveRate = totalMeltedKg > 0 ? (actualFurnaceOil / totalMeltedKg) * basisKg : Number(std.furnaceOilLtr);

  const lubeBatchRate = totalMeltedKg > 0 ? (batchLubeOil / totalMeltedKg) * basisKg : Number(std.lubeOilLtr);
  const lubeLiveRate = totalMeltedKg > 0 ? (actualLubeOil / totalMeltedKg) * basisKg : Number(std.lubeOilLtr);

  const crucibleDefaultLifeKg = Number(std.crucibleLifeKg) || 0;
  const crucibleDefaultPotsPerBasis = crucibleDefaultLifeKg > 0 ? basisKg / crucibleDefaultLifeKg : 0;
  const crucibleBatchLifeKg = batchCruciblePcs > 0 ? totalMeltedKg / batchCruciblePcs : crucibleDefaultLifeKg;
  const crucibleLiveLifeKg = actualCruciblePcs > 0 ? totalMeltedKg / actualCruciblePcs : crucibleDefaultLifeKg;
  const crucibleLivePotsPerBasis =
    totalMeltedKg > 0 ? (actualCruciblePcs / totalMeltedKg) * basisKg : crucibleDefaultPotsPerBasis;

  const calcPctDiff = (liveVal: number, stdVal: number) => {
    if (!stdVal || stdVal === 0) return 0;
    return ((liveVal - stdVal) / stdVal) * 100;
  };

  const furnaceOil: ConsumableMetricRow = {
    standardId: std.id,
    materialId: 'RM-006',
    label: labels.primaryOilLabel,
    unit: 'Ltr',
    rateUnitLabel: `Ltr / ${fmtNum(basisKg)} kg`,
    defaultRate: Number(std.furnaceOilLtr),
    batchOnlyRate: Number(furnaceBatchRate.toFixed(2)),
    liveRate: Number(furnaceLiveRate.toFixed(2)),
    batchTotal: Number(batchFurnaceOil.toFixed(2)),
    recAdjustment: Number(recExtraFurnaceOil.toFixed(2)),
    actualTotal: Number(actualFurnaceOil.toFixed(2)),
    variancePct: Number(calcPctDiff(furnaceLiveRate, Number(std.furnaceOilLtr)).toFixed(1)),
    stdField: 'furnaceOilLtr'
  };

  const lubeOil: ConsumableMetricRow = {
    standardId: std.id,
    materialId: 'RM-007',
    label: labels.secondaryOilLabel,
    unit: 'Ltr',
    rateUnitLabel: `Ltr / ${fmtNum(basisKg)} kg`,
    defaultRate: Number(std.lubeOilLtr),
    batchOnlyRate: Number(lubeBatchRate.toFixed(2)),
    liveRate: Number(lubeLiveRate.toFixed(2)),
    batchTotal: Number(batchLubeOil.toFixed(2)),
    recAdjustment: Number(recExtraLubeOil.toFixed(2)),
    actualTotal: Number(actualLubeOil.toFixed(2)),
    variancePct: Number(calcPctDiff(lubeLiveRate, Number(std.lubeOilLtr)).toFixed(1)),
    stdField: 'lubeOilLtr'
  };

  const crucible: ConsumableMetricRow = {
    standardId: std.id,
    materialId: 'RM-008',
    label: labels.toolingLabel,
    unit: labels.toolingShortUnit,
    rateUnitLabel: labels.toolingUnit,
    defaultRate: Math.round(crucibleDefaultLifeKg),
    batchOnlyRate: Math.round(crucibleBatchLifeKg),
    liveRate: Math.round(crucibleLiveLifeKg),
    defaultPotsPerBasis: Number(crucibleDefaultPotsPerBasis.toFixed(3)),
    livePotsPerBasis: Number(crucibleLivePotsPerBasis.toFixed(3)),
    batchTotal: Number(batchCruciblePcs.toFixed(3)),
    recAdjustment: Number(recExtraCrucible.toFixed(3)),
    actualTotal: Number(actualCruciblePcs.toFixed(3)),
    variancePct: Number(calcPctDiff(crucibleDefaultLifeKg, crucibleLiveLifeKg).toFixed(1)),
    stdField: 'crucibleLifeKg'
  };

  return {
    std,
    labels,
    basisKg,
    totalMeltedKg,
    batchCount: matchingProductions.length,
    furnaceOil,
    lubeOil,
    crucible
  };
}

export function getConsumableMetricForMaterial(state: ERPState, rm?: RawMaterialPool | null): ConsumableMetricRow | null {
  if (!rm) return null;
  const m = computeLiveConsumableMetrics(state, rm.standardId || null);
  const n = (rm.name || '').toLowerCase();
  if (rm.id === 'RM-006' || n.includes('furnace oil')) return m.furnaceOil;
  if (rm.id === 'RM-007' || n.includes('lubrication oil') || n.includes('lube oil') || n.includes('drawing oil'))
    return m.lubeOil;
  if (rm.id === 'RM-008' || n.includes('crucible')) return m.crucible;
  return null;
}

export function computeFinancials(state: ERPState) {
  const accountBalances = state.accounts.map(acc => {
    let balance = Number(acc.openingBalance) || 0;
    state.receipts.forEach(r => {
      if (r.accountId === acc.id) balance += Number(r.amount) || 0;
    });
    state.sales.forEach(s => {
      if (s.accountId === acc.id && s.paymentMode === 'Cash') {
        balance += (s.entryType === 'Return' ? -1 : 1) * (Number(s.totalAmount) || 0);
      }
    });
    state.purchases.forEach(p => {
      if (p.ownershipType === 'Own Material' && p.paymentStatus === 'Paid Cash/Bank' && p.accountId === acc.id) {
        balance -= Number(p.totalAmount) || 0;
      }
    });
    state.payments.forEach(pmt => {
      if (pmt.accountId === acc.id) balance -= Number(pmt.amount) || 0;
    });
    state.expenses.forEach(exp => {
      if (exp.accountId === acc.id) balance -= Number(exp.amount) || 0;
    });
    state.payrolls.forEach(pay => {
      if (pay.paymentStatus === 'Paid' && pay.accountId === acc.id) balance -= Number(pay.netPayable) || 0;
    });
    return { ...acc, balance };
  });

  const totalCashBank = accountBalances.reduce((sum, a) => sum + a.balance, 0);

  const customerBalances = state.customers.map(c => {
    let billed = 0;
    let returns = 0;
    let received = 0;
    state.sales.forEach(s => {
      if (s.customerName === c.name) {
        const amt = Number(s.totalAmount) || 0;
        if (s.entryType === 'Return') {
          returns += amt;
          if (s.paymentMode === 'Cash') received -= amt;
        } else {
          billed += amt;
          if (s.paymentMode === 'Cash') received += amt;
        }
      }
    });
    state.receipts.forEach(r => {
      if (r.customerName === c.name) received += Number(r.amount) || 0;
    });
    const closing = (Number(c.openingBalance) || 0) + billed - returns - received;
    return { ...c, billed, returns, received, closing };
  });
  const totalReceivables = customerBalances.reduce((s, c) => s + c.closing, 0);

  const vendorBalances = state.vendors.map(v => {
    let purchasedCredit = 0;
    let paid = 0;
    state.purchases.forEach(p => {
      if (
        p.ownershipType === 'Own Material' &&
        p.vendorOrParty === v.name &&
        p.paymentStatus === 'Credit (Vendor Ledger)'
      ) {
        purchasedCredit += Number(p.totalAmount) || 0;
      }
    });
    state.payments.forEach(pmt => {
      if (pmt.vendorName === v.name) paid += Number(pmt.amount) || 0;
    });
    const closing = (Number(v.openingBalance) || 0) + purchasedCredit - paid;
    return { ...v, purchasedCredit, paid, closing };
  });
  const totalPayables = vendorBalances.reduce((s, v) => s + v.closing, 0);

  const jobWorkRevenue = state.sales
    .filter(s => s.saleMode === 'Job-Work Labor')
    .reduce((sum, s) => sum + (s.entryType === 'Return' ? -1 : 1) * (Number(s.totalAmount) || 0), 0);
  const ownMaterialRevenue = state.sales
    .filter(s => s.saleMode === 'Own Material Sale')
    .reduce((sum, s) => sum + (s.entryType === 'Return' ? -1 : 1) * (Number(s.totalAmount) || 0), 0);
  const totalRevenue = jobWorkRevenue + ownMaterialRevenue;

  const ownPurchasesTotal = state.purchases
    .filter(p => p.ownershipType === 'Own Material')
    .reduce((sum, p) => sum + (Number(p.totalAmount) || 0), 0);

  const directLaborTotal = state.payrolls
    .filter(p => p.paymentStatus === 'Paid')
    .reduce((sum, p) => sum + (Number(p.grossWages) || 0), 0);

  const factoryOverheadTotal = state.expenses
    .filter(e => e.allocationType === 'Factory Overhead (Allocatable)')
    .reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
  const sellingExpenseTotal = state.expenses
    .filter(e => e.allocationType === 'Direct Selling / Dispatch')
    .reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
  const adminExpenseTotal = state.expenses
    .filter(e => e.allocationType === 'General Admin (Non-Production)')
    .reduce((sum, e) => sum + (Number(e.amount) || 0), 0);

  const getConsumableRate = (
    stdId: string | undefined,
    predicate: (r: RawMaterialPool) => boolean,
    fallback: number
  ) => {
    const matched =
      (stdId && state.rawMaterials.find(r => r.standardId === stdId && predicate(r))) ||
      state.rawMaterials.find(predicate);
    return matched ? Number(matched.avgRate) || fallback : fallback;
  };

  const productionConsumablesCost = state.productions.reduce((sum, p) => {
    if (Array.isArray(p.linkedConsumablesUsed) && p.linkedConsumablesUsed.length > 0) {
      return (
        sum +
        p.linkedConsumablesUsed.reduce((sub, item) => {
          const matchedPool =
            (item.poolId && state.rawMaterials.find(r => r.id === item.poolId)) ||
            resolveConsumableInventoryPool(state, {
              consumableId: item.consumableId,
              consumableName: item.consumableName,
              standardId: p.standardId
            });
          const n = item.consumableName.toLowerCase();
          const fallbackRate = n.includes('furnace')
            ? 260
            : n.includes('lube') || n.includes('lubrication') || n.includes('drawing') || n.includes('coolant')
              ? 850
              : n.includes('crucible')
                ? 18500
                : 0;
          const rate = matchedPool ? Number(matchedPool.avgRate) || fallbackRate : fallbackRate;
          return sub + (Number(item.usedQty) || 0) * rate;
        }, 0)
      );
    }
    const fRate = getConsumableRate(p.standardId, r => r.name.toLowerCase().includes('furnace oil'), 260);
    const lRate = getConsumableRate(
      p.standardId,
      r => {
        const n = r.name.toLowerCase();
        return n.includes('lubrication oil') || n.includes('lube oil') || n.includes('drawing oil');
      },
      850
    );
    const cRate = getConsumableRate(p.standardId, r => r.name.toLowerCase().includes('crucible'), 18500);
    return (
      sum +
      (Number(p.furnaceOilUsed) || 0) * fRate +
      (Number(p.lubeOilUsed) || 0) * lRate +
      (Number(p.crucibleUsedPcs) || 0) * cRate
    );
  }, 0);

  const consumptionVarianceCost = (state.reconciliations || []).reduce((sum, r) => {
    return sum + (-Number(r.varianceQty) || 0) * (Number(r.rate) || 0);
  }, 0);

  const ownMetalConsumedCost = state.productions
    .filter(p => p.ownershipType === 'Own Material')
    .reduce((sum, p) => {
      const rm = state.rawMaterials.find(
        r => (p.rawMaterialId && r.id === p.rawMaterialId) || r.name === p.rawMaterialName
      );
      return sum + (Number(p.rawUsedKg) || 0) * (rm?.avgRate || 680);
    }, 0);

  const totalCOGS =
    ownMetalConsumedCost +
    productionConsumablesCost +
    consumptionVarianceCost +
    directLaborTotal +
    factoryOverheadTotal;
  const grossProfit = totalRevenue - totalCOGS;
  const netProfit = grossProfit - sellingExpenseTotal - adminExpenseTotal;

  return {
    accountBalances,
    totalCashBank,
    customerBalances,
    totalReceivables,
    vendorBalances,
    totalPayables,
    jobWorkRevenue,
    ownMaterialRevenue,
    totalRevenue,
    ownPurchasesTotal,
    productionConsumablesCost,
    consumptionVarianceCost,
    ownMetalConsumedCost,
    directLaborTotal,
    factoryOverheadTotal,
    sellingExpenseTotal,
    adminExpenseTotal,
    totalCOGS,
    grossProfit,
    netProfit
  };
}

export function computeUnitCostBreakdown(c: Partial<UnitCostEntry>) {
  const unitWt = Number(c.unitWeightKg) || 0;
  const isOwn = c.mode === 'Own Material Sale';
  const rawMetalCost = isOwn ? unitWt * (Number(c.rawMetalRatePerKg) || 0) : 0;
  const wastageCost = isOwn ? rawMetalCost * ((Number(c.wastagePct) || 0) / 100) : 0;
  const totalCostPerPc =
    rawMetalCost +
    wastageCost +
    (Number(c.furnaceOilCostPerPc) || 0) +
    (Number(c.lubeOilCostPerPc) || 0) +
    (Number(c.crucibleCostPerPc) || 0) +
    (Number(c.directLaborPerPc) || 0) +
    (Number(c.factoryOverheadPerPc) || 0);
  const totalCostPerKg = unitWt > 0 ? totalCostPerPc / unitWt : 0;
  const sellingRate = Number(c.sellingRatePerPc) || 0;
  const grossProfitPerPc = sellingRate - totalCostPerPc;
  const grossMarginPct = sellingRate > 0 ? (grossProfitPerPc / sellingRate) * 100 : 0;
  return { rawMetalCost, wastageCost, totalCostPerPc, totalCostPerKg, grossProfitPerPc, grossMarginPct };
}

export interface BatchShare {
  batchId: string;
  batchDate: string;
  itemCode: string;
  itemName: string;
  qtyProduced: number;
  finishedWeightKg: number;
  sharePct: number;
  allocatedRs: number;
  ohPerPc: number;
  ohPerKg: number;
}

export interface ExpenseAllocationInfo {
  periodFrom: string;
  periodTo: string;
  basis: string;
  isAllocatable: boolean;
  batchCount: number;
  totalWeightKg: number;
  totalQtyPcs: number;
  allocatedTotal: number;
  unallocatedAmount: number;
  ratePerKg: number;
  ratePerPc: number;
  status: string;
  batchShares: BatchShare[];
}

export function computeExpenseAllocations(state: ERPState) {
  const byExpenseId: Record<string, ExpenseAllocationInfo> = {};
  const byBatchId: Record<
    string,
    {
      totalAllocatedRs: number;
      breakdown: Array<{
        expenseId: string;
        category: string;
        description: string;
        periodFrom: string;
        periodTo: string;
        basis: string;
        sharePct: number;
        allocatedRs: number;
      }>;
    }
  > = {};

  (state.productions || []).forEach(p => {
    byBatchId[p.id] = { totalAllocatedRs: 0, breakdown: [] };
  });

  (state.expenses || []).forEach(ex => {
    const periodFrom = ex.periodFrom || ex.date || '';
    const periodTo = ex.periodTo || ex.date || '';
    const basis = ex.allocationBasis || 'By Finished Weight (kg)';
    const isAllocatable = ex.allocationType === 'Factory Overhead (Allocatable)';
    const amount = Number(ex.amount) || 0;

    if (!isAllocatable) {
      byExpenseId[ex.id] = {
        periodFrom,
        periodTo,
        basis,
        isAllocatable: false,
        batchCount: 0,
        totalWeightKg: 0,
        totalQtyPcs: 0,
        allocatedTotal: 0,
        unallocatedAmount: 0,
        ratePerKg: 0,
        ratePerPc: 0,
        status: 'Excluded (Non-Production)',
        batchShares: []
      };
      return;
    }

    if (periodFrom && periodTo && periodFrom > periodTo) {
      byExpenseId[ex.id] = {
        periodFrom,
        periodTo,
        basis,
        isAllocatable: true,
        batchCount: 0,
        totalWeightKg: 0,
        totalQtyPcs: 0,
        allocatedTotal: 0,
        unallocatedAmount: amount,
        ratePerKg: 0,
        ratePerPc: 0,
        status: 'Invalid Period Range',
        batchShares: []
      };
      return;
    }

    const matchedBatches = (state.productions || []).filter(p => matchesDateRange(p.date, periodFrom, periodTo));
    const totalWeightKg = matchedBatches.reduce((s, p) => s + (Number(p.finishedWeightKg) || 0), 0);
    const totalQtyPcs = matchedBatches.reduce((s, p) => s + (Number(p.qtyProduced) || 0), 0);
    const batchCount = matchedBatches.length;

    const denominator =
      basis === 'By Piece Count (pcs)' ? totalQtyPcs : basis === 'Equal Per Batch' ? batchCount : totalWeightKg;

    if (batchCount === 0 || denominator <= 0) {
      byExpenseId[ex.id] = {
        periodFrom,
        periodTo,
        basis,
        isAllocatable: true,
        batchCount,
        totalWeightKg,
        totalQtyPcs,
        allocatedTotal: 0,
        unallocatedAmount: amount,
        ratePerKg: 0,
        ratePerPc: 0,
        status: batchCount === 0 ? 'Pending Production in Period' : 'Zero Output Basis',
        batchShares: []
      };
      return;
    }

    const batchShares: BatchShare[] = matchedBatches.map(p => {
      const metric =
        basis === 'By Piece Count (pcs)'
          ? Number(p.qtyProduced) || 0
          : basis === 'Equal Per Batch'
            ? 1
            : Number(p.finishedWeightKg) || 0;
      const share = metric / denominator;
      const allocatedRs = amount * share;
      const qty = Number(p.qtyProduced) || 0;
      const wt = Number(p.finishedWeightKg) || 0;
      if (!byBatchId[p.id]) byBatchId[p.id] = { totalAllocatedRs: 0, breakdown: [] };
      byBatchId[p.id].totalAllocatedRs += allocatedRs;
      byBatchId[p.id].breakdown.push({
        expenseId: ex.id,
        category: ex.category,
        description: ex.description,
        periodFrom,
        periodTo,
        basis,
        sharePct: share * 100,
        allocatedRs
      });
      return {
        batchId: p.id,
        batchDate: p.date,
        itemCode: p.itemCode,
        itemName: p.itemName,
        qtyProduced: qty,
        finishedWeightKg: wt,
        sharePct: share * 100,
        allocatedRs,
        ohPerPc: qty > 0 ? allocatedRs / qty : 0,
        ohPerKg: wt > 0 ? allocatedRs / wt : 0
      };
    });

    byExpenseId[ex.id] = {
      periodFrom,
      periodTo,
      basis,
      isAllocatable: true,
      batchCount,
      totalWeightKg,
      totalQtyPcs,
      allocatedTotal: amount,
      unallocatedAmount: 0,
      ratePerKg: totalWeightKg > 0 ? amount / totalWeightKg : 0,
      ratePerPc: totalQtyPcs > 0 ? amount / totalQtyPcs : 0,
      status: 'Allocated',
      batchShares
    };
  });

  return { byExpenseId, byBatchId };
}

export function computePeriodOverheadSuggestion(
  state: ERPState,
  itemCode: string,
  dateFrom: string,
  dateTo: string,
  unitWeightKg: number
) {
  const alloc = computeExpenseAllocations(state);
  const batchesInWindow = (state.productions || []).filter(p => matchesDateRange(p.date, dateFrom, dateTo));
  if (batchesInWindow.length === 0) {
    return { ok: false as const, reason: 'No production batches found inside the selected billing period.' };
  }

  const itemBatches = batchesInWindow.filter(p => p.itemCode === itemCode);
  const itemQty = itemBatches.reduce((s, p) => s + (Number(p.qtyProduced) || 0), 0);
  const itemAllocRs = itemBatches.reduce((s, p) => s + (alloc.byBatchId[p.id]?.totalAllocatedRs || 0), 0);

  const windowWtKg = batchesInWindow.reduce((s, p) => s + (Number(p.finishedWeightKg) || 0), 0);
  const windowQtyPcs = batchesInWindow.reduce((s, p) => s + (Number(p.qtyProduced) || 0), 0);
  const windowAllocRs = batchesInWindow.reduce((s, p) => s + (alloc.byBatchId[p.id]?.totalAllocatedRs || 0), 0);

  if (windowAllocRs <= 0) {
    return { ok: false as const, reason: 'No Factory Overhead (Allocatable) expense bills cover the selected billing period.' };
  }

  if (itemQty > 0 && itemAllocRs > 0) {
    const ohPerPc = itemAllocRs / itemQty;
    const ohPerKg = windowWtKg > 0 ? windowAllocRs / windowWtKg : 0;
    return {
      ok: true as const,
      method: 'Exact Item Batches',
      ohPerPc,
      ohPerKg,
      batchCount: itemBatches.length,
      windowBatchCount: batchesInWindow.length,
      allocatedRs: itemAllocRs,
      windowAllocatedRs: windowAllocRs,
      windowWtKg,
      itemQty
    };
  }

  const wt = Number(unitWeightKg) || 0;
  const ratePerKg = windowWtKg > 0 ? windowAllocRs / windowWtKg : 0;
  const ohPerPc = wt > 0 ? ratePerKg * wt : windowQtyPcs > 0 ? windowAllocRs / windowQtyPcs : 0;
  return {
    ok: true as const,
    method: 'Period Rate/KG × Unit Wt',
    ohPerPc,
    ohPerKg: ratePerKg,
    batchCount: batchesInWindow.length,
    windowBatchCount: batchesInWindow.length,
    allocatedRs: windowAllocRs,
    windowAllocatedRs: windowAllocRs,
    windowWtKg,
    itemQty: 0
  };
}

export function getItemUsageSummary(state: ERPState, item: ItemMaster) {
  const code = item.code;
  const prodCount = state.productions.filter(p => p.itemCode === code).length;
  const fgRows = state.finishedGoods.filter(f => f.itemCode === code);
  const fgPcs = fgRows.reduce((s, f) => s + (Number(f.qty) || 0), 0);
  const saleMatchesItem = (s: ERPState['sales'][number]) =>
    s.itemCode === code ||
    (Boolean(s.isAssembly) && Array.isArray(s.assemblyComponents) && s.assemblyComponents.some(c => c.itemCode === code));
  const saleCount = state.sales.filter(saleMatchesItem).length;
  const costCount = state.unitCosts.filter(c => c.itemCode === code || c.itemCode === `${code}-OWN`).length;
  const saleIds = new Set(state.sales.filter(saleMatchesItem).map(s => s.id));
  const auditCount = state.audits.filter(a => saleIds.has(a.sourceRef)).length;
  const totalLinks = prodCount + fgPcs + saleCount + auditCount;
  return { prodCount, fgPools: fgRows.length, fgPcs, saleCount, costCount, auditCount, totalLinks };
}

export function getMaterialUsageSummary(state: ERPState, mat?: MaterialMaster | null) {
  if (!mat) {
    return {
      standardsCount: 0,
      rawMaterialCount: 0,
      itemsCount: 0,
      prodCount: 0,
      purchaseCount: 0,
      fgCount: 0,
      saleCount: 0,
      unitCostCount: 0,
      recCount: 0,
      postedEntriesCount: 0,
      totalEntries: 0,
      breakdown: [] as string[]
    };
  }
  const matNameLower = String(mat.name || '').trim().toLowerCase();
  const linkedStandards = (state.standards || []).filter(
    s =>
      s.materialId === mat.id ||
      String(s.material || '').trim().toLowerCase() === matNameLower ||
      (Array.isArray(s.linkedConsumables) &&
        s.linkedConsumables.some(
          c =>
            c.consumableId === mat.id ||
            String(c.consumableName || '').trim().toLowerCase() === matNameLower
        ))
  );
  const linkedStdIds = new Set(linkedStandards.map(s => s.id));
  const linkedRawMaterials = (state.rawMaterials || []).filter(
    r =>
      r.materialId === mat.id ||
      (mat.kind !== 'Consumable' && r.standardId && linkedStdIds.has(r.standardId)) ||
      String(r.name || '').trim().toLowerCase() === matNameLower
  );
  const linkedRmIds = new Set(linkedRawMaterials.map(r => r.id));
  const linkedRmNames = new Set(linkedRawMaterials.map(r => String(r.name || '').trim().toLowerCase()));
  const linkedItems =
    mat.kind === 'Consumable'
      ? []
      : (state.items || []).filter(
          it =>
            (it.standardId && linkedStdIds.has(it.standardId)) ||
            (it.linkedRawMaterialId && linkedRmIds.has(it.linkedRawMaterialId))
        );
  const linkedItemCodes = new Set(linkedItems.map(it => it.code));

  const prodCount = (state.productions || []).filter(
    p =>
      (p.materialId && p.materialId === mat.id) ||
      (mat.kind !== 'Consumable' && p.standardId && linkedStdIds.has(p.standardId)) ||
      (mat.kind !== 'Consumable' && String(p.standardMaterial || '').trim().toLowerCase() === matNameLower) ||
      (p.rawMaterialId && linkedRmIds.has(p.rawMaterialId)) ||
      (p.itemCode && linkedItemCodes.has(p.itemCode)) ||
      linkedRmNames.has(String(p.rawMaterialName || '').trim().toLowerCase()) ||
      (Array.isArray(p.linkedConsumablesUsed) &&
        p.linkedConsumablesUsed.some(
          c =>
            c.consumableId === mat.id ||
            (c.poolId && linkedRmIds.has(c.poolId)) ||
            String(c.consumableName || '').trim().toLowerCase() === matNameLower
        ))
  ).length;
  const purchaseCount = (state.purchases || []).filter(
    pur =>
      (pur.materialId && pur.materialId === mat.id) ||
      (pur.standardId && linkedStdIds.has(pur.standardId)) ||
      (pur.rawMaterialId && linkedRmIds.has(pur.rawMaterialId)) ||
      linkedRmNames.has(String(pur.materialName || '').trim().toLowerCase()) ||
      String(pur.materialName || '').trim().toLowerCase() === matNameLower
  ).length;
  const fgCount = (state.finishedGoods || []).filter(fg => linkedItemCodes.has(fg.itemCode)).length;
  const saleCount = (state.sales || []).filter(
    s =>
      linkedItemCodes.has(s.itemCode) ||
      (Boolean(s.isAssembly) &&
        Array.isArray(s.assemblyComponents) &&
        s.assemblyComponents.some(c => linkedItemCodes.has(c.itemCode)))
  ).length;
  const unitCostCount = (state.unitCosts || []).filter(
    c =>
      (c.standardId && linkedStdIds.has(c.standardId)) ||
      linkedItemCodes.has(String(c.itemCode || '').replace(/-OWN$/, ''))
  ).length;
  const recCount = (state.reconciliations || []).filter(
    r =>
      (r.standardId && linkedStdIds.has(r.standardId)) ||
      (r.materialId && linkedRmIds.has(r.materialId)) ||
      String(r.standardMaterial || '').trim().toLowerCase() === matNameLower
  ).length;

  const breakdown: string[] = [];
  if (prodCount > 0) breakdown.push(`${prodCount} production batch(es)`);
  if (purchaseCount > 0) breakdown.push(`${purchaseCount} purchase(s)`);
  if (linkedRawMaterials.length > 0) breakdown.push(`${linkedRawMaterials.length} stock pool(s)`);
  if (linkedItems.length > 0) breakdown.push(`${linkedItems.length} item(s)`);
  if (fgCount > 0) breakdown.push(`${fgCount} finished goods pool(s)`);
  if (saleCount > 0) breakdown.push(`${saleCount} sale(s)`);
  if (unitCostCount > 0) breakdown.push(`${unitCostCount} cost sheet(s)`);
  if (recCount > 0) breakdown.push(`${recCount} reconciliation(s)`);
  if (linkedStandards.length > 0) breakdown.push(`${linkedStandards.length} standard(s)`);

  const postedEntriesCount =
    prodCount +
    purchaseCount +
    linkedRawMaterials.length +
    linkedItems.length +
    fgCount +
    saleCount +
    unitCostCount +
    recCount;
  const totalEntries = postedEntriesCount + linkedStandards.length;
  return {
    standardsCount: linkedStandards.length,
    rawMaterialCount: linkedRawMaterials.length,
    itemsCount: linkedItems.length,
    prodCount,
    purchaseCount,
    fgCount,
    saleCount,
    unitCostCount,
    recCount,
    postedEntriesCount,
    totalEntries,
    breakdown
  };
}

export function getStandardUsageSummary(state: ERPState, std?: MaterialStandard | null) {
  if (!std) {
    return {
      rawMaterialCount: 0,
      itemsCount: 0,
      prodCount: 0,
      purchaseCount: 0,
      unitCostCount: 0,
      recCount: 0,
      totalEntries: 0,
      breakdown: [] as string[]
    };
  }
  const rawMaterialCount = (state.rawMaterials || []).filter(r => r.standardId === std.id).length;
  const itemsCount = (state.items || []).filter(it => it.standardId === std.id).length;
  const prodCount = (state.productions || []).filter(p => p.standardId === std.id).length;
  const purchaseCount = (state.purchases || []).filter(pur => pur.standardId === std.id).length;
  const unitCostCount = (state.unitCosts || []).filter(c => c.standardId === std.id).length;
  const recCount = (state.reconciliations || []).filter(r => r.standardId === std.id).length;

  const breakdown: string[] = [];
  if (prodCount > 0) breakdown.push(`${prodCount} production batch(es)`);
  if (purchaseCount > 0) breakdown.push(`${purchaseCount} purchase(s)`);
  if (rawMaterialCount > 0) breakdown.push(`${rawMaterialCount} raw material pool(s)`);
  if (itemsCount > 0) breakdown.push(`${itemsCount} item(s)`);
  if (unitCostCount > 0) breakdown.push(`${unitCostCount} cost sheet(s)`);
  if (recCount > 0) breakdown.push(`${recCount} reconciliation(s)`);

  const totalEntries =
    rawMaterialCount + itemsCount + prodCount + purchaseCount + unitCostCount + recCount;

  return {
    rawMaterialCount,
    itemsCount,
    prodCount,
    purchaseCount,
    unitCostCount,
    recCount,
    totalEntries,
    breakdown
  };
}

export function getCustomerUsageSummary(state: ERPState, cust?: CustomerMaster | null) {
  if (!cust) return { totalEntries: 0, breakdown: [] as string[] };
  const nameLower = String(cust.name || '').trim().toLowerCase();
  const itemCount = (state.items || []).filter(
    it => it.ownershipType === 'Party Material' && String(it.partyName || '').trim().toLowerCase() === nameLower
  ).length;
  const rawCount = (state.rawMaterials || []).filter(
    r => r.ownershipType === 'Party Material' && String(r.partyName || '').trim().toLowerCase() === nameLower
  ).length;
  const fgCount = (state.finishedGoods || []).filter(
    f => f.ownershipType === 'Party Material' && String(f.partyName || '').trim().toLowerCase() === nameLower
  ).length;
  const prodCount = (state.productions || []).filter(
    p => String(p.partyName || '').trim().toLowerCase() === nameLower
  ).length;
  const purchaseCount = (state.purchases || []).filter(
    p => p.ownershipType === 'Party Material' && String(p.vendorOrParty || '').trim().toLowerCase() === nameLower
  ).length;
  const saleCount = (state.sales || []).filter(
    s => String(s.customerName || '').trim().toLowerCase() === nameLower
  ).length;
  const receiptCount = (state.receipts || []).filter(
    r => String(r.customerName || '').trim().toLowerCase() === nameLower
  ).length;

  const breakdown: string[] = [];
  if (itemCount > 0) breakdown.push(`${itemCount} item(s)`);
  if (rawCount > 0) breakdown.push(`${rawCount} stock pool(s)`);
  if (fgCount > 0) breakdown.push(`${fgCount} finished pool(s)`);
  if (prodCount > 0) breakdown.push(`${prodCount} production batch(es)`);
  if (purchaseCount > 0) breakdown.push(`${purchaseCount} inward/purchase(s)`);
  if (saleCount > 0) breakdown.push(`${saleCount} sale(s)`);
  if (receiptCount > 0) breakdown.push(`${receiptCount} receipt(s)`);

  return {
    totalEntries: itemCount + rawCount + fgCount + prodCount + purchaseCount + saleCount + receiptCount,
    breakdown
  };
}

export function getVendorUsageSummary(state: ERPState, vendor?: VendorMaster | null) {
  if (!vendor) return { totalEntries: 0, breakdown: [] as string[] };
  const nameLower = String(vendor.name || '').trim().toLowerCase();
  const purchaseCount = (state.purchases || []).filter(
    p => p.ownershipType === 'Own Material' && String(p.vendorOrParty || '').trim().toLowerCase() === nameLower
  ).length;
  const paymentCount = (state.payments || []).filter(
    p => String(p.vendorName || '').trim().toLowerCase() === nameLower
  ).length;

  const breakdown: string[] = [];
  if (purchaseCount > 0) breakdown.push(`${purchaseCount} purchase(s)`);
  if (paymentCount > 0) breakdown.push(`${paymentCount} payment(s)`);

  return { totalEntries: purchaseCount + paymentCount, breakdown };
}

export function getAccountUsageSummary(state: ERPState, account?: AccountMaster | null) {
  if (!account) return { totalEntries: 0, breakdown: [] as string[] };
  const id = account.id;
  const purchaseCount = (state.purchases || []).filter(p => p.accountId === id).length;
  const expenseCount = (state.expenses || []).filter(e => e.accountId === id).length;
  const payrollCount = (state.payrolls || []).filter(p => p.accountId === id).length;
  const receiptCount = (state.receipts || []).filter(r => r.accountId === id).length;
  const paymentCount = (state.payments || []).filter(p => p.accountId === id).length;
  const saleCount = (state.sales || []).filter(s => s.accountId === id).length;

  const breakdown: string[] = [];
  if (purchaseCount > 0) breakdown.push(`${purchaseCount} purchase(s)`);
  if (saleCount > 0) breakdown.push(`${saleCount} cash sale(s)`);
  if (expenseCount > 0) breakdown.push(`${expenseCount} expense(s)`);
  if (payrollCount > 0) breakdown.push(`${payrollCount} payroll entry(ies)`);
  if (receiptCount > 0) breakdown.push(`${receiptCount} receipt(s)`);
  if (paymentCount > 0) breakdown.push(`${paymentCount} payment(s)`);

  return {
    totalEntries: purchaseCount + saleCount + expenseCount + payrollCount + receiptCount + paymentCount,
    breakdown
  };
}

export function getEmployeeUsageSummary(state: ERPState, employee?: EmployeeMaster | null) {
  if (!employee) return { totalEntries: 0, breakdown: [] as string[] };
  const id = employee.id;
  const nameLower = String(employee.name || '').trim().toLowerCase();
  const itemCount = (state.items || []).filter(it => it.assignedEmployeeId === id).length;
  const prodCount = (state.productions || []).filter(
    p => String(p.operatorName || '').trim().toLowerCase() === nameLower
  ).length;
  const payrollCount = (state.payrolls || []).filter(p => p.employeeId === id).length;

  const breakdown: string[] = [];
  if (itemCount > 0) breakdown.push(`${itemCount} item(s)`);
  if (prodCount > 0) breakdown.push(`${prodCount} production batch(es)`);
  if (payrollCount > 0) breakdown.push(`${payrollCount} payroll entry(ies)`);

  return { totalEntries: itemCount + prodCount + payrollCount, breakdown };
}

export function getRawMaterialUsageSummary(state: ERPState, rm?: RawMaterialPool | null) {
  if (!rm) return { totalEntries: 0, breakdown: [] as string[] };
  const id = rm.id;
  const itemCount = (state.items || []).filter(it => it.linkedRawMaterialId === id).length;
  const prodCount = (state.productions || []).filter(p => p.rawMaterialId === id).length;
  const purchaseCount = (state.purchases || []).filter(p => p.rawMaterialId === id).length;
  const recCount = (state.reconciliations || []).filter(r => r.materialId === id).length;

  const breakdown: string[] = [];
  if (itemCount > 0) breakdown.push(`${itemCount} item(s)`);
  if (prodCount > 0) breakdown.push(`${prodCount} production batch(es)`);
  if (purchaseCount > 0) breakdown.push(`${purchaseCount} purchase(s)`);
  if (recCount > 0) breakdown.push(`${recCount} reconciliation(s)`);

  return { totalEntries: itemCount + prodCount + purchaseCount + recCount, breakdown };
}

export function getRawMaterialMasters(state: ERPState): MaterialMaster[] {
  return (state.materials || []).filter(m => (m.kind || 'Raw Material') === 'Raw Material');
}

export function getConsumableMasters(state: ERPState): MaterialMaster[] {
  return (state.materials || []).filter(m => m.kind === 'Consumable');
}

export function resolveConsumableInventoryPool(
  state: ERPState,
  norm: { consumableId?: string; consumableName: string; poolId?: string; standardId?: string }
): RawMaterialPool | null {
  const list = state.rawMaterials || [];
  if (norm.poolId) {
    const byPoolId = list.find(r => r.id === norm.poolId);
    if (byPoolId) return byPoolId;
  }
  if (norm.consumableId) {
    const byMatWithStd = norm.standardId
      ? list.find(r => r.materialId === norm.consumableId && r.standardId === norm.standardId)
      : undefined;
    if (byMatWithStd) return byMatWithStd;
    const byMat = list.find(r => r.materialId === norm.consumableId);
    if (byMat) return byMat;
  }
  const cleanLower = String(norm.consumableName || '').trim().toLowerCase();
  if (!cleanLower) return null;

  const exactPool =
    (norm.standardId &&
      list.find(r => r.standardId === norm.standardId && r.name.trim().toLowerCase() === cleanLower)) ||
    list.find(r => r.category === 'Consumables' && r.name.trim().toLowerCase() === cleanLower) ||
    list.find(r => r.name.trim().toLowerCase() === cleanLower);
  if (exactPool) return exactPool;

  const subPool =
    (norm.standardId &&
      list.find(
        r =>
          r.standardId === norm.standardId &&
          (r.name.toLowerCase().includes(cleanLower) || cleanLower.includes(r.name.toLowerCase()))
      )) ||
    list.find(
      r =>
        r.category === 'Consumables' &&
        (r.name.toLowerCase().includes(cleanLower) || cleanLower.includes(r.name.toLowerCase()))
    ) ||
    list.find(r => r.name.toLowerCase().includes(cleanLower) || cleanLower.includes(r.name.toLowerCase()));
  if (subPool) return subPool;

  // Legacy keyword fallbacks
  if (cleanLower.includes('furnace') || cleanLower.includes('heat') || cleanLower.includes('fuel oil')) {
    return list.find(r => r.name.toLowerCase().includes('furnace oil')) || null;
  }
  if (
    cleanLower.includes('lube') ||
    cleanLower.includes('lubrication') ||
    cleanLower.includes('drawing') ||
    cleanLower.includes('coolant')
  ) {
    return (
      list.find(r => {
        const n = r.name.toLowerCase();
        return n.includes('lubrication oil') || n.includes('lube oil') || n.includes('drawing oil') || n.includes('coolant');
      }) || null
    );
  }
  if (cleanLower.includes('crucible') || cleanLower.includes('pot')) {
    return list.find(r => r.name.toLowerCase().includes('crucible')) || null;
  }
  return null;
}

export interface ComputedStandardConsumable {
  norm: StandardConsumableNorm;
  stdQty: number;
  pool: RawMaterialPool | null;
}

export function computeStandardLinkedConsumables(
  state: ERPState,
  std: MaterialStandard,
  rawUsedKg: number
): ComputedStandardConsumable[] {
  const basisKg = Number(std.batchBasisKg) || 1000;
  const rawKg = Math.max(0, Number(rawUsedKg) || 0);
  const norms: StandardConsumableNorm[] =
    Array.isArray(std.linkedConsumables) && std.linkedConsumables.length > 0
      ? std.linkedConsumables
      : (() => {
          const labels = getStandardProcessLabels(std);
          const fallback: StandardConsumableNorm[] = [];
          if (Number(std.furnaceOilLtr) > 0) {
            fallback.push({
              id: 'SCN-LEGACY-1',
              consumableId: '',
              consumableName: labels.primaryOilLabel,
              unit: 'Ltr',
              rateType: 'per_basis',
              rateValue: Number(std.furnaceOilLtr)
            });
          }
          if (Number(std.lubeOilLtr) > 0) {
            fallback.push({
              id: 'SCN-LEGACY-2',
              consumableId: '',
              consumableName: labels.secondaryOilLabel,
              unit: 'Ltr',
              rateType: 'per_basis',
              rateValue: Number(std.lubeOilLtr)
            });
          }
          if (Number(std.crucibleLifeKg) > 0) {
            fallback.push({
              id: 'SCN-LEGACY-3',
              consumableId: '',
              consumableName: labels.toolingLabel,
              unit: labels.toolingShortUnit,
              rateType: 'life_kg',
              rateValue: Number(std.crucibleLifeKg)
            });
          }
          return fallback;
        })();

  return norms.map(norm => {
    const rawCalc =
      norm.rateType === 'life_kg'
        ? norm.rateValue > 0
          ? rawKg / norm.rateValue
          : 0
        : basisKg > 0
          ? (rawKg / basisKg) * norm.rateValue
          : 0;
    const decimals = norm.rateType === 'life_kg' || norm.unit === 'Pcs' ? 3 : 2;
    const stdQty = Number(rawCalc.toFixed(decimals));
    const pool = resolveConsumableInventoryPool(state, {
      consumableId: norm.consumableId,
      consumableName: norm.consumableName,
      poolId: norm.poolId,
      standardId: std.id
    });
    return { norm, stdQty, pool };
  });
}

export function deriveLegacyMetricsFromConsumableUsage(usages: ProductionConsumableUsage[]) {
  let furnaceOilUsed = 0;
  let stdFurnaceOil = 0;
  let lubeOilUsed = 0;
  let stdLubeOil = 0;
  let crucibleUsedPcs = 0;
  let stdCruciblePcs = 0;

  for (const u of usages) {
    const n = String(u.consumableName || '').toLowerCase();
    const used = Number(u.usedQty) || 0;
    const std = Number(u.stdQty) || 0;
    if (n.includes('furnace') || n.includes('heat') || n.includes('fuel oil')) {
      furnaceOilUsed += used;
      stdFurnaceOil += std;
    } else if (n.includes('lube') || n.includes('lubrication') || n.includes('drawing') || n.includes('coolant')) {
      lubeOilUsed += used;
      stdLubeOil += std;
    } else if (n.includes('crucible') || n.includes('die') || n.includes('tool') || u.unit === 'Pcs') {
      crucibleUsedPcs += used;
      stdCruciblePcs += std;
    }
  }

  return {
    furnaceOilUsed: Number(furnaceOilUsed.toFixed(3)),
    stdFurnaceOil: Number(stdFurnaceOil.toFixed(2)),
    lubeOilUsed: Number(lubeOilUsed.toFixed(3)),
    stdLubeOil: Number(stdLubeOil.toFixed(2)),
    crucibleUsedPcs: Number(crucibleUsedPcs.toFixed(3)),
    stdCruciblePcs: Number(stdCruciblePcs.toFixed(3))
  };
}

export interface StockPoolCatalogOption {
  key: string;
  group: 'Base Materials' | 'Consumables & Supplies' | 'Existing Pools';
  label: string;
  defaultName: string;
  category: 'Raw Material' | 'Consumables';
  unit: 'KG' | 'Ltr' | 'Pcs';
  materialId?: string;
  standardId?: string;
  forceOwn?: boolean;
}

const STANDARD_CONSUMABLE_CATALOG: Omit<StockPoolCatalogOption, 'standardId'>[] = [
  {
    key: 'cons:furnace-oil',
    group: 'Consumables & Supplies',
    label: 'Furnace Oil (Ltr)',
    defaultName: 'Furnace Oil',
    category: 'Consumables',
    unit: 'Ltr',
    forceOwn: true
  },
  {
    key: 'cons:lubrication-oil',
    group: 'Consumables & Supplies',
    label: 'Lubrication Oil (Ltr)',
    defaultName: 'Lubrication Oil',
    category: 'Consumables',
    unit: 'Ltr',
    forceOwn: true
  },
  {
    key: 'cons:drawing-oil',
    group: 'Consumables & Supplies',
    label: 'Drawing Oil (Ltr)',
    defaultName: 'Drawing Oil',
    category: 'Consumables',
    unit: 'Ltr',
    forceOwn: true
  },
  {
    key: 'cons:crucible',
    group: 'Consumables & Supplies',
    label: 'Graphite Crucible Pot (Pcs)',
    defaultName: 'Graphite Crucible Pot (#300)',
    category: 'Consumables',
    unit: 'Pcs',
    forceOwn: true
  },
  {
    key: 'cons:ms-pipe-insert',
    group: 'Consumables & Supplies',
    label: 'MS Pipe / Steel Insert (Pcs)',
    defaultName: 'MS Pipe / Steel Insert',
    category: 'Raw Material',
    unit: 'Pcs',
    forceOwn: false
  },
  {
    key: 'cons:flux-powder',
    group: 'Consumables & Supplies',
    label: 'Flux / Degassing Powder (KG)',
    defaultName: 'Flux / Degassing Powder',
    category: 'Consumables',
    unit: 'KG',
    forceOwn: true
  },
  {
    key: 'cons:die-release-spray',
    group: 'Consumables & Supplies',
    label: 'Die Release / Mould Spray (Ltr)',
    defaultName: 'Die Release Spray',
    category: 'Consumables',
    unit: 'Ltr',
    forceOwn: true
  }
];

export function getStockPoolCatalogOptions(state: ERPState): StockPoolCatalogOption[] {
  const options: StockPoolCatalogOption[] = [];
  const seenNames = new Set<string>();

  for (const mat of getRawMaterialMasters(state)) {
    const cleanName = String(mat.name || '').trim();
    if (!cleanName) continue;
    const matLower = cleanName.toLowerCase();
    const matchedStd =
      (state.standards || []).find(
        s => s.isDefault && (s.materialId === mat.id || String(s.material || '').trim().toLowerCase() === matLower)
      ) ||
      (state.standards || []).find(
        s => s.materialId === mat.id || String(s.material || '').trim().toLowerCase() === matLower
      );

    seenNames.add(matLower);
    const unit: 'KG' | 'Ltr' | 'Pcs' = mat.unit === 'Ltr' ? 'Ltr' : mat.unit === 'Pcs' ? 'Pcs' : 'KG';
    options.push({
      key: `mat:${mat.id}`,
      group: 'Base Materials',
      label: `${cleanName} (${mat.id})`,
      defaultName: cleanName,
      category: 'Raw Material',
      unit,
      materialId: mat.id,
      standardId: matchedStd?.id || '',
      forceOwn: false
    });
  }

  for (const cons of getConsumableMasters(state)) {
    const cleanName = String(cons.name || '').trim();
    if (!cleanName) continue;
    const consLower = cleanName.toLowerCase();
    const matchedStd = (state.standards || []).find(
      s =>
        Array.isArray(s.linkedConsumables) &&
        s.linkedConsumables.some(
          lc => lc.consumableId === cons.id || lc.consumableName.trim().toLowerCase() === consLower
        )
    );
    seenNames.add(consLower);
    const unit: 'KG' | 'Ltr' | 'Pcs' = cons.unit === 'KG' ? 'KG' : cons.unit === 'Pcs' ? 'Pcs' : 'Ltr';
    options.push({
      key: `mat:${cons.id}`,
      group: 'Consumables & Supplies',
      label: `${cleanName} (${cons.id} · ${unit})`,
      defaultName: cleanName,
      category: 'Consumables',
      unit,
      materialId: cons.id,
      standardId: matchedStd?.id || '',
      forceOwn: true
    });
  }

  for (const c of STANDARD_CONSUMABLE_CATALOG) {
    if (seenNames.has(c.defaultName.toLowerCase())) continue;
    seenNames.add(c.defaultName.toLowerCase());
    options.push({ ...c, standardId: '' });
  }

  for (const rm of state.rawMaterials || []) {
    const clean = String(rm.name || '').trim();
    const lower = clean.toLowerCase();
    if (!clean || seenNames.has(lower)) continue;
    seenNames.add(lower);
    const isCons = isConsumablePool(state, rm);
    const unit: 'KG' | 'Ltr' | 'Pcs' = rm.unit === 'Ltr' ? 'Ltr' : rm.unit === 'Pcs' ? 'Pcs' : 'KG';
    options.push({
      key: `pool:${rm.id}`,
      group: 'Existing Pools',
      label: `${clean} (${unit})`,
      defaultName: clean,
      category: isCons ? 'Consumables' : 'Raw Material',
      unit,
      materialId: rm.materialId || '',
      standardId: rm.standardId || '',
      forceOwn: isCons
    });
  }

  return options;
}


