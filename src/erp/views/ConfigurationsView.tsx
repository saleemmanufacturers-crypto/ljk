import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  ChevronRight,
  Flag,
  History,
  Landmark,
  Layers,
  ListChecks,
  Lock,
  Pencil,
  Plus,
  PlusCircle,
  Receipt,
  ShoppingBag,
  Sliders,
  Trash2,
  Truck,
  UserCheck,
  Users,
  Wrench,
  X
} from 'lucide-react';
import { ExportButtons, FilterBar, NumericInput } from '../components/SharedUI';
import { resolveConsumptionFlag, resolveItemWeightFlag } from '../actions';
import {
  getAccountUsageSummary,
  getConsumableMasters,
  getCustomerUsageSummary,
  getDefaultStandard,
  getEmployeeUsageSummary,
  getItemUsageSummary,
  getMaterialUsageSummary,
  getRawMaterialMasters,
  getStandardById,
  getStandardUsageSummary,
  getStockPoolCatalogOptions,
  getVendorUsageSummary,
  isConsumablePool
} from '../engine';
import type {
  AssetCategory,
  AssetStatus,
  ConfigSubTab,
  ConsumptionFlag,
  ERPState,
  ItemMaster,
  ItemWeightFlag,
  MaterialStandard,
  OwnershipType,
  ToastType
} from '../types';
import { downloadSpreadsheet, fmtCurr, fmtNum, matchesDateRange, matchesSearch, nextId } from '../utils';

interface ConfigurationsViewProps {
  state: ERPState;
  setState: React.Dispatch<React.SetStateAction<ERPState>>;
  subTab: ConfigSubTab;
  onChangeSubTab: (tab: ConfigSubTab) => void;
  onNotify: (msg: string, type?: ToastType) => void;
  onConfirmAction: (opts: { title: string; message: string; okLabel?: string; onConfirm: () => void }) => void;
  onQuickItem: (code: string) => void;
  onOpenStandardEditor: (mode: 'edit' | 'new', std?: Partial<MaterialStandard>) => void;
  onOpenWizard?: () => void;
  onOpenMaterialLedger?: (poolId: string) => void;
  editingItemCode: string | null;
  setEditingItemCode: (code: string | null) => void;
}

export const ConfigurationsView: React.FC<ConfigurationsViewProps> = ({
  state,
  setState,
  subTab,
  onChangeSubTab,
  onNotify,
  onConfirmAction,
  onQuickItem,
  onOpenStandardEditor,
  onOpenWizard,
  onOpenMaterialLedger,
  editingItemCode,
  setEditingItemCode
}) => {
  // Materials & Consumables forms
  const [newMaterialName, setNewMaterialName] = useState('');
  const [newMaterialUnit, setNewMaterialUnit] = useState<'KG' | 'Pcs'>('KG');
  const [newConsumableName, setNewConsumableName] = useState('');
  const [newConsumableUnit, setNewConsumableUnit] = useState<'Ltr' | 'KG' | 'Pcs'>('Ltr');

  const rawMaterialMasters = useMemo(() => getRawMaterialMasters(state), [state.materials]);
  const consumableMasters = useMemo(() => getConsumableMasters(state), [state.materials]);

  // Material History filters
  const [mhFilters, setMhFilters] = useState<Record<string, string>>({
    dateFrom: '',
    dateTo: '',
    materialName: 'All',
    eventType: 'All',
    search: ''
  });

  // Items state
  const [itemSearch, setItemSearch] = useState('');
  const [itemModeFilter, setItemModeFilter] = useState('All');
  const [itemStdFilter, setItemStdFilter] = useState('All');
  const [showNewItemForm, setShowNewItemForm] = useState(false);

  // Add New Item form
  const [newItemName, setNewItemName] = useState('');
  const [newItemWeight, setNewItemWeight] = useState(0.5);
  const [newItemOwnership, setNewItemOwnership] = useState<OwnershipType>('Party Material');
  const [newItemScope, setNewItemScope] = useState<'Specific Customer' | 'Any Customer'>('Specific Customer');
  const [newItemParty, setNewItemParty] = useState(state.customers[0]?.name || '');
  const [newItemStdId, setNewItemStdId] = useState(
    () => (state.standards.length > 0 ? getDefaultStandard(state).id : '')
  );
  const [newItemRawId, setNewItemRawId] = useState(
    () => state.rawMaterials.find(r => r.unit === 'KG')?.id || state.rawMaterials[0]?.id || ''
  );
  const [newItemRateBasis, setNewItemRateBasis] = useState('Per Pc');
  const [newItemJobRate, setNewItemJobRate] = useState(120);
  const [newItemOwnRate, setNewItemOwnRate] = useState(500);
  const [newItemPieceRate, setNewItemPieceRate] = useState(12);
  const [newItemEmpId, setNewItemEmpId] = useState('');
  const [newItemMachine, setNewItemMachine] = useState('');

  // Trading Items form
  const [editingTrdCode, setEditingTrdCode] = useState<string | null>(null);
  const [trdName, setTrdName] = useState('');
  const [trdUnit, setTrdUnit] = useState('Pcs');
  const [trdPurchaseRate, setTrdPurchaseRate] = useState(0);
  const [trdSaleRate, setTrdSaleRate] = useState(0);
  const [trdWeightKg, setTrdWeightKg] = useState(0);
  const [trdSearch, setTrdSearch] = useState('');

  // Quick-add Raw Material pool inline helper for Item Properties
  const [quickRmTarget, setQuickRmTarget] = useState<'new' | 'edit' | null>(null);
  const [quickRmCatalogKey, setQuickRmCatalogKey] = useState('');
  const [quickRmName, setQuickRmName] = useState('');
  const [quickRmMaterialId, setQuickRmMaterialId] = useState('');
  const [quickRmOwnership, setQuickRmOwnership] = useState<OwnershipType>('Party Material');
  const [quickRmParty, setQuickRmParty] = useState(state.customers[0]?.name || '');
  const [quickRmStdId, setQuickRmStdId] = useState(
    () => (state.standards.length > 0 ? getDefaultStandard(state).id : '')
  );

  const stockPoolCatalog = useMemo(() => getStockPoolCatalogOptions(state), [state]);
  const rawMaterialPoolCatalog = useMemo(
    () =>
      stockPoolCatalog.filter(
        o => o.group === 'Base Materials' || (o.group === 'Existing Pools' && o.category !== 'Consumables')
      ),
    [stockPoolCatalog]
  );

  const sortedRawMaterialPools = useMemo(() => {
    return (state.rawMaterials || [])
      .filter(r => !isConsumablePool(state, r))
      .sort((a, b) => {
        const aKg = a.unit === 'KG' ? 0 : 1;
        const bKg = b.unit === 'KG' ? 0 : 1;
        if (aKg !== bKg) return aKg - bKg;
        return a.name.localeCompare(b.name);
      });
  }, [state]);

  useEffect(() => {
    if (newItemRawId && !sortedRawMaterialPools.some(r => r.id === newItemRawId)) {
      setNewItemRawId(sortedRawMaterialPools[0]?.id || '');
    } else if (!newItemRawId && sortedRawMaterialPools.length > 0) {
      setNewItemRawId(sortedRawMaterialPools[0].id);
    }
  }, [newItemRawId, sortedRawMaterialPools]);

  useEffect(() => {
    if (state.standards.length === 0) {
      if (newItemStdId) setNewItemStdId('');
      if (quickRmStdId) setQuickRmStdId('');
      return;
    }
    const defId = getDefaultStandard(state).id;
    if (!newItemStdId || !state.standards.some(s => s.id === newItemStdId)) {
      setNewItemStdId(defId);
    }
    if (!quickRmStdId || !state.standards.some(s => s.id === quickRmStdId)) {
      setQuickRmStdId(defId);
    }
  }, [state, newItemStdId, quickRmStdId]);

  const machineOptions = useMemo(() => {
    const set = new Set<string>();
    (state.assets || []).forEach(a => {
      if (a.name && a.status !== 'Retired' && (a.category === 'Machinery & Equipment' || a.category === 'Tools & Fixtures')) {
        set.add(a.name);
      }
    });
    state.employees.forEach(e => {
      if (e.machine) set.add(e.machine);
    });
    state.items.forEach(it => {
      if (it.assignedMachine) set.add(it.assignedMachine);
    });
    state.productions.forEach(p => {
      if (p.machine) set.add(p.machine);
    });
    return Array.from(set);
  }, [state.assets, state.employees, state.items, state.productions]);

  // Edit Item draft state
  const editingItem = state.items.find(i => i.code === editingItemCode) || null;
  const [editDraft, setEditDraft] = useState<Partial<ItemMaster> & { syncDownstream?: boolean }>({});

  useEffect(() => {
    if (editingItem) {
      const matchedRm = state.rawMaterials.find(
        r =>
          r.id === editingItem.linkedRawMaterialId ||
          (editingItem.linkedRawMaterial &&
            r.name.toLowerCase() === editingItem.linkedRawMaterial.toLowerCase())
      );
      setEditDraft({
        ...editingItem,
        linkedRawMaterialId:
          matchedRm?.id ||
          editingItem.linkedRawMaterialId ||
          (editingItem.linkedRawMaterial ? '__LEGACY_KEEP__' : ''),
        syncDownstream: true
      });
    }
  }, [editingItem, state.rawMaterials]);

  // Customers form
  const [editingCustId, setEditingCustId] = useState<string | null>(null);
  const [custName, setCustName] = useState('');
  const [custPhone, setCustPhone] = useState('');
  const [custCity, setCustCity] = useState('Gujrat');
  const [custOpening, setCustOpening] = useState(0);

  // Vendors form
  const [editingVendId, setEditingVendId] = useState<string | null>(null);
  const [vendName, setVendName] = useState('');
  const [vendCat, setVendCat] = useState('Raw Material');
  const [vendPhone, setVendPhone] = useState('');
  const [vendOpening, setVendOpening] = useState(0);

  // Accounts form
  const [editingAccId, setEditingAccId] = useState<string | null>(null);
  const [accName, setAccName] = useState('');
  const [accType, setAccType] = useState<'Cash' | 'Bank'>('Bank');
  const [accNo, setAccNo] = useState('');
  const [accOpening, setAccOpening] = useState(0);

  // Employees form
  const [editingEmpId, setEditingEmpId] = useState<string | null>(null);
  const [empName, setEmpName] = useState('');
  const [empRole, setEmpRole] = useState('Die-Casting Operator');
  const [empMachine, setEmpMachine] = useState('Die Casting KDK-150');
  const [empWageType, setEmpWageType] = useState<'Piece-Rate' | 'Daily Wage' | 'Monthly Salary'>('Daily Wage');
  const [empRate, setEmpRate] = useState(1200);
  const [empLoan, setEmpLoan] = useState(0);

  // Expenses master form
  const [expCatName, setExpCatName] = useState('');
  const [expCatAllocType, setExpCatAllocType] = useState('Factory Overhead (Allocatable)');
  const [expCatCostCenter, setExpCatCostCenter] = useState('Factory Floor');
  const [expCatNotes, setExpCatNotes] = useState('');
  const [editingExpCatId, setEditingExpCatId] = useState<string | null>(null);
  const [expCatSearch, setExpCatSearch] = useState('');

  // Assets master form
  const [assetName, setAssetName] = useState('');
  const [assetCategory, setAssetCategory] = useState<AssetCategory | string>('Machinery & Equipment');
  const [assetPurchaseDate, setAssetPurchaseDate] = useState(new Date().toISOString().slice(0, 10));
  const [assetValue, setAssetValue] = useState<string>('');
  const [assetLocation, setAssetLocation] = useState('');
  const [assetSerial, setAssetSerial] = useState('');
  const [assetStatus, setAssetStatus] = useState<AssetStatus>('Active');
  const [assetNotes, setAssetNotes] = useState('');
  const [editingAssetId, setEditingAssetId] = useState<string | null>(null);
  const [assetSearch, setAssetSearch] = useState('');
  const [assetCatFilter, setAssetCatFilter] = useState('All');

  const pendingFlags = useMemo(
    () => (state.consumptionFlags || []).filter(f => f.status === 'Pending'),
    [state.consumptionFlags]
  );

  const pendingWeightFlags = useMemo(
    () => (state.itemWeightFlags || []).filter(f => f.status === 'Pending'),
    [state.itemWeightFlags]
  );

  const tabs: Array<{ id: ConfigSubTab; label: string; icon: React.FC<{ className?: string }>; badge?: number }> = [
    { id: 'materials', label: 'Materials', icon: Layers },
    { id: 'standards', label: 'Live Consumption', icon: Sliders, badge: pendingFlags.length || undefined },
    { id: 'material_history', label: 'Material History', icon: History },
    { id: 'items', label: 'Item Properties', icon: PlusCircle, badge: pendingWeightFlags.length || undefined },
    { id: 'trading_items', label: 'Trading Items', icon: ShoppingBag },
    { id: 'customers', label: 'Customers', icon: Users },
    { id: 'vendors', label: 'Vendors', icon: Truck },
    { id: 'accounts', label: 'Cash & Banks', icon: Landmark },
    { id: 'employees', label: 'Employees', icon: UserCheck },
    { id: 'expenses', label: 'Expenses', icon: Receipt },
    { id: 'assets', label: 'Assets', icon: Wrench }
  ];

  // ---------------------------------------------------------------------------
  // Handlers: Materials & Standards
  // ---------------------------------------------------------------------------
  const handleAddMaterial = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newMaterialName.trim();
    if (!clean) {
      onNotify('Please enter a raw material name.', 'error');
      return;
    }
    if (state.materials.some(m => m.name.toLowerCase() === clean.toLowerCase())) {
      onNotify(`Material "${clean}" already exists.`, 'error');
      return;
    }
    const matId = nextId('MAT', rawMaterialMasters);
    const nowDate = new Date().toISOString().slice(0, 10);
    const nowTs = new Date().toISOString().slice(0, 16).replace('T', ' ');
    setState(prev => ({
      ...prev,
      materials: [...prev.materials, { id: matId, name: clean, kind: 'Raw Material', unit: newMaterialUnit }],
      materialHistory: [
        {
          id: nextId('MH', prev.materialHistory),
          date: nowDate,
          timestamp: nowTs,
          materialId: matId,
          materialName: clean,
          eventType: 'Raw Material Added',
          standardId: '',
          details: `Added base raw material "${clean}" (${matId}, ${newMaterialUnit})`
        },
        ...prev.materialHistory
      ]
    }));
    onNotify(`Raw material "${clean}" (${matId}) saved. Click its name to link consumables & define its standard.`, 'success');
    setNewMaterialName('');
  };

  const handleAddConsumable = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newConsumableName.trim();
    if (!clean) {
      onNotify('Please enter a consumable name.', 'error');
      return;
    }
    if (state.materials.some(m => m.name.toLowerCase() === clean.toLowerCase())) {
      onNotify(`"${clean}" already exists in Materials / Consumables.`, 'error');
      return;
    }
    const conId = nextId('CON', consumableMasters);
    const nowDate = new Date().toISOString().slice(0, 10);
    const nowTs = new Date().toISOString().slice(0, 16).replace('T', ' ');
    setState(prev => ({
      ...prev,
      materials: [...prev.materials, { id: conId, name: clean, kind: 'Consumable', unit: newConsumableUnit }],
      materialHistory: [
        {
          id: nextId('MH', prev.materialHistory),
          date: nowDate,
          timestamp: nowTs,
          materialId: conId,
          materialName: clean,
          eventType: 'Consumable Added',
          standardId: '',
          details: `Added consumable "${clean}" (${conId}, ${newConsumableUnit})`
        },
        ...prev.materialHistory
      ]
    }));
    onNotify(`Consumable "${clean}" (${conId}) added. You can now link it to base material standards.`, 'success');
    setNewConsumableName('');
  };

  const handleDeleteMaterial = (matId: string) => {
    const mat = state.materials.find(m => m.id === matId);
    if (!mat) return;
    const usage = getMaterialUsageSummary(state, mat);
    if (usage.totalEntries > 0) {
      onNotify(
        `Cannot remove "${mat.name}" — referenced in ${usage.breakdown.join(', ')}.`,
        'error'
      );
      return;
    }
    onConfirmAction({
      title: `Remove Material ${mat.name}?`,
      message: `No standards, items, or stock pools depend on ${mat.name}. Remove it permanently?`,
      okLabel: 'Remove Material',
      onConfirm: () => {
        const nowDate = new Date().toISOString().slice(0, 10);
        const nowTs = new Date().toISOString().slice(0, 16).replace('T', ' ');
        setState(prev => ({
          ...prev,
          materials: prev.materials.filter(m => m.id !== matId),
          materialHistory: [
            {
              id: nextId('MH', prev.materialHistory),
              date: nowDate,
              timestamp: nowTs,
              materialId: mat.id,
              materialName: mat.name,
              eventType: 'Material Removed',
              standardId: '',
              details: `Removed unused material "${mat.name}" (${mat.id})`
            },
            ...prev.materialHistory
          ]
        }));
        onNotify(`Material ${mat.name} removed.`, 'info');
      }
    });
  };

  const handleDeleteStandard = (std: MaterialStandard) => {
    const usage = getStandardUsageSummary(state, std);
    if (usage.totalEntries > 0) {
      onNotify(
        `Cannot delete "${std.id}" (${std.material}) — referenced in ${usage.breakdown.join(', ')}.`,
        'error'
      );
      return;
    }
    onConfirmAction({
      title: `Delete Standard ${std.id}?`,
      message: `Remove ${std.id} (${std.material} · ${std.processType}) permanently?${
        std.isDefault ? ' Another remaining standard will automatically become the default.' : ''
      }`,
      okLabel: 'Delete Standard',
      onConfirm: () => {
        const nowDate = new Date().toISOString().slice(0, 10);
        const nowTs = new Date().toISOString().slice(0, 16).replace('T', ' ');
        setState(prev => {
          let nextStds = prev.standards.filter(s => s.id !== std.id);
          if (nextStds.length > 0 && !nextStds.some(s => s.isDefault)) {
            nextStds = nextStds.map((s, idx) => (idx === 0 ? { ...s, isDefault: true } : s));
          }
          const summaryStr = `Deleted standard ${std.id} (${std.material} · ${std.processType})`;
          return {
            ...prev,
            standards: nextStds,
            consumptionFlags: (prev.consumptionFlags || []).filter(f => f.standardId !== std.id),
            standardLogs: [
              {
                id: nextId('SLOG', prev.standardLogs),
                date: nowDate,
                timestamp: nowTs,
                action: 'Deleted',
                standardId: std.id,
                materialId: std.materialId || '',
                material: std.material,
                processType: std.processType,
                changeSummary: summaryStr
              },
              ...prev.standardLogs
            ],
            materialHistory: [
              {
                id: nextId('MH', prev.materialHistory),
                date: nowDate,
                timestamp: nowTs,
                materialId: std.materialId || '',
                materialName: std.material,
                eventType: 'Standard Deleted',
                standardId: std.id,
                details: summaryStr
              },
              ...prev.materialHistory
            ]
          };
        });
        onNotify(`Standard ${std.id} (${std.material}) deleted.`, 'info');
      }
    });
  };

  const handleResolveFlag = (flag: ConsumptionFlag, decision: 'update' | 'skip') => {
    const targetStd = getStandardById(state, flag.standardId);
    let errMsg = '';
    setState(prev => {
      const res = resolveConsumptionFlag(prev, flag.id, decision);
      if (!res.ok) {
        errMsg = res.error;
        return prev;
      }
      return res.state;
    });
    if (errMsg) {
      onNotify(errMsg, 'error');
      return;
    }
    onNotify(
      decision === 'update'
        ? `Updated ${targetStd.id} ${flag.materialName} standard to ${flag.suggestedLiveRate} ${flag.rateLabel}.`
        : `Skipped flag ${flag.id}; current standard kept.`,
      decision === 'update' ? 'success' : 'info'
    );
  };

  const handleResolveWeightFlag = (flag: ItemWeightFlag, decision: 'update' | 'dismiss') => {
    let errMsg = '';
    setState(prev => {
      const res = resolveItemWeightFlag(prev, flag.id, decision);
      if (!res.ok) {
        errMsg = res.error;
        return prev;
      }
      return res.state;
    });
    if (errMsg) {
      onNotify(errMsg, 'error');
      return;
    }
    onNotify(
      decision === 'update'
        ? `Updated ${flag.itemName} (${flag.itemCode}) unit weight to ${flag.suggestedUnitWeightKg} kg/pc.`
        : `Dismissed weight notification ${flag.id} for ${flag.itemName}.`,
      decision === 'update' ? 'success' : 'info'
    );
  };

  // ---------------------------------------------------------------------------
  // Handlers: Items
  // ---------------------------------------------------------------------------
  const nextItemCodePreview = nextId('ITM', state.items, 'code');
  const nextJwPreview = nextId('JW', state.items, 'jobWorkId');

  const handleAddItem = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = newItemName.trim();
    if (!cleanName) {
      onNotify('Please enter an item name.', 'error');
      return;
    }
    if ((Number(newItemWeight) || 0) <= 0) {
      onNotify('Unit weight must be positive.', 'error');
      return;
    }
    const rm = state.rawMaterials.find(r => r.id === newItemRawId);
    const effParty =
      newItemOwnership === 'Own Material'
        ? 'Internal'
        : newItemScope === 'Any Customer'
          ? 'Any Customer'
          : newItemParty || state.customers[0]?.name || '';

    const itemCode = nextId('ITM', state.items, 'code');
    const jwId = nextId('JW', state.items, 'jobWorkId');
    const assignedEmp = state.employees.find(emp => emp.id === newItemEmpId);

    setState(prev => ({
      ...prev,
      items: [
        ...prev.items,
        {
          code: itemCode,
          jobWorkId: jwId,
          name: cleanName,
          category: 'Finished Good',
          unitWeightKg: Number(newItemWeight),
          rateBasis: newItemRateBasis,
          defaultJobRate: Number(newItemJobRate) || 0,
          defaultOwnRate: Number(newItemOwnRate) || 0,
          pieceRate: Number(newItemPieceRate) || 0,
          standardId: newItemStdId || (prev.standards.length > 0 ? getDefaultStandard(prev).id : ''),
          linkedRawMaterialId: rm?.id || '',
          linkedRawMaterial: rm?.name || '',
          ownershipType: newItemOwnership,
          customerScope: newItemOwnership === 'Own Material' ? 'Any Customer' : newItemScope,
          partyName: effParty,
          assignedEmployeeId: assignedEmp?.id || '',
          assignedEmployeeName: assignedEmp?.name || '',
          assignedMachine: newItemMachine.trim() || assignedEmp?.machine || ''
        }
      ]
    }));
    onNotify(`Item ${itemCode} (${jwId} — ${cleanName}) added.`, 'success');
    setNewItemName('');
    setNewItemPieceRate(12);
    setNewItemEmpId('');
    setNewItemMachine('');
    setShowNewItemForm(false);
  };

  const handleSaveItemEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingItem) return;
    const cleanName = String(editDraft.name || '').trim();
    const nextWt = Number(editDraft.unitWeightKg) || 0;
    if (!cleanName || nextWt <= 0) {
      onNotify('Item name and positive unit weight are required.', 'error');
      return;
    }
    const usage = getItemUsageSummary(state, editingItem);
    const wtChanged = Math.abs(nextWt - editingItem.unitWeightKg) > 0.0001;
    const ownerChanged = editDraft.ownershipType !== editingItem.ownershipType;
    const partyChanged = editDraft.partyName !== editingItem.partyName;

    const applyUpdate = () => {
      const selectedRawId = String(editDraft.linkedRawMaterialId || '');
      const rm =
        selectedRawId && selectedRawId !== '__LEGACY_KEEP__'
          ? state.rawMaterials.find(r => r.id === selectedRawId)
          : undefined;
      const nextRawId =
        selectedRawId === '__LEGACY_KEEP__'
          ? editingItem.linkedRawMaterialId || ''
          : selectedRawId
            ? rm?.id || selectedRawId
            : '';
      const nextRawName =
        selectedRawId === '__LEGACY_KEEP__'
          ? editingItem.linkedRawMaterial || ''
          : selectedRawId
            ? rm?.name || ''
            : '';
      const nextOwn = (editDraft.ownershipType || editingItem.ownershipType) as OwnershipType;
      const nextScope =
        nextOwn === 'Own Material'
          ? 'Any Customer'
          : (editDraft.customerScope || editingItem.customerScope) as 'Specific Customer' | 'Any Customer';
      const nextParty =
        nextOwn === 'Own Material'
          ? 'Internal'
          : nextScope === 'Any Customer'
            ? 'Any Customer'
            : editDraft.partyName || editingItem.partyName;

      const editedEmp = state.employees.find(emp => emp.id === editDraft.assignedEmployeeId);

      setState(prev => ({
        ...prev,
        items: prev.items.map(it =>
          it.code === editingItem.code
            ? {
                ...it,
                name: cleanName,
                unitWeightKg: nextWt,
                rateBasis: editDraft.rateBasis || it.rateBasis,
                defaultJobRate: Number(editDraft.defaultJobRate ?? it.defaultJobRate),
                defaultOwnRate: Number(editDraft.defaultOwnRate ?? it.defaultOwnRate),
                pieceRate: Number(editDraft.pieceRate ?? it.pieceRate ?? 0),
                standardId: editDraft.standardId || it.standardId,
                linkedRawMaterialId: nextRawId,
                linkedRawMaterial: nextRawName,
                ownershipType: nextOwn,
                customerScope: nextScope,
                partyName: nextParty,
                assignedEmployeeId: editedEmp?.id || '',
                assignedEmployeeName: editedEmp?.name || '',
                assignedMachine: String(editDraft.assignedMachine || '').trim()
              }
            : it
        ),
        finishedGoods: editDraft.syncDownstream
          ? prev.finishedGoods.map(fg =>
              fg.itemCode === editingItem.code ? { ...fg, itemName: cleanName, unitWeightKg: nextWt } : fg
            )
          : prev.finishedGoods,
        unitCosts: editDraft.syncDownstream
          ? prev.unitCosts.map(c =>
              c.itemCode === editingItem.code || c.itemCode === `${editingItem.code}-OWN`
                ? {
                    ...c,
                    itemName: c.itemCode.endsWith('-OWN') ? `${cleanName} (Own Metal)` : cleanName,
                    unitWeightKg: nextWt,
                    standardId: editDraft.standardId || c.standardId
                  }
                : c
            )
          : prev.unitCosts,
        itemWeightFlags: wtChanged
          ? (prev.itemWeightFlags || []).map(f =>
              f.status === 'Pending' && f.itemCode === editingItem.code
                ? { ...f, status: 'Updated' as const, resolvedAt: new Date().toISOString().slice(0, 16).replace('T', ' ') }
                : f
            )
          : prev.itemWeightFlags
      }));
      onNotify(`Item ${editingItem.code} updated.`, 'success');
      setEditingItemCode(null);
    };

    if (usage.totalLinks > 0 && (wtChanged || ownerChanged || partyChanged)) {
      onConfirmAction({
        title: `Confirm Sensitive Edit on ${editingItem.code}`,
        message: `${editingItem.code} has ${usage.prodCount} batch(es), ${fmtNum(usage.fgPcs)} FG pcs, and ${usage.saleCount} sale(s). Changing unit weight, ownership, or party affects future weight checks. Save changes?`,
        okLabel: 'Save Changes',
        onConfirm: applyUpdate
      });
    } else {
      applyUpdate();
    }
  };

  const handleDeleteUnusedItem = (item: ItemMaster) => {
    const usage = getItemUsageSummary(state, item);
    if (usage.totalLinks > 0) {
      onNotify('Only items with zero production, stock, or sales activity can be deleted.', 'error');
      return;
    }
    onConfirmAction({
      title: `Delete Unused Item ${item.code}?`,
      message: `Remove "${item.name}" (${item.jobWorkId}) from Item Master?`,
      okLabel: 'Delete Item',
      onConfirm: () => {
        setState(prev => ({
          ...prev,
          items: prev.items.filter(i => i.code !== item.code),
          unitCosts: prev.unitCosts.filter(c => c.itemCode !== item.code && c.itemCode !== `${item.code}-OWN`)
        }));
        setEditingItemCode(null);
        onNotify(`Deleted item ${item.code}.`, 'info');
      }
    });
  };

  const filteredItems = useMemo(() => {
    return state.items.filter(it => {
      if (it.category === 'Trading Item') return false;
      const matchMode = itemModeFilter === 'All' || it.ownershipType === itemModeFilter;
      const matchStd =
        itemStdFilter === 'All' ||
        (it.standardId || (state.standards.length > 0 ? getDefaultStandard(state).id : '')) === itemStdFilter;
      const matchTxt = matchesSearch(itemSearch, [it.code, it.jobWorkId, it.name, it.partyName, it.linkedRawMaterial]);
      return matchMode && matchStd && matchTxt;
    });
  }, [state, itemModeFilter, itemStdFilter, itemSearch]);

  const filteredMh = useMemo(() => {
    return (state.materialHistory || []).filter(
      h =>
        matchesDateRange(h.date, mhFilters.dateFrom, mhFilters.dateTo) &&
        (mhFilters.materialName === 'All' || h.materialName === mhFilters.materialName) &&
        (mhFilters.eventType === 'All' || h.eventType === mhFilters.eventType) &&
        matchesSearch(mhFilters.search, [h.id, h.materialName, h.eventType, h.standardId, h.details])
    );
  }, [state.materialHistory, mhFilters]);

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-xl border border-slate-200 p-2 shadow-xs flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {tabs.map(t => {
            const Icon = t.icon;
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => onChangeSubTab(t.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg transition whitespace-nowrap shrink-0 ${
                  active ? 'bg-slatebrand-700 text-white shadow-xs' : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{t.label}</span>
                {t.badge ? (
                  <span className="ml-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-500 text-white">
                    {t.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
        {onOpenWizard && (
          <button
            type="button"
            onClick={onOpenWizard}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slatebrand-800 bg-slatebrand-50 hover:bg-slatebrand-100 border border-slatebrand-200 rounded-lg transition whitespace-nowrap shrink-0"
          >
            <ListChecks className="w-3.5 h-3.5" />
            <span>Step-by-Step Setup Wizard</span>
          </button>
        )}
      </div>

      {/* MATERIALS TAB */}
      {subTab === 'materials' && (
        <div className="space-y-6">
          {/* Separate Add Forms: Base Raw Material vs Consumables */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 bg-slate-50">
                <h3 className="text-sm font-bold text-slate-900">1. Add Base Raw Material / Alloy</h3>
                <p className="text-xs text-slate-500">
                  Register metals or sheets (e.g. Silver Alloy, Brass, CRCA Steel Sheet) used as primary production input.
                </p>
              </div>
              <form onSubmit={handleAddMaterial} className="p-5 flex flex-wrap items-end gap-3">
                <div className="flex-1 min-w-[200px]">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Raw Material Name *</label>
                  <input
                    type="text"
                    value={newMaterialName}
                    onChange={e => setNewMaterialName(e.target.value)}
                    placeholder="e.g. Steel Sheet (CRCA) or Brass Alloy"
                    required
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <div className="w-28">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Unit</label>
                  <select
                    value={newMaterialUnit}
                    onChange={e => setNewMaterialUnit(e.target.value as 'KG' | 'Pcs')}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="KG">KG</option>
                    <option value="Pcs">Pcs</option>
                  </select>
                </div>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slatebrand-700 hover:bg-slatebrand-800 rounded-lg shadow-xs whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add Raw Material</span>
                </button>
              </form>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 bg-slate-50">
                <h3 className="text-sm font-bold text-slate-900">2. Add Process Consumable</h3>
                <p className="text-xs text-slate-500">
                  Register oils, crucibles, fluxes, or tooling worn during production — linked to base materials inside Standards.
                </p>
              </div>
              <form onSubmit={handleAddConsumable} className="p-5 flex flex-wrap items-end gap-3">
                <div className="flex-1 min-w-[200px]">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Consumable Name *</label>
                  <input
                    type="text"
                    value={newConsumableName}
                    onChange={e => setNewConsumableName(e.target.value)}
                    placeholder="e.g. Furnace Oil, Lube Oil, Flux, Crucible"
                    required
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <div className="w-28">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Unit</label>
                  <select
                    value={newConsumableUnit}
                    onChange={e => setNewConsumableUnit(e.target.value as 'Ltr' | 'KG' | 'Pcs')}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="Ltr">Ltr</option>
                    <option value="KG">KG</option>
                    <option value="Pcs">Pcs</option>
                  </select>
                </div>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg shadow-xs whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add Consumable</span>
                </button>
              </form>
            </div>
          </div>

          {/* Separate Directories: Base Raw Materials & Process Consumables */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-sm text-slate-900">
                  Base Raw Materials Directory ({rawMaterialMasters.length})
                </span>
                <button
                  type="button"
                  onClick={() => onOpenStandardEditor('new')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slatebrand-700 hover:bg-slatebrand-800 rounded-lg shadow-xs transition"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>New Standard</span>
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-3 font-semibold">ID</th>
                      <th className="px-4 py-3 font-semibold">Raw Material</th>
                      <th className="px-4 py-3 font-semibold">Linked Standard(s)</th>
                      <th className="px-4 py-3 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {rawMaterialMasters.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-4 py-6 text-center text-slate-500">
                          No base raw materials added yet. Add a raw material above to create standards.
                        </td>
                      </tr>
                    ) : (
                      rawMaterialMasters.map(mat => {
                        const usage = getMaterialUsageSummary(state, mat);
                        const linkedStds = state.standards.filter(
                          s => s.materialId === mat.id || s.material.toLowerCase() === mat.name.toLowerCase()
                        );
                        const primaryStd = linkedStds[0];
                        const matchingPools = (state.rawMaterials || []).filter(
                          r =>
                            !isConsumablePool(state, r) &&
                            (r.materialId === mat.id ||
                              r.name.trim().toLowerCase() === mat.name.trim().toLowerCase() ||
                              linkedStds.some(s => s.id === r.standardId))
                        );
                        return (
                          <tr key={mat.id} className="hover:bg-slate-50">
                            <td className="px-4 py-3 font-mono font-bold text-slatebrand-700 whitespace-nowrap">
                              {mat.id}
                              <div className="text-[10px] font-normal text-slate-500">{mat.unit || 'KG'}</div>
                            </td>
                            <td className="px-4 py-3">
                              <button
                                type="button"
                                onClick={() => {
                                  if (matchingPools.length > 0 && onOpenMaterialLedger) {
                                    onOpenMaterialLedger(matchingPools[0].id);
                                  } else if (primaryStd) {
                                    onOpenStandardEditor('edit', primaryStd);
                                  } else {
                                    onOpenStandardEditor('new', { material: mat.name, materialId: mat.id });
                                  }
                                }}
                                title={
                                  matchingPools.length > 0
                                    ? `Open Stock Ledger for ${mat.name}`
                                    : `Define Standard for ${mat.name}`
                                }
                                className="inline-flex items-center gap-1.5 font-bold text-slatebrand-700 hover:underline text-left"
                              >
                                <span>{mat.name}</span>
                                {matchingPools.length > 0 && <BookOpen className="w-3.5 h-3.5 opacity-65 shrink-0" />}
                              </button>
                              {matchingPools.length > 0 && onOpenMaterialLedger && (
                                <div className="flex flex-wrap gap-1 mt-1">
                                  {matchingPools.map(mp => (
                                    <button
                                      key={mp.id}
                                      type="button"
                                      onClick={() => onOpenMaterialLedger(mp.id)}
                                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slatebrand-50 hover:bg-slatebrand-100 text-slatebrand-800 border border-slatebrand-200 text-[10px] font-medium"
                                    >
                                      <span>
                                        {mp.name} ({mp.ownershipType === 'Party Material' ? mp.partyName : 'Own'})
                                      </span>
                                    </button>
                                  ))}
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex flex-wrap items-center gap-1.5">
                                {linkedStds.length === 0 ? (
                                  <button
                                    type="button"
                                    onClick={() => onOpenStandardEditor('new', { material: mat.name, materialId: mat.id })}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100 font-semibold"
                                  >
                                    <Plus className="w-3 h-3" />
                                    <span>Add Standard</span>
                                  </button>
                                ) : (
                                  linkedStds.map(s => (
                                    <button
                                      key={s.id}
                                      type="button"
                                      onClick={() => onOpenStandardEditor('edit', s)}
                                      title={`Review or edit ${s.id} (${s.processType})`}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 hover:bg-slatebrand-50 text-slate-800 hover:text-slatebrand-800 border border-slate-200 hover:border-slatebrand-300 font-mono transition"
                                    >
                                      <span>{s.id} ({s.processType})</span>
                                      <Pencil className="w-2.5 h-2.5 opacity-70" />
                                    </button>
                                  ))
                                )}
                              </div>
                            </td>
                            <td className="px-4 py-3 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => onOpenStandardEditor('new', { material: mat.name, materialId: mat.id })}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-slatebrand-700 bg-slatebrand-50 hover:bg-slatebrand-100 border border-slatebrand-200 rounded-lg"
                                >
                                  <Plus className="w-3 h-3" />
                                  <span>Std</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteMaterial(mat.id)}
                                  title={
                                    usage.totalEntries > 0
                                      ? `Referenced in: ${usage.breakdown.join(', ')}`
                                      : `Remove ${mat.name}`
                                  }
                                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-lg ${
                                    usage.totalEntries === 0
                                      ? 'text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200'
                                      : 'text-rose-700/50 bg-rose-50/60 border border-rose-100'
                                  }`}
                                >
                                  <Trash2 className="w-3 h-3" />
                                  <span>Remove</span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="lg:col-span-5 bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
                <span className="font-bold text-sm text-slate-900">
                  Process Consumables Directory ({consumableMasters.length})
                </span>
                <span className="text-[11px] text-slate-500">Allocated when physically consumed</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-3 font-semibold">ID</th>
                      <th className="px-4 py-3 font-semibold">Consumable</th>
                      <th className="px-4 py-3 font-semibold">Unit</th>
                      <th className="px-4 py-3 font-semibold text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {consumableMasters.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-4 py-6 text-center text-slate-500">
                          No consumables added yet. Add Furnace Oil, Lube Oil, Crucibles, or Flux above.
                        </td>
                      </tr>
                    ) : (
                      consumableMasters.map(con => {
                        const usage = getMaterialUsageSummary(state, con);
                        const matchingConsPools = (state.rawMaterials || []).filter(
                          r =>
                            isConsumablePool(state, r) &&
                            (r.materialId === con.id ||
                              r.name.trim().toLowerCase() === con.name.trim().toLowerCase() ||
                              r.name.toLowerCase().includes(con.name.trim().toLowerCase()))
                        );
                        return (
                          <tr key={con.id} className="hover:bg-slate-50">
                            <td className="px-4 py-3 font-mono font-bold text-amber-700 whitespace-nowrap">{con.id}</td>
                            <td className="px-4 py-3">
                              <button
                                type="button"
                                onClick={() => {
                                  if (matchingConsPools.length > 0 && onOpenMaterialLedger) {
                                    onOpenMaterialLedger(matchingConsPools[0].id);
                                  } else {
                                    onNotify(
                                      `No stock pool found for "${con.name}" yet. Add one in Consumable Items Inventory to open its ledger.`,
                                      'info'
                                    );
                                  }
                                }}
                                title={
                                  matchingConsPools.length > 0
                                    ? `Open Stock Ledger for ${con.name}`
                                    : `No stock pool for ${con.name} yet`
                                }
                                className={`inline-flex items-center gap-1.5 font-semibold text-left ${
                                  matchingConsPools.length > 0
                                    ? 'text-amber-800 hover:text-amber-950 hover:underline'
                                    : 'text-slate-800 hover:text-slate-950'
                                }`}
                              >
                                <span>{con.name}</span>
                                {matchingConsPools.length > 0 && <BookOpen className="w-3.5 h-3.5 opacity-65 shrink-0" />}
                              </button>
                              {matchingConsPools.length > 0 && onOpenMaterialLedger && (
                                <div className="flex flex-wrap gap-1 mt-1">
                                  {matchingConsPools.map(mp => (
                                    <button
                                      key={mp.id}
                                      type="button"
                                      onClick={() => onOpenMaterialLedger(mp.id)}
                                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 text-[10px] font-medium"
                                    >
                                      <span>
                                        {mp.name} ({fmtNum(mp.qty, 1)} {mp.unit})
                                      </span>
                                    </button>
                                  ))}
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-3 font-mono text-slate-700">{con.unit || 'Ltr'}</td>
                            <td className="px-4 py-3 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => handleDeleteMaterial(con.id)}
                                title={
                                  usage.totalEntries > 0
                                    ? `Referenced in: ${usage.breakdown.join(', ')}`
                                    : `Remove ${con.name}`
                                }
                                className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-lg ${
                                  usage.totalEntries === 0
                                    ? 'text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200'
                                    : 'text-rose-700/50 bg-rose-50/60 border border-rose-100'
                                }`}
                              >
                                <Trash2 className="w-3 h-3" />
                                <span>Remove</span>
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Configured Material &amp; Process Standards ({state.standards.length})
                </h3>
                <p className="text-xs text-slate-500">
                  Shows base materials, batch basis weight, and manufacturing wastage % norms.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onOpenStandardEditor('new')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slatebrand-700 hover:bg-slatebrand-800 rounded-lg shadow-xs transition"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Standard</span>
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Standard ID</th>
                    <th className="px-4 py-3 font-semibold">Base Material &amp; Process</th>
                    <th className="px-4 py-3 font-semibold text-right">Batch Basis</th>
                    <th className="px-4 py-3 font-semibold text-right">Wastage %</th>
                    <th className="px-4 py-3 font-semibold">Notes</th>
                    <th className="px-4 py-3 font-semibold text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {state.standards.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                        No Material &amp; Process Standards configured yet. Add a base raw material above and click{' '}
                        <strong>+ Add Standard</strong>.
                      </td>
                    </tr>
                  ) : (
                    state.standards.map(std => {
                      const stdUsage = getStandardUsageSummary(state, std);
                      const canDeleteStd = stdUsage.totalEntries === 0;
                      const deleteTitle =
                        stdUsage.totalEntries > 0
                          ? `Referenced in: ${stdUsage.breakdown.join(', ')}`
                          : `Delete ${std.id}`;
                      return (
                        <tr key={std.id} className="hover:bg-slate-50">
                          <td className="px-4 py-3 whitespace-nowrap">
                            <span className="font-mono font-bold text-slatebrand-700">{std.id}</span>
                            {std.isDefault && (
                              <span className="ml-1.5 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10px] font-bold">
                                Default
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <div className="font-bold text-slate-900">{std.material}</div>
                            <div className="text-[11px] text-slate-500">{std.processType}</div>
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                            {fmtNum(std.batchBasisKg)} kg
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                            {Number(std.wastagePct).toFixed(1)}%
                          </td>
                          <td className="px-4 py-3 text-slate-600 max-w-[240px] truncate" title={std.notes}>
                            {std.notes || '—'}
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => onOpenStandardEditor('edit', std)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg transition"
                              >
                                <Pencil className="w-3 h-3" />
                                <span>Review / Edit</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteStandard(std)}
                                title={deleteTitle}
                                className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-lg transition ${
                                  canDeleteStd
                                    ? 'text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200'
                                    : 'text-rose-700/50 bg-rose-50/60 hover:bg-rose-50 border border-rose-100'
                                }`}
                              >
                                <Trash2 className="w-3 h-3" />
                                <span>Delete</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* STANDARDS TAB */}
      {subTab === 'standards' && (
        <div className="space-y-6">
          {pendingFlags.length > 0 && (
            <div className="bg-amber-50 border border-amber-300 rounded-xl overflow-hidden shadow-xs">
              <div className="px-5 py-3.5 border-b border-amber-200 flex items-center gap-2">
                <Flag className="w-4 h-4 text-amber-700" />
                <div>
                  <h3 className="text-sm font-bold text-amber-950">
                    Pending Live Consumption Rate Flags ({pendingFlags.length})
                  </h3>
                  <p className="text-xs text-amber-900">
                    Dip-stick &amp; physical stock checks detected actual consumable burn diverging from configured norms.
                  </p>
                </div>
              </div>
              <div className="divide-y divide-amber-200 bg-white">
                {pendingFlags.map(f => (
                  <div key={f.id} className="p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div>
                      <div className="font-mono font-bold text-slatebrand-700">
                        {f.id} · {f.recId} ({f.date})
                      </div>
                      <div className="font-semibold text-slate-900 mt-0.5">
                        {f.materialName}: Configured <strong>{f.currentDefaultRate}</strong> vs Live Reconciled{' '}
                        <strong className="text-amber-800">{f.suggestedLiveRate}</strong> {f.rateLabel}
                      </div>
                      <div className="text-slate-500">{f.reason}</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleResolveFlag(f, 'update')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Update Default Rate</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleResolveFlag(f, 'skip')}
                        className="px-3 py-1.5 font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                      >
                        Skip
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Configured Material &amp; Process Standards ({state.standards.length})
                </h3>
                <p className="text-xs text-slate-500">
                  Review configured base material wastage % and process standards, or click Review / Edit to adjust any standard. Consumables are allocated when physically empty in Production.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onOpenStandardEditor('new')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slatebrand-700 hover:bg-slatebrand-800 rounded-lg shadow-xs transition"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Standard</span>
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Standard ID</th>
                    <th className="px-4 py-3 font-semibold">Base Material &amp; Process</th>
                    <th className="px-4 py-3 font-semibold text-right">Batch Basis</th>
                    <th className="px-4 py-3 font-semibold text-right">Wastage %</th>
                    <th className="px-4 py-3 font-semibold">Notes</th>
                    <th className="px-4 py-3 font-semibold text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {state.standards.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                        No Material &amp; Process Standards configured yet. Click <strong>+ Add Standard</strong> to create your first standard.
                      </td>
                    </tr>
                  ) : (
                    state.standards.map(std => {
                      const stdUsage = getStandardUsageSummary(state, std);
                      const canDeleteStd = stdUsage.totalEntries === 0;
                      const deleteTitle =
                        stdUsage.totalEntries > 0
                          ? `Referenced in: ${stdUsage.breakdown.join(', ')}`
                          : `Delete ${std.id}`;
                      return (
                        <tr key={std.id} className="hover:bg-slate-50">
                          <td className="px-4 py-3 whitespace-nowrap">
                            <span className="font-mono font-bold text-slatebrand-700">{std.id}</span>
                            {std.isDefault && (
                              <span className="ml-1.5 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10px] font-bold">
                                Default
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <div className="font-bold text-slate-900">{std.material}</div>
                            <div className="text-[11px] text-slate-500">{std.processType}</div>
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                            {fmtNum(std.batchBasisKg)} kg
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                            {Number(std.wastagePct).toFixed(1)}%
                          </td>
                          <td className="px-4 py-3 text-slate-600 max-w-[240px] truncate" title={std.notes}>
                            {std.notes || '—'}
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => onOpenStandardEditor('edit', std)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg transition"
                              >
                                <Pencil className="w-3 h-3" />
                                <span>Review / Edit</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteStandard(std)}
                                title={deleteTitle}
                                className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-lg transition ${
                                  canDeleteStd
                                    ? 'text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200'
                                    : 'text-rose-700/50 bg-rose-50/60 hover:bg-rose-50 border border-rose-100'
                                }`}
                              >
                                <Trash2 className="w-3 h-3" />
                                <span>Delete</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 font-bold text-sm text-slate-900">
              Standard Creation &amp; Change Log ({state.standardLogs.length})
            </div>
            <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
              {state.standardLogs.map(log => (
                <div key={log.id} className="px-5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-mono font-bold text-slatebrand-700 mr-2">{log.id}</span>
                    <span className="font-semibold text-slate-900">{log.action}</span> ·{' '}
                    <span className="text-slate-700">{log.standardId} ({log.material})</span>
                    <div className="text-slate-600 mt-0.5">{log.changeSummary}</div>
                  </div>
                  <span className="font-mono text-[11px] text-slate-400">{log.timestamp}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* MATERIAL HISTORY TAB */}
      {subTab === 'material_history' && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Material &amp; Standard Change History Register</h3>
              <p className="text-xs text-slate-500">Full immutable audit trail of materials added and standard revisions.</p>
            </div>
            <ExportButtons
              onExport={fmt =>
                downloadSpreadsheet(
                  'FoundryCast_Material_History',
                  'Material History',
                  ['Entry ID', 'Timestamp', 'Material', 'Event Type', 'Standard ID', 'Details'],
                  filteredMh.map(h => [h.id, h.timestamp, h.materialName, h.eventType, h.standardId, h.details]),
                  fmt,
                  m => onNotify(m, 'success')
                )
              }
            />
          </div>
          <FilterBar
            filterState={mhFilters}
            onChange={(f, v) => setMhFilters(prev => ({ ...prev, [f]: v }))}
            onReset={() => setMhFilters({ dateFrom: '', dateTo: '', materialName: 'All', eventType: 'All', search: '' })}
            selects={[
              {
                field: 'materialName',
                label: 'Material',
                options: ['All', ...Array.from(new Set(state.materialHistory.map(h => h.materialName).filter(Boolean)))]
              },
              {
                field: 'eventType',
                label: 'Event Type',
                options: ['All', ...Array.from(new Set(state.materialHistory.map(h => h.eventType).filter(Boolean)))]
              }
            ]}
            totalCount={state.materialHistory.length}
            filteredCount={filteredMh.length}
          />
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-semibold">Log ID / Time</th>
                  <th className="px-4 py-3 font-semibold">Material</th>
                  <th className="px-4 py-3 font-semibold">Event</th>
                  <th className="px-4 py-3 font-semibold">Standard</th>
                  <th className="px-4 py-3 font-semibold">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredMh.map(h => (
                  <tr key={h.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <div className="font-mono font-bold text-slatebrand-700">{h.id}</div>
                      <div className="text-[11px] text-slate-500">{h.timestamp}</div>
                    </td>
                    <td className="px-4 py-3 font-semibold text-slate-900">{h.materialName}</td>
                    <td className="px-4 py-3">{h.eventType}</td>
                    <td className="px-4 py-3 font-mono">{h.standardId || '—'}</td>
                    <td className="px-4 py-3 text-slate-600">{h.details}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ITEMS TAB */}
      {subTab === 'items' && (
        <div className="space-y-6">
          {pendingWeightFlags.length > 0 && (
            <div className="bg-amber-50 border border-amber-300 rounded-xl overflow-hidden shadow-xs">
              <div className="px-5 py-3.5 border-b border-amber-200 flex items-center gap-2">
                <Flag className="w-4 h-4 text-amber-700" />
                <div>
                  <h3 className="text-sm font-bold text-amber-950">
                    Item Weight Adjustment Notifications ({pendingWeightFlags.length})
                  </h3>
                  <p className="text-xs text-amber-900">
                    Sale audit raw-material adjustments detected scale variances. Update item unit weights below to
                    prevent future variance.
                  </p>
                </div>
              </div>
              <div className="divide-y divide-amber-200 bg-white">
                {pendingWeightFlags.map(f => (
                  <div key={f.id} className="p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div>
                      <div className="font-mono font-bold text-slatebrand-700">
                        {f.id} · {f.auditId} / {f.sourceRef} ({f.date})
                      </div>
                      <div className="font-semibold text-slate-900 mt-0.5">
                        {f.itemName} ({f.itemCode}): Configured{' '}
                        <strong>{f.currentUnitWeightKg} kg/pc</strong> vs Observed Scale Avg{' '}
                        <strong className="text-amber-800">{f.suggestedUnitWeightKg} kg/pc</strong>
                      </div>
                      <div className="text-slate-500">
                        Scale: {fmtNum(f.customerScaleWeightKg, 2)} kg / {fmtNum(f.verifiedQty)} pcs · RM Adj:{' '}
                        {f.adjustmentKg > 0 ? '+' : ''}
                        {fmtNum(f.adjustmentKg, 3)} kg ({f.rawMaterialName})
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleResolveWeightFlag(f, 'update')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Update Weight to {f.suggestedUnitWeightKg} kg</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onQuickItem(f.itemCode)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 font-semibold text-amber-900 bg-amber-100 hover:bg-amber-200 rounded-lg"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span>Edit Item</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleResolveWeightFlag(f, 'dismiss')}
                        className="px-3 py-1.5 font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {editingItem && (
            <div className="bg-amber-50 border border-amber-300 rounded-xl shadow-xs overflow-hidden">
              <div className="px-5 py-3.5 border-b border-amber-200 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-amber-950">
                    Safe Item Editor: {editingItem.code} ({editingItem.jobWorkId}) — {editingItem.name}
                  </h3>
                  <p className="text-xs text-amber-900">
                    Activity: {getItemUsageSummary(state, editingItem).prodCount} batch(es),{' '}
                    {fmtNum(getItemUsageSummary(state, editingItem).fgPcs)} FG pcs,{' '}
                    {getItemUsageSummary(state, editingItem).saleCount} sale(s).
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {getItemUsageSummary(state, editingItem).totalLinks === 0 && (
                    <button
                      type="button"
                      onClick={() => handleDeleteUnusedItem(editingItem)}
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg"
                    >
                      Delete Unused Item
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setEditingItemCode(null)}
                    className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg"
                  >
                    Close Editor
                  </button>
                </div>
              </div>
              <form onSubmit={handleSaveItemEdit} className="p-5 bg-white grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Item Name</label>
                  <input
                    type="text"
                    value={editDraft.name || ''}
                    onChange={e => setEditDraft(d => ({ ...d, name: e.target.value }))}
                    required
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Unit Weight (kg/pc)</label>
                  <NumericInput
                    min={0.001}
                    step="0.0001"
                    value={editDraft.unitWeightKg ?? 0}
                    onValueChange={v => setEditDraft(d => ({ ...d, unitWeightKg: v }))}
                    required
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Default Mode</label>
                  <select
                    value={editDraft.ownershipType || 'Party Material'}
                    onChange={e => setEditDraft(d => ({ ...d, ownershipType: e.target.value as OwnershipType }))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="Party Material">Party Material</option>
                    <option value="Own Material">Own Material</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Assigned Standard</label>
                  <select
                    value={editDraft.standardId || (state.standards.length > 0 ? getDefaultStandard(state).id : '')}
                    onChange={e => setEditDraft(d => ({ ...d, standardId: e.target.value }))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {state.standards.length === 0 ? (
                      <option value="">-- No Standards Configured --</option>
                    ) : (
                      state.standards.map(s => (
                        <option key={s.id} value={s.id}>
                          {s.id}: {s.material}
                        </option>
                      ))
                    )}
                  </select>
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-semibold text-slate-700">Linked Raw Material</label>
                    <button
                      type="button"
                      onClick={() => {
                        const own = (editDraft.ownershipType || editingItem.ownershipType) as OwnershipType;
                        const party =
                          own === 'Own Material'
                            ? 'Internal'
                            : editDraft.partyName || state.customers[0]?.name || '';
                        setQuickRmTarget('edit');
                        setQuickRmOwnership(own);
                        setQuickRmParty(party);
                        setQuickRmStdId(
                          editDraft.standardId || (state.standards.length > 0 ? getDefaultStandard(state).id : '')
                        );
                        setQuickRmName('');
                      }}
                      className="text-[11px] font-semibold text-slatebrand-700 hover:underline"
                    >
                      + Quick Add Pool
                    </button>
                  </div>
                  <select
                    value={editDraft.linkedRawMaterialId || ''}
                    onChange={e => setEditDraft(d => ({ ...d, linkedRawMaterialId: e.target.value }))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">
                      {sortedRawMaterialPools.length === 0
                        ? '-- No Raw Material Pools Yet --'
                        : '-- Unassigned (Select Raw Material) --'}
                    </option>
                    {editDraft.linkedRawMaterialId === '__LEGACY_KEEP__' && editingItem.linkedRawMaterial && (
                      <option value="__LEGACY_KEEP__">{editingItem.linkedRawMaterial} (Saved Name)</option>
                    )}
                    {sortedRawMaterialPools.map(r => (
                      <option key={r.id} value={r.id}>
                        {r.name} ({r.ownershipType} · {r.partyName} · {fmtNum(r.qty)} {r.unit})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Job-Work Rate (Rs.)</label>
                  <NumericInput
                    min={0}
                    step="0.5"
                    value={editDraft.defaultJobRate ?? 0}
                    onValueChange={v => setEditDraft(d => ({ ...d, defaultJobRate: v }))}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Own Sale Rate (Rs.)</label>
                  <NumericInput
                    min={0}
                    step="0.5"
                    value={editDraft.defaultOwnRate ?? 0}
                    onValueChange={v => setEditDraft(d => ({ ...d, defaultOwnRate: v }))}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Piece Rate (Rs./pc)</label>
                  <NumericInput
                    min={0}
                    step="any"
                    value={editDraft.pieceRate ?? 0}
                    onValueChange={v => setEditDraft(d => ({ ...d, pieceRate: v }))}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Customer Scope</label>
                  <select
                    value={editDraft.customerScope || 'Specific Customer'}
                    disabled={editDraft.ownershipType === 'Own Material'}
                    onChange={e =>
                      setEditDraft(d => ({ ...d, customerScope: e.target.value as 'Specific Customer' | 'Any Customer' }))
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="Specific Customer">Specific Customer</option>
                    <option value="Any Customer">Any Customer</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Default Party</label>
                  <select
                    value={editDraft.partyName || ''}
                    disabled={editDraft.ownershipType === 'Own Material' || editDraft.customerScope === 'Any Customer'}
                    onChange={e => setEditDraft(d => ({ ...d, partyName: e.target.value }))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {state.customers.map(c => (
                      <option key={c.id} value={c.name}>{c.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Assigned Employee</label>
                  <select
                    value={editDraft.assignedEmployeeId || ''}
                    onChange={e => {
                      const emp = state.employees.find(em => em.id === e.target.value);
                      setEditDraft(d => ({
                        ...d,
                        assignedEmployeeId: e.target.value,
                        assignedEmployeeName: emp?.name || '',
                        assignedMachine: emp?.machine || d.assignedMachine || ''
                      }));
                    }}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">Unassigned</option>
                    {state.employees.map(emp => (
                      <option key={emp.id} value={emp.id}>
                        {emp.name} ({emp.machine})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Assigned Machine</label>
                  <input
                    type="text"
                    list="item-machine-options"
                    value={editDraft.assignedMachine || ''}
                    onChange={e => setEditDraft(d => ({ ...d, assignedMachine: e.target.value }))}
                    placeholder="Select or type machine..."
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <div className="sm:col-span-2 lg:col-span-4 flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(editDraft.syncDownstream)}
                      onChange={e => setEditDraft(d => ({ ...d, syncDownstream: e.target.checked }))}
                      className="rounded border-slate-300"
                    />
                    <span>Sync name &amp; unit weight to Finished Goods pool &amp; Unit Cost sheets</span>
                  </label>
                  <button
                    type="submit"
                    className="px-4 py-2 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg"
                  >
                    Save Item Properties
                  </button>
                </div>
              </form>
            </div>
          )}

          {quickRmTarget && (
            <div className="bg-slatebrand-50 border border-slatebrand-200 rounded-xl p-4 shadow-xs space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-bold text-slatebrand-900">Quick Add Raw Material Metal Pool (KG)</h4>
                  <p className="text-[11px] text-slatebrand-700">
                    Creates a raw material pool so you can link it directly to this item (opening stock 0 kg; add inward stock via Purchases or Raw Materials).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setQuickRmTarget(null)}
                  className="p-1 text-slate-500 hover:text-slate-800 rounded"
                  aria-label="Close quick raw material"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Base Raw Material</label>
                  <select
                    value={quickRmCatalogKey}
                    onChange={e => {
                      const key = e.target.value;
                      setQuickRmCatalogKey(key);
                      if (key === '__custom__') {
                        setQuickRmName('');
                        setQuickRmMaterialId('');
                        return;
                      }
                      const chosen = rawMaterialPoolCatalog.find(o => o.key === key);
                      if (!chosen) return;
                      setQuickRmName(chosen.defaultName);
                      setQuickRmMaterialId(chosen.materialId || '');
                      if (chosen.standardId) setQuickRmStdId(chosen.standardId);
                    }}
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">-- Choose Base Material --</option>
                    {rawMaterialPoolCatalog.some(o => o.group === 'Base Materials') && (
                      <optgroup label="Configured Base Materials">
                        {rawMaterialPoolCatalog
                          .filter(o => o.group === 'Base Materials')
                          .map(o => (
                            <option key={o.key} value={o.key}>
                              {o.label}
                            </option>
                          ))}
                      </optgroup>
                    )}
                    {rawMaterialPoolCatalog.some(o => o.group === 'Existing Pools') && (
                      <optgroup label="Existing Raw Material Pools">
                        {rawMaterialPoolCatalog
                          .filter(o => o.group === 'Existing Pools')
                          .map(o => (
                            <option key={o.key} value={o.key}>
                              {o.label}
                            </option>
                          ))}
                      </optgroup>
                    )}
                    <option value="__custom__">Other / Custom Material Name...</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Raw Material Pool Name *</label>
                  <input
                    type="text"
                    value={quickRmName}
                    onChange={e => setQuickRmName(e.target.value)}
                    placeholder="e.g. Party Silver — Tamoor"
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Ownership</label>
                  <select
                    value={quickRmOwnership}
                    onChange={e => {
                      const nextOwn = e.target.value as OwnershipType;
                      setQuickRmOwnership(nextOwn);
                      if (nextOwn === 'Own Material') {
                        setQuickRmParty('Internal');
                      } else if (quickRmParty === 'Internal') {
                        setQuickRmParty(state.customers[0]?.name || '');
                      }
                    }}
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="Party Material">Party Material</option>
                    <option value="Own Material">Own Material</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Party / Custody</label>
                  {quickRmOwnership === 'Own Material' ? (
                    <input
                      type="text"
                      value="Internal"
                      disabled
                      className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-slate-100"
                    />
                  ) : (
                    <select
                      value={quickRmParty}
                      onChange={e => setQuickRmParty(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="">-- Select Party --</option>
                      {state.customers.map(c => (
                        <option key={c.id} value={c.name}>{c.name}</option>
                      ))}
                      <option value="Any Customer">Any Customer</option>
                    </select>
                  )}
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Standard</label>
                  <select
                    value={quickRmStdId}
                    onChange={e => setQuickRmStdId(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    {state.standards.length === 0 ? (
                      <option value="">-- No Standards Configured --</option>
                    ) : (
                      state.standards.map(s => (
                        <option key={s.id} value={s.id}>{s.id}: {s.material}</option>
                      ))
                    )}
                  </select>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const clean = quickRmName.trim();
                      if (!clean) {
                        onNotify('Please enter a raw material pool name.', 'error');
                        return;
                      }
                      const std = getStandardById(state, quickRmStdId);
                      const rmId = nextId('RM', state.rawMaterials);
                      const effParty =
                        quickRmOwnership === 'Own Material'
                          ? 'Internal'
                          : quickRmParty || state.customers[0]?.name || 'Any Customer';
                      setState(prev => ({
                        ...prev,
                        rawMaterials: [
                          ...prev.rawMaterials,
                          {
                            id: rmId,
                            name: clean,
                            category: 'Raw Material',
                            standardId: std.id,
                            materialId: quickRmMaterialId || std.materialId || '',
                            ownershipType: quickRmOwnership,
                            partyName: effParty,
                            qty: 0,
                            unit: 'KG',
                            avgRate: 0
                          }
                        ]
                      }));
                      if (quickRmTarget === 'edit') {
                        setEditDraft(d => ({ ...d, linkedRawMaterialId: rmId }));
                      } else {
                        setNewItemRawId(rmId);
                      }
                      onNotify(`Created raw material pool "${clean}" (${rmId}) and linked it.`, 'success');
                      setQuickRmTarget(null);
                      setQuickRmCatalogKey('');
                      setQuickRmMaterialId('');
                      setQuickRmName('');
                    }}
                    className="w-full px-3 py-1.5 text-xs font-semibold text-white bg-slatebrand-700 hover:bg-slatebrand-800 rounded-lg"
                  >
                    Create &amp; Link
                  </button>
                </div>
              </div>
            </div>
          )}

          {showNewItemForm && (
            <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Add Finished Good Item Master</h3>
                  <p className="text-xs text-slate-500">
                    Next Item Code: <strong className="font-mono">{nextItemCodePreview}</strong> · Auto Job-Work ID:{' '}
                    <strong className="font-mono text-indigo-700">{nextJwPreview}</strong>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowNewItemForm(false)}
                  className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-200/70 transition"
                  aria-label="Close new item form"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <form onSubmit={handleAddItem} className="p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Item Name</label>
                  <input
                    type="text"
                    value={newItemName}
                    onChange={e => setNewItemName(e.target.value)}
                    placeholder="e.g. BLDC Rotor Cover"
                    required
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Unit Weight (kg / pc)</label>
                  <NumericInput
                    min={0.001}
                    step="0.0001"
                    value={newItemWeight}
                    onValueChange={setNewItemWeight}
                    required
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Default Ownership</label>
                  <select
                    value={newItemOwnership}
                    onChange={e => setNewItemOwnership(e.target.value as OwnershipType)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="Party Material">Party Material (Job-Work)</option>
                    <option value="Own Material">Own Material Sale</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Customer Scope</label>
                  <select
                    value={newItemOwnership === 'Own Material' ? 'Any Customer' : newItemScope}
                    disabled={newItemOwnership === 'Own Material'}
                    onChange={e => setNewItemScope(e.target.value as 'Specific Customer' | 'Any Customer')}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white disabled:bg-slate-100"
                  >
                    <option value="Specific Customer">Specific Customer</option>
                    <option value="Any Customer">Any Customer</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Assigned Party</label>
                  <select
                    value={newItemParty}
                    disabled={newItemOwnership === 'Own Material' || newItemScope === 'Any Customer'}
                    onChange={e => setNewItemParty(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white disabled:bg-slate-100"
                  >
                    {state.customers.map(c => (
                      <option key={c.id} value={c.name}>{c.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Material Standard</label>
                  <select
                    value={newItemStdId}
                    onChange={e => setNewItemStdId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {state.standards.length === 0 ? (
                      <option value="">-- No Standards Configured --</option>
                    ) : (
                      state.standards.map(s => (
                        <option key={s.id} value={s.id}>{s.id}: {s.material}</option>
                      ))
                    )}
                  </select>
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-semibold text-slate-700">Linked Raw Material</label>
                    <button
                      type="button"
                      onClick={() => {
                        const party =
                          newItemOwnership === 'Own Material'
                            ? 'Internal'
                            : newItemScope === 'Any Customer'
                              ? 'Any Customer'
                              : newItemParty || state.customers[0]?.name || '';
                        setQuickRmTarget('new');
                        setQuickRmOwnership(newItemOwnership);
                        setQuickRmParty(party);
                        setQuickRmStdId(
                          newItemStdId || (state.standards.length > 0 ? getDefaultStandard(state).id : '')
                        );
                        setQuickRmName('');
                      }}
                      className="text-[11px] font-semibold text-slatebrand-700 hover:underline"
                    >
                      + Quick Add Pool
                    </button>
                  </div>
                  <select
                    value={newItemRawId}
                    onChange={e => setNewItemRawId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">
                      {sortedRawMaterialPools.length === 0
                        ? '-- No Raw Material Pools Yet (Click + Quick Add Pool) --'
                        : '-- Unassigned (Select Raw Material) --'}
                    </option>
                    {sortedRawMaterialPools.map(r => (
                      <option key={r.id} value={r.id}>
                        {r.name} ({r.ownershipType} · {r.partyName} · {fmtNum(r.qty)} {r.unit})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Rate Basis</label>
                  <select
                    value={newItemRateBasis}
                    onChange={e => setNewItemRateBasis(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="Per Pc">Per Pc</option>
                    <option value="Per KG">Per KG</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Job-Work Rate (Rs.)</label>
                  <NumericInput
                    min={0}
                    step="0.5"
                    value={newItemJobRate}
                    onValueChange={setNewItemJobRate}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Own Sale Rate (Rs.)</label>
                  <NumericInput
                    min={0}
                    step="0.5"
                    value={newItemOwnRate}
                    onValueChange={setNewItemOwnRate}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Piece Rate (Rs./pc)</label>
                  <NumericInput
                    min={0}
                    step="any"
                    value={newItemPieceRate}
                    onValueChange={setNewItemPieceRate}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Assigned Employee</label>
                  <select
                    value={newItemEmpId}
                    onChange={e => {
                      const empId = e.target.value;
                      setNewItemEmpId(empId);
                      const emp = state.employees.find(em => em.id === empId);
                      if (emp?.machine) setNewItemMachine(emp.machine);
                    }}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">Unassigned</option>
                    {state.employees.map(emp => (
                      <option key={emp.id} value={emp.id}>
                        {emp.name} ({emp.machine})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Assigned Machine</label>
                  <input
                    type="text"
                    list="item-machine-options"
                    value={newItemMachine}
                    onChange={e => setNewItemMachine(e.target.value)}
                    placeholder="Select or type machine..."
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <div className="sm:col-span-2 lg:col-span-4 flex items-end justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowNewItemForm(false)}
                    className="px-4 py-2.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-slatebrand-700 hover:bg-slatebrand-800 rounded-lg shadow-xs"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Add Item Master</span>
                  </button>
                </div>
              </form>
            </div>
          )}

          <datalist id="item-machine-options">
            {machineOptions.map(m => (
              <option key={m} value={m} />
            ))}
          </datalist>

          <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={itemSearch}
                  onChange={e => setItemSearch(e.target.value)}
                  placeholder="Filter items..."
                  className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                />
                <select
                  value={itemModeFilter}
                  onChange={e => setItemModeFilter(e.target.value)}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="All">All Modes</option>
                  <option value="Party Material">Party Material</option>
                  <option value="Own Material">Own Material</option>
                </select>
                <select
                  value={itemStdFilter}
                  onChange={e => setItemStdFilter(e.target.value)}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="All">All Standards</option>
                  {state.standards.map(s => (
                    <option key={s.id} value={s.id}>{s.id}: {s.material}</option>
                  ))}
                </select>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowNewItemForm(prev => !prev)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-slatebrand-700 hover:bg-slatebrand-800 rounded-lg shadow-xs transition"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>New Item</span>
                </button>
                <ExportButtons
                  onExport={fmt =>
                    downloadSpreadsheet(
                      'FoundryCast_Items_Master',
                      'Items Master',
                      ['Code', 'JW ID', 'Name', 'Unit Wt (kg)', 'Mode', 'Party', 'Standard', 'Job Rate', 'Own Rate', 'Piece Rate', 'Employee', 'Machine'],
                      filteredItems.map(i => [
                        i.code,
                        i.jobWorkId,
                        i.name,
                        i.unitWeightKg,
                        i.ownershipType,
                        i.partyName,
                        i.standardId || '',
                        i.defaultJobRate,
                        i.defaultOwnRate,
                        i.pieceRate || 0,
                        i.assignedEmployeeName || '',
                        i.assignedMachine || ''
                      ]),
                      fmt,
                      m => onNotify(m, 'success')
                    )
                  }
                />
              </div>
            </div>
            <div className="p-5">
              <div className="text-xs font-semibold text-slate-500 mb-3">
                Items ({filteredItems.length}) — Click any item button to view or edit its properties
              </div>
              {filteredItems.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-400">
                  No items match your filters.
                </div>
              ) : (
                <div className="w-full max-w-xs flex flex-col gap-2">
                  {filteredItems.map(it => {
                    const hasWeightAlert = pendingWeightFlags.some(f => f.itemCode === it.code);
                    return (
                      <button
                        key={it.code}
                        type="button"
                        onClick={() => onQuickItem(it.code)}
                        className={`group w-full h-9 px-3.5 text-xs font-semibold rounded-lg shadow-xs hover:shadow-sm transition-all flex items-center justify-between gap-2 border ${
                          hasWeightAlert
                            ? 'text-amber-950 bg-amber-50 hover:bg-amber-600 hover:text-white border-amber-300 hover:border-amber-600'
                            : 'text-slatebrand-900 bg-slate-50/90 hover:bg-slatebrand-700 hover:text-white border-slate-200/90 hover:border-slatebrand-700'
                        }`}
                        title={hasWeightAlert ? `${it.name} — Weight adjustment recommended` : it.name}
                      >
                        <span className="flex items-center gap-2 truncate">
                          {hasWeightAlert && (
                            <span className="w-2 h-2 rounded-full bg-amber-500 group-hover:bg-white shrink-0" />
                          )}
                          <span className="truncate">{it.name}</span>
                        </span>
                        <ChevronRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-white group-hover:translate-x-0.5 transition-all shrink-0" />
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TRADING ITEMS TAB */}
      {subTab === 'trading_items' && (() => {
        const tradingItems = state.items.filter(i => i.category === 'Trading Item');
        const filteredTrading = tradingItems.filter(it =>
          matchesSearch(trdSearch, [it.code, it.name, it.unit || 'Pcs'])
        );
        const editingTrd = editingTrdCode ? tradingItems.find(i => i.code === editingTrdCode) || null : null;
        const resetTrdForm = () => {
          setEditingTrdCode(null);
          setTrdName('');
          setTrdUnit('Pcs');
          setTrdPurchaseRate(0);
          setTrdSaleRate(0);
          setTrdWeightKg(0);
        };

        const handleSaveTradingItem = (e: React.FormEvent) => {
          e.preventDefault();
          const cleanName = trdName.trim();
          if (!cleanName) {
            onNotify('Please enter a trading item name.', 'error');
            return;
          }
          if (editingTrd) {
            setState(prev => ({
              ...prev,
              items: prev.items.map(it =>
                it.code === editingTrd.code
                  ? {
                      ...it,
                      name: cleanName,
                      unit: trdUnit,
                      purchaseRate: Number(trdPurchaseRate) || 0,
                      defaultOwnRate: Number(trdSaleRate) || 0,
                      unitWeightKg: Number(trdWeightKg) || 0
                    }
                  : it
              ),
              finishedGoods: prev.finishedGoods.map(fg =>
                fg.itemCode === editingTrd.code
                  ? { ...fg, itemName: cleanName, unitWeightKg: Number(trdWeightKg) || 0 }
                  : fg
              )
            }));
            onNotify(`Trading item ${editingTrd.code} updated.`, 'success');
            resetTrdForm();
          } else {
            const existingTrd = state.items.filter(i => i.code.startsWith('TRD-'));
            const code = nextId('TRD', existingTrd, 'code');
            setState(prev => ({
              ...prev,
              items: [
                ...prev.items,
                {
                  code,
                  jobWorkId: '',
                  name: cleanName,
                  category: 'Trading Item',
                  unit: trdUnit,
                  unitWeightKg: Number(trdWeightKg) || 0,
                  rateBasis: 'Per Pc',
                  defaultJobRate: 0,
                  defaultOwnRate: Number(trdSaleRate) || 0,
                  purchaseRate: Number(trdPurchaseRate) || 0,
                  pieceRate: 0,
                  standardId: '',
                  linkedRawMaterialId: '',
                  linkedRawMaterial: '',
                  ownershipType: 'Own Material',
                  customerScope: 'Any Customer',
                  partyName: 'Internal',
                  assignedEmployeeId: '',
                  assignedEmployeeName: '',
                  assignedMachine: ''
                }
              ]
            }));
            onNotify(`Trading item ${code} (${cleanName}) added.`, 'success');
            resetTrdForm();
          }
        };

        return (
          <div className="space-y-6">
            <div className={`rounded-xl border shadow-xs p-5 ${editingTrd ? 'bg-amber-50 border-amber-300' : 'bg-white border-slate-200'}`}>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div>
                  <h3 className={`text-sm font-bold ${editingTrd ? 'text-amber-950' : 'text-slate-900'}`}>
                    {editingTrd ? `Edit Trading Item: ${editingTrd.code} — ${editingTrd.name}` : 'Add Ready-Made Trading Item (Buy & Sell)'}
                  </h3>
                  <p className="text-xs text-slate-500">
                    Items bought directly for resale without manufacturing or raw material melting.
                  </p>
                </div>
                {editingTrd && (
                  <button
                    type="button"
                    onClick={resetTrdForm}
                    className="px-3 py-1 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg"
                  >
                    Cancel Edit
                  </button>
                )}
              </div>
              <form onSubmit={handleSaveTradingItem} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Trading Item Name *</label>
                  <input
                    type="text"
                    value={trdName}
                    onChange={e => setTrdName(e.target.value)}
                    placeholder="e.g. Imported Bearing 6202"
                    required
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Unit</label>
                  <select
                    value={trdUnit}
                    onChange={e => setTrdUnit(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="Pcs">Pcs</option>
                    <option value="Box">Box</option>
                    <option value="Set">Set</option>
                    <option value="KG">KG</option>
                    <option value="Ltr">Ltr</option>
                    <option value="Mtr">Mtr</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Purchase Rate (Rs.)</label>
                  <NumericInput
                    min={0}
                    step="0.5"
                    value={trdPurchaseRate}
                    onValueChange={setTrdPurchaseRate}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Selling Rate (Rs.)</label>
                  <NumericInput
                    min={0}
                    step="0.5"
                    value={trdSaleRate}
                    onValueChange={setTrdSaleRate}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Unit Wt (kg, optional)</label>
                  <NumericInput
                    min={0}
                    step="0.001"
                    value={trdWeightKg}
                    onValueChange={setTrdWeightKg}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <div className="sm:col-span-2 lg:col-span-4 flex justify-end gap-2">
                  {editingTrd && (
                    <button
                      type="button"
                      onClick={resetTrdForm}
                      className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg"
                    >
                      Cancel
                    </button>
                  )}
                  <button
                    type="submit"
                    className={`px-4 py-2 text-xs font-semibold text-white rounded-lg ${editingTrd ? 'bg-amber-600 hover:bg-amber-700' : 'bg-slatebrand-700 hover:bg-slatebrand-800'}`}
                  >
                    {editingTrd ? 'Save Trading Item' : '+ Add Trading Item'}
                  </button>
                </div>
              </form>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
              <div className="px-5 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span className="text-sm font-bold text-slate-900">Trading Items ({filteredTrading.length})</span>
                  <input
                    type="text"
                    value={trdSearch}
                    onChange={e => setTrdSearch(e.target.value)}
                    placeholder="Filter trading items..."
                    className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <ExportButtons
                  onExport={fmt =>
                    downloadSpreadsheet(
                      'FoundryCast_Trading_Items',
                      'Trading Items',
                      ['Code', 'Name', 'Unit', 'Purchase Rate', 'Selling Rate', 'Unit Wt (kg)'],
                      filteredTrading.map(it => [
                        it.code,
                        it.name,
                        it.unit || 'Pcs',
                        it.purchaseRate || 0,
                        it.defaultOwnRate,
                        it.unitWeightKg
                      ]),
                      fmt,
                      m => onNotify(m, 'success')
                    )
                  }
                />
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">Code</th>
                      <th className="px-4 py-2.5 font-semibold">Trading Item Name</th>
                      <th className="px-4 py-2.5 font-semibold">Unit</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Purchase Rate</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Selling Rate</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Unit Wt</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredTrading.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-8 text-center text-slate-400">
                          No trading items configured yet. Add ready-made resale items above.
                        </td>
                      </tr>
                    ) : (
                      filteredTrading.map(it => {
                        const usage = getItemUsageSummary(state, it);
                        const isEditing = editingTrdCode === it.code;
                        return (
                          <tr key={it.code} className={isEditing ? 'bg-amber-50/70' : 'hover:bg-slate-50'}>
                            <td className="px-4 py-2.5 font-mono font-bold text-slatebrand-700 whitespace-nowrap">{it.code}</td>
                            <td className="px-4 py-2.5 font-semibold text-slate-900">{it.name}</td>
                            <td className="px-4 py-2.5 text-slate-700">{it.unit || 'Pcs'}</td>
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums">{fmtCurr(it.purchaseRate || 0)}</td>
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold text-emerald-700">{fmtCurr(it.defaultOwnRate)}</td>
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-600">
                              {Number(it.unitWeightKg) > 0 ? `${it.unitWeightKg} kg` : '—'}
                            </td>
                            <td className="px-4 py-2.5 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingTrdCode(it.code);
                                    setTrdName(it.name);
                                    setTrdUnit(it.unit || 'Pcs');
                                    setTrdPurchaseRate(Number(it.purchaseRate) || 0);
                                    setTrdSaleRate(Number(it.defaultOwnRate) || 0);
                                    setTrdWeightKg(Number(it.unitWeightKg) || 0);
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg"
                                >
                                  <Pencil className="w-3 h-3" />
                                  <span>Edit</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteUnusedItem(it)}
                                  title={
                                    usage.totalLinks > 0
                                      ? `In use (${usage.fgPcs} stock, ${usage.saleCount} sales)`
                                      : `Remove ${it.name}`
                                  }
                                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-lg ${
                                    usage.totalLinks === 0
                                      ? 'text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200'
                                      : 'text-rose-700/50 bg-rose-50/60 hover:bg-rose-50 border border-rose-100'
                                  }`}
                                >
                                  <Trash2 className="w-3 h-3" />
                                  <span>Remove</span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        );
      })()}

      {/* CUSTOMERS TAB */}
      {subTab === 'customers' && (() => {
        const editingCust = editingCustId ? state.customers.find(c => c.id === editingCustId) || null : null;
        const resetCustForm = () => {
          setEditingCustId(null);
          setCustName('');
          setCustPhone('');
          setCustCity('Gujrat');
          setCustOpening(0);
        };
        const handleDeleteCustomer = (cust: (typeof state.customers)[number]) => {
          const usage = getCustomerUsageSummary(state, cust);
          if (usage.totalEntries > 0) {
            onNotify(
              `Cannot remove "${cust.name}" — referenced in ${usage.breakdown.join(', ')}.`,
              'error'
            );
            return;
          }
          onConfirmAction({
            title: `Remove Customer "${cust.name}"?`,
            message: `Remove ${cust.name} (${cust.id}) permanently from Customers?`,
            okLabel: 'Remove Customer',
            onConfirm: () => {
              setState(prev => ({
                ...prev,
                customers: prev.customers.filter(c => c.id !== cust.id)
              }));
              if (editingCustId === cust.id) resetCustForm();
              onNotify(`Customer ${cust.name} removed.`, 'info');
            }
          });
        };

        return (
          <div className="space-y-6">
            <div className={`rounded-xl border shadow-xs p-5 ${editingCust ? 'bg-amber-50 border-amber-300' : 'bg-white border-slate-200'}`}>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <h3 className={`text-sm font-bold ${editingCust ? 'text-amber-950' : 'text-slate-900'}`}>
                  {editingCust ? `Edit Customer: ${editingCust.id} — ${editingCust.name}` : 'Add Customer / Job-Work Party'}
                </h3>
                {editingCust && (
                  <button
                    type="button"
                    onClick={resetCustForm}
                    className="px-3 py-1 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg"
                  >
                    Cancel Edit
                  </button>
                )}
              </div>
              <form
                onSubmit={e => {
                  e.preventDefault();
                  const name = custName.trim();
                  if (!name) return;
                  if (state.customers.some(c => c.id !== editingCustId && c.name.toLowerCase() === name.toLowerCase())) {
                    onNotify('Customer already exists.', 'error');
                    return;
                  }
                  if (editingCust) {
                    const oldName = editingCust.name;
                    setState(prev => ({
                      ...prev,
                      customers: prev.customers.map(c =>
                        c.id === editingCust.id
                          ? { ...c, name, phone: custPhone.trim(), city: custCity.trim(), openingBalance: Number(custOpening) || 0 }
                          : c
                      ),
                      items: oldName !== name ? prev.items.map(it => (it.partyName === oldName ? { ...it, partyName: name } : it)) : prev.items,
                      rawMaterials: oldName !== name ? prev.rawMaterials.map(r => (r.partyName === oldName ? { ...r, partyName: name } : r)) : prev.rawMaterials,
                      finishedGoods: oldName !== name ? prev.finishedGoods.map(f => (f.partyName === oldName ? { ...f, partyName: name } : f)) : prev.finishedGoods,
                      productions: oldName !== name ? prev.productions.map(p => (p.partyName === oldName ? { ...p, partyName: name } : p)) : prev.productions,
                      purchases:
                        oldName !== name
                          ? prev.purchases.map(p =>
                              p.ownershipType === 'Party Material' && p.vendorOrParty === oldName
                                ? { ...p, vendorOrParty: name }
                                : p
                            )
                          : prev.purchases,
                      sales: oldName !== name ? prev.sales.map(s => (s.customerName === oldName ? { ...s, customerName: name } : s)) : prev.sales,
                      receipts: oldName !== name ? prev.receipts.map(r => (r.customerName === oldName ? { ...r, customerName: name } : r)) : prev.receipts
                    }));
                    onNotify(`Customer ${name} updated.`, 'success');
                    resetCustForm();
                  } else {
                    const id = nextId('CUS', state.customers);
                    setState(prev => ({
                      ...prev,
                      customers: [...prev.customers, { id, name, phone: custPhone.trim(), city: custCity.trim(), openingBalance: Number(custOpening) || 0 }]
                    }));
                    onNotify(`Customer ${name} added.`, 'success');
                    resetCustForm();
                  }
                }}
                className="grid grid-cols-1 sm:grid-cols-5 gap-3 items-end"
              >
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Party / Customer Name</label>
                  <input type="text" value={custName} onChange={e => setCustName(e.target.value)} required className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Phone</label>
                  <input type="text" value={custPhone} onChange={e => setCustPhone(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">City</label>
                  <input type="text" value={custCity} onChange={e => setCustCity(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Opening Bal (Rs.)</label>
                  <NumericInput value={custOpening} onValueChange={setCustOpening} className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg bg-white" />
                </div>
                <div className="sm:col-span-5 flex justify-end gap-2">
                  {editingCust && (
                    <button type="button" onClick={resetCustForm} className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg">
                      Cancel
                    </button>
                  )}
                  <button
                    type="submit"
                    className={`px-4 py-2 text-xs font-semibold text-white rounded-lg ${editingCust ? 'bg-amber-600 hover:bg-amber-700' : 'bg-slatebrand-700 hover:bg-slatebrand-800'}`}
                  >
                    {editingCust ? 'Save Customer Changes' : '+ Add Customer'}
                  </button>
                </div>
              </form>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
              <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between">
                <span className="text-sm font-bold text-slate-900">Customers ({state.customers.length})</span>
                <ExportButtons
                  onExport={fmt =>
                    downloadSpreadsheet(
                      'FoundryCast_Customers',
                      'Customers',
                      ['ID', 'Name', 'Phone', 'City', 'Opening Balance'],
                      state.customers.map(c => [c.id, c.name, c.phone, c.city, c.openingBalance]),
                      fmt,
                      m => onNotify(m, 'success')
                    )
                  }
                />
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">ID</th>
                      <th className="px-4 py-2.5 font-semibold">Name</th>
                      <th className="px-4 py-2.5 font-semibold">City</th>
                      <th className="px-4 py-2.5 font-semibold">Phone</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Opening Balance</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {state.customers.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                          No customers configured yet. Add your first customer or job-work party above.
                        </td>
                      </tr>
                    ) : (
                      state.customers.map(c => {
                        const usage = getCustomerUsageSummary(state, c);
                        const isEditing = editingCustId === c.id;
                        return (
                          <tr key={c.id} className={isEditing ? 'bg-amber-50/70' : 'hover:bg-slate-50'}>
                            <td className="px-4 py-2.5 font-mono font-bold text-slatebrand-700 whitespace-nowrap">{c.id}</td>
                            <td className="px-4 py-2.5 font-semibold text-slate-900">{c.name}</td>
                            <td className="px-4 py-2.5 text-slate-700">{c.city || '—'}</td>
                            <td className="px-4 py-2.5 text-slate-700 font-mono">{c.phone || '—'}</td>
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums">{fmtCurr(c.openingBalance)}</td>
                            <td className="px-4 py-2.5 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingCustId(c.id);
                                    setCustName(c.name);
                                    setCustPhone(c.phone || '');
                                    setCustCity(c.city || '');
                                    setCustOpening(Number(c.openingBalance) || 0);
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg"
                                >
                                  <Pencil className="w-3 h-3" />
                                  <span>Edit</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteCustomer(c)}
                                  title={
                                    usage.totalEntries > 0
                                      ? `Referenced in: ${usage.breakdown.join(', ')}`
                                      : `Remove ${c.name}`
                                  }
                                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-lg ${
                                    usage.totalEntries === 0
                                      ? 'text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200'
                                      : 'text-rose-700/50 bg-rose-50/60 hover:bg-rose-50 border border-rose-100'
                                  }`}
                                >
                                  <Trash2 className="w-3 h-3" />
                                  <span>Remove</span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        );
      })()}

      {/* VENDORS TAB */}
      {subTab === 'vendors' && (() => {
        const editingVend = editingVendId ? state.vendors.find(v => v.id === editingVendId) || null : null;
        const resetVendForm = () => {
          setEditingVendId(null);
          setVendName('');
          setVendCat('Raw Material');
          setVendPhone('');
          setVendOpening(0);
        };
        const handleDeleteVendor = (vendor: (typeof state.vendors)[number]) => {
          const usage = getVendorUsageSummary(state, vendor);
          if (usage.totalEntries > 0) {
            onNotify(
              `Cannot remove "${vendor.name}" — referenced in ${usage.breakdown.join(', ')}.`,
              'error'
            );
            return;
          }
          onConfirmAction({
            title: `Remove Vendor "${vendor.name}"?`,
            message: `Remove ${vendor.name} (${vendor.id}) permanently from Vendors?`,
            okLabel: 'Remove Vendor',
            onConfirm: () => {
              setState(prev => ({
                ...prev,
                vendors: prev.vendors.filter(v => v.id !== vendor.id)
              }));
              if (editingVendId === vendor.id) resetVendForm();
              onNotify(`Vendor ${vendor.name} removed.`, 'info');
            }
          });
        };

        return (
          <div className="space-y-6">
            <div className={`rounded-xl border shadow-xs p-5 ${editingVend ? 'bg-amber-50 border-amber-300' : 'bg-white border-slate-200'}`}>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <h3 className={`text-sm font-bold ${editingVend ? 'text-amber-950' : 'text-slate-900'}`}>
                  {editingVend ? `Edit Vendor: ${editingVend.id} — ${editingVend.name}` : 'Add Supplier / Vendor'}
                </h3>
                {editingVend && (
                  <button
                    type="button"
                    onClick={resetVendForm}
                    className="px-3 py-1 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg"
                  >
                    Cancel Edit
                  </button>
                )}
              </div>
              <form
                onSubmit={e => {
                  e.preventDefault();
                  const name = vendName.trim();
                  if (!name) return;
                  if (state.vendors.some(v => v.id !== editingVendId && v.name.toLowerCase() === name.toLowerCase())) {
                    onNotify('Vendor already exists.', 'error');
                    return;
                  }
                  if (editingVend) {
                    const oldName = editingVend.name;
                    setState(prev => ({
                      ...prev,
                      vendors: prev.vendors.map(v =>
                        v.id === editingVend.id
                          ? { ...v, name, category: vendCat.trim() || 'Raw Material', phone: vendPhone.trim(), openingBalance: Number(vendOpening) || 0 }
                          : v
                      ),
                      purchases:
                        oldName !== name
                          ? prev.purchases.map(p =>
                              p.ownershipType === 'Own Material' && p.vendorOrParty === oldName
                                ? { ...p, vendorOrParty: name }
                                : p
                            )
                          : prev.purchases,
                      payments: oldName !== name ? prev.payments.map(p => (p.vendorName === oldName ? { ...p, vendorName: name } : p)) : prev.payments
                    }));
                    onNotify(`Vendor ${name} updated.`, 'success');
                    resetVendForm();
                  } else {
                    const id = nextId('VND', state.vendors);
                    setState(prev => ({
                      ...prev,
                      vendors: [...prev.vendors, { id, name, category: vendCat.trim() || 'Raw Material', phone: vendPhone.trim(), openingBalance: Number(vendOpening) || 0 }]
                    }));
                    onNotify(`Vendor ${name} added.`, 'success');
                    resetVendForm();
                  }
                }}
                className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end"
              >
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Vendor Name</label>
                  <input type="text" value={vendName} onChange={e => setVendName(e.target.value)} required className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Category</label>
                  <input type="text" value={vendCat} onChange={e => setVendCat(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Phone</label>
                  <input type="text" value={vendPhone} onChange={e => setVendPhone(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Opening Payable (Rs.)</label>
                  <NumericInput value={vendOpening} onValueChange={setVendOpening} className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg bg-white" />
                </div>
                <div className="sm:col-span-4 flex justify-end gap-2">
                  {editingVend && (
                    <button type="button" onClick={resetVendForm} className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg">
                      Cancel
                    </button>
                  )}
                  <button
                    type="submit"
                    className={`px-4 py-2 text-xs font-semibold text-white rounded-lg ${editingVend ? 'bg-amber-600 hover:bg-amber-700' : 'bg-slatebrand-700 hover:bg-slatebrand-800'}`}
                  >
                    {editingVend ? 'Save Vendor Changes' : '+ Add Vendor'}
                  </button>
                </div>
              </form>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
              <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between">
                <span className="text-sm font-bold text-slate-900">Vendors ({state.vendors.length})</span>
                <ExportButtons
                  onExport={fmt =>
                    downloadSpreadsheet(
                      'FoundryCast_Vendors',
                      'Vendors',
                      ['ID', 'Name', 'Category', 'Phone', 'Opening Balance'],
                      state.vendors.map(v => [v.id, v.name, v.category, v.phone, v.openingBalance]),
                      fmt,
                      m => onNotify(m, 'success')
                    )
                  }
                />
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">ID</th>
                      <th className="px-4 py-2.5 font-semibold">Name</th>
                      <th className="px-4 py-2.5 font-semibold">Category</th>
                      <th className="px-4 py-2.5 font-semibold">Phone</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Opening Payable</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {state.vendors.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                          No suppliers or vendors configured yet. Add your first vendor above.
                        </td>
                      </tr>
                    ) : (
                      state.vendors.map(v => {
                        const usage = getVendorUsageSummary(state, v);
                        const isEditing = editingVendId === v.id;
                        return (
                          <tr key={v.id} className={isEditing ? 'bg-amber-50/70' : 'hover:bg-slate-50'}>
                            <td className="px-4 py-2.5 font-mono font-bold text-slatebrand-700 whitespace-nowrap">{v.id}</td>
                            <td className="px-4 py-2.5 font-semibold text-slate-900">{v.name}</td>
                            <td className="px-4 py-2.5 text-slate-700">{v.category}</td>
                            <td className="px-4 py-2.5 text-slate-700 font-mono">{v.phone || '—'}</td>
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums">{fmtCurr(v.openingBalance)}</td>
                            <td className="px-4 py-2.5 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingVendId(v.id);
                                    setVendName(v.name);
                                    setVendCat(v.category || 'Raw Material');
                                    setVendPhone(v.phone || '');
                                    setVendOpening(Number(v.openingBalance) || 0);
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg"
                                >
                                  <Pencil className="w-3 h-3" />
                                  <span>Edit</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteVendor(v)}
                                  title={
                                    usage.totalEntries > 0
                                      ? `Referenced in: ${usage.breakdown.join(', ')}`
                                      : `Remove ${v.name}`
                                  }
                                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-lg ${
                                    usage.totalEntries === 0
                                      ? 'text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200'
                                      : 'text-rose-700/50 bg-rose-50/60 hover:bg-rose-50 border border-rose-100'
                                  }`}
                                >
                                  <Trash2 className="w-3 h-3" />
                                  <span>Remove</span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ACCOUNTS TAB */}
      {subTab === 'accounts' && (() => {
        const editingAcc = editingAccId ? state.accounts.find(a => a.id === editingAccId) || null : null;
        const resetAccForm = () => {
          setEditingAccId(null);
          setAccName('');
          setAccType('Bank');
          setAccNo('');
          setAccOpening(0);
        };
        const handleDeleteAccount = (acc: (typeof state.accounts)[number]) => {
          const usage = getAccountUsageSummary(state, acc);
          if (usage.totalEntries > 0) {
            onNotify(
              `Cannot remove "${acc.name}" — referenced in ${usage.breakdown.join(', ')}.`,
              'error'
            );
            return;
          }
          onConfirmAction({
            title: `Remove Account "${acc.name}"?`,
            message: `Remove ${acc.name} (${acc.id}) permanently from Cash & Banks?`,
            okLabel: 'Remove Account',
            onConfirm: () => {
              setState(prev => ({
                ...prev,
                accounts: prev.accounts.filter(a => a.id !== acc.id)
              }));
              if (editingAccId === acc.id) resetAccForm();
              onNotify(`Account ${acc.name} removed.`, 'info');
            }
          });
        };

        return (
          <div className="space-y-6">
            <div className={`rounded-xl border shadow-xs p-5 ${editingAcc ? 'bg-amber-50 border-amber-300' : 'bg-white border-slate-200'}`}>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <h3 className={`text-sm font-bold ${editingAcc ? 'text-amber-950' : 'text-slate-900'}`}>
                  {editingAcc ? `Edit Account: ${editingAcc.id} — ${editingAcc.name}` : 'Add Cash Till or Bank Account'}
                </h3>
                {editingAcc && (
                  <button
                    type="button"
                    onClick={resetAccForm}
                    className="px-3 py-1 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg"
                  >
                    Cancel Edit
                  </button>
                )}
              </div>
              <form
                onSubmit={e => {
                  e.preventDefault();
                  const name = accName.trim();
                  if (!name) return;
                  if (state.accounts.some(a => a.id !== editingAccId && a.name.toLowerCase() === name.toLowerCase())) {
                    onNotify('Account already exists.', 'error');
                    return;
                  }
                  if (editingAcc) {
                    setState(prev => ({
                      ...prev,
                      accounts: prev.accounts.map(a =>
                        a.id === editingAcc.id
                          ? { ...a, name, type: accType, accountNo: accNo.trim() || a.id, openingBalance: Number(accOpening) || 0 }
                          : a
                      )
                    }));
                    onNotify(`Account ${name} updated.`, 'success');
                    resetAccForm();
                  } else {
                    const id = nextId('ACC', state.accounts);
                    setState(prev => ({
                      ...prev,
                      accounts: [...prev.accounts, { id, name, type: accType, accountNo: accNo.trim() || id, openingBalance: Number(accOpening) || 0 }]
                    }));
                    onNotify(`Account ${name} added.`, 'success');
                    resetAccForm();
                  }
                }}
                className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end"
              >
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Account Name</label>
                  <input type="text" value={accName} onChange={e => setAccName(e.target.value)} required className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Type</label>
                  <select value={accType} onChange={e => setAccType(e.target.value as 'Cash' | 'Bank')} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white">
                    <option value="Bank">Bank</option>
                    <option value="Cash">Cash</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Account Number</label>
                  <input type="text" value={accNo} onChange={e => setAccNo(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Opening Balance (Rs.)</label>
                  <NumericInput value={accOpening} onValueChange={setAccOpening} className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg bg-white" />
                </div>
                <div className="sm:col-span-4 flex justify-end gap-2">
                  {editingAcc && (
                    <button type="button" onClick={resetAccForm} className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg">
                      Cancel
                    </button>
                  )}
                  <button
                    type="submit"
                    className={`px-4 py-2 text-xs font-semibold text-white rounded-lg ${editingAcc ? 'bg-amber-600 hover:bg-amber-700' : 'bg-slatebrand-700 hover:bg-slatebrand-800'}`}
                  >
                    {editingAcc ? 'Save Account Changes' : '+ Add Account'}
                  </button>
                </div>
              </form>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
              <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between">
                <span className="text-sm font-bold text-slate-900">Accounts ({state.accounts.length})</span>
                <ExportButtons
                  onExport={fmt =>
                    downloadSpreadsheet(
                      'FoundryCast_Accounts',
                      'Accounts',
                      ['ID', 'Name', 'Type', 'Account No', 'Opening Balance'],
                      state.accounts.map(a => [a.id, a.name, a.type, a.accountNo, a.openingBalance]),
                      fmt,
                      m => onNotify(m, 'success')
                    )
                  }
                />
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">ID</th>
                      <th className="px-4 py-2.5 font-semibold">Account Name</th>
                      <th className="px-4 py-2.5 font-semibold">Type</th>
                      <th className="px-4 py-2.5 font-semibold">Account #</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Opening Balance</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {state.accounts.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                          No cash tills or bank accounts configured yet. Add your first account above.
                        </td>
                      </tr>
                    ) : (
                      state.accounts.map(a => {
                        const usage = getAccountUsageSummary(state, a);
                        const isEditing = editingAccId === a.id;
                        return (
                          <tr key={a.id} className={isEditing ? 'bg-amber-50/70' : 'hover:bg-slate-50'}>
                            <td className="px-4 py-2.5 font-mono font-bold text-slatebrand-700 whitespace-nowrap">{a.id}</td>
                            <td className="px-4 py-2.5 font-semibold text-slate-900">{a.name}</td>
                            <td className="px-4 py-2.5 text-slate-700">{a.type}</td>
                            <td className="px-4 py-2.5 font-mono text-slate-700">{a.accountNo}</td>
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums">{fmtCurr(a.openingBalance)}</td>
                            <td className="px-4 py-2.5 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingAccId(a.id);
                                    setAccName(a.name);
                                    setAccType(a.type);
                                    setAccNo(a.accountNo || '');
                                    setAccOpening(Number(a.openingBalance) || 0);
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg"
                                >
                                  <Pencil className="w-3 h-3" />
                                  <span>Edit</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteAccount(a)}
                                  title={
                                    usage.totalEntries > 0
                                      ? `Referenced in: ${usage.breakdown.join(', ')}`
                                      : `Remove ${a.name}`
                                  }
                                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-lg ${
                                    usage.totalEntries === 0
                                      ? 'text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200'
                                      : 'text-rose-700/50 bg-rose-50/60 hover:bg-rose-50 border border-rose-100'
                                  }`}
                                >
                                  <Trash2 className="w-3 h-3" />
                                  <span>Remove</span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        );
      })()}

      {/* EMPLOYEES TAB */}
      {subTab === 'employees' && (() => {
        const editingEmp = editingEmpId ? state.employees.find(e => e.id === editingEmpId) || null : null;
        const resetEmpForm = () => {
          setEditingEmpId(null);
          setEmpName('');
          setEmpRole('Die-Casting Operator');
          setEmpMachine('Die Casting KDK-150');
          setEmpWageType('Daily Wage');
          setEmpRate(1200);
          setEmpLoan(0);
        };
        const handleDeleteEmployee = (emp: (typeof state.employees)[number]) => {
          const usage = getEmployeeUsageSummary(state, emp);
          if (usage.totalEntries > 0) {
            onNotify(
              `Cannot remove "${emp.name}" — referenced in ${usage.breakdown.join(', ')}.`,
              'error'
            );
            return;
          }
          onConfirmAction({
            title: `Remove Employee "${emp.name}"?`,
            message: `Remove ${emp.name} (${emp.id}) permanently from Employees?`,
            okLabel: 'Remove Employee',
            onConfirm: () => {
              setState(prev => ({
                ...prev,
                employees: prev.employees.filter(e => e.id !== emp.id)
              }));
              if (editingEmpId === emp.id) resetEmpForm();
              onNotify(`Employee ${emp.name} removed.`, 'info');
            }
          });
        };

        return (
          <div className="space-y-6">
            <div className={`rounded-xl border shadow-xs p-5 ${editingEmp ? 'bg-amber-50 border-amber-300' : 'bg-white border-slate-200'}`}>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <h3 className={`text-sm font-bold ${editingEmp ? 'text-amber-950' : 'text-slate-900'}`}>
                  {editingEmp ? `Edit Employee: ${editingEmp.id} — ${editingEmp.name}` : 'Add Operator / Floor Employee'}
                </h3>
                {editingEmp && (
                  <button
                    type="button"
                    onClick={resetEmpForm}
                    className="px-3 py-1 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg"
                  >
                    Cancel Edit
                  </button>
                )}
              </div>
              <form
                onSubmit={e => {
                  e.preventDefault();
                  const name = empName.trim();
                  if (!name) return;
                  if (state.employees.some(emp => emp.id !== editingEmpId && emp.name.toLowerCase() === name.toLowerCase())) {
                    onNotify('Employee already exists.', 'error');
                    return;
                  }
                  const savedRate = empWageType === 'Piece-Rate' ? 0 : Number(empRate) || 0;
                  if (editingEmp) {
                    setState(prev => ({
                      ...prev,
                      employees: prev.employees.map(emp =>
                        emp.id === editingEmp.id
                          ? {
                              ...emp,
                              name,
                              role: empRole.trim(),
                              machine: empMachine.trim(),
                              wageType: empWageType,
                              defaultRate: savedRate,
                              loanBalance: Number(empLoan) || 0
                            }
                          : emp
                      )
                    }));
                    onNotify(`Employee ${name} updated.`, 'success');
                    resetEmpForm();
                  } else {
                    const id = nextId('EMP', state.employees);
                    setState(prev => ({
                      ...prev,
                      employees: [
                        ...prev.employees,
                        {
                          id,
                          name,
                          role: empRole.trim(),
                          machine: empMachine.trim(),
                          wageType: empWageType,
                          defaultRate: savedRate,
                          loanBalance: Number(empLoan) || 0
                        }
                      ]
                    }));
                    onNotify(`Employee ${name} added.`, 'success');
                    resetEmpForm();
                  }
                }}
                className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end"
              >
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Employee Name</label>
                  <input type="text" value={empName} onChange={e => setEmpName(e.target.value)} required className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Role</label>
                  <input type="text" value={empRole} onChange={e => setEmpRole(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Machine / Bay</label>
                  <input type="text" value={empMachine} onChange={e => setEmpMachine(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Wage Type</label>
                  <select
                    value={empWageType}
                    onChange={e => {
                      const wt = e.target.value as 'Piece-Rate' | 'Daily Wage' | 'Monthly Salary';
                      setEmpWageType(wt);
                      if (wt === 'Daily Wage' && empRate === 0) setEmpRate(1200);
                      if (wt === 'Monthly Salary' && empRate === 0) setEmpRate(45000);
                    }}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="Daily Wage">Daily Wage</option>
                    <option value="Monthly Salary">Monthly Salary</option>
                    <option value="Piece-Rate">Piece-Rate (Set on Item Master)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {empWageType === 'Daily Wage'
                      ? 'Daily Wage Rate (Rs./day)'
                      : empWageType === 'Monthly Salary'
                        ? 'Monthly Salary (Rs./mo)'
                        : 'Piece Rate'}
                  </label>
                  {empWageType === 'Piece-Rate' ? (
                    <input
                      type="text"
                      value="Set per Item in Item Properties"
                      disabled
                      className="w-full px-3 py-2 text-xs text-slate-500 border border-slate-200 rounded-lg bg-slate-100"
                    />
                  ) : (
                    <NumericInput
                      min={0}
                      value={empRate}
                      onValueChange={setEmpRate}
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg bg-white"
                    />
                  )}
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Opening Loan/Advance (Rs.)</label>
                  <NumericInput min={0} value={empLoan} onValueChange={setEmpLoan} className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg bg-white" />
                </div>
                <div className="sm:col-span-3 flex justify-end gap-2">
                  {editingEmp && (
                    <button type="button" onClick={resetEmpForm} className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg">
                      Cancel
                    </button>
                  )}
                  <button
                    type="submit"
                    className={`px-4 py-2 text-xs font-semibold text-white rounded-lg ${editingEmp ? 'bg-amber-600 hover:bg-amber-700' : 'bg-slatebrand-700 hover:bg-slatebrand-800'}`}
                  >
                    {editingEmp ? 'Save Employee Changes' : '+ Add Employee'}
                  </button>
                </div>
              </form>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
              <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between">
                <span className="text-sm font-bold text-slate-900">Employees ({state.employees.length})</span>
                <ExportButtons
                  onExport={fmt =>
                    downloadSpreadsheet(
                      'FoundryCast_Employees',
                      'Employees',
                      ['ID', 'Name', 'Role', 'Machine', 'Wage Type', 'Default Rate', 'Loan Balance'],
                      state.employees.map(emp => [
                        emp.id,
                        emp.name,
                        emp.role,
                        emp.machine,
                        emp.wageType,
                        emp.wageType === 'Piece-Rate' ? 'Per Item Rate' : emp.defaultRate,
                        emp.loanBalance
                      ]),
                      fmt,
                      m => onNotify(m, 'success')
                    )
                  }
                />
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">ID</th>
                      <th className="px-4 py-2.5 font-semibold">Name</th>
                      <th className="px-4 py-2.5 font-semibold">Role &amp; Machine</th>
                      <th className="px-4 py-2.5 font-semibold">Wage Type</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Rate</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Loan Balance</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {state.employees.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-8 text-center text-slate-400">
                          No employees or operators configured yet. Add your first operator above.
                        </td>
                      </tr>
                    ) : (
                      state.employees.map(emp => {
                        const usage = getEmployeeUsageSummary(state, emp);
                        const isEditing = editingEmpId === emp.id;
                        return (
                          <tr key={emp.id} className={isEditing ? 'bg-amber-50/70' : 'hover:bg-slate-50'}>
                            <td className="px-4 py-2.5 font-mono font-bold text-slatebrand-700 whitespace-nowrap">{emp.id}</td>
                            <td className="px-4 py-2.5 font-semibold text-slate-900">{emp.name}</td>
                            <td className="px-4 py-2.5 text-slate-700">{emp.role} · {emp.machine}</td>
                            <td className="px-4 py-2.5 text-slate-700">{emp.wageType}</td>
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                              {emp.wageType === 'Piece-Rate' ? (
                                <span className="text-[11px] font-sans text-slate-500">Per Item Rate</span>
                              ) : (
                                <>
                                  {fmtCurr(emp.defaultRate)}
                                  <span className="text-[10px] font-sans text-slate-400 ml-0.5">
                                    {emp.wageType === 'Daily Wage' ? '/day' : '/mo'}
                                  </span>
                                </>
                              )}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold text-amber-700">{fmtCurr(emp.loanBalance)}</td>
                            <td className="px-4 py-2.5 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingEmpId(emp.id);
                                    setEmpName(emp.name);
                                    setEmpRole(emp.role);
                                    setEmpMachine(emp.machine);
                                    setEmpWageType(emp.wageType);
                                    setEmpRate(Number(emp.defaultRate) || 0);
                                    setEmpLoan(Number(emp.loanBalance) || 0);
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg"
                                >
                                  <Pencil className="w-3 h-3" />
                                  <span>Edit</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteEmployee(emp)}
                                  title={
                                    usage.totalEntries > 0
                                      ? `Referenced in: ${usage.breakdown.join(', ')}`
                                      : `Remove ${emp.name}`
                                  }
                                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-lg ${
                                    usage.totalEntries === 0
                                      ? 'text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200'
                                      : 'text-rose-700/50 bg-rose-50/60 hover:bg-rose-50 border border-rose-100'
                                  }`}
                                >
                                  <Trash2 className="w-3 h-3" />
                                  <span>Remove</span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        );
      })()}
      {/* EXPENSES TAB */}
      {subTab === 'expenses' && (() => {
        const expCats = state.expenseCategories || [];
        const filteredExpCats = expCats.filter(c =>
          matchesSearch(expCatSearch, [c.id, c.name, c.defaultAllocationType, c.defaultCostCenter, c.notes])
        );
        const editingExpCat = editingExpCatId ? expCats.find(c => c.id === editingExpCatId) || null : null;

        const resetExpCatForm = () => {
          setEditingExpCatId(null);
          setExpCatName('');
          setExpCatAllocType('Factory Overhead (Allocatable)');
          setExpCatCostCenter('Factory Floor');
          setExpCatNotes('');
        };

        const handleSaveExpCat = (e: React.FormEvent) => {
          e.preventDefault();
          const cleanName = expCatName.trim();
          if (!cleanName) {
            onNotify('Please enter an expense name.', 'error');
            return;
          }
          const duplicate = expCats.some(
            c => c.id !== editingExpCatId && c.name.toLowerCase() === cleanName.toLowerCase()
          );
          if (duplicate) {
            onNotify(`Expense "${cleanName}" already exists.`, 'error');
            return;
          }

          if (editingExpCat) {
            const oldName = editingExpCat.name;
            setState(prev => ({
              ...prev,
              expenseCategories: (prev.expenseCategories || []).map(c =>
                c.id === editingExpCat.id
                  ? {
                      ...c,
                      name: cleanName,
                      defaultAllocationType: expCatAllocType,
                      defaultCostCenter: expCatCostCenter.trim() || 'Factory Floor',
                      notes: expCatNotes.trim()
                    }
                  : c
              ),
              expenses:
                oldName !== cleanName
                  ? prev.expenses.map(ex => (ex.category === oldName ? { ...ex, category: cleanName } : ex))
                  : prev.expenses
            }));
            onNotify(`Expense "${cleanName}" updated.`, 'success');
            resetExpCatForm();
          } else {
            const id = nextId('EXH', expCats);
            setState(prev => ({
              ...prev,
              expenseCategories: [
                ...(prev.expenseCategories || []),
                {
                  id,
                  name: cleanName,
                  defaultAllocationType: expCatAllocType,
                  defaultCostCenter: expCatCostCenter.trim() || 'Factory Floor',
                  notes: expCatNotes.trim()
                }
              ]
            }));
            onNotify(`Expense "${cleanName}" (${id}) added to list.`, 'success');
            resetExpCatForm();
          }
        };

        const handleDeleteExpCat = (cat: (typeof expCats)[number]) => {
          const usedCount = state.expenses.filter(ex => ex.category.toLowerCase() === cat.name.toLowerCase()).length;
          if (usedCount > 0) {
            onNotify(`Cannot remove "${cat.name}" — used in ${usedCount} posted expense voucher(s).`, 'error');
            return;
          }
          onConfirmAction({
            title: `Remove Expense "${cat.name}"?`,
            message: `Remove ${cat.name} (${cat.id}) from configured expenses list?`,
            okLabel: 'Remove Expense',
            onConfirm: () => {
              setState(prev => ({
                ...prev,
                expenseCategories: (prev.expenseCategories || []).filter(c => c.id !== cat.id)
              }));
              if (editingExpCatId === cat.id) resetExpCatForm();
              onNotify(`Expense "${cat.name}" removed.`, 'info');
            }
          });
        };

        return (
          <div className="space-y-6">
            <div
              className={`rounded-xl border shadow-xs overflow-hidden ${
                editingExpCat ? 'bg-amber-50 border-amber-300' : 'bg-white border-slate-200'
              }`}
            >
              <div
                className={`px-5 py-3.5 border-b flex flex-wrap items-center justify-between gap-2 ${
                  editingExpCat ? 'border-amber-200' : 'border-slate-200 bg-slate-50'
                }`}
              >
                <div>
                  <h3 className={`text-sm font-bold ${editingExpCat ? 'text-amber-950' : 'text-slate-900'}`}>
                    {editingExpCat
                      ? `Edit Expense: ${editingExpCat.id} — ${editingExpCat.name}`
                      : 'Add Expense Category / Head'}
                  </h3>
                  <p className={`text-xs ${editingExpCat ? 'text-amber-900' : 'text-slate-500'}`}>
                    Configured expenses appear in the list below and in the Expenses &amp; Overheads voucher selector.
                  </p>
                </div>
                {editingExpCat && (
                  <button
                    type="button"
                    onClick={resetExpCatForm}
                    className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg"
                  >
                    Cancel Edit
                  </button>
                )}
              </div>

              <form onSubmit={handleSaveExpCat} className="p-5 bg-white grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-end">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Expense Name *</label>
                  <input
                    type="text"
                    value={expCatName}
                    onChange={e => setExpCatName(e.target.value)}
                    placeholder="e.g. Generator Diesel or Security"
                    required
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Default Classification</label>
                  <select
                    value={expCatAllocType}
                    onChange={e => setExpCatAllocType(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="Factory Overhead (Allocatable)">Factory Overhead (Allocatable)</option>
                    <option value="Direct Selling / Dispatch">Direct Selling / Dispatch</option>
                    <option value="General Admin (Non-Production)">General Admin (Non-Production)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Default Cost Center / Section</label>
                  <input
                    type="text"
                    value={expCatCostCenter}
                    onChange={e => setExpCatCostCenter(e.target.value)}
                    placeholder="e.g. Melting & Die-Casting"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Notes (Optional)</label>
                  <input
                    type="text"
                    value={expCatNotes}
                    onChange={e => setExpCatNotes(e.target.value)}
                    placeholder="Short description..."
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="sm:col-span-2 lg:col-span-4 flex justify-end gap-2">
                  {editingExpCat && (
                    <button
                      type="button"
                      onClick={resetExpCatForm}
                      className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                    >
                      Cancel
                    </button>
                  )}
                  <button
                    type="submit"
                    className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white rounded-lg shadow-xs ${
                      editingExpCat ? 'bg-amber-600 hover:bg-amber-700' : 'bg-slatebrand-700 hover:bg-slatebrand-800'
                    }`}
                  >
                    {editingExpCat ? <Pencil className="w-3.5 h-3.5" /> : <Plus className="w-4 h-4" />}
                    <span>{editingExpCat ? 'Save Expense Changes' : 'Add Expense'}</span>
                  </button>
                </div>
              </form>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-bold text-slate-900">
                  Configured Expenses List ({filteredExpCats.length})
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={expCatSearch}
                    onChange={e => setExpCatSearch(e.target.value)}
                    placeholder="Filter expenses..."
                    className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                  />
                  <ExportButtons
                    onExport={fmt =>
                      downloadSpreadsheet(
                        'FoundryCast_Expense_Categories',
                        'Expenses Config',
                        ['ID', 'Expense Name', 'Default Classification', 'Default Cost Center', 'Notes'],
                        filteredExpCats.map(c => [c.id, c.name, c.defaultAllocationType, c.defaultCostCenter, c.notes || '']),
                        fmt,
                        m => onNotify(m, 'success')
                      )
                    }
                  />
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">ID</th>
                      <th className="px-4 py-2.5 font-semibold">Expense Name</th>
                      <th className="px-4 py-2.5 font-semibold">Default Classification</th>
                      <th className="px-4 py-2.5 font-semibold">Default Cost Center</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Posted Vouchers</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredExpCats.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                          No configured expenses match your filter.
                        </td>
                      </tr>
                    ) : (
                      filteredExpCats.map(cat => {
                        const usedCount = state.expenses.filter(
                          ex => ex.category.toLowerCase() === cat.name.toLowerCase()
                        ).length;
                        const isEditing = editingExpCatId === cat.id;
                        return (
                          <tr key={cat.id} className={isEditing ? 'bg-amber-50/70' : 'hover:bg-slate-50'}>
                            <td className="px-4 py-2.5 font-mono font-bold text-slatebrand-700">{cat.id}</td>
                            <td className="px-4 py-2.5">
                              <div className="font-semibold text-slate-900">{cat.name}</div>
                              {cat.notes && <div className="text-[11px] text-slate-500">{cat.notes}</div>}
                            </td>
                            <td className="px-4 py-2.5">
                              <span
                                className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                                  cat.defaultAllocationType === 'Factory Overhead (Allocatable)'
                                    ? 'bg-slatebrand-50 text-slatebrand-800 border border-slatebrand-200'
                                    : cat.defaultAllocationType === 'Direct Selling / Dispatch'
                                      ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                      : 'bg-slate-100 text-slate-700'
                                }`}
                              >
                                {cat.defaultAllocationType}
                              </span>
                            </td>
                            <td className="px-4 py-2.5 text-slate-700">{cat.defaultCostCenter}</td>
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold text-slate-700">
                              {usedCount}
                            </td>
                            <td className="px-4 py-2.5 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingExpCatId(cat.id);
                                    setExpCatName(cat.name);
                                    setExpCatAllocType(cat.defaultAllocationType);
                                    setExpCatCostCenter(cat.defaultCostCenter);
                                    setExpCatNotes(cat.notes || '');
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg"
                                >
                                  <Pencil className="w-3 h-3" />
                                  <span>Edit</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteExpCat(cat)}
                                  disabled={usedCount > 0}
                                  title={
                                    usedCount > 0
                                      ? `Used in ${usedCount} posted expense voucher(s)`
                                      : `Remove ${cat.name}`
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 disabled:opacity-40 disabled:cursor-not-allowed rounded-lg"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  <span>Remove</span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ASSETS TAB */}
      {subTab === 'assets' && (() => {
        const assetsList = state.assets || [];
        const assetCategories: AssetCategory[] = [
          'Machinery & Equipment',
          'Dies & Molds',
          'Tools & Fixtures',
          'Vehicles',
          'Building & Premises',
          'Office & IT',
          'Other'
        ];
        const filteredAssets = assetsList.filter(a => {
          if (assetCatFilter !== 'All' && a.category !== assetCatFilter) return false;
          return matchesSearch(assetSearch, [
            a.id,
            a.name,
            a.category,
            a.locationSection,
            a.serialOrCode,
            a.status,
            a.notes
          ]);
        });
        const editingAsset = editingAssetId ? assetsList.find(a => a.id === editingAssetId) || null : null;
        const totalBookValue = filteredAssets.reduce((sum, a) => sum + (Number(a.purchaseValue) || 0), 0);
        const activeCount = filteredAssets.filter(a => a.status === 'Active').length;

        const resetAssetForm = () => {
          setEditingAssetId(null);
          setAssetName('');
          setAssetCategory('Machinery & Equipment');
          setAssetPurchaseDate(new Date().toISOString().slice(0, 10));
          setAssetValue('');
          setAssetLocation('');
          setAssetSerial('');
          setAssetStatus('Active');
          setAssetNotes('');
        };

        const handleSaveAsset = (e: React.FormEvent) => {
          e.preventDefault();
          const cleanName = assetName.trim();
          if (!cleanName) {
            onNotify('Please enter an asset name.', 'error');
            return;
          }
          const numValue = Math.max(0, Number(assetValue) || 0);
          const duplicate = assetsList.some(
            a => a.id !== editingAssetId && a.name.toLowerCase() === cleanName.toLowerCase()
          );
          if (duplicate) {
            onNotify(`Asset "${cleanName}" already exists.`, 'error');
            return;
          }

          if (editingAsset) {
            setState(prev => ({
              ...prev,
              assets: (prev.assets || []).map(a =>
                a.id === editingAsset.id
                  ? {
                      ...a,
                      name: cleanName,
                      category: assetCategory,
                      purchaseDate: assetPurchaseDate || a.purchaseDate,
                      purchaseValue: numValue,
                      locationSection: assetLocation.trim() || 'Factory Floor',
                      serialOrCode: assetSerial.trim(),
                      status: assetStatus,
                      notes: assetNotes.trim()
                    }
                  : a
              )
            }));
            onNotify(`Asset "${cleanName}" (${editingAsset.id}) updated.`, 'success');
            resetAssetForm();
          } else {
            const id = nextId('AST', assetsList);
            setState(prev => ({
              ...prev,
              assets: [
                ...(prev.assets || []),
                {
                  id,
                  name: cleanName,
                  category: assetCategory,
                  purchaseDate: assetPurchaseDate || new Date().toISOString().slice(0, 10),
                  purchaseValue: numValue,
                  locationSection: assetLocation.trim() || 'Factory Floor',
                  serialOrCode: assetSerial.trim(),
                  status: assetStatus,
                  notes: assetNotes.trim()
                }
              ]
            }));
            onNotify(`Asset "${cleanName}" (${id}) added to registry.`, 'success');
            resetAssetForm();
          }
        };

        const handleDeleteAsset = (asset: (typeof assetsList)[number]) => {
          onConfirmAction({
            title: `Remove Asset "${asset.name}"?`,
            message: `Remove ${asset.name} (${asset.id}) from the fixed assets registry?`,
            okLabel: 'Remove Asset',
            onConfirm: () => {
              setState(prev => ({
                ...prev,
                assets: (prev.assets || []).filter(a => a.id !== asset.id)
              }));
              if (editingAssetId === asset.id) resetAssetForm();
              onNotify(`Asset "${asset.name}" removed.`, 'info');
            }
          });
        };

        return (
          <div className="space-y-6">
            <div
              className={`rounded-xl border shadow-xs overflow-hidden ${
                editingAsset ? 'bg-amber-50 border-amber-300' : 'bg-white border-slate-200'
              }`}
            >
              <div
                className={`px-5 py-3.5 border-b flex flex-wrap items-center justify-between gap-2 ${
                  editingAsset ? 'border-amber-200' : 'border-slate-200 bg-slate-50'
                }`}
              >
                <div>
                  <h3 className={`text-sm font-bold ${editingAsset ? 'text-amber-950' : 'text-slate-900'}`}>
                    {editingAsset
                      ? `Edit Asset: ${editingAsset.id} — ${editingAsset.name}`
                      : 'Add Fixed Asset / Machinery'}
                  </h3>
                  <p className={`text-xs ${editingAsset ? 'text-amber-900' : 'text-slate-500'}`}>
                    Register factory machinery, dies, tools, vehicles, and premises. Active machinery also appears in item machine assignment options.
                  </p>
                </div>
                {editingAsset && (
                  <button
                    type="button"
                    onClick={resetAssetForm}
                    className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg"
                  >
                    Cancel Edit
                  </button>
                )}
              </div>

              <form onSubmit={handleSaveAsset} className="p-5 bg-white grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-end">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Asset Name *</label>
                  <input
                    type="text"
                    value={assetName}
                    onChange={e => setAssetName(e.target.value)}
                    placeholder="e.g. Hydraulic Press 60T"
                    required
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Asset Category</label>
                  <select
                    value={assetCategory}
                    onChange={e => setAssetCategory(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {assetCategories.map(cat => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Purchase Date</label>
                  <input
                    type="date"
                    value={assetPurchaseDate}
                    onChange={e => setAssetPurchaseDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Purchase Value (Rs.)</label>
                  <NumericInput
                    min={0}
                    step="1"
                    value={assetValue}
                    onValueChange={v => setAssetValue(v > 0 ? String(v) : '')}
                    placeholder="0"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Location / Floor Section</label>
                  <input
                    type="text"
                    value={assetLocation}
                    onChange={e => setAssetLocation(e.target.value)}
                    placeholder="e.g. Casting Bay 1"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Serial / Tag No.</label>
                  <input
                    type="text"
                    value={assetSerial}
                    onChange={e => setAssetSerial(e.target.value)}
                    placeholder="e.g. KDK-150-02"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Status</label>
                  <select
                    value={assetStatus}
                    onChange={e => setAssetStatus(e.target.value as AssetStatus)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="Active">Active</option>
                    <option value="Under Maintenance">Under Maintenance</option>
                    <option value="Retired">Retired</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Notes (Optional)</label>
                  <input
                    type="text"
                    value={assetNotes}
                    onChange={e => setAssetNotes(e.target.value)}
                    placeholder="Specs, capacity or vendor..."
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="sm:col-span-2 lg:col-span-4 flex justify-end gap-2">
                  {editingAsset && (
                    <button
                      type="button"
                      onClick={resetAssetForm}
                      className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                    >
                      Cancel
                    </button>
                  )}
                  <button
                    type="submit"
                    className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white rounded-lg shadow-xs ${
                      editingAsset ? 'bg-amber-600 hover:bg-amber-700' : 'bg-slatebrand-700 hover:bg-slatebrand-800'
                    }`}
                  >
                    {editingAsset ? <Pencil className="w-3.5 h-3.5" /> : <Plus className="w-4 h-4" />}
                    <span>{editingAsset ? 'Save Asset Changes' : 'Add Asset'}</span>
                  </button>
                </div>
              </form>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-sm font-bold text-slate-900">
                    Registered Assets ({filteredAssets.length})
                  </span>
                  <span className="text-xs text-slate-500">
                    Active: <strong className="text-slate-800">{activeCount}</strong> &middot; Total Value:{' '}
                    <strong className="font-mono tabular-nums text-slatebrand-800">{fmtCurr(totalBookValue)}</strong>
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={assetCatFilter}
                    onChange={e => setAssetCatFilter(e.target.value)}
                    className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="All">All Categories</option>
                    {assetCategories.map(cat => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={assetSearch}
                    onChange={e => setAssetSearch(e.target.value)}
                    placeholder="Filter assets..."
                    className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                  />
                  <ExportButtons
                    onExport={fmt =>
                      downloadSpreadsheet(
                        'FoundryCast_Assets',
                        'Fixed Assets',
                        ['Asset ID', 'Asset Name', 'Category', 'Serial / Tag', 'Location / Section', 'Purchase Date', 'Value (Rs.)', 'Status', 'Notes'],
                        filteredAssets.map(a => [
                          a.id,
                          a.name,
                          a.category,
                          a.serialOrCode || '',
                          a.locationSection,
                          a.purchaseDate,
                          a.purchaseValue,
                          a.status,
                          a.notes || ''
                        ]),
                        fmt,
                        m => onNotify(m, 'success')
                      )
                    }
                  />
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">ID</th>
                      <th className="px-4 py-2.5 font-semibold">Asset Name</th>
                      <th className="px-4 py-2.5 font-semibold">Category</th>
                      <th className="px-4 py-2.5 font-semibold">Location / Tag</th>
                      <th className="px-4 py-2.5 font-semibold">Purchased</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Value (Rs.)</th>
                      <th className="px-4 py-2.5 font-semibold">Status</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredAssets.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="px-4 py-8 text-center text-slate-400">
                          No assets recorded yet. Add machinery, dies, or equipment above.
                        </td>
                      </tr>
                    ) : (
                      filteredAssets.map(asset => {
                        const isEditing = editingAssetId === asset.id;
                        return (
                          <tr key={asset.id} className={isEditing ? 'bg-amber-50/70' : 'hover:bg-slate-50'}>
                            <td className="px-4 py-2.5 font-mono font-bold text-slatebrand-700 whitespace-nowrap">
                              {asset.id}
                            </td>
                            <td className="px-4 py-2.5">
                              <div className="font-semibold text-slate-900">{asset.name}</div>
                              {asset.notes && <div className="text-[11px] text-slate-500">{asset.notes}</div>}
                            </td>
                            <td className="px-4 py-2.5 text-slate-700 whitespace-nowrap">{asset.category}</td>
                            <td className="px-4 py-2.5">
                              <div className="text-slate-700">{asset.locationSection}</div>
                              {asset.serialOrCode && (
                                <div className="text-[11px] font-mono text-slate-500">{asset.serialOrCode}</div>
                              )}
                            </td>
                            <td className="px-4 py-2.5 font-mono text-slate-600 whitespace-nowrap">
                              {asset.purchaseDate}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold text-slate-800 whitespace-nowrap">
                              {fmtCurr(asset.purchaseValue)}
                            </td>
                            <td className="px-4 py-2.5 whitespace-nowrap">
                              <span
                                className={`inline-block px-2 py-0.5 rounded-md text-[11px] font-semibold border ${
                                  asset.status === 'Active'
                                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                    : asset.status === 'Under Maintenance'
                                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                                      : 'bg-slate-100 text-slate-600 border-slate-200'
                                }`}
                              >
                                {asset.status}
                              </span>
                            </td>
                            <td className="px-4 py-2.5 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingAssetId(asset.id);
                                    setAssetName(asset.name);
                                    setAssetCategory(asset.category);
                                    setAssetPurchaseDate(asset.purchaseDate);
                                    setAssetValue(String(asset.purchaseValue || ''));
                                    setAssetLocation(asset.locationSection);
                                    setAssetSerial(asset.serialOrCode);
                                    setAssetStatus(asset.status);
                                    setAssetNotes(asset.notes || '');
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg"
                                >
                                  <Pencil className="w-3 h-3" />
                                  <span>Edit</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteAsset(asset)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 rounded-lg"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  <span>Remove</span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
