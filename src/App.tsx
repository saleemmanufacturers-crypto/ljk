import React, { useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  ArrowDownLeft,
  ArrowUpRight,
  BarChart3,
  BellRing,
  BookOpen,
  Boxes,
  Calculator,
  ChevronDown,
  ChevronRight,
  Download,
  Droplets,
  Eraser,
  Factory,
  FileSpreadsheet,
  Hammer,
  Landmark,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  Receipt,
  RotateCcw,
  ShieldAlert,
  ShoppingCart,
  Sliders,
  SlidersHorizontal,
  Sparkles,
  Truck,
  Upload,
  UploadCloud,
  Users,
  X
} from 'lucide-react';
import {
  ConfirmModal,
  ItemQuickPopup,
  StandardEditorPopup,
  StandardEditorPayload,
  ToastContainer
} from './erp/components/SharedUI';
import { SetupWizard } from './erp/components/SetupWizard';
import { WorkflowGuideBanner } from './erp/components/WorkflowGuideBanner';
import {
  APP_UPDATES,
  LATEST_APP_UPDATE_ID,
  loadUpdatesPrefs,
  saveUpdatesPrefs,
  type AppUpdateEntry,
  type UpdateGuideStep,
  type UpdatesUiPrefs
} from './erp/updatesRegistry';
import {
  getBlankState,
  getDefaultState,
  getPendingUploadMeta,
  getUserStorageKey,
  loadERPState,
  normalizeState,
  saveERPState,
  setPendingUploadMeta,
  STORAGE_KEY
} from './erp/seed';
import { groupPendingPayrollsByOperator } from './erp/engine';
import type { ConfigSubTab, ERPState, MaterialStandard, RouteId, ToastMessage, ToastType } from './erp/types';
import { isSystemBlank, nextId } from './erp/utils';
import {
  auth,
  authFetch,
  clearGoogleAccessToken,
  connectGoogleSheets,
  getGoogleAccessToken,
  logOut,
  signInWithGoogle
} from './lib/firebase';
import { ConfigurationsView } from './erp/views/ConfigurationsView';
import { DashboardView } from './erp/views/DashboardView';
import { ExpensesView, PayrollView } from './erp/views/ExpensesPayrollViews';
import {
  GoogleSheetsBackupView,
  GoogleSignInButton,
  type SheetsMetaState
} from './erp/views/GoogleSheetsBackupView';
import {
  AuditView,
  ConsumablesInventoryView,
  CostPerUnitView,
  FinishedGoodsView,
  RawMaterialsView
} from './erp/views/InventoryViews';
import {
  CashBanksView,
  CustomersLedgerView,
  MaterialsLedgerView,
  PaymentsView,
  ReceiptsView,
  ReportsView,
  VendorsLedgerView
} from './erp/views/LedgersReportsViews';
import { ProductionView } from './erp/views/ProductionView';
import { PurchasesView, SalesView } from './erp/views/SalesPurchasesViews';
import { UpdatesView } from './erp/views/UpdatesView';
import { AdjustmentsView } from './erp/views/AdjustmentsView';

interface NavItem {
  id: RouteId;
  label: string;
  section: string;
  subtitle: string;
  icon: React.FC<{ className?: string }>;
}

const NAV_ITEMS: NavItem[] = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    section: 'Operations',
    subtitle: 'Executive KPIs, metal custody balances, yield efficiency & pending audit queue',
    icon: LayoutDashboard
  },
  {
    id: 'production',
    label: 'Production',
    section: 'Operations',
    subtitle: 'Daily casting/drawing batches & physical consumable consumption weight allocations',
    icon: Hammer
  },
  {
    id: 'raw_materials',
    label: 'Raw Material Inventory',
    section: 'Operations',
    subtitle: 'Party-supplied alloys & own ingots tracked by ownership and weight',
    icon: Layers
  },
  {
    id: 'consumable_inventory',
    label: 'Consumable Items Inventory',
    section: 'Operations',
    subtitle: 'Furnace oils, lube oils, crucibles & tooling pools allocated by production weight',
    icon: Droplets
  },
  {
    id: 'finished_goods',
    label: 'Finished Goods Inventory',
    section: 'Operations',
    subtitle: 'Segregated Party Custody vs Own Material finished stock pools',
    icon: Package
  },
  {
    id: 'cost_per_unit',
    label: 'Cost Per Unit',
    section: 'Operations',
    subtitle: 'Piece-level manufacturing cost & margin simulator with period overhead suggestion',
    icon: Calculator
  },
  {
    id: 'audit',
    label: 'Audit & Reconciliation',
    section: 'Operations',
    subtitle: 'Physical tank dip-stick checks & Dual-Scale anti-theft dispatch gate',
    icon: ShieldAlert
  },
  {
    id: 'adjustments',
    label: 'Adjustments & Deletions',
    section: 'Operations',
    subtitle: 'Remove duplicate/mistake entries safely & record manual stock/balance adjustments',
    icon: SlidersHorizontal
  },
  {
    id: 'sales',
    label: 'Sales & Job-Work',
    section: 'Financials',
    subtitle: 'Job-work labor invoices, own-material sales & sales returns with dual-scale audit',
    icon: Receipt
  },
  {
    id: 'purchases',
    label: 'Purchases & Inward',
    section: 'Financials',
    subtitle: 'Own-material vendor bills and zero-payable party metal inward gate passes',
    icon: ShoppingCart
  },
  {
    id: 'expenses',
    label: 'Expenses & Overheads',
    section: 'Financials',
    subtitle: 'Factory power/maintenance overheads allocated by billing period to production batches',
    icon: Boxes
  },
  {
    id: 'payroll',
    label: 'Payroll & Wages',
    section: 'Financials',
    subtitle: 'Batch wage referral approvals, daily wages, monthly salaries & loan advance deductions',
    icon: Users
  },
  {
    id: 'cash_banks',
    label: 'Cash & Banks',
    section: 'Ledgers & Cash',
    subtitle: 'Consolidated cash till & bank account balances and transaction stream',
    icon: Landmark
  },
  {
    id: 'customers_ledger',
    label: 'Customers Ledger',
    section: 'Ledgers & Cash',
    subtitle: 'Customer receivable summaries & running-balance account statements',
    icon: Users
  },
  {
    id: 'vendors_ledger',
    label: 'Vendors Ledger',
    section: 'Ledgers & Cash',
    subtitle: 'Supplier payable balances & vendor purchase/payment statements',
    icon: Truck
  },
  {
    id: 'materials_ledger',
    label: 'Materials Ledger',
    section: 'Ledgers & Cash',
    subtitle: 'Running-balance stock ledgers for Raw Materials, Consumables, Production & Audit Adjustments',
    icon: BookOpen
  },
  {
    id: 'receipts',
    label: 'Receipts',
    section: 'Ledgers & Cash',
    subtitle: 'Record customer cash, cheque & bank transfer collections',
    icon: ArrowDownLeft
  },
  {
    id: 'payments',
    label: 'Payments',
    section: 'Ledgers & Cash',
    subtitle: 'Record vendor bill settlements & outward remittances',
    icon: ArrowUpRight
  },
  {
    id: 'reports',
    label: 'Reports (7)',
    section: 'Analytics & Masters',
    subtitle: 'P&L, Balance Sheet, Party Metal Audit, Process Variance, Scale Log & Aging',
    icon: BarChart3
  },
  {
    id: 'configurations',
    label: 'Configurations',
    section: 'Analytics & Masters',
    subtitle: 'Materials, Process Standards, Item Masters, Customers, Vendors, Accounts & Staff',
    icon: Sliders
  },
  {
    id: 'sheets_backup',
    label: 'Google Sheets Backup',
    section: 'Analytics & Masters',
    subtitle: 'Dual backup to Google Sheets with live spreadsheet data reader',
    icon: FileSpreadsheet
  },
  {
    id: 'updates',
    label: "What's New & Guides",
    section: 'Analytics & Masters',
    subtitle: 'Recent app updates, change highlights & closable step-by-step workflow guides',
    icon: Sparkles
  }
];

const INVENTORY_ROUTES: RouteId[] = ['raw_materials', 'consumable_inventory', 'finished_goods'];

export default function App() {
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [googleAccessToken, setGoogleAccessToken] = useState<string | null>(() => getGoogleAccessToken());
  const [sheetsMeta, setSheetsMeta] = useState<SheetsMetaState>({ spreadsheetId: null, lastBackupAt: null });
  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [hasLoadedWorkspace, setHasLoadedWorkspace] = useState(false);
  const [pendingUpload, setPendingUpload] = useState(false);
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
  const [isUploading, setIsUploading] = useState(false);

  const [state, setState] = useState<ERPState>(() => loadERPState());
  const [activeRoute, setActiveRoute] = useState<RouteId>('dashboard');
  const [configSubTab, setConfigSubTab] = useState<ConfigSubTab>('materials');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [inventoryMenuOpen, setInventoryMenuOpen] = useState(false);
  const [wizardMode, setWizardMode] = useState(false);

  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [confirmState, setConfirmState] = useState<{
    open: boolean;
    title: string;
    message: string;
    okLabel?: string;
    onConfirm: () => void;
  }>({ open: false, title: '', message: '', onConfirm: () => {} });

  const [quickPopupItemCode, setQuickPopupItemCode] = useState<string | null>(null);
  const [editingItemCode, setEditingItemCode] = useState<string | null>(null);
  const [selectedMaterialPoolId, setSelectedMaterialPoolId] = useState<string>('');
  const [prodSubTab, setProdSubTab] = useState<'batches' | 'consumables' | undefined>(undefined);
  const [prodConsumablePoolId, setProdConsumablePoolId] = useState<string>('');
  const [materialLedgerReturn, setMaterialLedgerReturn] = useState<{
    route: RouteId;
    subTab?: ConfigSubTab;
    label: string;
  } | null>(null);
  const [updatesPrefs, setUpdatesPrefs] = useState<UpdatesUiPrefs>(() => loadUpdatesPrefs(null));
  const [activeGuideId, setActiveGuideId] = useState<string | null>(null);

  const [stdModal, setStdModal] = useState<{
    open: boolean;
    mode: 'edit' | 'new';
    std: MaterialStandard;
  }>({
    open: false,
    mode: 'new',
    std: {
      id: 'STD-002',
      material: '',
      processType: 'Melting & Die-Casting',
      isDefault: false,
      batchBasisKg: 1000,
      wastagePct: 6,
      furnaceOilLtr: 0,
      lubeOilLtr: 0,
      crucibleLifeKg: 0,
      notes: ''
    }
  });

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const skipNextSaveRef = useRef(false);
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());
  const stateRef = useRef<ERPState>(state);
  const localRevisionRef = useRef(0);

  const commitState: React.Dispatch<React.SetStateAction<ERPState>> = action => {
    const next = typeof action === 'function' ? action(stateRef.current) : action;
    if (next === stateRef.current) return;
    stateRef.current = next;
    localRevisionRef.current += 1;
    if (authUser && hasLoadedWorkspace) {
      saveERPState(next, authUser.uid);
      setPendingUploadMeta(authUser.uid, true);
      setPendingUpload(true);
    } else {
      saveERPState(next);
    }
    setState(next);
  };

  const uploadSnapshotOnline = (
    uid: string,
    snapshot: ERPState,
    revision: number,
    notifySuccess = false
  ): Promise<boolean> => {
    const task = saveChainRef.current
      .catch(() => undefined)
      .then(async () => {
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          setIsOnline(false);
          return false;
        }
        const activeSnapshot = localRevisionRef.current > revision ? stateRef.current : snapshot;
        const activeRevision = Math.max(revision, localRevisionRef.current);
        setIsUploading(true);
        try {
          const res = await authFetch('/api/erp/state', {
            method: 'PUT',
            body: JSON.stringify({ state: activeSnapshot }),
          });
          if (!res.ok) {
            const body = await res.json().catch(() => ({} as { error?: string }));
            if (body.error) {
              throw new Error(body.error);
            }
            if (res.status === 401) {
              throw new Error('Your sign-in session expired. Please sign out and sign in again.');
            }
            if (res.status === 413) {
              throw new Error('Workspace data is too large to upload.');
            }
            if (res.status >= 502 && res.status <= 504) {
              throw new Error('Server is temporarily unavailable. Your changes are saved locally — please retry in a moment.');
            }
            throw new Error(`Unable to upload changes online (HTTP ${res.status}).`);
          }
          if (localRevisionRef.current === activeRevision) {
            setPendingUploadMeta(uid, false);
            setPendingUpload(false);
          }
          setWorkspaceError(null);
          if (notifySuccess) {
            showToast('Local entries uploaded online.', 'success');
          }
          return true;
        } catch (err: unknown) {
          const msg = err instanceof Error && err.message ? err.message : 'Unable to upload changes online.';
          setWorkspaceError(msg);
          return false;
        } finally {
          setIsUploading(false);
        }
      });

    saveChainRef.current = task.then(() => undefined);
    return task;
  };

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      if (authUser && hasLoadedWorkspace && getPendingUploadMeta(authUser.uid).pending) {
        void uploadSnapshotOnline(authUser.uid, stateRef.current, localRevisionRef.current, true);
      }
    };
    const handleOffline = () => {
      setIsOnline(false);
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authUser, hasLoadedWorkspace]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, user => {
      setAuthUser(user);
      setAuthLoading(false);
      if (!user) {
        clearGoogleAccessToken();
        setGoogleAccessToken(null);
        setSheetsMeta({ spreadsheetId: null, lastBackupAt: null });
        setHasLoadedWorkspace(false);
        setPendingUpload(false);
        setWorkspaceError(null);
        const resetBlank = normalizeState(getDefaultState());
        stateRef.current = resetBlank;
        localRevisionRef.current = 0;
        skipNextSaveRef.current = true;
        setState(resetBlank);
      } else {
        setGoogleAccessToken(getGoogleAccessToken());
      }
    });
    return unsubscribe;
  }, []);

  const loadWorkspace = async (user: User) => {
    setWorkspaceLoading(true);
    setWorkspaceError(null);
    const hasPendingLocal =
      getPendingUploadMeta(user.uid).pending &&
      Boolean(localStorage.getItem(getUserStorageKey(user.uid)));
    if (hasPendingLocal) {
      const localPendingState = loadERPState(user.uid);
      stateRef.current = localPendingState;
      skipNextSaveRef.current = true;
      setState(localPendingState);
      setWizardMode(Boolean(localPendingState.isBlankInitialized && isSystemBlank(localPendingState) && localPendingState.materials.length === 0));
      setPendingUpload(true);
      setHasLoadedWorkspace(true);
      setWorkspaceLoading(false);
      if (typeof navigator === 'undefined' || navigator.onLine) {
        void uploadSnapshotOnline(user.uid, localPendingState, localRevisionRef.current, true);
      }
      return;
    }

    try {
      const res = await authFetch('/api/erp/state');
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || 'Unable to load your business workspace.');
      }
      const data = (await res.json()) as {
        exists: boolean;
        state: ERPState | null;
        sheetsMeta?: SheetsMetaState;
      };
      if (data.sheetsMeta) {
        setSheetsMeta({
          spreadsheetId: data.sheetsMeta.spreadsheetId || null,
          lastBackupAt: data.sheetsMeta.lastBackupAt || null,
        });
      }
      if (data.exists && data.state) {
        const normalized = normalizeState(data.state);
        stateRef.current = normalized;
        skipNextSaveRef.current = true;
        setState(normalized);
        setWizardMode(Boolean(normalized.isBlankInitialized && isSystemBlank(normalized) && normalized.materials.length === 0));
        saveERPState(normalized, user.uid);
        setPendingUploadMeta(user.uid, false);
        setPendingUpload(false);
        setHasLoadedWorkspace(true);
      } else {
        let initialState: ERPState;
        const userLocalRaw = localStorage.getItem(getUserStorageKey(user.uid));
        const legacyLocalRaw = !userLocalRaw ? localStorage.getItem(STORAGE_KEY) : null;
        const localRaw = userLocalRaw || legacyLocalRaw;
        if (localRaw) {
          try {
            initialState = normalizeState(JSON.parse(localRaw));
            if (legacyLocalRaw) {
              localStorage.removeItem(STORAGE_KEY);
            }
          } catch {
            initialState = normalizeState(getDefaultState());
          }
        } else {
          initialState = normalizeState(getDefaultState());
        }

        stateRef.current = initialState;
        skipNextSaveRef.current = true;
        setState(initialState);
        setWizardMode(Boolean(initialState.isBlankInitialized && isSystemBlank(initialState) && initialState.materials.length === 0));
        saveERPState(initialState, user.uid);
        setPendingUploadMeta(user.uid, true);
        setPendingUpload(true);
        setHasLoadedWorkspace(true);
        void uploadSnapshotOnline(user.uid, initialState, localRevisionRef.current);
      }
    } catch (err: unknown) {
      const cachedRaw = localStorage.getItem(getUserStorageKey(user.uid));
      if (cachedRaw) {
        try {
          const cachedState = normalizeState(JSON.parse(cachedRaw));
          stateRef.current = cachedState;
          skipNextSaveRef.current = true;
          setState(cachedState);
          setHasLoadedWorkspace(true);
          const msg = err instanceof Error ? err.message : 'Working from local copy — unable to reach server.';
          setWorkspaceError(msg);
          return;
        } catch {
          // Fall through to error screen
        }
      }
      const msg = err instanceof Error ? err.message : 'Unable to load your business workspace.';
      setWorkspaceError(msg);
      console.error('Workspace load error:', err);
    } finally {
      setWorkspaceLoading(false);
    }
  };

  useEffect(() => {
    if (authUser) {
      void loadWorkspace(authUser);
    }
  }, [authUser]);

  useEffect(() => {
    if (!authUser || !hasLoadedWorkspace) return;
    const loaded = loadUpdatesPrefs(authUser.uid);
    const latestUpdate = APP_UPDATES[0];
    if (
      latestUpdate &&
      loaded.notifiedToastId !== latestUpdate.id &&
      !loaded.acknowledgedIds.includes(latestUpdate.id)
    ) {
      const nextPrefs: UpdatesUiPrefs = {
        ...loaded,
        notifiedToastId: latestUpdate.id
      };
      saveUpdatesPrefs(nextPrefs, authUser.uid);
      setUpdatesPrefs(nextPrefs);
      showToast(
        `New update available: ${latestUpdate.title}. Open What's New & Guides to review instructions.`,
        'info'
      );
    } else {
      setUpdatesPrefs(loaded);
    }
  }, [authUser, hasLoadedWorkspace]);

  useEffect(() => {
    if (!authUser || !hasLoadedWorkspace) return;

    if (skipNextSaveRef.current) {
      skipNextSaveRef.current = false;
      return;
    }

    const snapshot = state;
    const revision = localRevisionRef.current;
    const uid = authUser.uid;
    const timer = window.setTimeout(() => {
      void uploadSnapshotOnline(uid, snapshot, revision);
    }, 250);

    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, authUser, hasLoadedWorkspace]);

  const handleSignIn = async () => {
    setAuthError(null);
    try {
      const result = await signInWithGoogle();
      setGoogleAccessToken(result.accessToken);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Sign-in could not be completed. Please try again.';
      setAuthError(msg);
    }
  };

  const handleConnectGoogleSheets = async (): Promise<string | null> => {
    const token = await connectGoogleSheets();
    setGoogleAccessToken(token);
    return token;
  };

  const handleClearGoogleToken = () => {
    clearGoogleAccessToken();
    setGoogleAccessToken(null);
  };

  const handleSaveSheetsMeta = async (nextMeta: SheetsMetaState) => {
    const res = await authFetch('/api/erp/sheets-meta', {
      method: 'PATCH',
      body: JSON.stringify(nextMeta),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.error || 'Unable to save Google Sheet link.');
    }
    const data = (await res.json()) as { sheetsMeta?: SheetsMetaState };
    setSheetsMeta(data.sheetsMeta || nextMeta);
  };

  const handleSignOut = async () => {
    try {
      clearGoogleAccessToken();
      setGoogleAccessToken(null);
      await logOut();
    } catch {
      showToast('Could not sign out right now.', 'error');
    }
  };

  const showToast = (message: string, type: ToastType = 'info') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts(prev => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, 4500);
  };

  const handleNavigate = (route: RouteId, subTab?: ConfigSubTab) => {
    setWizardMode(false);
    if (route !== 'materials_ledger') {
      setMaterialLedgerReturn(null);
    }
    if (INVENTORY_ROUTES.includes(route)) {
      setInventoryMenuOpen(true);
    }
    setActiveRoute(route);
    if (route === 'configurations' && subTab) {
      setConfigSubTab(subTab);
    }
    setSidebarOpen(false);
  };

  const handleOpenMaterialLedger = (
    poolId: string,
    returnTo?: { route: RouteId; subTab?: ConfigSubTab; label: string }
  ) => {
    setWizardMode(false);
    setSelectedMaterialPoolId(poolId);
    setMaterialLedgerReturn(returnTo || null);
    setActiveRoute('materials_ledger');
    setSidebarOpen(false);
  };

  const handleOpenConsumableAllocation = (poolId: string) => {
    setWizardMode(false);
    setProdSubTab('consumables');
    setProdConsumablePoolId(poolId);
    setActiveRoute('production');
    setSidebarOpen(false);
  };

  const commitUpdatesPrefs = (updater: (prev: UpdatesUiPrefs) => UpdatesUiPrefs) => {
    setUpdatesPrefs(prev => {
      const next = updater(prev);
      saveUpdatesPrefs(next, authUser?.uid);
      return next;
    });
  };

  const handleAcknowledgeUpdate = (updateId: string) => {
    commitUpdatesPrefs(prev => ({
      ...prev,
      acknowledgedIds: prev.acknowledgedIds.includes(updateId)
        ? prev.acknowledgedIds
        : [...prev.acknowledgedIds, updateId],
      dismissedBannerId: updateId === LATEST_APP_UPDATE_ID ? updateId : prev.dismissedBannerId
    }));
  };

  const handleAcknowledgeAllUpdates = () => {
    const allIds = APP_UPDATES.map(u => u.id);
    commitUpdatesPrefs(prev => ({
      ...prev,
      acknowledgedIds: allIds,
      dismissedBannerId: LATEST_APP_UPDATE_ID
    }));
    showToast('All updates marked as read.', 'success');
  };

  const handleDismissUpdateBanner = () => {
    commitUpdatesPrefs(prev => ({
      ...prev,
      dismissedBannerId: LATEST_APP_UPDATE_ID
    }));
  };

  const handleToggleInlineGuide = (updateId: string, open: boolean) => {
    commitUpdatesPrefs(prev => ({
      ...prev,
      closedGuideIds: open
        ? prev.closedGuideIds.filter(id => id !== updateId)
        : prev.closedGuideIds.includes(updateId)
          ? prev.closedGuideIds
          : [...prev.closedGuideIds, updateId]
    }));
  };

  const handleJumpStep = (step: UpdateGuideStep, markReadUpdateId?: string) => {
    if (markReadUpdateId) {
      handleAcknowledgeUpdate(markReadUpdateId);
    }
    if (!step.targetRoute) return;
    setWizardMode(false);
    if (step.targetRoute === 'production' && step.targetProdSubTab) {
      setProdSubTab(step.targetProdSubTab);
    }
    handleNavigate(step.targetRoute, step.targetSubTab);
  };

  const handleLaunchScreenGuide = (update: AppUpdateEntry) => {
    setWizardMode(false);
    setActiveGuideId(update.id);
    if (update.primaryRoute === 'production' && update.primaryProdSubTab) {
      setProdSubTab(update.primaryProdSubTab);
    }
    handleNavigate(update.primaryRoute, update.primarySubTab);
  };

  const openStandardEditor = (mode: 'edit' | 'new', partialStd?: Partial<MaterialStandard>) => {
    const rawMats = state.materials.filter(m => (m.kind || 'Raw Material') === 'Raw Material');
    if (mode === 'edit' && partialStd) {
      setStdModal({
        open: true,
        mode: 'edit',
        std: {
          id: partialStd.id || 'STD-001',
          materialId: partialStd.materialId || '',
          material: partialStd.material || '',
          processType: partialStd.processType || 'Melting & Die-Casting',
          isDefault: Boolean(partialStd.isDefault),
          batchBasisKg: Number(partialStd.batchBasisKg) || 1000,
          wastagePct: Number(partialStd.wastagePct) || 0,
          furnaceOilLtr: 0,
          lubeOilLtr: 0,
          crucibleLifeKg: 0,
          linkedConsumables: [],
          notes: partialStd.notes || ''
        }
      });
    } else {
      setStdModal({
        open: true,
        mode: 'new',
        std: {
          id: nextId('STD', state.standards),
          materialId: partialStd?.materialId || rawMats[0]?.id || '',
          material: partialStd?.material || rawMats[0]?.name || '',
          processType: partialStd?.processType || 'Melting & Die-Casting',
          isDefault: false,
          batchBasisKg: 1000,
          wastagePct: 6.0,
          furnaceOilLtr: 0,
          lubeOilLtr: 0,
          crucibleLifeKg: 0,
          linkedConsumables: [],
          notes: ''
        }
      });
    }
  };

  const handleSaveStandardPopup = (payload: StandardEditorPayload) => {
    const nowDate = new Date().toISOString().slice(0, 10);
    const nowTs = new Date().toISOString().slice(0, 16).replace('T', ' ');
    const matchedMat =
      state.materials.find(
        m => (m.kind || 'Raw Material') === 'Raw Material' && m.name.toLowerCase() === payload.material.toLowerCase()
      ) || state.materials.find(m => m.name.toLowerCase() === payload.material.toLowerCase());
    if (!payload.material) {
      showToast('Please select a saved Base Raw Material first.', 'error');
      return;
    }

    const summaryStr = `${payload.processType}, Basis ${payload.batchBasisKg} kg, Wastage ${payload.wastagePct}%${
      payload.isDefault ? ' [Default]' : ''
    }`;

    commitState(prev => {
      let nextStds = [...prev.standards];
      const stdId = payload.mode === 'new' ? nextId('STD', nextStds) : payload.standardId || nextId('STD', nextStds);
      if (payload.isDefault) {
        nextStds = nextStds.map(s => ({ ...s, isDefault: false }));
      }
      if (payload.mode === 'new') {
        nextStds.push({
          id: stdId,
          materialId: matchedMat?.id || '',
          material: payload.material,
          processType: payload.processType,
          isDefault: payload.isDefault || nextStds.length === 0,
          batchBasisKg: payload.batchBasisKg,
          wastagePct: payload.wastagePct,
          furnaceOilLtr: 0,
          lubeOilLtr: 0,
          crucibleLifeKg: 0,
          linkedConsumables: [],
          notes: payload.notes
        });
      } else {
        nextStds = nextStds.map(s =>
          s.id === stdId
            ? {
                ...s,
                materialId: matchedMat?.id || s.materialId || '',
                material: payload.material,
                processType: payload.processType,
                isDefault: payload.isDefault ? true : s.isDefault,
                batchBasisKg: payload.batchBasisKg,
                wastagePct: payload.wastagePct,
                furnaceOilLtr: 0,
                lubeOilLtr: 0,
                crucibleLifeKg: 0,
                linkedConsumables: [],
                notes: payload.notes
              }
            : s
        );
        if (!nextStds.some(s => s.isDefault) && nextStds[0]) {
          nextStds[0] = { ...nextStds[0], isDefault: true };
        }
      }

      const logAction = payload.mode === 'new' ? 'Created' : 'Edited';
      const mhEvent = payload.mode === 'new' ? 'Standard Created' : 'Standard Edited';

      return {
        ...prev,
        standards: nextStds,
        standardLogs: [
          {
            id: nextId('SLOG', prev.standardLogs),
            date: nowDate,
            timestamp: nowTs,
            action: logAction,
            standardId: stdId,
            materialId: matchedMat?.id || '',
            material: payload.material,
            processType: payload.processType,
            changeSummary: summaryStr
          },
          ...prev.standardLogs
        ],
        materialHistory: [
          {
            id: nextId('MH', prev.materialHistory),
            date: nowDate,
            timestamp: nowTs,
            materialId: matchedMat?.id || '',
            materialName: payload.material,
            eventType: mhEvent,
            standardId: stdId,
            details: summaryStr
          },
          ...prev.materialHistory
        ]
      };
    });

    setStdModal(prev => ({ ...prev, open: false }));
    showToast(
      payload.mode === 'new'
        ? `Created standard for ${payload.material}.`
        : `Updated standard ${payload.standardId}.`,
      'success'
    );
  };

  const handleBackupJSON = () => {
    const json = JSON.stringify(state, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `FoundryCast_Backup_${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    showToast('Full ERP JSON backup downloaded.', 'success');
  };

  const handleRestoreJSON = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = ev => {
      try {
        const parsed = JSON.parse(String(ev.target?.result || '{}'));
        commitState(normalizeState(parsed));
        showToast(`Restored backup from ${file.name}.`, 'success');
      } catch {
        showToast('Invalid JSON backup file.', 'error');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const openAuditsCount = state.audits.filter(a => a.status === 'Open Investigation').length;
  const pendingPayrollCount = groupPendingPayrollsByOperator(state).length;
  const pendingFlagsCount =
    (state.consumptionFlags || []).filter(f => f.status === 'Pending').length +
    (state.itemWeightFlags || []).filter(f => f.status === 'Pending').length;
  const unreadUpdatesCount = APP_UPDATES.filter(
    u => !updatesPrefs.acknowledgedIds.includes(u.id)
  ).length;
  const latestUpdate = APP_UPDATES[0];
  const showUpdateNotificationBanner =
    !wizardMode &&
    activeRoute !== 'updates' &&
    Boolean(latestUpdate) &&
    !updatesPrefs.acknowledgedIds.includes(latestUpdate.id) &&
    updatesPrefs.dismissedBannerId !== latestUpdate.id;
  const activeGuideUpdate =
    activeGuideId && !wizardMode && activeRoute !== 'updates'
      ? APP_UPDATES.find(u => u.id === activeGuideId) || null
      : null;

  const activeNav = NAV_ITEMS.find(n => n.id === activeRoute) || NAV_ITEMS[0];
  const sections = ['Operations', 'Financials', 'Ledgers & Cash', 'Analytics & Masters'];
  const quickItem = quickPopupItemCode ? state.items.find(i => i.code === quickPopupItemCode) || null : null;

  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-100 text-slate-700">
        <div className="text-sm font-semibold">Loading FoundryCast ERP...</div>
      </div>
    );
  }

  if (!authUser) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-100 p-4">
        <div className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-sm p-8">
          <div className="flex items-center gap-3 mb-6">
            <div className="p-2.5 rounded-xl bg-slatebrand-700 text-white">
              <Factory className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl font-extrabold text-slate-900">FoundryCast ERP</h1>
              <p className="text-xs text-slate-500">Die-Casting &amp; Job-Work Accounting Suite</p>
            </div>
          </div>

          <p className="text-sm text-slate-600 mb-6 leading-relaxed">
            Sign in with your Google account to open your factory workspace, manage stock and production, keep your business ledgers synced securely, and back up or read data in Google Sheets.
          </p>

          {authError && (
            <div className="mb-4 p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
              {authError}
            </div>
          )}

          <div className="flex justify-center">
            <GoogleSignInButton onClick={handleSignIn} />
          </div>
        </div>
      </div>
    );
  }

  if (workspaceLoading && !hasLoadedWorkspace) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-100 text-slate-700">
        <div className="bg-white border border-slate-200 rounded-xl px-6 py-5 shadow-xs text-center">
          <div className="text-sm font-bold text-slate-900">Opening your business workspace...</div>
          <div className="text-xs text-slate-500 mt-1">{authUser.email}</div>
        </div>
      </div>
    );
  }

  if (workspaceError && !hasLoadedWorkspace) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-100 p-4">
        <div className="w-full max-w-md bg-white border border-rose-200 rounded-2xl p-6 shadow-sm">
          <h2 className="text-base font-bold text-slate-900">Could not open workspace</h2>
          <p className="text-xs text-rose-700 mt-2">{workspaceError}</p>
          <div className="mt-5 flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadWorkspace(authUser)}
              className="px-4 py-2 text-xs font-semibold text-white bg-slatebrand-700 hover:bg-slatebrand-800 rounded-lg"
            >
              Retry
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex bg-slate-100 text-slate-900">
      {sidebarOpen && (
        <div
          onClick={() => setSidebarOpen(false)}
          className="fixed inset-0 bg-slate-900/40 z-30 lg:hidden no-print"
        />
      )}

      {/* SIDEBAR */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-64 bg-slatebrand-950 text-slate-200 flex flex-col border-r border-slatebrand-900 transition-transform duration-200 lg:static lg:translate-x-0 no-print ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="px-4 py-4 border-b border-slatebrand-900 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-lg bg-slatebrand-700 text-white">
              <Factory className="w-5 h-5" />
            </div>
            <div>
              <div className="text-sm font-extrabold tracking-tight text-white">FoundryCast ERP</div>
              <div className="text-[11px] text-slatebrand-300">Job-Work &amp; Die-Casting</div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden p-1 text-slate-400 hover:text-white"
            aria-label="Close sidebar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
          {sections.map(sec => (
            <div key={sec}>
              <div className="px-2.5 mb-1.5 text-[10px] font-bold uppercase tracking-wider text-slatebrand-400">
                {sec}
              </div>
              <div className="space-y-0.5">
                {NAV_ITEMS.filter(n => n.section === sec && !INVENTORY_ROUTES.includes(n.id)).map(item => {
                  const Icon = item.icon;
                  const active = activeRoute === item.id;
                  const isInventoryActive = INVENTORY_ROUTES.includes(activeRoute);
                  const badge =
                    item.id === 'audit'
                      ? openAuditsCount
                      : item.id === 'payroll'
                        ? pendingPayrollCount
                        : item.id === 'configurations'
                          ? pendingFlagsCount
                          : item.id === 'updates'
                            ? unreadUpdatesCount
                            : 0;
                  const inventorySubItems = NAV_ITEMS.filter(n => INVENTORY_ROUTES.includes(n.id));
                  return (
                    <React.Fragment key={item.id}>
                      <button
                        type="button"
                        onClick={() => handleNavigate(item.id)}
                        className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs font-medium transition ${
                          active
                            ? 'bg-slatebrand-700 text-white shadow-xs'
                            : 'text-slate-300 hover:bg-slatebrand-900 hover:text-white'
                        }`}
                      >
                        <span className="flex items-center gap-2.5 truncate">
                          <Icon className="w-4 h-4 shrink-0" />
                          <span className="truncate">{item.label}</span>
                        </span>
                        {badge > 0 && (
                          <span
                            className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                              item.id === 'audit'
                                ? 'bg-rose-500 text-white'
                                : 'bg-amber-500 text-slate-950'
                            }`}
                          >
                            {badge}
                          </span>
                        )}
                      </button>

                      {item.id === 'production' && (
                        <div>
                          <button
                            type="button"
                            onClick={() => setInventoryMenuOpen(prev => !prev)}
                            aria-expanded={inventoryMenuOpen}
                            className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs font-medium transition ${
                              isInventoryActive && !inventoryMenuOpen
                                ? 'bg-slatebrand-700 text-white shadow-xs'
                                : isInventoryActive
                                  ? 'bg-slatebrand-900/90 text-white'
                                  : 'text-slate-300 hover:bg-slatebrand-900 hover:text-white'
                            }`}
                          >
                            <span className="flex items-center gap-2.5 truncate">
                              <Boxes className="w-4 h-4 shrink-0" />
                              <span className="truncate">Inventory</span>
                            </span>
                            {inventoryMenuOpen ? (
                              <ChevronDown className="w-3.5 h-3.5 shrink-0 text-slate-300" />
                            ) : (
                              <ChevronRight className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                            )}
                          </button>
                          {inventoryMenuOpen && (
                            <div className="mt-0.5 ml-3 pl-2.5 border-l border-slatebrand-800 space-y-0.5">
                              {inventorySubItems.map(sub => {
                                const SubIcon = sub.icon;
                                const subActive = activeRoute === sub.id;
                                return (
                                  <button
                                    key={sub.id}
                                    type="button"
                                    onClick={() => handleNavigate(sub.id)}
                                    className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[11px] font-medium transition whitespace-nowrap ${
                                      subActive
                                        ? 'bg-slatebrand-700 text-white shadow-xs'
                                        : 'text-slate-300 hover:bg-slatebrand-900 hover:text-white'
                                    }`}
                                  >
                                    <SubIcon className="w-3.5 h-3.5 shrink-0" />
                                    <span className="truncate">{sub.label}</span>
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}
                    </React.Fragment>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="px-3 py-3 border-t border-slatebrand-900 bg-slatebrand-950/80">
          <div className="text-[11px] text-slatebrand-300 truncate px-1 mb-2" title={authUser.email || ''}>
            {authUser.email}
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            className="w-full flex items-center justify-center gap-2 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-200 bg-slatebrand-900 hover:bg-slatebrand-800 transition"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* MAIN SHELL */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-20 bg-white border-b border-slate-200 px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"
              aria-label="Open menu"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <div className="text-[11px] font-semibold text-slatebrand-700 uppercase tracking-wider">
                {wizardMode ? 'Business Onboarding' : activeNav.section}
              </div>
              <h1 className="text-base sm:text-lg font-extrabold text-slate-900 truncate">
                {wizardMode ? 'Fresh Business Setup Wizard' : activeNav.label}
              </h1>
              <p className="text-xs text-slate-500 hidden sm:block truncate">
                {wizardMode
                  ? 'Add or remove Cash & Banks, Materials, Standards, Customers, Vendors, Stock Pools, Staff & Items step by step'
                  : activeNav.subtitle}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {pendingUpload && (
              <button
                type="button"
                onClick={() => void uploadSnapshotOnline(authUser.uid, stateRef.current, localRevisionRef.current, true)}
                disabled={isUploading || !isOnline}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-amber-900 bg-amber-50 hover:bg-amber-100 border border-amber-300 rounded-lg transition disabled:opacity-60"
                title={
                  isOnline
                    ? 'Entries are saved locally on this device. Click to upload online now.'
                    : 'Offline: entries are saved locally and will upload when back online.'
                }
              >
                <UploadCloud className="w-3.5 h-3.5 text-amber-700" />
                <span>
                  {isUploading
                    ? 'Uploading...'
                    : !isOnline
                      ? 'Saved Locally (Offline)'
                      : 'Upload Local Changes'}
                </span>
              </button>
            )}

            {pendingPayrollCount > 0 && (
              <button
                type="button"
                onClick={() => handleNavigate('payroll')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-amber-900 bg-amber-100 hover:bg-amber-200 border border-amber-300 rounded-lg transition"
              >
                <BellRing className="w-3.5 h-3.5 text-amber-700" />
                <span>Pending Wages ({pendingPayrollCount})</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => handleNavigate('updates')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition whitespace-nowrap ${
                unreadUpdatesCount > 0
                  ? 'text-slatebrand-900 bg-slatebrand-50 hover:bg-slatebrand-100 border-slatebrand-300'
                  : 'text-slate-700 bg-white hover:bg-slate-50 border-slate-200'
              }`}
              title="View what's new and step-by-step workflow guides"
            >
              <Sparkles className={`w-3.5 h-3.5 ${unreadUpdatesCount > 0 ? 'text-slatebrand-700' : 'text-slate-500'}`} />
              <span>{unreadUpdatesCount > 0 ? `Updates (${unreadUpdatesCount})` : "What's New"}</span>
            </button>

            <button
              type="button"
              onClick={() => handleNavigate('sheets_backup')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition"
              title="Back up and read ERP data in Google Sheets"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
              <span className="hidden md:inline">Google Sheets</span>
            </button>

            <button
              type="button"
              onClick={handleBackupJSON}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition"
              title="Download full ERP JSON snapshot"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Backup JSON</span>
            </button>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition"
              title="Restore ERP state from JSON backup"
            >
              <Upload className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Restore</span>
            </button>
            <input ref={fileInputRef} type="file" accept=".json" onChange={handleRestoreJSON} className="hidden" />

            <button
              type="button"
              onClick={() =>
                setConfirmState({
                  open: true,
                  title: 'Reset to Demo Dataset?',
                  message: 'This replaces all current records with the FoundryCast sample dataset.',
                  okLabel: 'Reset Demo',
                  onConfirm: () => {
                    commitState(normalizeState(getDefaultState()));
                    setWizardMode(false);
                    setConfirmState(c => ({ ...c, open: false }));
                    showToast('Reset to FoundryCast demo dataset.', 'success');
                  }
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg transition"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Reset Demo</span>
            </button>

            <button
              type="button"
              onClick={() =>
                setConfirmState({
                  open: true,
                  title: 'Erase All Data & Start Blank?',
                  message:
                    'Clears all sample and live transactions and launches the step-by-step Setup Wizard so you can configure your factory from scratch. Download a Backup JSON first if needed.',
                  okLabel: 'Erase All Data',
                  onConfirm: () => {
                    commitState(normalizeState(getBlankState()));
                    setActiveRoute('dashboard');
                    setWizardMode(true);
                    setConfirmState(c => ({ ...c, open: false }));
                    showToast('All data erased. Step-by-step Setup Wizard launched.', 'info');
                  }
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg transition"
            >
              <Eraser className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Erase All Data</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">
          {!isOnline && (
            <div className="mb-4 px-4 py-3 rounded-xl bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900 no-print">
              <span>You are currently offline. New entries are being recorded locally on this device and will upload automatically when your connection returns.</span>
            </div>
          )}
          {workspaceError && (
            <div className="mb-4 px-4 py-3 rounded-xl bg-rose-50 border border-rose-200 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-800 no-print">
              <span>{workspaceError}</span>
              <div className="flex items-center gap-2">
                {pendingUpload && isOnline && (
                  <button
                    type="button"
                    onClick={() => void uploadSnapshotOnline(authUser.uid, stateRef.current, localRevisionRef.current, true)}
                    className="px-3 py-1 font-semibold bg-amber-600 text-white hover:bg-amber-700 rounded-lg"
                  >
                    Upload Pending Changes
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void loadWorkspace(authUser)}
                  className="px-3 py-1 font-semibold bg-white border border-rose-300 text-rose-800 hover:bg-rose-100 rounded-lg"
                >
                  Reload Workspace
                </button>
              </div>
            </div>
          )}
          {showUpdateNotificationBanner && latestUpdate && (
            <div className="mb-4 px-4 py-3.5 rounded-xl bg-white border border-slatebrand-200 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-3 no-print">
              <div className="flex items-start gap-3 min-w-0">
                <div className="p-2 rounded-lg bg-slatebrand-50 text-slatebrand-700 border border-slatebrand-100 shrink-0 mt-0.5">
                  <Sparkles className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 tabular-nums">
                    <span className="font-bold text-slatebrand-700">New App Update</span>
                    <span aria-hidden="true">·</span>
                    <span>Version {latestUpdate.version}</span>
                    <span aria-hidden="true">·</span>
                    <span>{latestUpdate.date}</span>
                  </div>
                  <div className="text-sm font-bold text-slate-900 mt-0.5">
                    {latestUpdate.title}
                  </div>
                  <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                    {latestUpdate.summary}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleLaunchScreenGuide(latestUpdate)}
                  className="px-3.5 py-1.5 text-xs font-semibold text-white bg-slatebrand-700 hover:bg-slatebrand-800 rounded-lg transition-colors whitespace-nowrap"
                >
                  Open Step-by-Step Guide
                </button>
                <button
                  type="button"
                  onClick={() => handleNavigate('updates')}
                  className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap"
                >
                  See What&apos;s New
                </button>
                <button
                  type="button"
                  onClick={handleDismissUpdateBanner}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap"
                  aria-label="Dismiss update notification"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Dismiss</span>
                </button>
              </div>
            </div>
          )}
          {activeGuideUpdate && (
            <WorkflowGuideBanner
              update={activeGuideUpdate}
              isAcknowledged={updatesPrefs.acknowledgedIds.includes(activeGuideUpdate.id)}
              onJumpStep={step => handleJumpStep(step)}
              onOpenUpdatesPage={() => handleNavigate('updates')}
              onMarkReadAndClose={updateId => {
                handleAcknowledgeUpdate(updateId);
                setActiveGuideId(null);
              }}
              onCloseGuidelines={() => setActiveGuideId(null)}
            />
          )}
          {wizardMode ? (
            <SetupWizard
              state={state}
              setState={commitState}
              onNotify={showToast}
              onConfirmAction={opts =>
                setConfirmState({
                  open: true,
                  title: opts.title,
                  message: opts.message,
                  okLabel: opts.okLabel,
                  onConfirm: () => {
                    setConfirmState(c => ({ ...c, open: false }));
                    opts.onConfirm();
                  }
                })
              }
              onOpenStandardEditor={openStandardEditor}
              onFinish={() => {
                setWizardMode(false);
                setActiveRoute('dashboard');
              }}
            />
          ) : (
            <>
              {activeRoute === 'dashboard' && (
                <DashboardView state={state} onNavigate={handleNavigate} onOpenWizard={() => setWizardMode(true)} />
              )}
              {activeRoute === 'production' && (
                <ProductionView
                  state={state}
                  updateState={commitState}
                  onNavigate={handleNavigate}
                  onOpenMaterialLedger={poolId =>
                    handleOpenMaterialLedger(poolId, { route: 'production', label: 'Production' })
                  }
                  onConfirmAction={opts =>
                    setConfirmState({
                      open: true,
                      title: opts.title,
                      message: opts.message,
                      okLabel: opts.okLabel,
                      onConfirm: () => {
                        setConfirmState(c => ({ ...c, open: false }));
                        opts.onConfirm();
                      }
                    })
                  }
                  initialSubTab={prodSubTab}
                  preselectedConsumablePoolId={prodConsumablePoolId}
                  onConsumeNavigationHandled={() => {
                    setProdSubTab(undefined);
                    setProdConsumablePoolId('');
                  }}
                  showToast={showToast}
                />
              )}
              {activeRoute === 'finished_goods' && (
                <FinishedGoodsView
                  state={state}
                  updateState={commitState}
                  onNavigate={handleNavigate}
                  showToast={showToast}
                  onConfirmAction={opts =>
                    setConfirmState({
                      open: true,
                      title: opts.title,
                      message: opts.message,
                      okLabel: opts.okLabel,
                      onConfirm: () => {
                        setConfirmState(c => ({ ...c, open: false }));
                        opts.onConfirm();
                      }
                    })
                  }
                />
              )}
              {activeRoute === 'raw_materials' && (
                <RawMaterialsView
                  state={state}
                  updateState={commitState}
                  onNavigate={handleNavigate}
                  onOpenMaterialLedger={poolId =>
                    handleOpenMaterialLedger(poolId, { route: 'raw_materials', label: 'Raw Material Inventory' })
                  }
                  onOpenConsumableAllocation={handleOpenConsumableAllocation}
                  showToast={showToast}
                  mode="raw"
                  onConfirmAction={opts =>
                    setConfirmState({
                      open: true,
                      title: opts.title,
                      message: opts.message,
                      okLabel: opts.okLabel,
                      onConfirm: () => {
                        setConfirmState(c => ({ ...c, open: false }));
                        opts.onConfirm();
                      }
                    })
                  }
                />
              )}
              {activeRoute === 'consumable_inventory' && (
                <ConsumablesInventoryView
                  state={state}
                  updateState={commitState}
                  onNavigate={handleNavigate}
                  onOpenMaterialLedger={poolId =>
                    handleOpenMaterialLedger(poolId, {
                      route: 'consumable_inventory',
                      label: 'Consumable Items Inventory'
                    })
                  }
                  onOpenConsumableAllocation={handleOpenConsumableAllocation}
                  showToast={showToast}
                  onConfirmAction={opts =>
                    setConfirmState({
                      open: true,
                      title: opts.title,
                      message: opts.message,
                      okLabel: opts.okLabel,
                      onConfirm: () => {
                        setConfirmState(c => ({ ...c, open: false }));
                        opts.onConfirm();
                      }
                    })
                  }
                />
              )}
              {activeRoute === 'cost_per_unit' && (
                <CostPerUnitView state={state} updateState={commitState} onNavigate={handleNavigate} showToast={showToast} />
              )}
              {activeRoute === 'audit' && (
                <AuditView
                  state={state}
                  updateState={commitState}
                  onNavigate={handleNavigate}
                  onOpenMaterialLedger={poolId =>
                    handleOpenMaterialLedger(poolId, { route: 'audit', label: 'Audit & Reconciliation' })
                  }
                  showToast={showToast}
                />
              )}
              {activeRoute === 'adjustments' && (
                <AdjustmentsView
                  state={state}
                  setState={commitState}
                  onNavigate={handleNavigate}
                  onNotify={showToast}
                  userEmail={authUser?.email || ''}
                />
              )}
              {activeRoute === 'sales' && (
                <SalesView
                  state={state}
                  setState={commitState}
                  onNavigate={handleNavigate}
                  onNotify={showToast}
                  onQuickItem={code => setQuickPopupItemCode(code)}
                />
              )}
              {activeRoute === 'purchases' && (
                <PurchasesView state={state} setState={commitState} onNavigate={handleNavigate} onNotify={showToast} />
              )}
              {activeRoute === 'expenses' && (
                <ExpensesView state={state} setState={commitState} onNavigate={handleNavigate} onNotify={showToast} />
              )}
              {activeRoute === 'payroll' && <PayrollView state={state} setState={commitState} onNotify={showToast} />}
              {activeRoute === 'cash_banks' && <CashBanksView state={state} onNotify={showToast} />}
              {activeRoute === 'customers_ledger' && <CustomersLedgerView state={state} onNotify={showToast} />}
              {activeRoute === 'vendors_ledger' && <VendorsLedgerView state={state} onNotify={showToast} />}
              {activeRoute === 'materials_ledger' && (
                <MaterialsLedgerView
                  state={state}
                  selectedPoolId={selectedMaterialPoolId}
                  onSelectPoolId={setSelectedMaterialPoolId}
                  returnLabel={materialLedgerReturn?.label}
                  onBack={
                    materialLedgerReturn
                      ? () => {
                          const ret = materialLedgerReturn;
                          setMaterialLedgerReturn(null);
                          handleNavigate(ret.route, ret.subTab);
                        }
                      : undefined
                  }
                  onNavigate={handleNavigate}
                  onNotify={showToast}
                />
              )}
              {activeRoute === 'receipts' && <ReceiptsView state={state} setState={commitState} onNotify={showToast} />}
              {activeRoute === 'payments' && <PaymentsView state={state} setState={commitState} onNotify={showToast} />}
              {activeRoute === 'reports' && <ReportsView state={state} onNotify={showToast} />}
              {activeRoute === 'configurations' && (
                <ConfigurationsView
                  state={state}
                  setState={commitState}
                  subTab={configSubTab}
                  onChangeSubTab={setConfigSubTab}
                  onNotify={showToast}
                  onConfirmAction={opts =>
                    setConfirmState({
                      open: true,
                      title: opts.title,
                      message: opts.message,
                      okLabel: opts.okLabel,
                      onConfirm: () => {
                        setConfirmState(c => ({ ...c, open: false }));
                        opts.onConfirm();
                      }
                    })
                  }
                  onQuickItem={code => setQuickPopupItemCode(code)}
                  onOpenStandardEditor={openStandardEditor}
                  onOpenWizard={() => setWizardMode(true)}
                  onOpenMaterialLedger={poolId =>
                    handleOpenMaterialLedger(poolId, {
                      route: 'configurations',
                      subTab: 'materials',
                      label: 'Materials Config'
                    })
                  }
                  editingItemCode={editingItemCode}
                  setEditingItemCode={setEditingItemCode}
                />
              )}
              {activeRoute === 'sheets_backup' && (
                <GoogleSheetsBackupView
                  state={state}
                  userEmail={authUser.email || ''}
                  googleAccessToken={googleAccessToken}
                  sheetsMeta={sheetsMeta}
                  onConnectGoogleSheets={handleConnectGoogleSheets}
                  onClearGoogleToken={handleClearGoogleToken}
                  onSaveSheetsMeta={handleSaveSheetsMeta}
                  onNotify={showToast}
                  onConfirmAction={opts =>
                    setConfirmState({
                      open: true,
                      title: opts.title,
                      message: opts.message,
                      okLabel: opts.okLabel,
                      onConfirm: () => {
                        setConfirmState(c => ({ ...c, open: false }));
                        opts.onConfirm();
                      }
                    })
                  }
                />
              )}
              {activeRoute === 'updates' && (
                <UpdatesView
                  acknowledgedIds={updatesPrefs.acknowledgedIds}
                  closedGuideIds={updatesPrefs.closedGuideIds}
                  activeGuideId={activeGuideId}
                  onAcknowledgeUpdate={handleAcknowledgeUpdate}
                  onAcknowledgeAll={handleAcknowledgeAllUpdates}
                  onToggleInlineGuide={handleToggleInlineGuide}
                  onLaunchScreenGuide={handleLaunchScreenGuide}
                  onJumpToFeature={handleJumpStep}
                />
              )}
            </>
          )}
        </main>
      </div>

      <ToastContainer toasts={toasts} onDismiss={id => setToasts(prev => prev.filter(t => t.id !== id))} />

      <ConfirmModal
        open={confirmState.open}
        title={confirmState.title}
        message={confirmState.message}
        okLabel={confirmState.okLabel}
        onConfirm={() => {
          const fn = confirmState.onConfirm;
          setConfirmState(c => ({ ...c, open: false }));
          fn();
        }}
        onCancel={() => setConfirmState(c => ({ ...c, open: false }))}
      />

      <ItemQuickPopup
        state={state}
        item={quickItem}
        onClose={() => setQuickPopupItemCode(null)}
        onEdit={code => {
          setQuickPopupItemCode(null);
          setEditingItemCode(code);
          handleNavigate('configurations', 'items');
        }}
      />

      <StandardEditorPopup
        open={stdModal.open}
        mode={stdModal.mode}
        initialStd={stdModal.std}
        state={state}
        onClose={() => setStdModal(s => ({ ...s, open: false }))}
        onGoToMaterials={() => {
          setStdModal(s => ({ ...s, open: false }));
          handleNavigate('configurations', 'materials');
        }}
        onSave={handleSaveStandardPopup}
      />
    </div>
  );
}
