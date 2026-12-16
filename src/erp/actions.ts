import {
  computeStandardLinkedConsumables,
  deriveLegacyMetricsFromConsumableUsage,
  getConsumableMetricForMaterial,
  getDefaultStandard,
  getStandardById,
  getStandardProcessLabels,
  isConsumableMaterial,
  resolveConsumableInventoryPool
} from './engine';
import type {
  AuditCase,
  AuditVarianceAllocation,
  ConsumptionFlag,
  ERPState,
  ItemMaster,
  ItemWeightFlag,
  OwnershipType,
  PayrollRecord,
  ProductionConsumableUsage,
  RawMaterialPool,
  SaleAssemblyComponent,
  SaleRecord
} from './types';
import { fmtCurr, fmtNum, nextId } from './utils';

export type ActionResult<T = Record<string, unknown>> =
  | ({ ok: true; state: ERPState } & T)
  | { ok: false; error: string };

// ---------------------------------------------------------------------------
// 1. Production Batch + Mass Balance + Consumable Deduction + Wage Referral
// ---------------------------------------------------------------------------
export interface PostProductionInput {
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
  consumablesUsed?: ProductionConsumableUsage[];
  notes?: string;
}

export function postProductionBatch(
  state: ERPState,
  input: PostProductionInput
): ActionResult<{
  batchId: string;
  payId: string | null;
  wageFlagMsg: string;
  wastageKg: number;
  wastagePct: number;
  highWastage: boolean;
  deductedConsumablesSummary: string[];
}> {
  const rawMat = state.rawMaterials.find(r => r.id === input.rawId);
  const item = state.items.find(i => i.code === input.itemCode);
  const std = getStandardById(state, input.stdId);
  const procLabels = getStandardProcessLabels(std);

  if (!rawMat || !item) {
    return { ok: false, error: 'Please select a valid Raw Material Pool and Finished Item.' };
  }
  const qtyProduced = Number(input.qtyProduced);
  const rawUsedKg = Number(input.rawUsedKg);
  const furnaceOilUsedInput = Number(input.furnaceOilUsed) || 0;
  const lubeOilUsedInput = Number(input.lubeOilUsed) || 0;
  const crucibleUsedPcsInput = Number(input.crucibleUsedPcs) || 0;

  if (!Number.isFinite(qtyProduced) || qtyProduced <= 0 || !Number.isFinite(rawUsedKg) || rawUsedKg <= 0) {
    return { ok: false, error: 'Produced Qty and Raw Material Used must be greater than 0.' };
  }
  if (furnaceOilUsedInput < 0 || lubeOilUsedInput < 0 || crucibleUsedPcsInput < 0) {
    return { ok: false, error: 'Consumable usage values cannot be negative.' };
  }

  const finishedWeightKg = Number((qtyProduced * Number(item.unitWeightKg)).toFixed(4));
  const calcWastageKg = Number((rawUsedKg - finishedWeightKg).toFixed(4));
  if (calcWastageKg < 0) {
    return { ok: false, error: 'Mass-balance error: Raw Used (kg) cannot be less than Finished Weight (kg).' };
  }
  if (Number(rawMat.qty) < rawUsedKg) {
    return {
      ok: false,
      error: `Insufficient ${rawMat.name} stock (Available: ${fmtNum(rawMat.qty, 1)} kg).`
    };
  }

  const hasExplicitConsumables = Array.isArray(input.consumablesUsed) && input.consumablesUsed.length > 0;
  const hasStdLinked = Array.isArray(std.linkedConsumables) && std.linkedConsumables.length > 0;

  const resolvedConsumableRows: ProductionConsumableUsage[] = hasExplicitConsumables
    ? input.consumablesUsed!.map(row => {
        const pool = resolveConsumableInventoryPool(state, {
          consumableId: row.consumableId,
          consumableName: row.consumableName,
          poolId: row.poolId,
          standardId: std.id
        });
        return {
          consumableId: row.consumableId || '',
          consumableName: row.consumableName,
          poolId: pool?.id || row.poolId || '',
          poolName: pool?.name || row.poolName || '',
          unit: row.unit || pool?.unit || 'Ltr',
          stdQty: Number(row.stdQty) || 0,
          usedQty: Number(row.usedQty) || 0
        };
      })
    : hasStdLinked
      ? computeStandardLinkedConsumables(state, std, rawUsedKg).map(({ norm, stdQty, pool }) => ({
          consumableId: norm.consumableId,
          consumableName: norm.consumableName,
          poolId: pool?.id || norm.poolId || '',
          poolName: pool?.name || '',
          unit: norm.unit || pool?.unit || 'Ltr',
          stdQty,
          usedQty: stdQty
        }))
      : [];

  for (const row of resolvedConsumableRows) {
    if (row.usedQty < 0) {
      return { ok: false, error: `Consumable usage for "${row.consumableName}" cannot be negative.` };
    }
  }

  // Aggregate total pool deductions across linked rows & validate stock before mutating
  const poolDeductions = new Map<string, number>();
  if (resolvedConsumableRows.length > 0) {
    for (const row of resolvedConsumableRows) {
      if (row.usedQty <= 0 || !row.poolId) continue;
      poolDeductions.set(row.poolId, (poolDeductions.get(row.poolId) || 0) + row.usedQty);
    }
    for (const [poolId, totalNeed] of poolDeductions.entries()) {
      const pool = state.rawMaterials.find(r => r.id === poolId);
      if (pool && Number(pool.qty) < totalNeed) {
        return {
          ok: false,
          error: `Insufficient ${pool.name} stock (Need: ${fmtNum(totalNeed, 2)} ${pool.unit}, Available: ${fmtNum(pool.qty, 2)} ${pool.unit}).`
        };
      }
    }
  } else {
    const findConsumablePool = (list: RawMaterialPool[], predicate: (r: RawMaterialPool) => boolean) =>
      list.find(r => r.standardId === std.id && predicate(r)) || list.find(r => predicate(r));

    const isFurnace = (r: RawMaterialPool) => r.name.toLowerCase().includes('furnace oil');
    const isLube = (r: RawMaterialPool) => {
      const n = r.name.toLowerCase();
      return n.includes('lubrication oil') || n.includes('lube oil') || n.includes('drawing oil');
    };
    const isCrucible = (r: RawMaterialPool) => r.name.toLowerCase().includes('crucible');

    const furnaceOilStock = findConsumablePool(state.rawMaterials, isFurnace);
    const lubeOilStock = findConsumablePool(state.rawMaterials, isLube);
    const crucibleStock = findConsumablePool(state.rawMaterials, isCrucible);

    if (furnaceOilUsedInput > 0 && furnaceOilStock && Number(furnaceOilStock.qty) < furnaceOilUsedInput) {
      return {
        ok: false,
        error: `Insufficient ${furnaceOilStock.name} stock (Available: ${fmtNum(furnaceOilStock.qty, 1)} Ltr).`
      };
    }
    if (lubeOilUsedInput > 0 && lubeOilStock && Number(lubeOilStock.qty) < lubeOilUsedInput) {
      return {
        ok: false,
        error: `Insufficient ${lubeOilStock.name} stock (Available: ${fmtNum(lubeOilStock.qty, 2)} Ltr).`
      };
    }
    if (crucibleUsedPcsInput > 0 && crucibleStock && Number(crucibleStock.qty) < crucibleUsedPcsInput) {
      return {
        ok: false,
        error: `Insufficient ${crucibleStock.name} stock (Available: ${fmtNum(crucibleStock.qty, 2)} Pcs).`
      };
    }
    if (furnaceOilUsedInput > 0 && furnaceOilStock) poolDeductions.set(furnaceOilStock.id, furnaceOilUsedInput);
    if (lubeOilUsedInput > 0 && lubeOilStock) poolDeductions.set(lubeOilStock.id, lubeOilUsedInput);
    if (crucibleUsedPcsInput > 0 && crucibleStock) poolDeductions.set(crucibleStock.id, crucibleUsedPcsInput);
  }

  const next = structuredClone(state);
  const rmTarget = next.rawMaterials.find(r => r.id === input.rawId)!;
  rmTarget.qty = Number((Number(rmTarget.qty) - rawUsedKg).toFixed(3));

  const deductedConsumablesSummary: string[] = [];
  for (const [poolId, totalDeduct] of poolDeductions.entries()) {
    if (poolId === rmTarget.id) continue;
    const targetPool = next.rawMaterials.find(r => r.id === poolId);
    if (targetPool && totalDeduct > 0) {
      targetPool.qty = Number((Number(targetPool.qty) - totalDeduct).toFixed(3));
      deductedConsumablesSummary.push(`-${fmtNum(totalDeduct, 2)} ${targetPool.unit} ${targetPool.name}`);
    }
  }

  const partyName = rmTarget.ownershipType === 'Party Material' ? rmTarget.partyName : 'Internal';
  const fg = next.finishedGoods.find(
    f => f.itemCode === item.code && f.ownershipType === rmTarget.ownershipType && f.partyName === partyName
  );
  if (fg) {
    fg.qty = Number((Number(fg.qty) + qtyProduced).toFixed(2));
  } else {
    next.finishedGoods.unshift({
      id: nextId('FG', next.finishedGoods),
      itemCode: item.code,
      itemName: item.name,
      ownershipType: rmTarget.ownershipType,
      partyName,
      qty: qtyProduced,
      unitWeightKg: item.unitWeightKg
    });
  }

  const basisKg = Number(std.batchBasisKg) || 1000;
  const crucLife = Number(std.crucibleLifeKg) || 0;
  const emp = next.employees.find(em => em.name === input.operatorName);
  const batchId = nextId('PRD', next.productions);
  const calcWastagePct = rawUsedKg > 0 ? Number(((calcWastageKg / rawUsedKg) * 100).toFixed(4)) : 0;
  const highWastage = calcWastagePct > Number(std.wastagePct) + 0.05;

  const derivedMetrics =
    resolvedConsumableRows.length > 0
      ? deriveLegacyMetricsFromConsumableUsage(resolvedConsumableRows)
      : {
          furnaceOilUsed: furnaceOilUsedInput,
          stdFurnaceOil: Number(((rawUsedKg / basisKg) * Number(std.furnaceOilLtr || 0)).toFixed(2)),
          lubeOilUsed: lubeOilUsedInput,
          stdLubeOil: Number(((rawUsedKg / basisKg) * Number(std.lubeOilLtr || 0)).toFixed(2)),
          crucibleUsedPcs: crucibleUsedPcsInput,
          stdCruciblePcs: crucLife > 0 ? Number((rawUsedKg / crucLife).toFixed(3)) : 0
        };

  next.productions.unshift({
    id: batchId,
    date: input.date,
    standardId: std.id,
    standardMaterial: std.material,
    materialId: std.materialId || '',
    processType: procLabels.processType,
    stdBatchBasisKg: basisKg,
    ownershipType: rmTarget.ownershipType,
    partyName,
    rawMaterialId: rmTarget.id,
    rawMaterialName: rmTarget.name,
    itemCode: item.code,
    itemName: item.name,
    qtyProduced,
    unitWeightKg: item.unitWeightKg,
    rawUsedKg,
    finishedWeightKg,
    wastageKg: calcWastageKg,
    wastagePct: calcWastagePct,
    stdWastagePct: std.wastagePct,
    furnaceOilUsed: derivedMetrics.furnaceOilUsed,
    stdFurnaceOil: derivedMetrics.stdFurnaceOil,
    lubeOilUsed: derivedMetrics.lubeOilUsed,
    stdLubeOil: derivedMetrics.stdLubeOil,
    crucibleUsedPcs: derivedMetrics.crucibleUsedPcs,
    stdCruciblePcs: derivedMetrics.stdCruciblePcs,
    linkedConsumablesUsed: resolvedConsumableRows.length > 0 ? resolvedConsumableRows : undefined,
    machine: item.assignedMachine || emp?.machine || 'Production Floor',
    operatorName: input.operatorName || 'Floor Operator',
    notes: (input.notes || '').trim()
  });

  let createdPayId: string | null = null;
  let wageFlagMsg = '';

  const itemPieceRate = Number(item.pieceRate) || 0;

  if (emp) {
    const isPieceRate = emp.wageType === 'Piece-Rate';
    const isDailyWage = emp.wageType === 'Daily Wage';
    const calcQtyOrDays = isPieceRate ? qtyProduced : 1;
    const calcRate = isPieceRate
      ? (itemPieceRate > 0 ? itemPieceRate : Number(emp.defaultRate) || 0)
      : isDailyWage
        ? Number(emp.defaultRate) || 0
        : 0;
    const grossWages = isPieceRate ? Number((qtyProduced * calcRate).toFixed(2)) : calcRate;
    const payId = nextId('PAY', next.payrolls);
    createdPayId = payId;

    next.payrolls.unshift({
      id: payId,
      date: input.date,
      employeeId: emp.id,
      employeeName: emp.name,
      machine: item.assignedMachine || emp.machine || 'Production Floor',
      wageType: emp.wageType,
      sourceModule: 'Production',
      batchRef: batchId,
      itemCode: item.code,
      itemName: item.name,
      qtyOrDays: calcQtyOrDays,
      rate: calcRate,
      grossWages,
      advanceDeduction: 0,
      netPayable: grossWages,
      paymentStatus: 'Pending Approval',
      accountId: next.accounts[0]?.id || ''
    });

    wageFlagMsg = isPieceRate
      ? ` | Pending Wages notification (${payId}: ${fmtCurr(grossWages)}) sent to Payroll.`
      : ` | Operator wage review (${payId}) sent to Payroll.`;
  } else if (next.employees.length > 0 || itemPieceRate > 0) {
    const payId = nextId('PAY', next.payrolls);
    createdPayId = payId;
    const grossWages = itemPieceRate > 0 ? Number((qtyProduced * itemPieceRate).toFixed(2)) : 0;
    next.payrolls.unshift({
      id: payId,
      date: input.date,
      employeeId: '',
      employeeName: 'Unassigned / Floor Operator',
      machine: item.assignedMachine || 'Production Floor',
      wageType: itemPieceRate > 0 ? 'Piece-Rate' : 'Unassigned',
      sourceModule: 'Production',
      batchRef: batchId,
      itemCode: item.code,
      itemName: item.name,
      qtyOrDays: qtyProduced,
      rate: itemPieceRate,
      grossWages,
      advanceDeduction: 0,
      netPayable: grossWages,
      paymentStatus: 'Pending Approval',
      accountId: next.accounts[0]?.id || ''
    });
    wageFlagMsg = ` | Pending Wages referral (${payId}) sent to Payroll to assign operator & post.`;
  }

  return {
    ok: true,
    state: next,
    batchId,
    payId: createdPayId,
    wageFlagMsg,
    wastageKg: calcWastageKg,
    wastagePct: calcWastagePct,
    highWastage,
    deductedConsumablesSummary
  };
}

// ---------------------------------------------------------------------------
// 2. Sales & Returns + Dual-Scale Variance Gate
// ---------------------------------------------------------------------------
export interface PostSaleInput {
  date: string;
  entryType: 'Sale' | 'Return';
  saleMode: 'Job-Work Labor' | 'Own Material Sale';
  itemCode: string;
  customerName: string;
  qty: number;
  ourWeight: number;
  custWeight: number;
  rateBasis: string;
  rate: number;
  paymentMode: 'Credit (Customer Ledger)' | 'Cash';
  accountId?: string;
  notes?: string;
  isAssembly?: boolean;
  assemblyName?: string;
  assemblyComponents?: Array<{ itemCode: string; qty: number }>;
}

export function postSaleEntry(
  state: ERPState,
  input: PostSaleInput
): ActionResult<{
  saleId: string;
  auditId: string | null;
  invoiceAmount: number;
  varianceKg: number;
  variancePct: number;
  shortageWarning: string | null;
}> {
  if (!input.customerName) {
    return { ok: false, error: 'Please select a customer.' };
  }
  if (input.paymentMode === 'Cash' && !input.accountId) {
    return { ok: false, error: 'Please select a deposit account for Cash sales/returns.' };
  }

  const next = structuredClone(state);
  const saleId = nextId('SAL', next.sales);

  if (input.isAssembly) {
    const rawComps = Array.isArray(input.assemblyComponents) ? input.assemblyComponents : [];
    if (rawComps.length < 2) {
      return { ok: false, error: 'Assembly / Set dispatch requires at least 2 component items (e.g. BLDC Body + BLDC Plate).' };
    }
    const seenCodes = new Set<string>();
    const resolvedComps: Array<{
      comp: SaleAssemblyComponent;
      item: ItemMaster;
      targetOwn: OwnershipType;
      targetParty: string;
    }> = [];
    const shortageMessages: string[] = [];

    for (const rc of rawComps) {
      const compItem = state.items.find(i => i.code === rc.itemCode);
      if (!compItem) {
        return { ok: false, error: `Selected component item "${rc.itemCode}" not found.` };
      }
      if (seenCodes.has(compItem.code)) {
        return { ok: false, error: `Duplicate item "${compItem.name}" in assembly set. Combine quantities on one line.` };
      }
      seenCodes.add(compItem.code);
      const compQty = Number(rc.qty) || 0;
      if (compQty <= 0) {
        return { ok: false, error: `Quantity for "${compItem.name}" must be greater than zero.` };
      }
      const compOwn: OwnershipType =
        compItem.category === 'Trading Item'
          ? 'Own Material'
          : input.saleMode === 'Job-Work Labor'
            ? 'Party Material'
            : 'Own Material';
      const compParty = compOwn === 'Party Material' ? input.customerName : 'Internal';
      const pool = state.finishedGoods.find(
        f => f.itemCode === compItem.code && f.ownershipType === compOwn && f.partyName === compParty
      );
      const avail = pool ? pool.qty : 0;
      if (input.entryType === 'Sale' && avail < compQty) {
        shortageMessages.push(`${compItem.name} (Avail: ${fmtNum(avail)}, Need: ${fmtNum(compQty)})`);
      }
      const unitWt = Number(compItem.unitWeightKg) || 0;
      const compBookWt = Number((compQty * unitWt).toFixed(3));
      resolvedComps.push({
        comp: {
          itemCode: compItem.code,
          itemName: compItem.name,
          jobWorkId: input.saleMode === 'Job-Work Labor' ? compItem.jobWorkId || '' : '',
          qty: compQty,
          unitWeightKg: unitWt,
          bookWeightKg: compBookWt
        },
        item: compItem,
        targetOwn: compOwn,
        targetParty: compParty
      });
    }

    const shortageWarning =
      shortageMessages.length > 0
        ? `Insufficient stock for ${shortageMessages.join(', ')}. Proceeding may reflect negative stock.`
        : null;

    const bookWeightKg = Number(resolvedComps.reduce((s, r) => s + r.comp.bookWeightKg, 0).toFixed(3));
    const custWeight = Number(input.custWeight) || 0;
    const ourWeight = Number(input.ourWeight) || 0;
    const varianceKg = bookWeightKg > 0 ? custWeight - bookWeightKg : 0;
    const variancePct = bookWeightKg > 0 ? (varianceKg / bookWeightKg) * 100 : 0;
    const willTriggerAudit = bookWeightKg > 0 && (Math.abs(variancePct) > 0.5 || varianceKg < -1.5);
    const setQty = Number(input.qty) > 0 ? Number(input.qty) : resolvedComps[0].comp.qty;
    const invoiceAmount =
      input.rateBasis === 'Per KG' && (custWeight || bookWeightKg) > 0
        ? (custWeight || bookWeightKg) * (Number(input.rate) || 0)
        : setQty * (Number(input.rate) || 0);

    for (const rc of resolvedComps) {
      const fgIdx = next.finishedGoods.findIndex(
        f => f.itemCode === rc.item.code && f.ownershipType === rc.targetOwn && f.partyName === rc.targetParty
      );
      const delta = input.entryType === 'Return' ? rc.comp.qty : -rc.comp.qty;
      if (fgIdx >= 0) {
        next.finishedGoods[fgIdx].qty = Number((Number(next.finishedGoods[fgIdx].qty) + delta).toFixed(2));
      } else {
        next.finishedGoods.push({
          id: nextId('FG', next.finishedGoods),
          itemCode: rc.item.code,
          itemName: rc.item.name,
          ownershipType: rc.targetOwn,
          partyName: rc.targetParty,
          qty: delta,
          unitWeightKg: rc.item.unitWeightKg
        });
      }
    }

    const defaultAsmName = resolvedComps.map(r => r.comp.itemName).join(' + ');
    const assemblyLabel = (input.assemblyName || '').trim() || defaultAsmName;
    const overallOwnership: OwnershipType = input.saleMode === 'Job-Work Labor' ? 'Party Material' : 'Own Material';
    const auditId = willTriggerAudit ? nextId('AUD', next.audits) : null;

    const newSale: SaleRecord = {
      id: saleId,
      date: input.date,
      entryType: input.entryType,
      saleMode: input.saleMode,
      ownershipType: overallOwnership,
      customerName: input.customerName,
      itemCode: resolvedComps.map(r => r.comp.itemCode).join(' + '),
      jobWorkId:
        input.saleMode === 'Job-Work Labor'
          ? resolvedComps
              .map(r => r.comp.jobWorkId)
              .filter(Boolean)
              .join(' / ')
          : '',
      itemName: assemblyLabel,
      isAssembly: true,
      assemblyName: assemblyLabel,
      assemblyComponents: resolvedComps.map(r => r.comp),
      qty: setQty,
      unitWeightKg: setQty > 0 ? Number((bookWeightKg / setQty).toFixed(4)) : 0,
      bookWeightKg: Number(bookWeightKg.toFixed(2)),
      ourScaleWeightKg: ourWeight,
      customerScaleWeightKg: custWeight,
      varianceKg: Number(varianceKg.toFixed(2)),
      variancePct: Number(variancePct.toFixed(2)),
      auditStatus: willTriggerAudit ? 'Review in Audit' : 'OK',
      rateBasis: input.rateBasis,
      rate: Number(input.rate) || 0,
      totalAmount: Number(invoiceAmount.toFixed(2)),
      paymentMode: input.paymentMode,
      accountId: input.paymentMode === 'Cash' ? input.accountId || '' : '',
      notes: (input.notes || '').trim()
    };

    next.sales.unshift(newSale);

    if (auditId) {
      next.audits.unshift({
        id: auditId,
        date: input.date,
        sourceRef: saleId,
        partyName: input.customerName,
        itemName: assemblyLabel,
        isAssembly: true,
        assemblyComponents: resolvedComps.map(r => ({ ...r.comp, verifiedQty: r.comp.qty })),
        qtyDispatched: setQty,
        unitWeightKg: newSale.unitWeightKg,
        bookWeightKg: Number(bookWeightKg.toFixed(2)),
        customerScaleWeightKg: custWeight,
        varianceKg: Number(varianceKg.toFixed(2)),
        pieceCountVerified: 'Pending Check',
        reasonCode: varianceKg < 0 ? 'Short Weight / Suspected Variance' : 'Over Weight Variance',
        adjustmentTarget: 'Hold - Do Not Adjust',
        adjustmentQtyKg: 0,
        status: 'Open Investigation',
        reviewerNotes: `Auto-flagged Assembly Set ${saleId} (${resolvedComps.map(r => `${r.comp.qty} ${r.comp.itemName}`).join(' + ')}; Book ${fmtNum(bookWeightKg, 2)} kg vs Scale ${fmtNum(custWeight, 2)} kg).`
      });
    }

    return {
      ok: true,
      state: next,
      saleId,
      auditId,
      invoiceAmount: newSale.totalAmount,
      varianceKg: newSale.varianceKg,
      variancePct: newSale.variancePct,
      shortageWarning
    };
  }

  const selectedItem = state.items.find(i => i.code === input.itemCode);
  if (!selectedItem) {
    return { ok: false, error: 'Please configure at least one item before recording a sale.' };
  }
  const qty = Number(input.qty) || 0;
  if (qty <= 0) {
    return { ok: false, error: 'Quantity must be greater than zero.' };
  }

  const isTradingItem = selectedItem.category === 'Trading Item';
  const targetOwnership: OwnershipType = isTradingItem
    ? 'Own Material'
    : input.saleMode === 'Job-Work Labor'
      ? 'Party Material'
      : 'Own Material';
  const targetParty = targetOwnership === 'Party Material' ? input.customerName : 'Internal';
  const matchingFGPool = state.finishedGoods.find(
    f => f.itemCode === selectedItem.code && f.ownershipType === targetOwnership && f.partyName === targetParty
  );
  const availPcs = matchingFGPool ? matchingFGPool.qty : 0;
  const shortageWarning =
    input.entryType === 'Sale' && availPcs < qty
      ? `Insufficient Finished Goods / Trading pool (${fmtNum(availPcs)} ${selectedItem.unit || 'pcs'} available in ${targetOwnership} / ${targetParty}). Proceeding may reflect negative stock.`
      : null;

  const bookWeightKg = qty * (Number(selectedItem.unitWeightKg) || 0);
  const custWeight = isTradingItem && bookWeightKg <= 0 ? 0 : Number(input.custWeight) || 0;
  const ourWeight = isTradingItem && bookWeightKg <= 0 ? 0 : Number(input.ourWeight) || 0;
  const varianceKg = bookWeightKg > 0 ? custWeight - bookWeightKg : 0;
  const variancePct = bookWeightKg > 0 ? (varianceKg / bookWeightKg) * 100 : 0;
  const willTriggerAudit =
    !isTradingItem && bookWeightKg > 0 && (Math.abs(variancePct) > 0.5 || varianceKg < -1.5);
  const invoiceAmount =
    input.rateBasis === 'Per KG' && (custWeight || bookWeightKg) > 0
      ? (custWeight || bookWeightKg) * (Number(input.rate) || 0)
      : qty * (Number(input.rate) || 0);

  const auditId = willTriggerAudit ? nextId('AUD', next.audits) : null;

  const fgIdx = next.finishedGoods.findIndex(
    f => f.itemCode === selectedItem.code && f.ownershipType === targetOwnership && f.partyName === targetParty
  );
  const delta = input.entryType === 'Return' ? qty : -qty;
  if (fgIdx >= 0) {
    next.finishedGoods[fgIdx].qty = Number((Number(next.finishedGoods[fgIdx].qty) + delta).toFixed(2));
  } else {
    next.finishedGoods.push({
      id: nextId('FG', next.finishedGoods),
      itemCode: selectedItem.code,
      itemName: selectedItem.name,
      ownershipType: targetOwnership,
      partyName: targetParty,
      qty: delta,
      unitWeightKg: selectedItem.unitWeightKg
    });
  }

  const newSale: SaleRecord = {
    id: saleId,
    date: input.date,
    entryType: input.entryType,
    saleMode: input.saleMode,
    ownershipType: targetOwnership,
    customerName: input.customerName,
    itemCode: selectedItem.code,
    jobWorkId: input.saleMode === 'Job-Work Labor' ? selectedItem.jobWorkId || '' : '',
    itemName: selectedItem.name,
    qty,
    unitWeightKg: selectedItem.unitWeightKg,
    bookWeightKg: Number(bookWeightKg.toFixed(2)),
    ourScaleWeightKg: ourWeight,
    customerScaleWeightKg: custWeight,
    varianceKg: Number(varianceKg.toFixed(2)),
    variancePct: Number(variancePct.toFixed(2)),
    auditStatus: willTriggerAudit ? 'Review in Audit' : 'OK',
    rateBasis: input.rateBasis,
    rate: Number(input.rate) || 0,
    totalAmount: Number(invoiceAmount.toFixed(2)),
    paymentMode: input.paymentMode,
    accountId: input.paymentMode === 'Cash' ? input.accountId || '' : '',
    notes: (input.notes || '').trim()
  };

  next.sales.unshift(newSale);

  if (auditId) {
    next.audits.unshift({
      id: auditId,
      date: input.date,
      sourceRef: saleId,
      partyName: input.customerName,
      itemName: selectedItem.name,
      qtyDispatched: qty,
      unitWeightKg: selectedItem.unitWeightKg,
      bookWeightKg: Number(bookWeightKg.toFixed(2)),
      customerScaleWeightKg: custWeight,
      varianceKg: Number(varianceKg.toFixed(2)),
      pieceCountVerified: 'Pending Check',
      reasonCode: varianceKg < 0 ? 'Short Weight / Suspected Variance' : 'Over Weight Variance',
      adjustmentTarget: 'Hold - Do Not Adjust',
      adjustmentQtyKg: 0,
      status: 'Open Investigation',
      reviewerNotes: `Auto-flagged from ${saleId} (Book ${fmtNum(bookWeightKg, 1)} kg vs Customer Scale ${fmtNum(custWeight, 1)} kg).`
    });
  }

  return {
    ok: true,
    state: next,
    saleId,
    auditId,
    invoiceAmount: newSale.totalAmount,
    varianceKg: newSale.varianceKg,
    variancePct: newSale.variancePct,
    shortageWarning
  };
}

// ---------------------------------------------------------------------------
// 3. Dual-Scale Audit Resolution -> Raw Material Adjustment + Item Weight Flag
// ---------------------------------------------------------------------------
export interface ResolveAuditInput {
  auditId: string;
  decision: 'Approved' | 'Rejected';
  verifiedQty: number;
  componentVerifiedQtys?: Record<string, number>;
  reasonCode: string;
  adjustmentTarget: string;
  targetMaterialId?: string;
  targetItemCode?: string;
  varianceAllocations?: Array<{
    itemCode?: string;
    itemName?: string;
    materialId: string;
    adjustmentQtyKg: number;
  }>;
  reviewerNotes?: string;
}

export function resolveSaleAudit(
  state: ERPState,
  input: ResolveAuditInput
): ActionResult<{
  postingEffect: string;
  adjustmentQtyKg: number;
  weightFlagId: string | null;
}> {
  const existing = state.audits.find(x => x.id === input.auditId);
  if (!existing) {
    return { ok: false, error: `Audit case ${input.auditId} not found.` };
  }
  if (existing.status !== 'Open Investigation') {
    return { ok: false, error: 'This audit has already been posted and cannot be posted twice.' };
  }

  const next = structuredClone(state);
  const aud = next.audits.find(x => x.id === input.auditId)!;
  const sale = next.sales.find(s => s.id === aud.sourceRef);
  const isReturn = sale?.entryType === 'Return';
  const isAssemblyAudit = Boolean(aud.isAssembly && Array.isArray(aud.assemblyComponents) && aud.assemblyComponents.length > 0);

  let verifiedQty = Number(input.verifiedQty);
  let verifiedBookWeight = 0;

  if (isAssemblyAudit && aud.assemblyComponents) {
    for (const comp of aud.assemblyComponents) {
      const cq =
        input.componentVerifiedQtys && input.componentVerifiedQtys[comp.itemCode] !== undefined
          ? Number(input.componentVerifiedQtys[comp.itemCode])
          : Number(comp.qty);
      if (!Number.isInteger(cq) || cq < 0) {
        return { ok: false, error: `Enter a valid whole-number physical piece count for ${comp.itemName}.` };
      }
      comp.verifiedQty = cq;
      verifiedBookWeight += cq * Number(comp.unitWeightKg);
    }
    verifiedBookWeight = Number(verifiedBookWeight.toFixed(3));
    if (!Number.isFinite(verifiedQty) || verifiedQty < 0) {
      verifiedQty = aud.assemblyComponents[0]?.verifiedQty ?? Number(aud.qtyDispatched);
    }
    aud.pieceCountVerified = aud.assemblyComponents
      .map(c => `${c.itemName}: ${c.verifiedQty}/${c.qty} pcs`)
      .join(' · ');
  } else {
    if (!Number.isInteger(verifiedQty) || verifiedQty < 0) {
      return { ok: false, error: 'Enter a valid whole-number physical piece count.' };
    }
    verifiedBookWeight = Number((verifiedQty * Number(aud.unitWeightKg)).toFixed(3));
    aud.pieceCountVerified =
      verifiedQty === Number(aud.qtyDispatched)
        ? `Yes (${verifiedQty} pcs physically counted)`
        : `No - Actual ${verifiedQty} pcs; book dispatch ${aud.qtyDispatched} pcs`;
  }

  const verifiedWeightVariance = Number((Number(aud.customerScaleWeightKg) - verifiedBookWeight).toFixed(3));

  aud.verifiedQty = verifiedQty;
  aud.verifiedBookWeightKg = verifiedBookWeight;
  aud.verifiedWeightVarianceKg = verifiedWeightVariance;
  aud.reasonCode = input.reasonCode;
  aud.adjustmentTarget = input.adjustmentTarget;
  aud.reviewerNotes = (input.reviewerNotes || '').trim();

  let weightFlagId: string | null = null;

  const upsertWeightFlag = (
    targetItem: ItemMaster,
    compVerifiedQty: number,
    compImpliedScaleWt: number,
    compVarianceKg: number,
    compAdjKg: number,
    rmName: string
  ) => {
    if (compVerifiedQty <= 0 || compImpliedScaleWt <= 0) return;
    const suggestedWt = Number((compImpliedScaleWt / compVerifiedQty).toFixed(4));
    if (Math.abs(suggestedWt - Number(targetItem.unitWeightKg)) <= 0.0001) return;
    const existingFlags = Array.isArray(next.itemWeightFlags) ? next.itemWeightFlags : [];
    const flagId = nextId('WFLG', existingFlags);
    if (!weightFlagId) weightFlagId = flagId;
    next.itemWeightFlags = [
      {
        id: flagId,
        auditId: aud.id,
        sourceRef: aud.sourceRef,
        date: aud.date,
        itemCode: targetItem.code,
        itemName: targetItem.name,
        currentUnitWeightKg: Number(targetItem.unitWeightKg),
        suggestedUnitWeightKg: suggestedWt,
        verifiedQty: compVerifiedQty,
        customerScaleWeightKg: Number(compImpliedScaleWt.toFixed(3)),
        varianceKg: Number(compVarianceKg.toFixed(3)),
        adjustmentKg: Number(compAdjKg.toFixed(3)),
        rawMaterialName: rmName,
        status: 'Pending',
        resolvedAt: ''
      },
      ...existingFlags.map(f =>
        f.status === 'Pending' && f.itemCode === targetItem.code
          ? { ...f, status: 'Superseded' as const, resolvedAt: new Date().toISOString().slice(0, 16).replace('T', ' ') }
          : f
      )
    ];
  };

  if (input.decision === 'Approved') {
    const saleItem = !isAssemblyAudit
      ? next.items.find(i => i.code === sale?.itemCode) ||
        next.items.find(i => i.name.toLowerCase() === aud.itemName.toLowerCase())
      : undefined;

    const findMatchingKgPool = (ownType: OwnershipType, party: string, itemHint?: ItemMaster) => {
      if (itemHint) {
        const linked = next.rawMaterials.find(
          r =>
            r.unit === 'KG' &&
            r.ownershipType === ownType &&
            (ownType === 'Own Material' || r.partyName === party) &&
            ((itemHint.linkedRawMaterialId && r.id === itemHint.linkedRawMaterialId) ||
              r.name === itemHint.linkedRawMaterial)
        );
        if (linked) return linked;
      }
      return ownType === 'Own Material'
        ? next.rawMaterials.find(r => r.unit === 'KG' && r.ownershipType === 'Own Material')
        : next.rawMaterials.find(
            r => r.unit === 'KG' && r.ownershipType === 'Party Material' && r.partyName === party
          );
    };

    if (input.adjustmentTarget === 'Raw Material Inventory Adjustment') {
      if (verifiedWeightVariance === 0) {
        return {
          ok: false,
          error: 'Zero weight variance after piece-count check — no raw material inventory adjustment needed.'
        };
      }
      // Outward Sale: scale < book (variance < 0) means metal stayed inside factory (+RM); scale > book (-RM)
      // Inward Return: scale < book (variance < 0) means less metal actually returned than FG booked (-RM); scale > book (+RM)
      const rawAdjustmentKg = Number((isReturn ? verifiedWeightVariance : -verifiedWeightVariance).toFixed(3));
      const targetOwn: OwnershipType = sale ? sale.ownershipType : saleItem?.ownershipType || 'Party Material';

      const explicitAllocs = Array.isArray(input.varianceAllocations)
        ? input.varianceAllocations.filter(a => Math.abs(Number(a.adjustmentQtyKg) || 0) > 0.0001)
        : [];

      if (explicitAllocs.length > 0) {
        const allocSum = Number(explicitAllocs.reduce((s, a) => s + (Number(a.adjustmentQtyKg) || 0), 0).toFixed(3));
        if (Math.abs(allocSum - rawAdjustmentKg) > 0.015) {
          return {
            ok: false,
            error: `Variance split total (${fmtNum(allocSum, 3)} kg) must equal total raw material adjustment (${rawAdjustmentKg > 0 ? '+' : ''}${fmtNum(rawAdjustmentKg, 3)} kg).`
          };
        }

        const poolNetDelta = new Map<string, number>();
        for (const al of explicitAllocs) {
          const rmPool = next.rawMaterials.find(r => r.id === al.materialId);
          if (!rmPool) {
            return { ok: false, error: `Selected raw material pool "${al.materialId}" not found.` };
          }
          poolNetDelta.set(rmPool.id, Number(((poolNetDelta.get(rmPool.id) || 0) + Number(al.adjustmentQtyKg)).toFixed(3)));
        }

        for (const [poolId, delta] of poolNetDelta.entries()) {
          const rmPool = next.rawMaterials.find(r => r.id === poolId)!;
          if (delta < 0 && Number(rmPool.qty) < Math.abs(delta)) {
            return {
              ok: false,
              error: `Insufficient raw-material balance in ${rmPool.name}. Available ${fmtNum(rmPool.qty, 3)} kg; required ${fmtNum(Math.abs(delta), 3)} kg.`
            };
          }
        }

        const recordedAllocs: AuditVarianceAllocation[] = [];
        const effectParts: string[] = [];
        for (const al of explicitAllocs) {
          const rmPool = next.rawMaterials.find(r => r.id === al.materialId)!;
          const adjKg = Number(Number(al.adjustmentQtyKg).toFixed(3));
          rmPool.qty = Number((Number(rmPool.qty) + adjKg).toFixed(3));
          recordedAllocs.push({
            itemCode: al.itemCode,
            itemName: al.itemName,
            materialId: rmPool.id,
            materialName: rmPool.name,
            adjustmentQtyKg: adjKg
          });
          effectParts.push(
            `${adjKg > 0 ? '+' : ''}${fmtNum(adjKg, 3)} kg ${al.itemName ? `(${al.itemName}) ` : ''}→ ${rmPool.name}`
          );

          if (al.itemCode) {
            const compMeta = aud.assemblyComponents?.find(c => c.itemCode === al.itemCode);
            const targetItem = next.items.find(i => i.code === al.itemCode);
            const compVerQty = Number(compMeta?.verifiedQty ?? compMeta?.qty ?? 0);
            if (targetItem && compVerQty > 0) {
              const compScaleDelta = isReturn ? adjKg : -adjKg;
              const compImpliedWt = compVerQty * Number(targetItem.unitWeightKg) + compScaleDelta;
              upsertWeightFlag(targetItem, compVerQty, compImpliedWt, compScaleDelta, adjKg, rmPool.name);
            }
          }
        }

        aud.adjustmentQtyKg = rawAdjustmentKg;
        aud.adjustmentMaterialId = recordedAllocs[0].materialId;
        aud.adjustmentAllocations = recordedAllocs;
        aud.postingEffect = effectParts.join(' · ');
        if (weightFlagId) {
          aud.postingEffect += ` · Item weight notification (${weightFlagId}) sent to Item Properties`;
        }
      } else {
        const targetComp =
          isAssemblyAudit && aud.assemblyComponents
            ? aud.assemblyComponents.find(c => c.itemCode === input.targetItemCode) || aud.assemblyComponents[0]
            : undefined;
        const itemHint = targetComp ? next.items.find(i => i.code === targetComp.itemCode) : saleItem;

        const rm = input.targetMaterialId
          ? next.rawMaterials.find(r => r.id === input.targetMaterialId)
          : findMatchingKgPool(targetOwn, aud.partyName, itemHint);
        if (!rm) {
          return {
            ok: false,
            error: `No KG ${targetOwn === 'Own Material' ? 'own-material' : 'party-material'} pool found for ${aud.partyName}.`
          };
        }
        if (rawAdjustmentKg < 0 && Number(rm.qty) < Math.abs(rawAdjustmentKg)) {
          return {
            ok: false,
            error: `Insufficient raw-material balance in ${rm.name}. Available ${fmtNum(rm.qty, 3)} kg; required ${fmtNum(Math.abs(rawAdjustmentKg), 3)} kg.`
          };
        }

        rm.qty = Number((Number(rm.qty) + rawAdjustmentKg).toFixed(3));
        aud.adjustmentQtyKg = rawAdjustmentKg;
        aud.adjustmentMaterialId = rm.id;
        aud.adjustmentAllocations = [
          {
            itemCode: itemHint?.code,
            itemName: itemHint?.name,
            materialId: rm.id,
            materialName: rm.name,
            adjustmentQtyKg: rawAdjustmentKg
          }
        ];
        aud.postingEffect =
          rawAdjustmentKg > 0
            ? `+${fmtNum(rawAdjustmentKg, 3)} kg positive raw material adjustment added to ${rm.name}${targetComp ? ` (${targetComp.itemName})` : ''}`
            : `${fmtNum(rawAdjustmentKg, 3)} kg negative raw material adjustment deducted from ${rm.name}${targetComp ? ` (${targetComp.itemName})` : ''}`;

        if (isAssemblyAudit && targetComp && itemHint) {
          const compVerQty = Number(targetComp.verifiedQty ?? targetComp.qty);
          const compImpliedWt = compVerQty * Number(itemHint.unitWeightKg) + verifiedWeightVariance;
          upsertWeightFlag(itemHint, compVerQty, compImpliedWt, verifiedWeightVariance, rawAdjustmentKg, rm.name);
        } else if (saleItem && verifiedQty > 0 && Number(aud.customerScaleWeightKg) > 0) {
          upsertWeightFlag(
            saleItem,
            verifiedQty,
            Number(aud.customerScaleWeightKg),
            verifiedWeightVariance,
            rawAdjustmentKg,
            rm.name
          );
        }
        if (weightFlagId) {
          aud.postingEffect += ` · Item weight notification (${weightFlagId}) sent to Item Properties`;
        }
      }
    } else {
      aud.adjustmentQtyKg = 0;
      aud.postingEffect = 'No inventory adjustment posted; held for investigation';
    }
    aud.status = 'Approved';
  } else {
    aud.adjustmentQtyKg = 0;
    aud.status = 'Rejected';
    aud.postingEffect = 'Audit rejected; no inventory adjustment posted';
  }

  aud.adjustmentPostedAt = new Date().toISOString();
  if (sale) {
    sale.auditStatus = input.decision === 'Approved' ? 'Audit Cleared' : 'Audit Rejected';
    sale.verifiedQty = verifiedQty;
    sale.verifiedWeightVarianceKg = verifiedWeightVariance;
  }

  return {
    ok: true,
    state: next,
    postingEffect: aud.postingEffect || aud.status,
    adjustmentQtyKg: aud.adjustmentQtyKg || 0,
    weightFlagId
  };
}

// ---------------------------------------------------------------------------
// 4. Physical Stock & Dip-Stick Reconciliation + Consumption Flags
// ---------------------------------------------------------------------------
export interface PostReconciliationInput {
  date: string;
  materialId: string;
  physicalQty: number;
  reason: string;
  postedBy?: string;
}

export function postPhysicalReconciliation(
  state: ERPState,
  input: PostReconciliationInput
): ActionResult<{
  recId: string;
  varianceQty: number;
  varianceValue: number;
  flagId: string | null;
}> {
  const rmOrig = state.rawMaterials.find(r => r.id === input.materialId);
  if (!rmOrig) {
    return { ok: false, error: 'Selected raw material or consumable pool not found.' };
  }
  const physQty = Number(input.physicalQty);
  if (!Number.isFinite(physQty) || physQty < 0) {
    return { ok: false, error: 'Physical stock count cannot be negative.' };
  }
  const varianceCheck = Number((physQty - Number(rmOrig.qty)).toFixed(3));
  if (varianceCheck === 0) {
    return { ok: false, error: 'No variance between physical count and system book stock.' };
  }
  const reason = (input.reason || '').trim();
  if (!reason) {
    return { ok: false, error: 'Please enter a root cause / reason for variance.' };
  }

  const next = structuredClone(state);
  const rm = next.rawMaterials.find(r => r.id === input.materialId)!;
  const bookStock = Number(rm.qty);
  const varianceQty = Number((physQty - bookStock).toFixed(3));
  const varianceValue = Number((Math.abs(varianceQty) * (Number(rm.avgRate) || 0)).toFixed(2));
  const recStd = rm.standardId ? getStandardById(next, rm.standardId) : null;
  const recId = nextId('REC', next.reconciliations);

  rm.qty = physQty;
  next.reconciliations.unshift({
    id: recId,
    date: input.date,
    standardId: rm.standardId || '',
    standardMaterial: recStd?.material || '',
    materialId: rm.id,
    materialName: rm.name,
    unit: rm.unit,
    bookStock,
    physicalStock: physQty,
    varianceQty,
    rate: rm.avgRate || 0,
    varianceValue,
    reason,
    postedBy: input.postedBy || 'Audit Reviewer'
  });

  let createdFlagId: string | null = null;
  if (isConsumableMaterial(rm)) {
    const updatedMetric = getConsumableMetricForMaterial(next, rm);
    if (updatedMetric) {
      next.consumptionFlags.forEach(f => {
        if (f.materialId === rm.id && f.status === 'Pending') {
          f.status = 'Superseded';
        }
      });
      const flagId = nextId('CFLG', next.consumptionFlags);
      createdFlagId = flagId;
      next.consumptionFlags.unshift({
        id: flagId,
        recId,
        date: input.date,
        standardId: updatedMetric.standardId || rm.standardId || getDefaultStandard(next).id,
        materialId: rm.id,
        materialName: rm.name,
        unit: rm.unit,
        varianceQty,
        currentDefaultRate: updatedMetric.defaultRate,
        suggestedLiveRate: updatedMetric.liveRate,
        rateLabel: updatedMetric.rateUnitLabel,
        reason,
        status: 'Pending',
        resolvedAt: ''
      });
    }
  }

  return {
    ok: true,
    state: next,
    recId,
    varianceQty,
    varianceValue,
    flagId: createdFlagId
  };
}

export function resolveConsumptionFlag(
  state: ERPState,
  flagId: string,
  decision: 'update' | 'skip',
  nowDate = new Date().toISOString().slice(0, 10),
  nowTs = new Date().toISOString().slice(0, 16).replace('T', ' ')
): ActionResult<{ targetStdId: string; flag: ConsumptionFlag }> {
  const flag = (state.consumptionFlags || []).find(f => f.id === flagId);
  if (!flag) {
    return { ok: false, error: `Consumption flag ${flagId} not found.` };
  }
  const targetStd = getStandardById(state, flag.standardId);
  const n = flag.materialName.toLowerCase();

  const nextStds = state.standards.map(s => {
    if (decision !== 'update' || s.id !== targetStd.id) return s;
    if (flag.materialId === 'RM-006' || n.includes('furnace oil')) {
      return { ...s, furnaceOilLtr: flag.suggestedLiveRate };
    }
    if (flag.materialId === 'RM-007' || n.includes('lube') || n.includes('lubrication') || n.includes('drawing')) {
      return { ...s, lubeOilLtr: flag.suggestedLiveRate };
    }
    if (flag.materialId === 'RM-008' || n.includes('crucible')) {
      return { ...s, crucibleLifeKg: flag.suggestedLiveRate };
    }
    return s;
  });

  const nextFlags = state.consumptionFlags.map(f => {
    if (f.id === flag.id) {
      return {
        ...f,
        status: (decision === 'update' ? 'Updated' : 'Skipped') as ConsumptionFlag['status'],
        resolvedAt: nowTs
      };
    }
    if (decision === 'update' && f.status === 'Pending' && f.materialId === flag.materialId && f.standardId === flag.standardId) {
      return { ...f, status: 'Superseded' as ConsumptionFlag['status'], resolvedAt: nowTs };
    }
    return f;
  });

  const nextLogs = [...state.standardLogs];
  const nextMh = [...state.materialHistory];
  if (decision === 'update') {
    const msg = `Audit Flag ${flag.id}: updated ${flag.materialName} norm from ${flag.currentDefaultRate} to ${flag.suggestedLiveRate} ${flag.rateLabel}`;
    nextLogs.unshift({
      id: nextId('SLOG', nextLogs),
      date: nowDate,
      timestamp: nowTs,
      action: 'Changed (Live Audit Flag)',
      standardId: targetStd.id,
      materialId: targetStd.materialId || '',
      material: targetStd.material,
      processType: targetStd.processType,
      changeSummary: msg
    });
    nextMh.unshift({
      id: nextId('MH', nextMh),
      date: nowDate,
      timestamp: nowTs,
      materialId: targetStd.materialId || '',
      materialName: targetStd.material,
      eventType: 'Standard Updated (Audit Flag)',
      standardId: targetStd.id,
      details: msg
    });
  }

  return {
    ok: true,
    state: {
      ...state,
      standards: nextStds,
      consumptionFlags: nextFlags,
      standardLogs: nextLogs,
      materialHistory: nextMh
    },
    targetStdId: targetStd.id,
    flag
  };
}

export function resolveItemWeightFlag(
  state: ERPState,
  flagId: string,
  decision: 'update' | 'dismiss',
  nowTs = new Date().toISOString().slice(0, 16).replace('T', ' ')
): ActionResult<{ flag: ItemWeightFlag }> {
  const flag = (state.itemWeightFlags || []).find(f => f.id === flagId);
  if (!flag) {
    return { ok: false, error: `Item weight flag ${flagId} not found.` };
  }

  return {
    ok: true,
    state: {
      ...state,
      items:
        decision === 'update'
          ? state.items.map(it => (it.code === flag.itemCode ? { ...it, unitWeightKg: flag.suggestedUnitWeightKg } : it))
          : state.items,
      finishedGoods:
        decision === 'update'
          ? state.finishedGoods.map(fg =>
              fg.itemCode === flag.itemCode ? { ...fg, unitWeightKg: flag.suggestedUnitWeightKg } : fg
            )
          : state.finishedGoods,
      unitCosts:
        decision === 'update'
          ? state.unitCosts.map(c =>
              c.itemCode === flag.itemCode || c.itemCode === `${flag.itemCode}-OWN`
                ? { ...c, unitWeightKg: flag.suggestedUnitWeightKg }
                : c
            )
          : state.unitCosts,
      itemWeightFlags: (state.itemWeightFlags || []).map(f => {
        if (f.id === flag.id) {
          return {
            ...f,
            status: (decision === 'update' ? 'Updated' : 'Dismissed') as ItemWeightFlag['status'],
            resolvedAt: nowTs
          };
        }
        if (decision === 'update' && f.status === 'Pending' && f.itemCode === flag.itemCode) {
          return { ...f, status: 'Superseded' as ItemWeightFlag['status'], resolvedAt: nowTs };
        }
        return f;
      })
    },
    flag
  };
}

// ---------------------------------------------------------------------------
// 5. Purchases & Party Metal Inward (Strict Pool & Party Isolation)
// ---------------------------------------------------------------------------
export interface PostPurchaseInput {
  date: string;
  ownershipType: OwnershipType;
  category: 'Raw Material' | 'Consumables' | 'Trading Item';
  vendorOrParty: string;
  materialSelection: string; // existing RM id, Trading Item code, or '__NEW__'
  customMaterialName?: string;
  unit: string;
  standardId?: string;
  qty: number;
  rate: number;
  paymentStatus: string;
  accountId?: string;
  notes?: string;
}

export function postPurchaseEntry(
  state: ERPState,
  input: PostPurchaseInput
): ActionResult<{
  purId: string;
  rawMaterialId: string;
  totalAmount: number;
  materialName: string;
}> {
  const isTradingPurchase = input.ownershipType === 'Own Material' && input.category === 'Trading Item';
  const tradingItem = isTradingPurchase
    ? state.items.find(i => i.code === input.materialSelection && i.category === 'Trading Item')
    : undefined;
  const isNewPool = !isTradingPurchase && input.materialSelection === '__NEW__';
  const requestedPool =
    !isTradingPurchase && !isNewPool ? state.rawMaterials.find(r => r.id === input.materialSelection) : undefined;
  const matName = isTradingPurchase
    ? tradingItem?.name || ''
    : isNewPool
      ? (input.customMaterialName || '').trim()
      : requestedPool?.name || '';

  if (isTradingPurchase && !tradingItem) {
    return { ok: false, error: 'Please select a Trading Item to purchase.' };
  }
  if (!matName) {
    return { ok: false, error: 'Please select or enter a material name.' };
  }
  if (!input.vendorOrParty) {
    return {
      ok: false,
      error: `Please select a ${input.ownershipType === 'Party Material' ? 'customer party' : 'vendor'}.`
    };
  }
  const qty = Number(input.qty) || 0;
  if (qty <= 0) {
    return { ok: false, error: 'Quantity must be greater than zero.' };
  }
  if (input.ownershipType === 'Own Material' && input.paymentStatus === 'Paid Cash/Bank' && !input.accountId) {
    return { ok: false, error: 'Please select a Cash/Bank account for paid purchases.' };
  }

  const next = structuredClone(state);
  const purId = nextId('PUR', next.purchases);
  const matchedStd = next.standards.find(s => s.id === input.standardId) || getDefaultStandard(next);
  const effRate = input.ownershipType === 'Party Material' ? 0 : Number(input.rate) || 0;
  const targetParty = input.ownershipType === 'Party Material' ? input.vendorOrParty : 'Internal';

  let targetRmId = '';

  if (isTradingPurchase && tradingItem) {
    const fgIdx = next.finishedGoods.findIndex(
      f => f.itemCode === tradingItem.code && f.ownershipType === 'Own Material' && f.partyName === 'Internal'
    );
    if (fgIdx >= 0) {
      next.finishedGoods[fgIdx].qty = Number((Number(next.finishedGoods[fgIdx].qty) + qty).toFixed(2));
    } else {
      next.finishedGoods.unshift({
        id: nextId('FG', next.finishedGoods),
        itemCode: tradingItem.code,
        itemName: tradingItem.name,
        ownershipType: 'Own Material',
        partyName: 'Internal',
        qty,
        unitWeightKg: Number(tradingItem.unitWeightKg) || 0,
        openingDate: input.date
      });
    }
    const itemInNext = next.items.find(i => i.code === tradingItem.code);
    if (itemInNext && effRate > 0) {
      itemInNext.purchaseRate = effRate;
    }
    targetRmId = tradingItem.code;
  } else {
    // Ensure ownershipType & customer custody pool never cross-contaminate
    let idx = -1;
    if (requestedPool && requestedPool.ownershipType === input.ownershipType) {
      if (input.ownershipType === 'Own Material' || requestedPool.partyName === targetParty) {
        idx = next.rawMaterials.findIndex(r => r.id === requestedPool.id);
      }
    }
    if (idx < 0) {
      idx = next.rawMaterials.findIndex(
        r =>
          r.name.toLowerCase() === matName.toLowerCase() &&
          r.ownershipType === input.ownershipType &&
          r.partyName === targetParty
      );
    }

    if (idx >= 0) {
      const cur = next.rawMaterials[idx];
      const prevQty = Math.max(0, Number(cur.qty) || 0);
      const newQty = Number((cur.qty + qty).toFixed(2));
      let newAvg = cur.avgRate;
      if (input.ownershipType === 'Own Material' && effRate > 0) {
        const totalVal = prevQty * (Number(cur.avgRate) || 0) + qty * effRate;
        newAvg = prevQty + qty > 0 ? Number((totalVal / (prevQty + qty)).toFixed(2)) : effRate;
      }
      cur.qty = newQty;
      cur.avgRate = newAvg;
      targetRmId = cur.id;
    } else {
      targetRmId = nextId('RM', next.rawMaterials);
      next.rawMaterials.push({
        id: targetRmId,
        name: matName,
        category: input.ownershipType === 'Party Material' ? 'Raw Material' : input.category,
        standardId: matchedStd.id,
        materialId: matchedStd.materialId || '',
        ownershipType: input.ownershipType,
        partyName: targetParty,
        qty,
        unit: input.unit || 'KG',
        avgRate: effRate,
        openingDate: input.date
      });
    }
  }

  const totalAmount = Number((qty * effRate).toFixed(2));
  const resolvedUnit = isTradingPurchase ? (tradingItem?.unit || input.unit || 'Pcs') : (input.unit || 'KG');
  next.purchases.unshift({
    id: purId,
    date: input.date,
    ownershipType: input.ownershipType,
    category: input.ownershipType === 'Party Material' ? 'Raw Material' : input.category,
    vendorOrParty: input.vendorOrParty,
    rawMaterialId: isTradingPurchase ? '' : targetRmId,
    standardId: isTradingPurchase ? '' : matchedStd.id,
    materialId: isTradingPurchase ? tradingItem?.code || '' : matchedStd.materialId || '',
    materialName: matName,
    qty,
    unit: resolvedUnit,
    rate: effRate,
    totalAmount,
    paymentStatus: input.ownershipType === 'Party Material' ? 'Party Inward (Zero Payable)' : input.paymentStatus,
    accountId: input.ownershipType === 'Own Material' && input.paymentStatus === 'Paid Cash/Bank' ? input.accountId || '' : '',
    notes: (input.notes || '').trim()
  });

  return {
    ok: true,
    state: next,
    purId,
    rawMaterialId: targetRmId,
    totalAmount,
    materialName: matName
  };
}

// ---------------------------------------------------------------------------
// 6. Expenses, Payroll, Receipts, Payments
// ---------------------------------------------------------------------------
export interface PostExpenseInput {
  date: string;
  periodFrom?: string;
  periodTo?: string;
  category: string;
  description?: string;
  allocationType: string;
  allocationBasis?: string;
  machineSection?: string;
  amount: number;
  accountId: string;
}

export function postExpenseEntry(state: ERPState, input: PostExpenseInput): ActionResult<{ expId: string }> {
  if (!input.accountId) {
    return { ok: false, error: 'Please select a payment account.' };
  }
  const amt = Number(input.amount) || 0;
  if (amt <= 0) {
    return { ok: false, error: 'Expense amount must be greater than zero.' };
  }
  if (
    input.allocationType === 'Factory Overhead (Allocatable)' &&
    input.periodFrom &&
    input.periodTo &&
    input.periodFrom > input.periodTo
  ) {
    return { ok: false, error: 'Billing Start Date cannot be later than Billing End Date.' };
  }

  const expId = nextId('EXP', state.expenses);
  return {
    ok: true,
    state: {
      ...state,
      expenses: [
        {
          id: expId,
          date: input.date,
          periodFrom: input.allocationType === 'Factory Overhead (Allocatable)' ? input.periodFrom || input.date : '',
          periodTo: input.allocationType === 'Factory Overhead (Allocatable)' ? input.periodTo || input.date : '',
          category: input.category,
          description: (input.description || '').trim() || input.category,
          allocationType: input.allocationType,
          allocationBasis:
            input.allocationType === 'Factory Overhead (Allocatable)'
              ? input.allocationBasis || 'By Finished Weight (kg)'
              : 'Direct P&L Charge',
          machineSection: (input.machineSection || '').trim() || 'Factory Floor',
          amount: amt,
          accountId: input.accountId
        },
        ...state.expenses
      ]
    },
    expId
  };
}

export interface PostManualPayrollInput {
  date: string;
  employeeId: string;
  batchRef?: string;
  qtyOrDays: number;
  rate: number;
  advanceDeduction?: number;
  accountId: string;
}

export function postManualPayroll(
  state: ERPState,
  input: PostManualPayrollInput
): ActionResult<{ payId: string; netPayable: number; advanceDeduction: number }> {
  const emp = state.employees.find(e => e.id === input.employeeId);
  if (!emp) {
    return { ok: false, error: 'Please select an employee / operator.' };
  }
  const qtyOrDays = Number(input.qtyOrDays) || 0;
  if (qtyOrDays <= 0) {
    return { ok: false, error: 'Please enter a valid positive quantity or days worked.' };
  }
  const rate = Number(input.rate);
  if (!Number.isFinite(rate) || rate < 0) {
    return { ok: false, error: 'Please enter a valid wage rate.' };
  }
  if (!input.accountId) {
    return { ok: false, error: 'Please select a payment account.' };
  }

  const grossWages = Number((qtyOrDays * rate).toFixed(2));
  const advInput = Math.max(0, Number(input.advanceDeduction) || 0);
  const advDed = Number(Math.min(advInput, Number(emp.loanBalance) || 0, grossWages).toFixed(2));
  const net = Number(Math.max(0, grossWages - advDed).toFixed(2));
  const payId = nextId('PAY', state.payrolls);

  return {
    ok: true,
    state: {
      ...state,
      employees: state.employees.map(e =>
        e.id === emp.id ? { ...e, loanBalance: Number(Math.max(0, e.loanBalance - advDed).toFixed(2)) } : e
      ),
      payrolls: [
        {
          id: payId,
          date: input.date,
          employeeId: emp.id,
          employeeName: emp.name,
          machine: emp.machine,
          wageType: emp.wageType,
          batchRef: (input.batchRef || '').trim(),
          qtyOrDays,
          rate,
          grossWages,
          advanceDeduction: advDed,
          netPayable: net,
          paymentStatus: 'Paid',
          accountId: input.accountId
        },
        ...state.payrolls
      ]
    },
    payId,
    netPayable: net,
    advanceDeduction: advDed
  };
}

export interface ApprovePendingPayrollInput {
  payId: string;
  employeeId: string;
  rate: number;
  advanceDeduction?: number;
  accountId: string;
}

export function approvePendingPayroll(
  state: ERPState,
  input: ApprovePendingPayrollInput
): ActionResult<{ payId: string; employeeName: string; netPayable: number; advanceDeduction: number }> {
  const row = state.payrolls.find(p => p.id === input.payId);
  if (!row) {
    return { ok: false, error: `Payroll entry ${input.payId} not found.` };
  }
  if (row.paymentStatus !== 'Pending Approval') {
    return { ok: false, error: `Payroll ${input.payId} has already been approved.` };
  }
  const emp = state.employees.find(e => e.id === input.employeeId);
  if (!emp) {
    return { ok: false, error: 'Please assign a valid operator/employee before posting.' };
  }
  if (!input.accountId) {
    return { ok: false, error: 'Please select a payment account.' };
  }

  const rate = Number(input.rate) || 0;
  const gross = Number((Number(row.qtyOrDays) * rate).toFixed(2));
  const advInput = Math.max(0, Number(input.advanceDeduction) || 0);
  const advDed = Number(Math.min(advInput, Number(emp.loanBalance) || 0, gross).toFixed(2));
  const net = Number(Math.max(0, gross - advDed).toFixed(2));

  return {
    ok: true,
    state: {
      ...state,
      employees: state.employees.map(e =>
        e.id === emp.id ? { ...e, loanBalance: Number(Math.max(0, e.loanBalance - advDed).toFixed(2)) } : e
      ),
      payrolls: state.payrolls.map(r =>
        r.id === row.id
          ? ({
              ...r,
              employeeId: emp.id,
              employeeName: emp.name,
              machine: emp.machine || r.machine,
              wageType: emp.wageType,
              rate,
              grossWages: gross,
              advanceDeduction: advDed,
              netPayable: net,
              paymentStatus: 'Paid',
              accountId: input.accountId
            } satisfies PayrollRecord)
          : r
      )
    },
    payId: row.id,
    employeeName: emp.name,
    netPayable: net,
    advanceDeduction: advDed
  };
}

export function dismissPendingPayroll(state: ERPState, payId: string): ERPState {
  return {
    ...state,
    payrolls: state.payrolls.filter(p => p.id !== payId)
  };
}

export interface PostReceiptInput {
  date: string;
  customerName: string;
  amount: number;
  accountId: string;
  mode: string;
  reference?: string;
  notes?: string;
}

export function postReceiptEntry(state: ERPState, input: PostReceiptInput): ActionResult<{ rctId: string }> {
  const amt = Number(input.amount) || 0;
  if (!input.customerName || !input.accountId || amt <= 0) {
    return { ok: false, error: 'Please select customer, account, and positive amount.' };
  }
  const rctId = nextId('RCT', state.receipts);
  return {
    ok: true,
    state: {
      ...state,
      receipts: [
        {
          id: rctId,
          date: input.date,
          customerName: input.customerName,
          amount: amt,
          accountId: input.accountId,
          mode: input.mode,
          reference: (input.reference || '').trim(),
          notes: (input.notes || '').trim()
        },
        ...state.receipts
      ]
    },
    rctId
  };
}

export interface PostPaymentInput {
  date: string;
  vendorName: string;
  amount: number;
  accountId: string;
  mode: string;
  reference?: string;
  notes?: string;
}

export function postPaymentEntry(state: ERPState, input: PostPaymentInput): ActionResult<{ pmtId: string }> {
  const amt = Number(input.amount) || 0;
  if (!input.vendorName || !input.accountId || amt <= 0) {
    return { ok: false, error: 'Please select vendor, account, and positive amount.' };
  }
  const pmtId = nextId('PMT', state.payments);
  return {
    ok: true,
    state: {
      ...state,
      payments: [
        {
          id: pmtId,
          date: input.date,
          vendorName: input.vendorName,
          amount: amt,
          accountId: input.accountId,
          mode: input.mode,
          reference: (input.reference || '').trim(),
          notes: (input.notes || '').trim()
        },
        ...state.payments
      ]
    },
    pmtId
  };
}

// ---------------------------------------------------------------------------
// 6B. Edit / Update Saved Transaction Entries (Date, Qty, Amount & Stock Sync)
// ---------------------------------------------------------------------------
export interface UpdateProductionInput extends PostProductionInput {
  id: string;
}

export function updateProductionEntry(
  state: ERPState,
  input: UpdateProductionInput
): ActionResult<{
  batchId: string;
  wastageKg: number;
  wastagePct: number;
  highWastage: boolean;
}> {
  const oldProd = state.productions.find(p => p.id === input.id);
  if (!oldProd) {
    return { ok: false, error: `Production batch ${input.id} not found.` };
  }
  if (!input.date) {
    return { ok: false, error: 'Please enter a valid production date.' };
  }

  const next = structuredClone(state);
  const oldStd = getStandardById(next, oldProd.standardId);

  // 1. Reverse old raw material deduction
  const oldRm =
    next.rawMaterials.find(r => r.id === oldProd.rawMaterialId) ||
    next.rawMaterials.find(r => r.name === oldProd.rawMaterialName && r.ownershipType === oldProd.ownershipType);
  if (oldRm) {
    oldRm.qty = Number((Number(oldRm.qty) + (Number(oldProd.rawUsedKg) || 0)).toFixed(3));
  }

  // 2. Reverse old consumable deductions
  if (Array.isArray(oldProd.linkedConsumablesUsed) && oldProd.linkedConsumablesUsed.length > 0) {
    for (const row of oldProd.linkedConsumablesUsed) {
      if (!row.poolId || !row.usedQty) continue;
      const pool = next.rawMaterials.find(r => r.id === row.poolId);
      if (pool && pool.id !== oldRm?.id) {
        pool.qty = Number((Number(pool.qty) + (Number(row.usedQty) || 0)).toFixed(3));
      }
    }
  } else {
    const findConsumablePool = (list: RawMaterialPool[], predicate: (r: RawMaterialPool) => boolean) =>
      list.find(r => r.standardId === oldStd.id && predicate(r)) || list.find(r => predicate(r));
    const furnacePool = findConsumablePool(next.rawMaterials, r => r.name.toLowerCase().includes('furnace oil'));
    const lubePool = findConsumablePool(next.rawMaterials, r => {
      const n = r.name.toLowerCase();
      return n.includes('lubrication oil') || n.includes('lube oil') || n.includes('drawing oil');
    });
    const cruciblePool = findConsumablePool(next.rawMaterials, r => r.name.toLowerCase().includes('crucible'));
    if (furnacePool && Number(oldProd.furnaceOilUsed) > 0) {
      furnacePool.qty = Number((Number(furnacePool.qty) + Number(oldProd.furnaceOilUsed)).toFixed(3));
    }
    if (lubePool && Number(oldProd.lubeOilUsed) > 0) {
      lubePool.qty = Number((Number(lubePool.qty) + Number(oldProd.lubeOilUsed)).toFixed(3));
    }
    if (cruciblePool && Number(oldProd.crucibleUsedPcs) > 0) {
      cruciblePool.qty = Number((Number(cruciblePool.qty) + Number(oldProd.crucibleUsedPcs)).toFixed(3));
    }
  }

  // 3. Reverse old finished goods credit
  const oldFg = next.finishedGoods.find(
    f => f.itemCode === oldProd.itemCode && f.ownershipType === oldProd.ownershipType && f.partyName === oldProd.partyName
  );
  if (oldFg) {
    oldFg.qty = Number((Number(oldFg.qty) - (Number(oldProd.qtyProduced) || 0)).toFixed(2));
  }

  // 4. Validate and apply updated batch values
  const rawMat = next.rawMaterials.find(r => r.id === input.rawId);
  const item = next.items.find(i => i.code === input.itemCode);
  const std = getStandardById(next, input.stdId);
  const procLabels = getStandardProcessLabels(std);

  if (!rawMat || !item) {
    return { ok: false, error: 'Please select a valid Raw Material Pool and Finished Item.' };
  }
  const qtyProduced = Number(input.qtyProduced);
  const rawUsedKg = Number(input.rawUsedKg);
  const furnaceOilUsedInput = Number(input.furnaceOilUsed) || 0;
  const lubeOilUsedInput = Number(input.lubeOilUsed) || 0;
  const crucibleUsedPcsInput = Number(input.crucibleUsedPcs) || 0;

  if (!Number.isFinite(qtyProduced) || qtyProduced <= 0 || !Number.isFinite(rawUsedKg) || rawUsedKg <= 0) {
    return { ok: false, error: 'Produced Qty and Raw Material Used must be greater than 0.' };
  }
  if (furnaceOilUsedInput < 0 || lubeOilUsedInput < 0 || crucibleUsedPcsInput < 0) {
    return { ok: false, error: 'Consumable usage values cannot be negative.' };
  }

  const finishedWeightKg = Number((qtyProduced * Number(item.unitWeightKg)).toFixed(4));
  const calcWastageKg = Number((rawUsedKg - finishedWeightKg).toFixed(4));
  if (calcWastageKg < 0) {
    return { ok: false, error: 'Mass-balance error: Raw Used (kg) cannot be less than Finished Weight (kg).' };
  }
  if (Number(rawMat.qty) < rawUsedKg) {
    return {
      ok: false,
      error: `Insufficient ${rawMat.name} stock (Available: ${fmtNum(rawMat.qty, 1)} kg).`
    };
  }

  const hasExplicitConsumables = Array.isArray(input.consumablesUsed) && input.consumablesUsed.length > 0;
  const hasStdLinked = Array.isArray(std.linkedConsumables) && std.linkedConsumables.length > 0;
  const resolvedConsumableRows: ProductionConsumableUsage[] = hasExplicitConsumables
    ? input.consumablesUsed!.map(row => {
        const pool = resolveConsumableInventoryPool(next, {
          consumableId: row.consumableId,
          consumableName: row.consumableName,
          poolId: row.poolId,
          standardId: std.id
        });
        return {
          consumableId: row.consumableId || '',
          consumableName: row.consumableName,
          poolId: pool?.id || row.poolId || '',
          poolName: pool?.name || row.poolName || '',
          unit: row.unit || pool?.unit || 'Ltr',
          stdQty: Number(row.stdQty) || 0,
          usedQty: Number(row.usedQty) || 0
        };
      })
    : hasStdLinked
      ? computeStandardLinkedConsumables(next, std, rawUsedKg).map(({ norm, stdQty, pool }) => ({
          consumableId: norm.consumableId,
          consumableName: norm.consumableName,
          poolId: pool?.id || norm.poolId || '',
          poolName: pool?.name || '',
          unit: norm.unit || pool?.unit || 'Ltr',
          stdQty,
          usedQty: stdQty
        }))
      : [];

  for (const row of resolvedConsumableRows) {
    if (row.usedQty < 0) {
      return { ok: false, error: `Consumable usage for "${row.consumableName}" cannot be negative.` };
    }
  }

  const poolDeductions = new Map<string, number>();
  if (resolvedConsumableRows.length > 0) {
    for (const row of resolvedConsumableRows) {
      if (row.usedQty <= 0 || !row.poolId) continue;
      poolDeductions.set(row.poolId, (poolDeductions.get(row.poolId) || 0) + row.usedQty);
    }
    for (const [poolId, totalNeed] of poolDeductions.entries()) {
      const pool = next.rawMaterials.find(r => r.id === poolId);
      if (pool && Number(pool.qty) < totalNeed) {
        return {
          ok: false,
          error: `Insufficient ${pool.name} stock (Need: ${fmtNum(totalNeed, 2)} ${pool.unit}, Available: ${fmtNum(pool.qty, 2)} ${pool.unit}).`
        };
      }
    }
  } else {
    const findConsumablePool = (list: RawMaterialPool[], predicate: (r: RawMaterialPool) => boolean) =>
      list.find(r => r.standardId === std.id && predicate(r)) || list.find(r => predicate(r));
    const furnacePool = findConsumablePool(next.rawMaterials, r => r.name.toLowerCase().includes('furnace oil'));
    const lubePool = findConsumablePool(next.rawMaterials, r => {
      const n = r.name.toLowerCase();
      return n.includes('lubrication oil') || n.includes('lube oil') || n.includes('drawing oil');
    });
    const cruciblePool = findConsumablePool(next.rawMaterials, r => r.name.toLowerCase().includes('crucible'));

    if (furnaceOilUsedInput > 0 && furnacePool && Number(furnacePool.qty) < furnaceOilUsedInput) {
      return {
        ok: false,
        error: `Insufficient ${furnacePool.name} stock (Available: ${fmtNum(furnacePool.qty, 1)} Ltr).`
      };
    }
    if (lubeOilUsedInput > 0 && lubePool && Number(lubePool.qty) < lubeOilUsedInput) {
      return {
        ok: false,
        error: `Insufficient ${lubePool.name} stock (Available: ${fmtNum(lubePool.qty, 2)} Ltr).`
      };
    }
    if (crucibleUsedPcsInput > 0 && cruciblePool && Number(cruciblePool.qty) < crucibleUsedPcsInput) {
      return {
        ok: false,
        error: `Insufficient ${cruciblePool.name} stock (Available: ${fmtNum(cruciblePool.qty, 2)} Pcs).`
      };
    }
    if (furnaceOilUsedInput > 0 && furnacePool) poolDeductions.set(furnacePool.id, furnaceOilUsedInput);
    if (lubeOilUsedInput > 0 && lubePool) poolDeductions.set(lubePool.id, lubeOilUsedInput);
    if (crucibleUsedPcsInput > 0 && cruciblePool) poolDeductions.set(cruciblePool.id, crucibleUsedPcsInput);
  }

  rawMat.qty = Number((Number(rawMat.qty) - rawUsedKg).toFixed(3));
  for (const [poolId, totalDeduct] of poolDeductions.entries()) {
    if (poolId === rawMat.id) continue;
    const targetPool = next.rawMaterials.find(r => r.id === poolId);
    if (targetPool && totalDeduct > 0) {
      targetPool.qty = Number((Number(targetPool.qty) - totalDeduct).toFixed(3));
    }
  }

  const partyName = rawMat.ownershipType === 'Party Material' ? rawMat.partyName : 'Internal';
  const targetFg = next.finishedGoods.find(
    f => f.itemCode === item.code && f.ownershipType === rawMat.ownershipType && f.partyName === partyName
  );
  if (targetFg) {
    targetFg.qty = Number((Number(targetFg.qty) + qtyProduced).toFixed(2));
  } else {
    next.finishedGoods.unshift({
      id: nextId('FG', next.finishedGoods),
      itemCode: item.code,
      itemName: item.name,
      ownershipType: rawMat.ownershipType,
      partyName,
      qty: qtyProduced,
      unitWeightKg: item.unitWeightKg
    });
  }

  const basisKg = Number(std.batchBasisKg) || 1000;
  const crucLife = Number(std.crucibleLifeKg) || 0;
  const emp = next.employees.find(em => em.name === input.operatorName);
  const calcWastagePct = rawUsedKg > 0 ? Number(((calcWastageKg / rawUsedKg) * 100).toFixed(4)) : 0;
  const highWastage = calcWastagePct > Number(std.wastagePct) + 0.05;

  const derivedMetrics =
    resolvedConsumableRows.length > 0
      ? deriveLegacyMetricsFromConsumableUsage(resolvedConsumableRows)
      : {
          furnaceOilUsed: furnaceOilUsedInput,
          stdFurnaceOil: Number(((rawUsedKg / basisKg) * Number(std.furnaceOilLtr || 0)).toFixed(2)),
          lubeOilUsed: lubeOilUsedInput,
          stdLubeOil: Number(((rawUsedKg / basisKg) * Number(std.lubeOilLtr || 0)).toFixed(2)),
          crucibleUsedPcs: crucibleUsedPcsInput,
          stdCruciblePcs: crucLife > 0 ? Number((rawUsedKg / crucLife).toFixed(3)) : 0
        };

  const prodIdx = next.productions.findIndex(p => p.id === input.id);
  next.productions[prodIdx] = {
    id: oldProd.id,
    date: input.date,
    standardId: std.id,
    standardMaterial: std.material,
    materialId: std.materialId || '',
    processType: procLabels.processType,
    stdBatchBasisKg: basisKg,
    ownershipType: rawMat.ownershipType,
    partyName,
    rawMaterialId: rawMat.id,
    rawMaterialName: rawMat.name,
    itemCode: item.code,
    itemName: item.name,
    qtyProduced,
    unitWeightKg: item.unitWeightKg,
    rawUsedKg,
    finishedWeightKg,
    wastageKg: calcWastageKg,
    wastagePct: calcWastagePct,
    stdWastagePct: std.wastagePct,
    furnaceOilUsed: derivedMetrics.furnaceOilUsed,
    stdFurnaceOil: derivedMetrics.stdFurnaceOil,
    lubeOilUsed: derivedMetrics.lubeOilUsed,
    stdLubeOil: derivedMetrics.stdLubeOil,
    crucibleUsedPcs: derivedMetrics.crucibleUsedPcs,
    stdCruciblePcs: derivedMetrics.stdCruciblePcs,
    linkedConsumablesUsed: resolvedConsumableRows.length > 0 ? resolvedConsumableRows : undefined,
    machine: item.assignedMachine || emp?.machine || 'Production Floor',
    operatorName: input.operatorName || 'Floor Operator',
    notes: (input.notes || '').trim()
  };

  // Sync linked payroll referral date & pending wage details
  const itemPieceRate = Number(item.pieceRate) || 0;
  next.payrolls = next.payrolls.map(pay => {
    if (pay.batchRef !== oldProd.id) return pay;
    if (pay.paymentStatus !== 'Pending Approval') {
      return { ...pay, date: input.date, itemCode: item.code, itemName: item.name };
    }
    if (emp) {
      const isPieceRate = emp.wageType === 'Piece-Rate';
      const isDailyWage = emp.wageType === 'Daily Wage';
      const calcQtyOrDays = isPieceRate ? qtyProduced : 1;
      const calcRate = isPieceRate
        ? itemPieceRate > 0
          ? itemPieceRate
          : Number(emp.defaultRate) || 0
        : isDailyWage
          ? Number(emp.defaultRate) || 0
          : 0;
      const grossWages = isPieceRate ? Number((qtyProduced * calcRate).toFixed(2)) : calcRate;
      const adv = Math.min(Number(pay.advanceDeduction) || 0, grossWages);
      return {
        ...pay,
        date: input.date,
        employeeId: emp.id,
        employeeName: emp.name,
        machine: item.assignedMachine || emp.machine || 'Production Floor',
        wageType: emp.wageType,
        itemCode: item.code,
        itemName: item.name,
        qtyOrDays: calcQtyOrDays,
        rate: calcRate,
        grossWages,
        netPayable: Number(Math.max(0, grossWages - adv).toFixed(2))
      };
    }
    const grossWages = itemPieceRate > 0 ? Number((qtyProduced * itemPieceRate).toFixed(2)) : 0;
    return {
      ...pay,
      date: input.date,
      employeeId: '',
      employeeName: 'Unassigned / Floor Operator',
      machine: item.assignedMachine || 'Production Floor',
      wageType: itemPieceRate > 0 ? 'Piece-Rate' : 'Unassigned',
      itemCode: item.code,
      itemName: item.name,
      qtyOrDays: qtyProduced,
      rate: itemPieceRate,
      grossWages,
      netPayable: grossWages
    };
  });

  return {
    ok: true,
    state: next,
    batchId: oldProd.id,
    wastageKg: calcWastageKg,
    wastagePct: calcWastagePct,
    highWastage
  };
}

export interface UpdateSaleInput extends PostSaleInput {
  id: string;
}

export function updateSaleEntry(
  state: ERPState,
  input: UpdateSaleInput
): ActionResult<{
  saleId: string;
  auditId: string | null;
  invoiceAmount: number;
  shortageWarning: string | null;
}> {
  const oldSale = state.sales.find(s => s.id === input.id);
  if (!oldSale) {
    return { ok: false, error: `Sale record ${input.id} not found.` };
  }
  if (!input.date) {
    return { ok: false, error: 'Please enter a valid date.' };
  }
  if (!input.customerName) {
    return { ok: false, error: 'Please select a customer.' };
  }
  if (input.paymentMode === 'Cash' && !input.accountId) {
    return { ok: false, error: 'Please select a deposit account for Cash sales/returns.' };
  }

  const linkedAudit = state.audits.find(a => a.sourceRef === oldSale.id);
  const hasPostedAuditAdjustment =
    Boolean(linkedAudit) && linkedAudit!.status !== 'Open Investigation' && Number(linkedAudit!.adjustmentQtyKg) !== 0;

  const isAsm = Boolean(input.isAssembly);
  const next = structuredClone(state);

  if (isAsm) {
    const rawComps = Array.isArray(input.assemblyComponents) ? input.assemblyComponents : [];
    if (rawComps.length < 2) {
      return { ok: false, error: 'Assembly / Set dispatch requires at least 2 component items.' };
    }
    const seen = new Set<string>();
    const resolvedComps: Array<{
      comp: SaleAssemblyComponent;
      item: ItemMaster;
      targetOwn: OwnershipType;
      targetParty: string;
    }> = [];
    for (const rc of rawComps) {
      const compItem = state.items.find(i => i.code === rc.itemCode);
      if (!compItem) return { ok: false, error: `Component item "${rc.itemCode}" not found.` };
      if (seen.has(compItem.code)) {
        return { ok: false, error: `Duplicate item "${compItem.name}" in assembly set.` };
      }
      seen.add(compItem.code);
      const compQty = Number(rc.qty) || 0;
      if (compQty <= 0) return { ok: false, error: `Quantity for "${compItem.name}" must be greater than zero.` };
      const compOwn: OwnershipType =
        compItem.category === 'Trading Item'
          ? 'Own Material'
          : input.saleMode === 'Job-Work Labor'
            ? 'Party Material'
            : 'Own Material';
      const compParty = compOwn === 'Party Material' ? input.customerName : 'Internal';
      const unitWt = Number(compItem.unitWeightKg) || 0;
      resolvedComps.push({
        comp: {
          itemCode: compItem.code,
          itemName: compItem.name,
          jobWorkId: input.saleMode === 'Job-Work Labor' ? compItem.jobWorkId || '' : '',
          qty: compQty,
          unitWeightKg: unitWt,
          bookWeightKg: Number((compQty * unitWt).toFixed(3))
        },
        item: compItem,
        targetOwn: compOwn,
        targetParty: compParty
      });
    }

    const oldSig = (oldSale.assemblyComponents || []).map(c => `${c.itemCode}:${c.qty}`).join('|');
    const newSig = resolvedComps.map(r => `${r.comp.itemCode}:${r.comp.qty}`).join('|');
    if (
      hasPostedAuditAdjustment &&
      (oldSale.entryType !== input.entryType ||
        oldSale.saleMode !== input.saleMode ||
        oldSale.customerName !== input.customerName ||
        !oldSale.isAssembly ||
        oldSig !== newSig)
    ) {
      return {
        ok: false,
        error: `Audit ${linkedAudit!.id} already posted raw-material adjustments for ${oldSale.id}. Only Date, Scale Weights, Rate, Payment Mode, and Notes can be changed.`
      };
    }

    if (!hasPostedAuditAdjustment) {
      if (oldSale.isAssembly && Array.isArray(oldSale.assemblyComponents) && oldSale.assemblyComponents.length > 0) {
        for (const oc of oldSale.assemblyComponents) {
          const oldIt = next.items.find(i => i.code === oc.itemCode);
          const oldOwn: OwnershipType = oldIt?.category === 'Trading Item' ? 'Own Material' : oldSale.ownershipType;
          const oldParty = oldOwn === 'Party Material' ? oldSale.customerName : 'Internal';
          const oldFg = next.finishedGoods.find(
            f => f.itemCode === oc.itemCode && f.ownershipType === oldOwn && f.partyName === oldParty
          );
          const oldDelta = oldSale.entryType === 'Return' ? Number(oc.qty) : -Number(oc.qty);
          if (oldFg) oldFg.qty = Number((Number(oldFg.qty) - oldDelta).toFixed(2));
        }
      } else {
        const oldParty = oldSale.ownershipType === 'Party Material' ? oldSale.customerName : 'Internal';
        const oldFg = next.finishedGoods.find(
          f => f.itemCode === oldSale.itemCode && f.ownershipType === oldSale.ownershipType && f.partyName === oldParty
        );
        const oldDelta = oldSale.entryType === 'Return' ? Number(oldSale.qty) : -Number(oldSale.qty);
        if (oldFg) oldFg.qty = Number((Number(oldFg.qty) - oldDelta).toFixed(2));
      }

      for (const rc of resolvedComps) {
        const newFg = next.finishedGoods.find(
          f => f.itemCode === rc.item.code && f.ownershipType === rc.targetOwn && f.partyName === rc.targetParty
        );
        const newDelta = input.entryType === 'Return' ? rc.comp.qty : -rc.comp.qty;
        if (newFg) {
          newFg.qty = Number((Number(newFg.qty) + newDelta).toFixed(2));
        } else {
          next.finishedGoods.push({
            id: nextId('FG', next.finishedGoods),
            itemCode: rc.item.code,
            itemName: rc.item.name,
            ownershipType: rc.targetOwn,
            partyName: rc.targetParty,
            qty: newDelta,
            unitWeightKg: rc.item.unitWeightKg
          });
        }
      }
    }

    const shortages: string[] = [];
    if (input.entryType === 'Sale') {
      for (const rc of resolvedComps) {
        const fgAfter = next.finishedGoods.find(
          f => f.itemCode === rc.item.code && f.ownershipType === rc.targetOwn && f.partyName === rc.targetParty
        );
        if (fgAfter && Number(fgAfter.qty) < 0) {
          shortages.push(`${rc.item.name} (${fmtNum(fgAfter.qty)} pcs)`);
        }
      }
    }
    const shortageWarning = shortages.length > 0 ? `Warning: Negative stock in ${shortages.join(', ')}.` : null;

    const bookWeightKg = Number(resolvedComps.reduce((s, r) => s + r.comp.bookWeightKg, 0).toFixed(3));
    const custWeight = Number(input.custWeight) || 0;
    const ourWeight = Number(input.ourWeight) || 0;
    const varianceKg = bookWeightKg > 0 ? custWeight - bookWeightKg : 0;
    const variancePct = bookWeightKg > 0 ? (varianceKg / bookWeightKg) * 100 : 0;
    const willTriggerAudit = bookWeightKg > 0 && (Math.abs(variancePct) > 0.5 || varianceKg < -1.5);
    const setQty = Number(input.qty) > 0 ? Number(input.qty) : resolvedComps[0].comp.qty;
    const invoiceAmount =
      input.rateBasis === 'Per KG' && (custWeight || bookWeightKg) > 0
        ? (custWeight || bookWeightKg) * (Number(input.rate) || 0)
        : setQty * (Number(input.rate) || 0);

    const assemblyLabel = (input.assemblyName || '').trim() || resolvedComps.map(r => r.comp.itemName).join(' + ');
    const overallOwnership: OwnershipType = input.saleMode === 'Job-Work Labor' ? 'Party Material' : 'Own Material';
    const saleIdx = next.sales.findIndex(s => s.id === oldSale.id);
    const auditIdx = next.audits.findIndex(a => a.sourceRef === oldSale.id);
    let resolvedAuditId: string | null = auditIdx >= 0 ? next.audits[auditIdx].id : null;

    if (auditIdx >= 0) {
      const curAudit = next.audits[auditIdx];
      if (!willTriggerAudit && curAudit.status === 'Open Investigation') {
        next.audits.splice(auditIdx, 1);
        resolvedAuditId = null;
      } else {
        curAudit.date = input.date;
        curAudit.partyName = input.customerName;
        curAudit.itemName = assemblyLabel;
        if (curAudit.status === 'Open Investigation') {
          curAudit.isAssembly = true;
          curAudit.assemblyComponents = resolvedComps.map(r => ({ ...r.comp, verifiedQty: r.comp.qty }));
          curAudit.qtyDispatched = setQty;
          curAudit.unitWeightKg = setQty > 0 ? Number((bookWeightKg / setQty).toFixed(4)) : 0;
          curAudit.bookWeightKg = Number(bookWeightKg.toFixed(2));
          curAudit.customerScaleWeightKg = custWeight;
          curAudit.varianceKg = Number(varianceKg.toFixed(2));
          curAudit.reasonCode = varianceKg < 0 ? 'Short Weight / Suspected Variance' : 'Over Weight Variance';
        }
      }
    } else if (willTriggerAudit) {
      resolvedAuditId = nextId('AUD', next.audits);
      next.audits.unshift({
        id: resolvedAuditId,
        date: input.date,
        sourceRef: oldSale.id,
        partyName: input.customerName,
        itemName: assemblyLabel,
        isAssembly: true,
        assemblyComponents: resolvedComps.map(r => ({ ...r.comp, verifiedQty: r.comp.qty })),
        qtyDispatched: setQty,
        unitWeightKg: setQty > 0 ? Number((bookWeightKg / setQty).toFixed(4)) : 0,
        bookWeightKg: Number(bookWeightKg.toFixed(2)),
        customerScaleWeightKg: custWeight,
        varianceKg: Number(varianceKg.toFixed(2)),
        pieceCountVerified: 'Pending Check',
        reasonCode: varianceKg < 0 ? 'Short Weight / Suspected Variance' : 'Over Weight Variance',
        adjustmentTarget: 'Hold - Do Not Adjust',
        adjustmentQtyKg: 0,
        status: 'Open Investigation',
        reviewerNotes: `Auto-flagged Assembly Set ${oldSale.id} (Book ${fmtNum(bookWeightKg, 2)} kg vs Scale ${fmtNum(custWeight, 2)} kg).`
      });
    }

    const updatedAudit = next.audits.find(a => a.sourceRef === oldSale.id);
    next.sales[saleIdx] = {
      ...oldSale,
      date: input.date,
      entryType: input.entryType,
      saleMode: input.saleMode,
      ownershipType: overallOwnership,
      customerName: input.customerName,
      itemCode: resolvedComps.map(r => r.comp.itemCode).join(' + '),
      jobWorkId:
        input.saleMode === 'Job-Work Labor'
          ? resolvedComps
              .map(r => r.comp.jobWorkId)
              .filter(Boolean)
              .join(' / ')
          : '',
      itemName: assemblyLabel,
      isAssembly: true,
      assemblyName: assemblyLabel,
      assemblyComponents: resolvedComps.map(r => r.comp),
      qty: setQty,
      unitWeightKg: setQty > 0 ? Number((bookWeightKg / setQty).toFixed(4)) : 0,
      bookWeightKg: Number(bookWeightKg.toFixed(2)),
      ourScaleWeightKg: ourWeight,
      customerScaleWeightKg: custWeight,
      varianceKg: Number(varianceKg.toFixed(2)),
      variancePct: Number(variancePct.toFixed(2)),
      auditStatus: updatedAudit
        ? updatedAudit.status === 'Approved'
          ? 'Audit Cleared'
          : updatedAudit.status === 'Rejected'
            ? 'Audit Rejected'
            : 'Review in Audit'
        : willTriggerAudit
          ? 'Review in Audit'
          : 'OK',
      rateBasis: input.rateBasis,
      rate: Number(input.rate) || 0,
      totalAmount: Number(invoiceAmount.toFixed(2)),
      paymentMode: input.paymentMode,
      accountId: input.paymentMode === 'Cash' ? input.accountId || '' : '',
      notes: (input.notes || '').trim()
    };

    return {
      ok: true,
      state: next,
      saleId: oldSale.id,
      auditId: resolvedAuditId,
      invoiceAmount: Number(invoiceAmount.toFixed(2)),
      shortageWarning
    };
  }

  const selectedItem = state.items.find(i => i.code === input.itemCode);
  if (!selectedItem) {
    return { ok: false, error: 'Please select a valid item.' };
  }
  const qty = Number(input.qty) || 0;
  if (qty <= 0) {
    return { ok: false, error: 'Quantity must be greater than zero.' };
  }

  if (
    hasPostedAuditAdjustment &&
    (oldSale.isAssembly ||
      oldSale.entryType !== input.entryType ||
      oldSale.saleMode !== input.saleMode ||
      oldSale.itemCode !== input.itemCode ||
      oldSale.customerName !== input.customerName ||
      Number(oldSale.qty) !== qty)
  ) {
    return {
      ok: false,
      error: `Audit ${linkedAudit!.id} already posted raw-material adjustments for ${oldSale.id}. Only Date, Rate, Payment Mode, and Notes can be changed.`
    };
  }

  const isTradingItem = selectedItem.category === 'Trading Item';
  const targetOwnership: OwnershipType = isTradingItem
    ? 'Own Material'
    : input.saleMode === 'Job-Work Labor'
      ? 'Party Material'
      : 'Own Material';
  const targetParty = targetOwnership === 'Party Material' ? input.customerName : 'Internal';

  if (!hasPostedAuditAdjustment) {
    if (oldSale.isAssembly && Array.isArray(oldSale.assemblyComponents) && oldSale.assemblyComponents.length > 0) {
      for (const oc of oldSale.assemblyComponents) {
        const oldIt = next.items.find(i => i.code === oc.itemCode);
        const oldOwn: OwnershipType = oldIt?.category === 'Trading Item' ? 'Own Material' : oldSale.ownershipType;
        const oldParty = oldOwn === 'Party Material' ? oldSale.customerName : 'Internal';
        const oldFg = next.finishedGoods.find(
          f => f.itemCode === oc.itemCode && f.ownershipType === oldOwn && f.partyName === oldParty
        );
        const oldDelta = oldSale.entryType === 'Return' ? Number(oc.qty) : -Number(oc.qty);
        if (oldFg) oldFg.qty = Number((Number(oldFg.qty) - oldDelta).toFixed(2));
      }
    } else {
      const oldParty = oldSale.ownershipType === 'Party Material' ? oldSale.customerName : 'Internal';
      const oldFgIdx = next.finishedGoods.findIndex(
        f => f.itemCode === oldSale.itemCode && f.ownershipType === oldSale.ownershipType && f.partyName === oldParty
      );
      const oldDelta = oldSale.entryType === 'Return' ? Number(oldSale.qty) : -Number(oldSale.qty);
      if (oldFgIdx >= 0) {
        next.finishedGoods[oldFgIdx].qty = Number((Number(next.finishedGoods[oldFgIdx].qty) - oldDelta).toFixed(2));
      }
    }

    const newFgIdx = next.finishedGoods.findIndex(
      f => f.itemCode === selectedItem.code && f.ownershipType === targetOwnership && f.partyName === targetParty
    );
    const newDelta = input.entryType === 'Return' ? qty : -qty;
    if (newFgIdx >= 0) {
      next.finishedGoods[newFgIdx].qty = Number((Number(next.finishedGoods[newFgIdx].qty) + newDelta).toFixed(2));
    } else {
      next.finishedGoods.push({
        id: nextId('FG', next.finishedGoods),
        itemCode: selectedItem.code,
        itemName: selectedItem.name,
        ownershipType: targetOwnership,
        partyName: targetParty,
        qty: newDelta,
        unitWeightKg: selectedItem.unitWeightKg
      });
    }
  }

  const fgAfter = next.finishedGoods.find(
    f => f.itemCode === selectedItem.code && f.ownershipType === targetOwnership && f.partyName === targetParty
  );
  const shortageWarning =
    input.entryType === 'Sale' && fgAfter && Number(fgAfter.qty) < 0
      ? `Warning: ${selectedItem.name} (${targetParty}) pool is now ${fmtNum(fgAfter.qty)} ${selectedItem.unit || 'pcs'}.`
      : null;

  const bookWeightKg = qty * (Number(selectedItem.unitWeightKg) || 0);
  const custWeight = isTradingItem && bookWeightKg <= 0 ? 0 : Number(input.custWeight) || 0;
  const ourWeight = isTradingItem && bookWeightKg <= 0 ? 0 : Number(input.ourWeight) || 0;
  const varianceKg = bookWeightKg > 0 ? custWeight - bookWeightKg : 0;
  const variancePct = bookWeightKg > 0 ? (varianceKg / bookWeightKg) * 100 : 0;
  const willTriggerAudit =
    !isTradingItem && bookWeightKg > 0 && (Math.abs(variancePct) > 0.5 || varianceKg < -1.5);
  const invoiceAmount =
    input.rateBasis === 'Per KG' && (custWeight || bookWeightKg) > 0
      ? (custWeight || bookWeightKg) * (Number(input.rate) || 0)
      : qty * (Number(input.rate) || 0);

  const saleIdx = next.sales.findIndex(s => s.id === oldSale.id);
  const auditIdx = next.audits.findIndex(a => a.sourceRef === oldSale.id);
  let resolvedAuditId: string | null = auditIdx >= 0 ? next.audits[auditIdx].id : null;

  if (auditIdx >= 0) {
    const curAudit = next.audits[auditIdx];
    if (!willTriggerAudit && curAudit.status === 'Open Investigation') {
      next.audits.splice(auditIdx, 1);
      resolvedAuditId = null;
    } else {
      curAudit.date = input.date;
      curAudit.partyName = input.customerName;
      curAudit.itemName = selectedItem.name;
      if (curAudit.status === 'Open Investigation') {
        curAudit.isAssembly = false;
        curAudit.assemblyComponents = undefined;
        curAudit.qtyDispatched = qty;
        curAudit.unitWeightKg = selectedItem.unitWeightKg;
        curAudit.bookWeightKg = Number(bookWeightKg.toFixed(2));
        curAudit.customerScaleWeightKg = custWeight;
        curAudit.varianceKg = Number(varianceKg.toFixed(2));
        curAudit.reasonCode = varianceKg < 0 ? 'Short Weight / Suspected Variance' : 'Over Weight Variance';
      }
    }
  } else if (willTriggerAudit) {
    resolvedAuditId = nextId('AUD', next.audits);
    next.audits.unshift({
      id: resolvedAuditId,
      date: input.date,
      sourceRef: oldSale.id,
      partyName: input.customerName,
      itemName: selectedItem.name,
      qtyDispatched: qty,
      unitWeightKg: selectedItem.unitWeightKg,
      bookWeightKg: Number(bookWeightKg.toFixed(2)),
      customerScaleWeightKg: custWeight,
      varianceKg: Number(varianceKg.toFixed(2)),
      pieceCountVerified: 'Pending Check',
      reasonCode: varianceKg < 0 ? 'Short Weight / Suspected Variance' : 'Over Weight Variance',
      adjustmentTarget: 'Hold - Do Not Adjust',
      adjustmentQtyKg: 0,
      status: 'Open Investigation',
      reviewerNotes: `Auto-flagged from ${oldSale.id} (Book ${fmtNum(bookWeightKg, 1)} kg vs Customer Scale ${fmtNum(custWeight, 1)} kg).`
    });
  }

  next.sales[saleIdx] = {
    ...oldSale,
    date: input.date,
    entryType: input.entryType,
    saleMode: input.saleMode,
    ownershipType: targetOwnership,
    customerName: input.customerName,
    itemCode: selectedItem.code,
    jobWorkId: input.saleMode === 'Job-Work Labor' ? selectedItem.jobWorkId || '' : '',
    itemName: selectedItem.name,
    isAssembly: false,
    assemblyName: undefined,
    assemblyComponents: undefined,
    qty,
    unitWeightKg: selectedItem.unitWeightKg,
    bookWeightKg: Number(bookWeightKg.toFixed(2)),
    ourScaleWeightKg: ourWeight,
    customerScaleWeightKg: custWeight,
    varianceKg: Number(varianceKg.toFixed(2)),
    variancePct: Number(variancePct.toFixed(2)),
    auditStatus:
      auditIdx >= 0 && next.audits.find(a => a.sourceRef === oldSale.id)
        ? next.audits.find(a => a.sourceRef === oldSale.id)!.status === 'Approved'
          ? 'Audit Cleared'
          : next.audits.find(a => a.sourceRef === oldSale.id)!.status === 'Rejected'
            ? 'Audit Rejected'
            : 'Review in Audit'
        : willTriggerAudit
          ? 'Review in Audit'
          : 'OK',
    rateBasis: input.rateBasis,
    rate: Number(input.rate) || 0,
    totalAmount: Number(invoiceAmount.toFixed(2)),
    paymentMode: input.paymentMode,
    accountId: input.paymentMode === 'Cash' ? input.accountId || '' : '',
    notes: (input.notes || '').trim()
  };

  return {
    ok: true,
    state: next,
    saleId: oldSale.id,
    auditId: resolvedAuditId,
    invoiceAmount: Number(invoiceAmount.toFixed(2)),
    shortageWarning
  };
}

export interface UpdatePurchaseInput {
  id: string;
  date: string;
  ownershipType: OwnershipType;
  category: 'Raw Material' | 'Consumables' | 'Trading Item';
  vendorOrParty: string;
  materialSelection: string; // RM pool id or Trading Item code
  unit: string;
  standardId?: string;
  qty: number;
  rate: number;
  paymentStatus: string;
  accountId?: string;
  notes?: string;
}

export function updatePurchaseEntry(
  state: ERPState,
  input: UpdatePurchaseInput
): ActionResult<{ purId: string; totalAmount: number }> {
  const oldPur = state.purchases.find(p => p.id === input.id);
  if (!oldPur) {
    return { ok: false, error: `Purchase record ${input.id} not found.` };
  }
  if (!input.date) {
    return { ok: false, error: 'Please enter a valid purchase date.' };
  }
  if (!input.vendorOrParty) {
    return {
      ok: false,
      error: `Please select a ${input.ownershipType === 'Party Material' ? 'customer party' : 'vendor'}.`
    };
  }
  const qty = Number(input.qty) || 0;
  if (qty <= 0) {
    return { ok: false, error: 'Quantity must be greater than zero.' };
  }
  if (input.ownershipType === 'Own Material' && input.paymentStatus === 'Paid Cash/Bank' && !input.accountId) {
    return { ok: false, error: 'Please select a Cash/Bank account for paid purchases.' };
  }

  const isTradingPurchase = input.ownershipType === 'Own Material' && input.category === 'Trading Item';
  const tradingItem = isTradingPurchase
    ? state.items.find(i => i.code === input.materialSelection && i.category === 'Trading Item')
    : undefined;
  const requestedPool = !isTradingPurchase ? state.rawMaterials.find(r => r.id === input.materialSelection) : undefined;
  const matName = isTradingPurchase ? tradingItem?.name || '' : requestedPool?.name || oldPur.materialName;

  if (isTradingPurchase && !tradingItem) {
    return { ok: false, error: 'Please select a valid Trading Item.' };
  }
  if (!matName) {
    return { ok: false, error: 'Please select a valid material pool.' };
  }

  const next = structuredClone(state);

  // 1. Reverse old purchase stock impact
  if (oldPur.category === 'Trading Item') {
    const oldFg = next.finishedGoods.find(
      f =>
        (oldPur.materialId && f.itemCode === oldPur.materialId) ||
        f.itemName.toLowerCase() === oldPur.materialName.toLowerCase()
    );
    if (oldFg) {
      oldFg.qty = Number((Number(oldFg.qty) - Number(oldPur.qty)).toFixed(2));
    }
  } else {
    const oldRm =
      next.rawMaterials.find(r => r.id === oldPur.rawMaterialId) ||
      next.rawMaterials.find(
        r =>
          r.name.toLowerCase() === oldPur.materialName.toLowerCase() &&
          r.ownershipType === oldPur.ownershipType &&
          (oldPur.ownershipType === 'Own Material' || r.partyName === oldPur.vendorOrParty)
      );
    if (oldRm) {
      const qtyBeforeReverse = Math.max(0, Number(oldRm.qty) || 0);
      const reversedQty = Number((Number(oldRm.qty) - Number(oldPur.qty)).toFixed(2));
      if (oldPur.ownershipType === 'Own Material' && Number(oldPur.rate) > 0 && reversedQty > 0.001) {
        const prevVal = Math.max(
          0,
          qtyBeforeReverse * (Number(oldRm.avgRate) || 0) - Number(oldPur.qty) * Number(oldPur.rate)
        );
        oldRm.avgRate = Number((prevVal / reversedQty).toFixed(2));
      }
      oldRm.qty = reversedQty;
    }
  }

  // 2. Apply updated purchase stock impact
  const matchedStd = next.standards.find(s => s.id === input.standardId) || getDefaultStandard(next);
  const effRate = input.ownershipType === 'Party Material' ? 0 : Number(input.rate) || 0;
  const targetParty = input.ownershipType === 'Party Material' ? input.vendorOrParty : 'Internal';
  let targetRmId = '';

  if (isTradingPurchase && tradingItem) {
    const fgIdx = next.finishedGoods.findIndex(
      f => f.itemCode === tradingItem.code && f.ownershipType === 'Own Material' && f.partyName === 'Internal'
    );
    if (fgIdx >= 0) {
      next.finishedGoods[fgIdx].qty = Number((Number(next.finishedGoods[fgIdx].qty) + qty).toFixed(2));
    } else {
      next.finishedGoods.unshift({
        id: nextId('FG', next.finishedGoods),
        itemCode: tradingItem.code,
        itemName: tradingItem.name,
        ownershipType: 'Own Material',
        partyName: 'Internal',
        qty,
        unitWeightKg: Number(tradingItem.unitWeightKg) || 0,
        openingDate: input.date
      });
    }
    targetRmId = tradingItem.code;
  } else {
    let idx = -1;
    if (requestedPool && requestedPool.ownershipType === input.ownershipType) {
      if (input.ownershipType === 'Own Material' || requestedPool.partyName === targetParty) {
        idx = next.rawMaterials.findIndex(r => r.id === requestedPool.id);
      }
    }
    if (idx < 0) {
      idx = next.rawMaterials.findIndex(
        r =>
          r.name.toLowerCase() === matName.toLowerCase() &&
          r.ownershipType === input.ownershipType &&
          r.partyName === targetParty
      );
    }
    if (idx >= 0) {
      const cur = next.rawMaterials[idx];
      const prevQty = Math.max(0, Number(cur.qty) || 0);
      const newQty = Number((Number(cur.qty) + qty).toFixed(2));
      if (input.ownershipType === 'Own Material' && effRate > 0) {
        const totalVal = prevQty * (Number(cur.avgRate) || 0) + qty * effRate;
        cur.avgRate = prevQty + qty > 0 ? Number((totalVal / (prevQty + qty)).toFixed(2)) : effRate;
      }
      cur.qty = newQty;
      targetRmId = cur.id;
    } else {
      targetRmId = nextId('RM', next.rawMaterials);
      next.rawMaterials.push({
        id: targetRmId,
        name: matName,
        category: input.ownershipType === 'Party Material' ? 'Raw Material' : input.category,
        standardId: matchedStd.id,
        materialId: matchedStd.materialId || '',
        ownershipType: input.ownershipType,
        partyName: targetParty,
        qty,
        unit: input.unit || 'KG',
        avgRate: effRate,
        openingDate: input.date
      });
    }
  }

  const totalAmount = Number((qty * effRate).toFixed(2));
  const resolvedUnit = isTradingPurchase ? tradingItem?.unit || input.unit || 'Pcs' : input.unit || 'KG';
  const purIdx = next.purchases.findIndex(p => p.id === oldPur.id);
  next.purchases[purIdx] = {
    id: oldPur.id,
    date: input.date,
    ownershipType: input.ownershipType,
    category: input.ownershipType === 'Party Material' ? 'Raw Material' : input.category,
    vendorOrParty: input.vendorOrParty,
    rawMaterialId: isTradingPurchase ? '' : targetRmId,
    standardId: isTradingPurchase ? '' : matchedStd.id,
    materialId: isTradingPurchase ? tradingItem?.code || '' : matchedStd.materialId || '',
    materialName: matName,
    qty,
    unit: resolvedUnit,
    rate: effRate,
    totalAmount,
    paymentStatus: input.ownershipType === 'Party Material' ? 'Party Inward (Zero Payable)' : input.paymentStatus,
    accountId: input.ownershipType === 'Own Material' && input.paymentStatus === 'Paid Cash/Bank' ? input.accountId || '' : '',
    notes: (input.notes || '').trim()
  };

  return { ok: true, state: next, purId: oldPur.id, totalAmount };
}

export interface UpdateExpenseInput extends PostExpenseInput {
  id: string;
}

export function updateExpenseEntry(state: ERPState, input: UpdateExpenseInput): ActionResult<{ expId: string }> {
  const existing = state.expenses.find(e => e.id === input.id);
  if (!existing) {
    return { ok: false, error: `Expense voucher ${input.id} not found.` };
  }
  if (!input.date) {
    return { ok: false, error: 'Please select a valid voucher date.' };
  }
  if (!input.accountId) {
    return { ok: false, error: 'Please select a payment account.' };
  }
  const amt = Number(input.amount) || 0;
  if (amt <= 0) {
    return { ok: false, error: 'Expense amount must be greater than zero.' };
  }
  if (
    input.allocationType === 'Factory Overhead (Allocatable)' &&
    input.periodFrom &&
    input.periodTo &&
    input.periodFrom > input.periodTo
  ) {
    return { ok: false, error: 'Billing Start Date cannot be later than Billing End Date.' };
  }

  return {
    ok: true,
    state: {
      ...state,
      expenses: state.expenses.map(ex =>
        ex.id === input.id
          ? {
              ...ex,
              date: input.date,
              periodFrom: input.allocationType === 'Factory Overhead (Allocatable)' ? input.periodFrom || input.date : '',
              periodTo: input.allocationType === 'Factory Overhead (Allocatable)' ? input.periodTo || input.date : '',
              category: input.category,
              description: (input.description || '').trim() || input.category,
              allocationType: input.allocationType,
              allocationBasis:
                input.allocationType === 'Factory Overhead (Allocatable)'
                  ? input.allocationBasis || 'By Finished Weight (kg)'
                  : 'Direct P&L Charge',
              machineSection: (input.machineSection || '').trim() || 'Factory Floor',
              amount: amt,
              accountId: input.accountId
            }
          : ex
      )
    },
    expId: input.id
  };
}

export interface UpdatePayrollInput {
  id: string;
  date: string;
  employeeId: string;
  batchRef?: string;
  qtyOrDays: number;
  rate: number;
  advanceDeduction?: number;
  accountId: string;
}

export function updatePayrollEntry(
  state: ERPState,
  input: UpdatePayrollInput
): ActionResult<{ payId: string; netPayable: number }> {
  const existing = state.payrolls.find(p => p.id === input.id);
  if (!existing) {
    return { ok: false, error: `Payroll entry ${input.id} not found.` };
  }
  if (!input.date) {
    return { ok: false, error: 'Please enter a valid date.' };
  }
  const qtyOrDays = Number(input.qtyOrDays) || 0;
  if (qtyOrDays <= 0) {
    return { ok: false, error: 'Quantity or days worked must be greater than zero.' };
  }
  const rate = Number(input.rate);
  if (!Number.isFinite(rate) || rate < 0) {
    return { ok: false, error: 'Please enter a valid wage rate.' };
  }

  const next = structuredClone(state);
  const idx = next.payrolls.findIndex(p => p.id === input.id);

  if (existing.paymentStatus === 'Pending Approval') {
    const emp = next.employees.find(e => e.id === input.employeeId);
    const gross = Number((qtyOrDays * rate).toFixed(2));
    const advDed = Number(Math.min(Math.max(0, Number(input.advanceDeduction) || 0), gross).toFixed(2));
    const net = Number(Math.max(0, gross - advDed).toFixed(2));
    next.payrolls[idx] = {
      ...existing,
      date: input.date,
      employeeId: emp ? emp.id : existing.employeeId,
      employeeName: emp ? emp.name : existing.employeeName,
      machine: emp?.machine || existing.machine,
      wageType: emp ? emp.wageType : existing.wageType,
      batchRef: (input.batchRef ?? existing.batchRef ?? '').trim(),
      qtyOrDays,
      rate,
      grossWages: gross,
      advanceDeduction: advDed,
      netPayable: net,
      accountId: input.accountId || existing.accountId
    };
    return { ok: true, state: next, payId: existing.id, netPayable: net };
  }

  const targetEmp = next.employees.find(e => e.id === input.employeeId);
  if (!targetEmp) {
    return { ok: false, error: 'Please select a valid employee / operator.' };
  }
  if (!input.accountId) {
    return { ok: false, error: 'Please select a payment account.' };
  }

  // Restore prior loan recovery on old employee
  const oldEmp = next.employees.find(e => e.id === existing.employeeId);
  if (oldEmp && Number(existing.advanceDeduction) > 0) {
    oldEmp.loanBalance = Number(((Number(oldEmp.loanBalance) || 0) + Number(existing.advanceDeduction)).toFixed(2));
  }

  const grossWages = Number((qtyOrDays * rate).toFixed(2));
  const advInput = Math.max(0, Number(input.advanceDeduction) || 0);
  const advDed = Number(Math.min(advInput, Number(targetEmp.loanBalance) || 0, grossWages).toFixed(2));
  targetEmp.loanBalance = Number(Math.max(0, (Number(targetEmp.loanBalance) || 0) - advDed).toFixed(2));
  const net = Number(Math.max(0, grossWages - advDed).toFixed(2));

  next.payrolls[idx] = {
    ...existing,
    date: input.date,
    employeeId: targetEmp.id,
    employeeName: targetEmp.name,
    machine: targetEmp.machine || existing.machine,
    wageType: targetEmp.wageType,
    batchRef: (input.batchRef ?? existing.batchRef ?? '').trim(),
    qtyOrDays,
    rate,
    grossWages,
    advanceDeduction: advDed,
    netPayable: net,
    accountId: input.accountId
  };

  return { ok: true, state: next, payId: existing.id, netPayable: net };
}

export interface UpdateReceiptInput extends PostReceiptInput {
  id: string;
}

export function updateReceiptEntry(state: ERPState, input: UpdateReceiptInput): ActionResult<{ rctId: string }> {
  const existing = state.receipts.find(r => r.id === input.id);
  if (!existing) {
    return { ok: false, error: `Receipt ${input.id} not found.` };
  }
  const amt = Number(input.amount) || 0;
  if (!input.date || !input.customerName || !input.accountId || amt <= 0) {
    return { ok: false, error: 'Please select date, customer, account, and positive amount.' };
  }
  return {
    ok: true,
    state: {
      ...state,
      receipts: state.receipts.map(r =>
        r.id === input.id
          ? {
              ...r,
              date: input.date,
              customerName: input.customerName,
              amount: amt,
              accountId: input.accountId,
              mode: input.mode,
              reference: (input.reference || '').trim(),
              notes: (input.notes || '').trim()
            }
          : r
      )
    },
    rctId: input.id
  };
}

export interface UpdatePaymentInput extends PostPaymentInput {
  id: string;
}

export function updatePaymentEntry(state: ERPState, input: UpdatePaymentInput): ActionResult<{ pmtId: string }> {
  const existing = state.payments.find(p => p.id === input.id);
  if (!existing) {
    return { ok: false, error: `Payment ${input.id} not found.` };
  }
  const amt = Number(input.amount) || 0;
  if (!input.date || !input.vendorName || !input.accountId || amt <= 0) {
    return { ok: false, error: 'Please select date, vendor, account, and positive amount.' };
  }
  return {
    ok: true,
    state: {
      ...state,
      payments: state.payments.map(p =>
        p.id === input.id
          ? {
              ...p,
              date: input.date,
              vendorName: input.vendorName,
              amount: amt,
              accountId: input.accountId,
              mode: input.mode,
              reference: (input.reference || '').trim(),
              notes: (input.notes || '').trim()
            }
          : p
      )
    },
    pmtId: input.id
  };
}

export interface UpdateReconciliationInput {
  id: string;
  date: string;
  physicalStock: number;
  reason: string;
  postedBy?: string;
}

export function updateReconciliationEntry(
  state: ERPState,
  input: UpdateReconciliationInput
): ActionResult<{ recId: string; varianceQty: number }> {
  const existing = state.reconciliations.find(r => r.id === input.id);
  if (!existing) {
    return { ok: false, error: `Reconciliation record ${input.id} not found.` };
  }
  if (!input.date) {
    return { ok: false, error: 'Please select a valid reconciliation date.' };
  }
  const newPhys = Number(input.physicalStock);
  if (!Number.isFinite(newPhys) || newPhys < 0) {
    return { ok: false, error: 'Physical stock count cannot be negative.' };
  }
  const reason = (input.reason || '').trim();
  if (!reason) {
    return { ok: false, error: 'Please enter a root cause / reason.' };
  }

  const next = structuredClone(state);
  const rec = next.reconciliations.find(r => r.id === input.id)!;
  const delta = Number((newPhys - Number(rec.physicalStock)).toFixed(3));
  const rm = next.rawMaterials.find(r => r.id === rec.materialId);
  if (rm && delta !== 0) {
    rm.qty = Number((Number(rm.qty) + delta).toFixed(3));
  }

  const newVarianceQty = Number((newPhys - Number(rec.bookStock)).toFixed(3));
  const newVarianceValue = Number((Math.abs(newVarianceQty) * (Number(rec.rate) || 0)).toFixed(2));

  rec.date = input.date;
  rec.physicalStock = newPhys;
  rec.varianceQty = newVarianceQty;
  rec.varianceValue = newVarianceValue;
  rec.reason = reason;
  if (input.postedBy !== undefined) rec.postedBy = input.postedBy.trim() || rec.postedBy;

  next.consumptionFlags = (next.consumptionFlags || []).map(f =>
    f.recId === rec.id
      ? {
          ...f,
          date: input.date,
          varianceQty: newVarianceQty,
          reason
        }
      : f
  );

  return {
    ok: true,
    state: next,
    recId: rec.id,
    varianceQty: newVarianceQty
  };
}

// ---------------------------------------------------------------------------
// 7. Shared Accounting & Party Metal Conservation Helpers (RPT-02 & RPT-03)
// ---------------------------------------------------------------------------
export function computePartyAccountability(state: ERPState) {
  const approvedAuditBySaleId = new Map<string, AuditCase>();
  (state.audits || []).forEach(a => {
    if (a.status === 'Approved' && Number(a.adjustmentQtyKg)) {
      approvedAuditBySaleId.set(a.sourceRef, a);
    }
  });

  return (state.customers || []).map(c => {
    const rmCustodyKg = state.rawMaterials
      .filter(r => r.ownershipType === 'Party Material' && r.partyName === c.name && r.unit === 'KG')
      .reduce((s, r) => s + Number(r.qty), 0);
    const fgCustodyKg = state.finishedGoods
      .filter(f => f.ownershipType === 'Party Material' && f.partyName === c.name)
      .reduce((s, f) => s + Number(f.qty) * Number(f.unitWeightKg), 0);
    const dispatchedKg = Number(
      state.sales
        .filter(s => s.ownershipType === 'Party Material' && s.customerName === c.name)
        .reduce((s, sRec) => {
          const aud = approvedAuditBySaleId.get(sRec.id);
          const adjKg = aud ? Number(aud.adjustmentQtyKg) || 0 : 0;
          const signedBook = (sRec.entryType === 'Return' ? -1 : 1) * Number(sRec.bookWeightKg);
          // Subtracting RM adjustment keeps RM custody + FG custody + Dispatched + Wastage == total party inward
          return s + (signedBook - adjKg);
        }, 0)
        .toFixed(3)
    );
    const wastageKg = state.productions
      .filter(p => p.ownershipType === 'Party Material' && p.partyName === c.name)
      .reduce((s, p) => s + Number(p.wastageKg), 0);
    return {
      customer: c.name,
      rmCustodyKg: Number(rmCustodyKg.toFixed(3)),
      fgCustodyKg: Number(fgCustodyKg.toFixed(3)),
      dispatchedKg,
      wastageKg: Number(wastageKg.toFixed(3)),
      totalAccountedKg: Number((rmCustodyKg + fgCustodyKg + dispatchedKg + wastageKg).toFixed(3))
    };
  });
}

export function computeOwnInventoryValuation(state: ERPState) {
  const ownRawVal = state.rawMaterials
    .filter(r => r.ownershipType === 'Own Material')
    .reduce((s, r) => s + Number(r.qty) * Number(r.avgRate), 0);

  const ownFgVal = state.finishedGoods
    .filter(f => f.ownershipType === 'Own Material')
    .reduce((s, f) => {
      const it = state.items.find(i => i.code === f.itemCode);
      const linkedOwnRm =
        (it &&
          state.rawMaterials.find(
            r =>
              r.ownershipType === 'Own Material' &&
              ((it.linkedRawMaterialId && r.id === it.linkedRawMaterialId) || r.name === it.linkedRawMaterial)
          )) ||
        state.rawMaterials.find(r => r.ownershipType === 'Own Material' && r.unit === 'KG');
      const ratePerKg = Number(linkedOwnRm?.avgRate) || 680;
      return s + Number(f.qty) * Number(f.unitWeightKg) * ratePerKg;
    }, 0);

  const loanRec = state.employees.reduce((s, e) => s + (Number(e.loanBalance) || 0), 0);
  return { ownRawVal, ownFgVal, loanRec };
}
