import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Landmark,
  Pencil,
  PlusCircle,
  Printer,
  X
} from 'lucide-react';
import { ExportButtons, FilterBar, LiveConsumablesPanel, NumericInput } from '../components/SharedUI';
import {
  computeOwnInventoryValuation,
  computePartyAccountability,
  postPaymentEntry,
  postReceiptEntry,
  updatePaymentEntry,
  updateReceiptEntry
} from '../actions';
import { computeFinancials, computeUnitCostBreakdown } from '../engine';
import type { ERPState, PaymentRecord, ReceiptRecord, ReportId, ToastType } from '../types';
import { downloadSpreadsheet, fmtCurr, fmtNum, matchesDateRange, matchesSearch } from '../utils';

export const CashBanksView: React.FC<{
  state: ERPState;
  onNotify: (msg: string, type?: ToastType) => void;
}> = ({ state, onNotify }) => {
  const fin = useMemo(() => computeFinancials(state), [state]);
  const [filters, setFilters] = useState<Record<string, string>>({
    dateFrom: '',
    dateTo: '',
    accountId: 'All',
    direction: 'All',
    source: 'All',
    search: ''
  });

  const transactions = useMemo(() => {
    const accNameMap = new Map(state.accounts.map(a => [a.id, a.name]));
    const rows: Array<{
      id: string;
      date: string;
      source: string;
      accountId: string;
      accountName: string;
      party: string;
      description: string;
      direction: 'Inflow' | 'Outflow';
      amount: number;
    }> = [];

    state.receipts.forEach(r =>
      rows.push({
        id: r.id,
        date: r.date,
        source: 'Customer Receipt',
        accountId: r.accountId,
        accountName: accNameMap.get(r.accountId) || r.accountId,
        party: r.customerName,
        description: `${r.mode} ${r.reference ? `(${r.reference})` : ''}`,
        direction: 'Inflow',
        amount: Number(r.amount) || 0
      })
    );

    state.sales.forEach(s => {
      if (s.paymentMode === 'Cash' && s.accountId) {
        const isRet = s.entryType === 'Return';
        rows.push({
          id: s.id,
          date: s.date,
          source: 'Cash Sale',
          accountId: s.accountId,
          accountName: accNameMap.get(s.accountId) || s.accountId,
          party: s.customerName,
          description: `${s.entryType}: ${s.itemName} (${s.qty} pcs)`,
          direction: isRet ? 'Outflow' : 'Inflow',
          amount: Number(s.totalAmount) || 0
        });
      }
    });

    state.payments.forEach(p =>
      rows.push({
        id: p.id,
        date: p.date,
        source: 'Vendor Payment',
        accountId: p.accountId,
        accountName: accNameMap.get(p.accountId) || p.accountId,
        party: p.vendorName,
        description: `${p.mode} ${p.reference ? `(${p.reference})` : ''}`,
        direction: 'Outflow',
        amount: Number(p.amount) || 0
      })
    );

    state.purchases.forEach(p => {
      if (p.ownershipType === 'Own Material' && p.paymentStatus === 'Paid Cash/Bank' && p.accountId) {
        rows.push({
          id: p.id,
          date: p.date,
          source: 'Cash Purchase',
          accountId: p.accountId,
          accountName: accNameMap.get(p.accountId) || p.accountId,
          party: p.vendorOrParty,
          description: `${p.materialName} (${p.qty} ${p.unit})`,
          direction: 'Outflow',
          amount: Number(p.totalAmount) || 0
        });
      }
    });

    state.expenses.forEach(e =>
      rows.push({
        id: e.id,
        date: e.date,
        source: 'Expense',
        accountId: e.accountId,
        accountName: accNameMap.get(e.accountId) || e.accountId,
        party: e.category,
        description: e.description,
        direction: 'Outflow',
        amount: Number(e.amount) || 0
      })
    );

    state.payrolls.forEach(p => {
      if (p.paymentStatus === 'Paid') {
        rows.push({
          id: p.id,
          date: p.date,
          source: 'Payroll',
          accountId: p.accountId,
          accountName: accNameMap.get(p.accountId) || p.accountId,
          party: p.employeeName,
          description: `${p.wageType} ${p.batchRef ? `(${p.batchRef})` : ''}`,
          direction: 'Outflow',
          amount: Number(p.netPayable) || 0
        });
      }
    });

    return rows.sort((a, b) => (b.date > a.date ? 1 : b.date < a.date ? -1 : 0));
  }, [state]);

  const filteredTx = useMemo(() => {
    return transactions.filter(
      t =>
        matchesDateRange(t.date, filters.dateFrom, filters.dateTo) &&
        (filters.accountId === 'All' || t.accountId === filters.accountId) &&
        (filters.direction === 'All' || t.direction === filters.direction) &&
        (filters.source === 'All' || t.source === filters.source) &&
        matchesSearch(filters.search, [t.id, t.accountName, t.party, t.description, t.source])
    );
  }, [transactions, filters]);

  const handleExport = (format: 'xls' | 'csv') => {
    downloadSpreadsheet(
      'FoundryCast_Cash_Bank_Transactions',
      'Cash & Bank Transactions',
      ['Ref ID', 'Date', 'Source', 'Account', 'Party / Category', 'Description', 'Direction', 'Amount (Rs.)'],
      filteredTx.map(t => [t.id, t.date, t.source, t.accountName, t.party, t.description, t.direction, t.amount]),
      format,
      msg => onNotify(msg, 'success')
    );
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-slatebrand-900 text-white rounded-xl p-4 shadow-xs">
          <div className="text-xs text-slatebrand-200">Total Cash &amp; Bank Liquidity</div>
          <div className="text-2xl font-bold font-mono tabular-nums mt-1">{fmtCurr(fin.totalCashBank)}</div>
          <div className="text-[11px] text-slatebrand-200 mt-1">{state.accounts.length} active account(s)</div>
        </div>
        {fin.accountBalances.map(acc => (
          <div key={acc.id} className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>{acc.type}</span>
              <span className="font-mono">{acc.accountNo}</span>
            </div>
            <div className="text-sm font-bold text-slate-900 mt-1 truncate">{acc.name}</div>
            <div className="text-xl font-bold font-mono tabular-nums text-slatebrand-800 mt-2">{fmtCurr(acc.balance)}</div>
          </div>
        ))}
      </div>

      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Landmark className="w-4 h-4 text-slatebrand-700" />
            <h3 className="text-sm font-bold text-slate-900">Consolidated Cash &amp; Bank Transaction Stream</h3>
          </div>
          <ExportButtons onExport={handleExport} />
        </div>

        <FilterBar
          filterState={filters}
          onChange={(f, v) => setFilters(prev => ({ ...prev, [f]: v }))}
          onReset={() => setFilters({ dateFrom: '', dateTo: '', accountId: 'All', direction: 'All', source: 'All', search: '' })}
          selects={[
            {
              field: 'accountId',
              label: 'Account',
              options: [{ value: 'All', label: 'All Accounts' }, ...state.accounts.map(a => ({ value: a.id, label: a.name }))]
            },
            { field: 'direction', label: 'Flow', options: ['All', 'Inflow', 'Outflow'] },
            {
              field: 'source',
              label: 'Source',
              options: ['All', 'Customer Receipt', 'Cash Sale', 'Vendor Payment', 'Cash Purchase', 'Expense', 'Payroll']
            }
          ]}
          searchPlaceholder="Search ID, account, party, notes..."
          totalCount={transactions.length}
          filteredCount={filteredTx.length}
        />

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3 font-semibold">Ref / Date</th>
                <th className="px-4 py-3 font-semibold">Account</th>
                <th className="px-4 py-3 font-semibold">Source</th>
                <th className="px-4 py-3 font-semibold">Party &amp; Description</th>
                <th className="px-4 py-3 font-semibold text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredTx.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-400">
                    No cash or bank movements match your filters.
                  </td>
                </tr>
              ) : (
                filteredTx.map(t => (
                  <tr key={`${t.source}-${t.id}`} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <div className="font-mono font-bold text-slatebrand-700">{t.id}</div>
                      <div className="text-[11px] text-slate-500">{t.date}</div>
                    </td>
                    <td className="px-4 py-3 font-medium text-slate-800">{t.accountName}</td>
                    <td className="px-4 py-3 text-slate-600">{t.source}</td>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900">{t.party}</div>
                      <div className="text-[11px] text-slate-500">{t.description}</div>
                    </td>
                    <td
                      className={`px-4 py-3 text-right font-mono tabular-nums font-bold ${
                        t.direction === 'Inflow' ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {t.direction === 'Inflow' ? '+' : '-'}
                      {fmtCurr(t.amount)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export const CustomersLedgerView: React.FC<{
  state: ERPState;
  onNotify: (msg: string, type?: ToastType) => void;
}> = ({ state, onNotify }) => {
  const fin = useMemo(() => computeFinancials(state), [state]);
  const [selectedCustomer, setSelectedCustomer] = useState(state.customers[0]?.name || '');
  const [filters, setFilters] = useState<Record<string, string>>({ dateFrom: '', dateTo: '', search: '' });

  useEffect(() => {
    if (!selectedCustomer && state.customers[0]) setSelectedCustomer(state.customers[0].name);
  }, [state.customers, selectedCustomer]);

  const activeCustomerObj = fin.customerBalances.find(c => c.name === selectedCustomer);

  const statementRows = useMemo(() => {
    if (!activeCustomerObj) return [];
    const entries: Array<{ date: string; ref: string; type: string; details: string; debit: number; credit: number }> = [];
    state.sales
      .filter(s => s.customerName === activeCustomerObj.name)
      .forEach(s => {
        const amt = Number(s.totalAmount) || 0;
        const saleDesc =
          s.isAssembly && Array.isArray(s.assemblyComponents) && s.assemblyComponents.length > 0
            ? `${s.itemName} [${s.assemblyComponents.map(c => `${c.qty} ${c.itemName}`).join(' + ')}]`
            : `${s.itemName} (${s.qty} pcs)`;
        if (s.entryType === 'Return') {
          entries.push({
            date: s.date,
            ref: s.id,
            type: 'Sales Return',
            details: saleDesc,
            debit: 0,
            credit: amt
          });
          if (s.paymentMode === 'Cash' && amt > 0) {
            entries.push({
              date: s.date,
              ref: s.id,
              type: 'Cash Refund',
              details: `Instant Cash Settlement (${s.itemName})`,
              debit: amt,
              credit: 0
            });
          }
        } else {
          entries.push({
            date: s.date,
            ref: s.id,
            type: s.saleMode,
            details: saleDesc,
            debit: amt,
            credit: 0
          });
          if (s.paymentMode === 'Cash' && amt > 0) {
            entries.push({
              date: s.date,
              ref: s.id,
              type: 'Cash Settlement',
              details: `Instant Cash Received (${s.itemName})`,
              debit: 0,
              credit: amt
            });
          }
        }
      });
    state.receipts
      .filter(r => r.customerName === activeCustomerObj.name)
      .forEach(r =>
        entries.push({
          date: r.date,
          ref: r.id,
          type: 'Receipt',
          details: `${r.mode} ${r.reference ? `(${r.reference})` : ''}`,
          debit: 0,
          credit: Number(r.amount) || 0
        })
      );

    entries.sort((a, b) => (a.date > b.date ? 1 : a.date < b.date ? -1 : 0));
    let running = Number(activeCustomerObj.openingBalance) || 0;
    return entries.map(e => {
      running = running + e.debit - e.credit;
      return { ...e, balance: running };
    });
  }, [activeCustomerObj, state.sales, state.receipts]);

  const filteredStatement = useMemo(
    () =>
      statementRows.filter(
        r =>
          matchesDateRange(r.date, filters.dateFrom, filters.dateTo) &&
          matchesSearch(filters.search, [r.ref, r.type, r.details])
      ),
    [statementRows, filters]
  );

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Customers Receivables Summary</h3>
            <p className="text-xs text-slate-500">
              Total Outstanding Receivables: <strong className="font-mono text-slate-900">{fmtCurr(fin.totalReceivables)}</strong>
            </p>
          </div>
          <ExportButtons
            onExport={fmt =>
              downloadSpreadsheet(
                'FoundryCast_Customers_Summary',
                'Customer Summary',
                ['Customer ID', 'Name', 'City', 'Opening', 'Billed', 'Returns', 'Received', 'Closing Balance'],
                fin.customerBalances.map(c => [c.id, c.name, c.city, c.openingBalance, c.billed, c.returns, c.received, c.closing]),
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
                <th className="px-4 py-3 font-semibold">Customer</th>
                <th className="px-4 py-3 font-semibold text-right">Opening</th>
                <th className="px-4 py-3 font-semibold text-right">Billed</th>
                <th className="px-4 py-3 font-semibold text-right">Returns</th>
                <th className="px-4 py-3 font-semibold text-right">Received</th>
                <th className="px-4 py-3 font-semibold text-right">Closing</th>
                <th className="px-4 py-3 font-semibold text-right">Statement</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {fin.customerBalances.map(c => (
                <tr key={c.id} className={c.name === selectedCustomer ? 'bg-slatebrand-50/60' : 'hover:bg-slate-50'}>
                  <td className="px-4 py-3">
                    <div className="font-bold text-slate-900">{c.name}</div>
                    <div className="text-[11px] text-slate-500">{c.city} · {c.phone}</div>
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">{fmtCurr(c.openingBalance)}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">{fmtCurr(c.billed)}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-amber-700">{fmtCurr(c.returns)}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-emerald-700">{fmtCurr(c.received)}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-slate-900">{fmtCurr(c.closing)}</td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => setSelectedCustomer(c.name)}
                      className="px-2.5 py-1 text-[11px] font-semibold text-slatebrand-700 bg-slatebrand-50 hover:bg-slatebrand-100 rounded-lg border border-slatebrand-200"
                    >
                      View Ledger
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {activeCustomerObj && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Account Statement: {activeCustomerObj.name}</h3>
              <p className="text-xs text-slate-500">
                Opening Balance: <strong className="font-mono">{fmtCurr(activeCustomerObj.openingBalance)}</strong> · Closing:{' '}
                <strong className="font-mono text-slate-900">{fmtCurr(activeCustomerObj.closing)}</strong>
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg no-print"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Print</span>
              </button>
              <ExportButtons
                onExport={fmt =>
                  downloadSpreadsheet(
                    `Statement_${activeCustomerObj.name.replace(/\s+/g, '_')}`,
                    activeCustomerObj.name,
                    ['Date', 'Ref', 'Type', 'Details', 'Debit (+)', 'Credit (-)', 'Running Balance'],
                    filteredStatement.map(r => [r.date, r.ref, r.type, r.details, r.debit, r.credit, r.balance]),
                    fmt,
                    m => onNotify(m, 'success')
                  )
                }
              />
            </div>
          </div>

          <FilterBar
            filterState={filters}
            onChange={(f, v) => setFilters(prev => ({ ...prev, [f]: v }))}
            onReset={() => setFilters({ dateFrom: '', dateTo: '', search: '' })}
            searchPlaceholder="Search voucher or item..."
            totalCount={statementRows.length}
            filteredCount={filteredStatement.length}
          />

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Date / Ref</th>
                  <th className="px-4 py-2.5 font-semibold">Type</th>
                  <th className="px-4 py-2.5 font-semibold">Particulars</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Debit</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Credit</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Running Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredStatement.map((r, i) => (
                  <tr key={`${r.ref}-${i}`} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5">
                      <span className="font-mono font-bold text-slatebrand-700">{r.ref}</span>
                      <span className="text-slate-500 ml-2">{r.date}</span>
                    </td>
                    <td className="px-4 py-2.5 text-slate-700">{r.type}</td>
                    <td className="px-4 py-2.5 text-slate-800">{r.details}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{r.debit ? fmtCurr(r.debit) : '—'}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-emerald-700">
                      {r.credit ? fmtCurr(r.credit) : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums font-bold text-slate-900">
                      {fmtCurr(r.balance)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

export const VendorsLedgerView: React.FC<{
  state: ERPState;
  onNotify: (msg: string, type?: ToastType) => void;
}> = ({ state, onNotify }) => {
  const fin = useMemo(() => computeFinancials(state), [state]);
  const [selectedVendor, setSelectedVendor] = useState(state.vendors[0]?.name || '');
  const [filters, setFilters] = useState<Record<string, string>>({ dateFrom: '', dateTo: '', search: '' });

  useEffect(() => {
    if (!selectedVendor && state.vendors[0]) setSelectedVendor(state.vendors[0].name);
  }, [state.vendors, selectedVendor]);

  const activeVendorObj = fin.vendorBalances.find(v => v.name === selectedVendor);

  const statementRows = useMemo(() => {
    if (!activeVendorObj) return [];
    const entries: Array<{ date: string; ref: string; type: string; details: string; credit: number; debit: number }> = [];
    state.purchases
      .filter(
        p => p.ownershipType === 'Own Material' && p.vendorOrParty === activeVendorObj.name && p.paymentStatus === 'Credit (Vendor Ledger)'
      )
      .forEach(p =>
        entries.push({
          date: p.date,
          ref: p.id,
          type: 'Credit Purchase',
          details: `${p.materialName} (${p.qty} ${p.unit})`,
          credit: Number(p.totalAmount) || 0,
          debit: 0
        })
      );
    state.payments
      .filter(pmt => pmt.vendorName === activeVendorObj.name)
      .forEach(pmt =>
        entries.push({
          date: pmt.date,
          ref: pmt.id,
          type: 'Vendor Payment',
          details: `${pmt.mode} ${pmt.reference ? `(${pmt.reference})` : ''}`,
          credit: 0,
          debit: Number(pmt.amount) || 0
        })
      );

    entries.sort((a, b) => (a.date > b.date ? 1 : a.date < b.date ? -1 : 0));
    let running = Number(activeVendorObj.openingBalance) || 0;
    return entries.map(e => {
      running = running + e.credit - e.debit;
      return { ...e, balance: running };
    });
  }, [activeVendorObj, state.purchases, state.payments]);

  const filteredStatement = useMemo(
    () =>
      statementRows.filter(
        r =>
          matchesDateRange(r.date, filters.dateFrom, filters.dateTo) &&
          matchesSearch(filters.search, [r.ref, r.type, r.details])
      ),
    [statementRows, filters]
  );

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Vendors Payables Summary</h3>
            <p className="text-xs text-slate-500">
              Total Payables Outstanding: <strong className="font-mono text-slate-900">{fmtCurr(fin.totalPayables)}</strong>
            </p>
          </div>
          <ExportButtons
            onExport={fmt =>
              downloadSpreadsheet(
                'FoundryCast_Vendors_Summary',
                'Vendor Summary',
                ['Vendor ID', 'Name', 'Category', 'Opening', 'Credit Purchases', 'Paid', 'Closing Payable'],
                fin.vendorBalances.map(v => [v.id, v.name, v.category, v.openingBalance, v.purchasedCredit, v.paid, v.closing]),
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
                <th className="px-4 py-3 font-semibold">Vendor</th>
                <th className="px-4 py-3 font-semibold text-right">Opening</th>
                <th className="px-4 py-3 font-semibold text-right">Credit Purchases</th>
                <th className="px-4 py-3 font-semibold text-right">Paid</th>
                <th className="px-4 py-3 font-semibold text-right">Closing Payable</th>
                <th className="px-4 py-3 font-semibold text-right">Statement</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {fin.vendorBalances.map(v => (
                <tr key={v.id} className={v.name === selectedVendor ? 'bg-slatebrand-50/60' : 'hover:bg-slate-50'}>
                  <td className="px-4 py-3">
                    <div className="font-bold text-slate-900">{v.name}</div>
                    <div className="text-[11px] text-slate-500">{v.category} · {v.phone}</div>
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">{fmtCurr(v.openingBalance)}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">{fmtCurr(v.purchasedCredit)}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-emerald-700">{fmtCurr(v.paid)}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-slate-900">{fmtCurr(v.closing)}</td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => setSelectedVendor(v.name)}
                      className="px-2.5 py-1 text-[11px] font-semibold text-slatebrand-700 bg-slatebrand-50 hover:bg-slatebrand-100 rounded-lg border border-slatebrand-200"
                    >
                      View Ledger
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {activeVendorObj && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Vendor Statement: {activeVendorObj.name}</h3>
              <p className="text-xs text-slate-500">
                Opening: <strong className="font-mono">{fmtCurr(activeVendorObj.openingBalance)}</strong> · Closing Payable:{' '}
                <strong className="font-mono text-slate-900">{fmtCurr(activeVendorObj.closing)}</strong>
              </p>
            </div>
            <ExportButtons
              onExport={fmt =>
                downloadSpreadsheet(
                  `Vendor_${activeVendorObj.name.replace(/\s+/g, '_')}`,
                  activeVendorObj.name,
                  ['Date', 'Ref', 'Type', 'Details', 'Bill (+)', 'Paid (-)', 'Balance Payable'],
                  filteredStatement.map(r => [r.date, r.ref, r.type, r.details, r.credit, r.debit, r.balance]),
                  fmt,
                  m => onNotify(m, 'success')
                )
              }
            />
          </div>

          <FilterBar
            filterState={filters}
            onChange={(f, v) => setFilters(prev => ({ ...prev, [f]: v }))}
            onReset={() => setFilters({ dateFrom: '', dateTo: '', search: '' })}
            searchPlaceholder="Search voucher or material..."
            totalCount={statementRows.length}
            filteredCount={filteredStatement.length}
          />

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Date / Ref</th>
                  <th className="px-4 py-2.5 font-semibold">Type</th>
                  <th className="px-4 py-2.5 font-semibold">Particulars</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Bill (+)</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Paid (-)</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredStatement.map((r, i) => (
                  <tr key={`${r.ref}-${i}`} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5">
                      <span className="font-mono font-bold text-slatebrand-700">{r.ref}</span>
                      <span className="text-slate-500 ml-2">{r.date}</span>
                    </td>
                    <td className="px-4 py-2.5 text-slate-700">{r.type}</td>
                    <td className="px-4 py-2.5 text-slate-800">{r.details}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{r.credit ? fmtCurr(r.credit) : '—'}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-emerald-700">
                      {r.debit ? fmtCurr(r.debit) : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums font-bold text-slate-900">
                      {fmtCurr(r.balance)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

export const ReceiptsView: React.FC<{
  state: ERPState;
  setState: React.Dispatch<React.SetStateAction<ERPState>>;
  onNotify: (msg: string, type?: ToastType) => void;
}> = ({ state, setState, onNotify }) => {
  const today = new Date().toISOString().slice(0, 10);
  const [date, setDate] = useState(today);
  const [customerName, setCustomerName] = useState(state.customers[0]?.name || '');
  const [amount, setAmount] = useState(50000);
  const [accountId, setAccountId] = useState(state.accounts[0]?.id || '');
  const [mode, setMode] = useState('Bank Transfer');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [editReceiptDraft, setEditReceiptDraft] = useState<{
    id: string;
    date: string;
    customerName: string;
    amount: number;
    accountId: string;
    mode: string;
    reference: string;
    notes: string;
  } | null>(null);
  const [filters, setFilters] = useState<Record<string, string>>({ dateFrom: '', dateTo: '', customer: 'All', search: '' });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    let errMsg = '';
    let createdRctId = '';
    setState(prev => {
      const res = postReceiptEntry(prev, { date, customerName, amount, accountId, mode, reference, notes });
      if (!res.ok) {
        errMsg = res.error;
        return prev;
      }
      createdRctId = res.rctId;
      return res.state;
    });
    if (errMsg) {
      onNotify(errMsg, 'error');
      return;
    }
    onNotify(`Receipt ${createdRctId} recorded (${fmtCurr(amount)} from ${customerName}).`, 'success');
    setReference('');
    setNotes('');
  };

  const filtered = useMemo(
    () =>
      state.receipts.filter(
        r =>
          matchesDateRange(r.date, filters.dateFrom, filters.dateTo) &&
          (filters.customer === 'All' || r.customerName === filters.customer) &&
          matchesSearch(filters.search, [r.id, r.customerName, r.reference, r.notes])
      ),
    [state.receipts, filters]
  );

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex items-center gap-2.5">
          <div className="p-2 rounded-lg bg-emerald-600 text-white">
            <ArrowDownLeft className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-900">Record Customer Receipt Voucher</h3>
            <p className="text-xs text-slate-500">Credits Customer Receivable Ledger and increases Cash/Bank balance.</p>
          </div>
        </div>
        <form onSubmit={handleSubmit} className="p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Date</label>
            <input type="date" value={date} onChange={e => setDate(e.target.value)} required className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Customer</label>
            <select value={customerName} onChange={e => setCustomerName(e.target.value)} required className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white">
              {state.customers.map(c => (
                <option key={c.id} value={c.name}>{c.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Amount Received (Rs.)</label>
            <NumericInput min={1} step="0.01" value={amount} onValueChange={setAmount} required className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Deposit Account</label>
            <select value={accountId} onChange={e => setAccountId(e.target.value)} required className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white">
              {state.accounts.map(a => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Payment Mode</label>
            <select value={mode} onChange={e => setMode(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white">
              <option>Bank Transfer</option>
              <option>Cash</option>
              <option>Cheque</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Reference / Cheque #</label>
            <input type="text" value={reference} onChange={e => setReference(e.target.value)} placeholder="e.g. MBL-99401" className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 mb-1">Notes</label>
            <input type="text" value={notes} onChange={e => setNotes(e.target.value)} placeholder="Invoice settlement notes" className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
          </div>
          <div className="flex items-end justify-end">
            <button type="submit" className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg shadow-xs">
              <PlusCircle className="w-4 h-4" />
              <span>Post Receipt</span>
            </button>
          </div>
        </form>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900">Receipts Register</h3>
          <ExportButtons
            onExport={fmt =>
              downloadSpreadsheet(
                'FoundryCast_Receipts',
                'Receipts',
                ['Receipt ID', 'Date', 'Customer', 'Mode', 'Reference', 'Amount', 'Notes'],
                filtered.map(r => [r.id, r.date, r.customerName, r.mode, r.reference, r.amount, r.notes]),
                fmt,
                m => onNotify(m, 'success')
              )
            }
          />
        </div>
        <FilterBar
          filterState={filters}
          onChange={(f, v) => setFilters(prev => ({ ...prev, [f]: v }))}
          onReset={() => setFilters({ dateFrom: '', dateTo: '', customer: 'All', search: '' })}
          selects={[{ field: 'customer', label: 'Customer', options: ['All', ...state.customers.map(c => c.name)] }]}
          totalCount={state.receipts.length}
          filteredCount={filtered.length}
        />
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3 font-semibold">Ref / Date</th>
                <th className="px-4 py-3 font-semibold">Customer</th>
                <th className="px-4 py-3 font-semibold">Mode &amp; Reference</th>
                <th className="px-4 py-3 font-semibold text-right">Amount</th>
                <th className="px-4 py-3 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-400">
                    No receipts match your filters.
                  </td>
                </tr>
              ) : (
                filtered.map(r => (
                  <tr key={r.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <div className="font-mono font-bold text-slatebrand-700">{r.id}</div>
                      <div className="text-[11px] text-slate-500">{r.date}</div>
                    </td>
                    <td className="px-4 py-3 font-semibold text-slate-900">{r.customerName}</td>
                    <td className="px-4 py-3 text-slate-600">{r.mode} {r.reference ? `(${r.reference})` : ''}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-emerald-700">{fmtCurr(r.amount)}</td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() =>
                          setEditReceiptDraft({
                            id: r.id,
                            date: r.date,
                            customerName: r.customerName,
                            amount: Number(r.amount) || 0,
                            accountId: r.accountId || state.accounts[0]?.id || '',
                            mode: r.mode || 'Bank Transfer',
                            reference: r.reference || '',
                            notes: r.notes || ''
                          })
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-slatebrand-700 bg-slatebrand-50 hover:bg-slatebrand-100 border border-slatebrand-200 rounded-md"
                      >
                        <Pencil className="w-3 h-3" />
                        <span>Edit</span>
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {editReceiptDraft && (() => {
        const d = editReceiptDraft;
        const handleSaveReceiptEdit = (e: React.FormEvent) => {
          e.preventDefault();
          let errMsg = '';
          setState(prev => {
            const res = updateReceiptEntry(prev, {
              id: d.id,
              date: d.date,
              customerName: d.customerName,
              amount: d.amount,
              accountId: d.accountId,
              mode: d.mode,
              reference: d.reference,
              notes: d.notes
            });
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
          onNotify(`Updated receipt ${d.id} (${d.date} · ${fmtCurr(d.amount)}).`, 'success');
          setEditReceiptDraft(null);
        };

        return (
          <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
            <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-lg overflow-hidden my-auto">
              <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
                <h4 className="text-sm font-bold text-slate-900">Edit Customer Receipt — {d.id}</h4>
                <button
                  type="button"
                  onClick={() => setEditReceiptDraft(null)}
                  className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <form onSubmit={handleSaveReceiptEdit} className="p-5 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Date</label>
                    <input
                      type="date"
                      value={d.date}
                      onChange={e => setEditReceiptDraft(prev => (prev ? { ...prev, date: e.target.value } : prev))}
                      required
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Customer</label>
                    <select
                      value={d.customerName}
                      onChange={e =>
                        setEditReceiptDraft(prev => (prev ? { ...prev, customerName: e.target.value } : prev))
                      }
                      required
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      {state.customers.map(c => (
                        <option key={c.id} value={c.name}>{c.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Amount Received (Rs.)</label>
                    <NumericInput
                      min={1}
                      step="0.01"
                      value={d.amount}
                      onValueChange={val => setEditReceiptDraft(prev => (prev ? { ...prev, amount: val } : prev))}
                      required
                      className="w-full px-3 py-2 text-xs font-mono tabular-nums border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Deposit Account</label>
                    <select
                      value={d.accountId}
                      onChange={e =>
                        setEditReceiptDraft(prev => (prev ? { ...prev, accountId: e.target.value } : prev))
                      }
                      required
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      {state.accounts.map(a => (
                        <option key={a.id} value={a.id}>{a.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Payment Mode</label>
                    <select
                      value={d.mode}
                      onChange={e => setEditReceiptDraft(prev => (prev ? { ...prev, mode: e.target.value } : prev))}
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      <option>Bank Transfer</option>
                      <option>Cash</option>
                      <option>Cheque</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Reference</label>
                    <input
                      type="text"
                      value={d.reference}
                      onChange={e =>
                        setEditReceiptDraft(prev => (prev ? { ...prev, reference: e.target.value } : prev))
                      }
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Notes</label>
                    <input
                      type="text"
                      value={d.notes}
                      onChange={e => setEditReceiptDraft(prev => (prev ? { ...prev, notes: e.target.value } : prev))}
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setEditReceiptDraft(null)}
                    className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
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

export const PaymentsView: React.FC<{
  state: ERPState;
  setState: React.Dispatch<React.SetStateAction<ERPState>>;
  onNotify: (msg: string, type?: ToastType) => void;
}> = ({ state, setState, onNotify }) => {
  const today = new Date().toISOString().slice(0, 10);
  const [date, setDate] = useState(today);
  const [vendorName, setVendorName] = useState(state.vendors[0]?.name || '');
  const [amount, setAmount] = useState(50000);
  const [accountId, setAccountId] = useState(state.accounts[0]?.id || '');
  const [mode, setMode] = useState('Bank Transfer');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [editPaymentDraft, setEditPaymentDraft] = useState<{
    id: string;
    date: string;
    vendorName: string;
    amount: number;
    accountId: string;
    mode: string;
    reference: string;
    notes: string;
  } | null>(null);
  const [filters, setFilters] = useState<Record<string, string>>({ dateFrom: '', dateTo: '', vendor: 'All', search: '' });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    let errMsg = '';
    let createdPmtId = '';
    setState(prev => {
      const res = postPaymentEntry(prev, { date, vendorName, amount, accountId, mode, reference, notes });
      if (!res.ok) {
        errMsg = res.error;
        return prev;
      }
      createdPmtId = res.pmtId;
      return res.state;
    });
    if (errMsg) {
      onNotify(errMsg, 'error');
      return;
    }
    onNotify(`Payment ${createdPmtId} posted (${fmtCurr(amount)} to ${vendorName}).`, 'success');
    setReference('');
    setNotes('');
  };

  const filtered = useMemo(
    () =>
      state.payments.filter(
        p =>
          matchesDateRange(p.date, filters.dateFrom, filters.dateTo) &&
          (filters.vendor === 'All' || p.vendorName === filters.vendor) &&
          matchesSearch(filters.search, [p.id, p.vendorName, p.reference, p.notes])
      ),
    [state.payments, filters]
  );

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex items-center gap-2.5">
          <div className="p-2 rounded-lg bg-slatebrand-700 text-white">
            <ArrowUpRight className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-900">Record Vendor Payment Voucher</h3>
            <p className="text-xs text-slate-500">Debits Vendor Payable Ledger and deducts from selected Cash/Bank account.</p>
          </div>
        </div>
        <form onSubmit={handleSubmit} className="p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Date</label>
            <input type="date" value={date} onChange={e => setDate(e.target.value)} required className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Vendor</label>
            <select value={vendorName} onChange={e => setVendorName(e.target.value)} required className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white">
              {state.vendors.map(v => (
                <option key={v.id} value={v.name}>{v.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Amount Paid (Rs.)</label>
            <NumericInput min={1} step="0.01" value={amount} onValueChange={setAmount} required className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Paid From Account</label>
            <select value={accountId} onChange={e => setAccountId(e.target.value)} required className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white">
              {state.accounts.map(a => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Payment Mode</label>
            <select value={mode} onChange={e => setMode(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white">
              <option>Bank Transfer</option>
              <option>Cash</option>
              <option>Cheque</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Reference / Cheque #</label>
            <input type="text" value={reference} onChange={e => setReference(e.target.value)} placeholder="e.g. MBL-99520" className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 mb-1">Notes</label>
            <input type="text" value={notes} onChange={e => setNotes(e.target.value)} placeholder="Vendor bill settlement details" className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
          </div>
          <div className="flex items-end justify-end">
            <button type="submit" className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-slatebrand-700 hover:bg-slatebrand-800 rounded-lg shadow-xs">
              <PlusCircle className="w-4 h-4" />
              <span>Post Payment</span>
            </button>
          </div>
        </form>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900">Vendor Payments Register</h3>
          <ExportButtons
            onExport={fmt =>
              downloadSpreadsheet(
                'FoundryCast_Payments',
                'Vendor Payments',
                ['Payment ID', 'Date', 'Vendor', 'Mode', 'Reference', 'Amount', 'Notes'],
                filtered.map(p => [p.id, p.date, p.vendorName, p.mode, p.reference, p.amount, p.notes]),
                fmt,
                m => onNotify(m, 'success')
              )
            }
          />
        </div>
        <FilterBar
          filterState={filters}
          onChange={(f, v) => setFilters(prev => ({ ...prev, [f]: v }))}
          onReset={() => setFilters({ dateFrom: '', dateTo: '', vendor: 'All', search: '' })}
          selects={[{ field: 'vendor', label: 'Vendor', options: ['All', ...state.vendors.map(v => v.name)] }]}
          totalCount={state.payments.length}
          filteredCount={filtered.length}
        />
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3 font-semibold">Ref / Date</th>
                <th className="px-4 py-3 font-semibold">Vendor</th>
                <th className="px-4 py-3 font-semibold">Mode &amp; Reference</th>
                <th className="px-4 py-3 font-semibold text-right">Amount</th>
                <th className="px-4 py-3 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-400">
                    No vendor payments match your filters.
                  </td>
                </tr>
              ) : (
                filtered.map(p => (
                  <tr key={p.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <div className="font-mono font-bold text-slatebrand-700">{p.id}</div>
                      <div className="text-[11px] text-slate-500">{p.date}</div>
                    </td>
                    <td className="px-4 py-3 font-semibold text-slate-900">{p.vendorName}</td>
                    <td className="px-4 py-3 text-slate-600">{p.mode} {p.reference ? `(${p.reference})` : ''}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-rose-700">{fmtCurr(p.amount)}</td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() =>
                          setEditPaymentDraft({
                            id: p.id,
                            date: p.date,
                            vendorName: p.vendorName,
                            amount: Number(p.amount) || 0,
                            accountId: p.accountId || state.accounts[0]?.id || '',
                            mode: p.mode || 'Bank Transfer',
                            reference: p.reference || '',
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
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {editPaymentDraft && (() => {
        const d = editPaymentDraft;
        const handleSavePaymentEdit = (e: React.FormEvent) => {
          e.preventDefault();
          let errMsg = '';
          setState(prev => {
            const res = updatePaymentEntry(prev, {
              id: d.id,
              date: d.date,
              vendorName: d.vendorName,
              amount: d.amount,
              accountId: d.accountId,
              mode: d.mode,
              reference: d.reference,
              notes: d.notes
            });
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
          onNotify(`Updated payment ${d.id} (${d.date} · ${fmtCurr(d.amount)}).`, 'success');
          setEditPaymentDraft(null);
        };

        return (
          <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
            <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-lg overflow-hidden my-auto">
              <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
                <h4 className="text-sm font-bold text-slate-900">Edit Vendor Payment — {d.id}</h4>
                <button
                  type="button"
                  onClick={() => setEditPaymentDraft(null)}
                  className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <form onSubmit={handleSavePaymentEdit} className="p-5 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Date</label>
                    <input
                      type="date"
                      value={d.date}
                      onChange={e => setEditPaymentDraft(prev => (prev ? { ...prev, date: e.target.value } : prev))}
                      required
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Vendor</label>
                    <select
                      value={d.vendorName}
                      onChange={e =>
                        setEditPaymentDraft(prev => (prev ? { ...prev, vendorName: e.target.value } : prev))
                      }
                      required
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      {state.vendors.map(v => (
                        <option key={v.id} value={v.name}>{v.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Amount Paid (Rs.)</label>
                    <NumericInput
                      min={1}
                      step="0.01"
                      value={d.amount}
                      onValueChange={val => setEditPaymentDraft(prev => (prev ? { ...prev, amount: val } : prev))}
                      required
                      className="w-full px-3 py-2 text-xs font-mono tabular-nums border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Paid From Account</label>
                    <select
                      value={d.accountId}
                      onChange={e =>
                        setEditPaymentDraft(prev => (prev ? { ...prev, accountId: e.target.value } : prev))
                      }
                      required
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      {state.accounts.map(a => (
                        <option key={a.id} value={a.id}>{a.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Payment Mode</label>
                    <select
                      value={d.mode}
                      onChange={e => setEditPaymentDraft(prev => (prev ? { ...prev, mode: e.target.value } : prev))}
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      <option>Bank Transfer</option>
                      <option>Cash</option>
                      <option>Cheque</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Reference</label>
                    <input
                      type="text"
                      value={d.reference}
                      onChange={e =>
                        setEditPaymentDraft(prev => (prev ? { ...prev, reference: e.target.value } : prev))
                      }
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Notes</label>
                    <input
                      type="text"
                      value={d.notes}
                      onChange={e => setEditPaymentDraft(prev => (prev ? { ...prev, notes: e.target.value } : prev))}
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setEditPaymentDraft(null)}
                    className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 text-xs font-semibold text-white bg-slatebrand-700 hover:bg-slatebrand-800 rounded-lg"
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

export const ReportsView: React.FC<{
  state: ERPState;
  onNotify: (msg: string, type?: ToastType) => void;
}> = ({ state, onNotify }) => {
  const [activeReport, setActiveReport] = useState<ReportId>('RPT-01');
  const [stdId, setStdId] = useState('');
  const fin = useMemo(() => computeFinancials(state), [state]);

  const { ownRawVal, ownFgVal, loanRec } = useMemo(() => computeOwnInventoryValuation(state), [state]);
  const totalAssets = fin.totalCashBank + fin.totalReceivables + ownRawVal + ownFgVal + loanRec;
  const totalLiabilities = fin.totalPayables;
  const netEquity = totalAssets - totalLiabilities;

  const partyAccountability = useMemo(() => computePartyAccountability(state), [state]);

  const reportTabs: Array<{ id: ReportId; label: string }> = [
    { id: 'RPT-01', label: 'RPT-01 Profit & Loss' },
    { id: 'RPT-02', label: 'RPT-02 Balance Sheet' },
    { id: 'RPT-03', label: 'RPT-03 Party Metal Audit' },
    { id: 'RPT-04', label: 'RPT-04 Process & Consumables' },
    { id: 'RPT-05', label: 'RPT-05 Scale Variance Log' },
    { id: 'RPT-06', label: 'RPT-06 Cost Per Unit' },
    { id: 'RPT-07', label: 'RPT-07 Cash Flow & Aging' }
  ];

  const handleExportReport = (fmt: 'xls' | 'csv') => {
    if (activeReport === 'RPT-01') {
      downloadSpreadsheet(
        'RPT01_Profit_And_Loss',
        'Profit and Loss',
        ['Line Item', 'Amount (Rs.)'],
        [
          ['Job-Work Labor Revenue', fin.jobWorkRevenue],
          ['Own Material Sale Revenue', fin.ownMaterialRevenue],
          ['Total Revenue', fin.totalRevenue],
          ['Own Metal Consumed', fin.ownMetalConsumedCost],
          ['Production Consumables', fin.productionConsumablesCost],
          ['Tank/Stock Variance Adj.', fin.consumptionVarianceCost],
          ['Direct Labor (Paid)', fin.directLaborTotal],
          ['Factory Overheads', fin.factoryOverheadTotal],
          ['Total COGS', fin.totalCOGS],
          ['Gross Profit', fin.grossProfit],
          ['Direct Selling Expenses', fin.sellingExpenseTotal],
          ['General Admin Expenses', fin.adminExpenseTotal],
          ['Net Profit', fin.netProfit]
        ],
        fmt,
        m => onNotify(m, 'success')
      );
      return;
    }
    if (activeReport === 'RPT-03') {
      downloadSpreadsheet(
        'RPT03_Party_Metal_Accountability',
        'Party Metal Audit',
        ['Party', 'Raw Metal Custody (kg)', 'FG Custody (kg)', 'Dispatched (kg)', 'Process Wastage (kg)', 'Total Accounted (kg)'],
        partyAccountability.map(r => [r.customer, r.rmCustodyKg, r.fgCustodyKg, r.dispatchedKg, r.wastageKg, r.totalAccountedKg]),
        fmt,
        m => onNotify(m, 'success')
      );
      return;
    }
    downloadSpreadsheet(
      `${activeReport}_Summary`,
      activeReport,
      ['Report', 'Total Revenue', 'Total COGS', 'Net Profit', 'Total Assets', 'Total Liabilities'],
      [[activeReport, fin.totalRevenue, fin.totalCOGS, fin.netProfit, totalAssets, totalLiabilities]],
      fmt,
      m => onNotify(m, 'success')
    );
  };

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-xl border border-slate-200 p-3 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {reportTabs.map(t => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveReport(t.id)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition ${
                activeReport === t.id ? 'bg-slatebrand-700 text-white shadow-xs' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 no-print">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print Report</span>
          </button>
          <ExportButtons onExport={handleExportReport} />
        </div>
      </div>

      {activeReport === 'RPT-01' && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 bg-slate-50">
            <h3 className="text-sm font-bold text-slate-900">RPT-01 — Profit &amp; Loss Statement</h3>
          </div>
          <table className="w-full text-xs">
            <tbody className="divide-y divide-slate-100">
              <tr className="bg-slate-50 font-bold text-slate-800"><td className="px-5 py-2.5">Operating Revenue</td><td className="px-5 py-2.5 text-right font-mono">{fmtCurr(fin.totalRevenue)}</td></tr>
              <tr><td className="px-5 py-2.5 pl-8 text-slate-600">Job-Work Labor Revenue</td><td className="px-5 py-2.5 text-right font-mono">{fmtCurr(fin.jobWorkRevenue)}</td></tr>
              <tr><td className="px-5 py-2.5 pl-8 text-slate-600">Own Material Sales Revenue</td><td className="px-5 py-2.5 text-right font-mono">{fmtCurr(fin.ownMaterialRevenue)}</td></tr>
              <tr className="bg-slate-50 font-bold text-slate-800"><td className="px-5 py-2.5">Cost of Goods Manufactured &amp; Sold (COGS)</td><td className="px-5 py-2.5 text-right font-mono">{fmtCurr(fin.totalCOGS)}</td></tr>
              <tr><td className="px-5 py-2.5 pl-8 text-slate-600">Own Metal Consumed</td><td className="px-5 py-2.5 text-right font-mono">{fmtCurr(fin.ownMetalConsumedCost)}</td></tr>
              <tr><td className="px-5 py-2.5 pl-8 text-slate-600">Furnace Oil, Lube Oil &amp; Crucibles</td><td className="px-5 py-2.5 text-right font-mono">{fmtCurr(fin.productionConsumablesCost)}</td></tr>
              <tr><td className="px-5 py-2.5 pl-8 text-slate-600">Physical Stock / Dip-Stick Variance Adj.</td><td className="px-5 py-2.5 text-right font-mono">{fmtCurr(fin.consumptionVarianceCost)}</td></tr>
              <tr><td className="px-5 py-2.5 pl-8 text-slate-600">Direct Production Labor (Paid)</td><td className="px-5 py-2.5 text-right font-mono">{fmtCurr(fin.directLaborTotal)}</td></tr>
              <tr><td className="px-5 py-2.5 pl-8 text-slate-600">Factory Overheads (Allocatable)</td><td className="px-5 py-2.5 text-right font-mono">{fmtCurr(fin.factoryOverheadTotal)}</td></tr>
              <tr className="bg-emerald-50 font-bold text-emerald-900"><td className="px-5 py-3">Gross Profit</td><td className="px-5 py-3 text-right font-mono">{fmtCurr(fin.grossProfit)}</td></tr>
              <tr><td className="px-5 py-2.5 pl-8 text-slate-600">Direct Selling / Dispatch Expense</td><td className="px-5 py-2.5 text-right font-mono">{fmtCurr(fin.sellingExpenseTotal)}</td></tr>
              <tr><td className="px-5 py-2.5 pl-8 text-slate-600">General Admin Expense</td><td className="px-5 py-2.5 text-right font-mono">{fmtCurr(fin.adminExpenseTotal)}</td></tr>
              <tr className="bg-slatebrand-900 text-white font-bold text-sm"><td className="px-5 py-3.5">Net Operating Profit</td><td className="px-5 py-3.5 text-right font-mono">{fmtCurr(fin.netProfit)}</td></tr>
            </tbody>
          </table>
        </div>
      )}

      {activeReport === 'RPT-02' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 font-bold text-sm text-slate-900">Assets (Own Balance Sheet Only)</div>
            <table className="w-full text-xs">
              <tbody className="divide-y divide-slate-100">
                <tr><td className="px-5 py-2.5">Cash &amp; Bank Balances</td><td className="px-5 py-2.5 text-right font-mono font-semibold">{fmtCurr(fin.totalCashBank)}</td></tr>
                <tr><td className="px-5 py-2.5">Customer Receivables</td><td className="px-5 py-2.5 text-right font-mono font-semibold">{fmtCurr(fin.totalReceivables)}</td></tr>
                <tr><td className="px-5 py-2.5">Own Raw Material &amp; Consumables Stock</td><td className="px-5 py-2.5 text-right font-mono font-semibold">{fmtCurr(ownRawVal)}</td></tr>
                <tr><td className="px-5 py-2.5">Own Finished Goods Stock</td><td className="px-5 py-2.5 text-right font-mono font-semibold">{fmtCurr(ownFgVal)}</td></tr>
                <tr><td className="px-5 py-2.5">Employee Salary Advances Receivable</td><td className="px-5 py-2.5 text-right font-mono font-semibold">{fmtCurr(loanRec)}</td></tr>
                <tr className="bg-slatebrand-50 font-bold text-slatebrand-900"><td className="px-5 py-3">Total Assets</td><td className="px-5 py-3 text-right font-mono">{fmtCurr(totalAssets)}</td></tr>
              </tbody>
            </table>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 font-bold text-sm text-slate-900">Liabilities &amp; Capital</div>
            <table className="w-full text-xs">
              <tbody className="divide-y divide-slate-100">
                <tr><td className="px-5 py-2.5">Vendor Payables</td><td className="px-5 py-2.5 text-right font-mono font-semibold">{fmtCurr(totalLiabilities)}</td></tr>
                <tr><td className="px-5 py-2.5 text-slate-500">Party-Supplied Metal Custody (Excluded Off-Balance Sheet)</td><td className="px-5 py-2.5 text-right font-mono text-slate-500">Rs. 0</td></tr>
                <tr className="bg-slatebrand-50 font-bold text-slatebrand-900"><td className="px-5 py-3">Net Capital &amp; Retained Equity</td><td className="px-5 py-3 text-right font-mono">{fmtCurr(netEquity)}</td></tr>
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeReport === 'RPT-03' && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 bg-slate-50">
            <h3 className="text-sm font-bold text-slate-900">RPT-03 — Party Metal Accountability Audit (Zero Financial Value Custody)</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-semibold">Party Name</th>
                  <th className="px-4 py-3 font-semibold text-right">Raw Metal Custody</th>
                  <th className="px-4 py-3 font-semibold text-right">FG Custody</th>
                  <th className="px-4 py-3 font-semibold text-right">Dispatched Net Wt</th>
                  <th className="px-4 py-3 font-semibold text-right">Melting Wastage</th>
                  <th className="px-4 py-3 font-semibold text-right">Total Accounted</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {partyAccountability.map(r => (
                  <tr key={r.customer} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-bold text-slate-900">{r.customer}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">{fmtNum(r.rmCustodyKg, 1)} kg</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">{fmtNum(r.fgCustodyKg, 1)} kg</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">{fmtNum(r.dispatchedKg, 1)} kg</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-amber-700">{fmtNum(r.wastageKg, 1)} kg</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-slatebrand-800">{fmtNum(r.totalAccountedKg, 1)} kg</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeReport === 'RPT-04' && (
        <div className="space-y-6">
          <LiveConsumablesPanel state={state} activeStdId={stdId} onChangeStdId={setStdId} />
          <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 font-bold text-sm text-slate-900">
              Batch Wastage &amp; Oil Variance Log
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Batch / Item</th>
                    <th className="px-4 py-3 font-semibold text-right">Raw Used</th>
                    <th className="px-4 py-3 font-semibold text-right">Wastage % (Std)</th>
                    <th className="px-4 py-3 font-semibold text-right">Furnace Oil (Std)</th>
                    <th className="px-4 py-3 font-semibold text-right">Lube Oil (Std)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {state.productions.map(p => (
                    <tr key={p.id}>
                      <td className="px-4 py-3 font-semibold">{p.id} — {p.itemName}</td>
                      <td className="px-4 py-3 text-right font-mono">{fmtNum(p.rawUsedKg, 1)} kg</td>
                      <td className="px-4 py-3 text-right font-mono">{p.wastagePct}% ({p.stdWastagePct}%)</td>
                      <td className="px-4 py-3 text-right font-mono">{p.furnaceOilUsed} ({p.stdFurnaceOil}) Ltr</td>
                      <td className="px-4 py-3 text-right font-mono">{p.lubeOilUsed} ({p.stdLubeOil}) Ltr</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {activeReport === 'RPT-05' && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 font-bold text-sm text-slate-900">
            RPT-05 — Dual-Scale Weight Variance &amp; Anti-Theft Audit Log
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-semibold">Audit ID / Sale</th>
                  <th className="px-4 py-3 font-semibold">Party &amp; Item</th>
                  <th className="px-4 py-3 font-semibold text-right">Book vs Scale Wt</th>
                  <th className="px-4 py-3 font-semibold text-right">Variance</th>
                  <th className="px-4 py-3 font-semibold">Status &amp; Disposition</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {state.audits.map(a => (
                  <tr key={a.id}>
                    <td className="px-4 py-3 font-mono font-bold text-slatebrand-700">{a.id} ({a.sourceRef})</td>
                    <td className="px-4 py-3">{a.partyName} — {a.itemName}</td>
                    <td className="px-4 py-3 text-right font-mono">{fmtNum(a.bookWeightKg, 1)} / {fmtNum(a.customerScaleWeightKg, 1)} kg</td>
                    <td className="px-4 py-3 text-right font-mono font-bold text-rose-700">{fmtNum(a.varianceKg, 2)} kg</td>
                    <td className="px-4 py-3">{a.status} · {a.adjustmentTarget}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeReport === 'RPT-06' && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 font-bold text-sm text-slate-900">
            RPT-06 — Cost Per Unit Profitability Matrix
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-semibold">Item &amp; Mode</th>
                  <th className="px-4 py-3 font-semibold text-right">Total Cost / Pc</th>
                  <th className="px-4 py-3 font-semibold text-right">Cost / KG</th>
                  <th className="px-4 py-3 font-semibold text-right">Selling Rate</th>
                  <th className="px-4 py-3 font-semibold text-right">Profit / Pc</th>
                  <th className="px-4 py-3 font-semibold text-right">Margin %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {state.unitCosts.map(c => {
                  const br = computeUnitCostBreakdown(c);
                  return (
                    <tr key={c.id}>
                      <td className="px-4 py-3 font-semibold">{c.itemName} ({c.mode})</td>
                      <td className="px-4 py-3 text-right font-mono">Rs. {fmtNum(br.totalCostPerPc, 2)}</td>
                      <td className="px-4 py-3 text-right font-mono">Rs. {fmtNum(br.totalCostPerKg, 2)}</td>
                      <td className="px-4 py-3 text-right font-mono">{fmtCurr(c.sellingRatePerPc)}</td>
                      <td className="px-4 py-3 text-right font-mono font-bold text-emerald-700">Rs. {fmtNum(br.grossProfitPerPc, 2)}</td>
                      <td className="px-4 py-3 text-right font-mono font-bold">{br.grossMarginPct.toFixed(1)}%</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeReport === 'RPT-07' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 font-bold text-sm text-slate-900">Customer Receivables Aging</div>
            <div className="divide-y divide-slate-100">
              {fin.customerBalances.map(c => (
                <div key={c.id} className="px-5 py-3 flex justify-between text-xs">
                  <span className="font-semibold text-slate-800">{c.name}</span>
                  <span className="font-mono font-bold text-slate-900">{fmtCurr(c.closing)}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 font-bold text-sm text-slate-900">Vendor Payables Aging</div>
            <div className="divide-y divide-slate-100">
              {fin.vendorBalances.map(v => (
                <div key={v.id} className="px-5 py-3 flex justify-between text-xs">
                  <span className="font-semibold text-slate-800">{v.name}</span>
                  <span className="font-mono font-bold text-slate-900">{fmtCurr(v.closing)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
