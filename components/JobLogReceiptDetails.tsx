'use client';

import { expenseCategoryLabel, EXPENSE_STATUS, type CategoryOption, type ExpenseStatus } from '@/lib/expenses';
import { receiptItems } from '@/lib/photo-read';
import { fmtMoney } from '@/lib/utils';

export type JobLogReceipt = {
  id: string; contractor_name: string | null; category: string; vendor: string | null; amount: number | string;
  expense_date: string; note?: string | null; status: ExpenseStatus; decline_reason: string | null; receipt_path: string | null; ai?: unknown;
};

export const receiptVendor = (receipt: JobLogReceipt) =>
  receipt.vendor?.trim() || (receipt.ai && typeof receipt.ai === 'object' && 'vendor' in receipt.ai && typeof receipt.ai.vendor === 'string'
    ? receipt.ai.vendor.trim() : '');

export default function JobLogReceiptDetails({ rows, edit }: {
  rows: JobLogReceipt[];
  edit?: { categories: CategoryOption[]; pending: string | null; change: (id: string, category: string) => void };
}) {
  return (
    <ul style={{ margin: 0, padding: 0, listStyle: 'none' }}>
      {rows.map((receipt) => {
        const vendor = receiptVendor(receipt) || 'Vendor not recorded';
        const category = expenseCategoryLabel(receipt.category);
        const items = receiptItems(receipt.ai);
        return (
          <li key={receipt.id} className="jl-avoid" style={{ borderBottom: '1px solid #ECE8DF', padding: '8px 0' }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: '2px 12px' }}>
              <b>{vendor}</b>
              <b>{fmtMoney(Number(receipt.amount))}</b>
            </div>
            <div>{[receipt.expense_date, receipt.contractor_name || 'Office', category, edit && EXPENSE_STATUS[receipt.status]?.label].filter(Boolean).join(' · ')}</div>
            {items.length > 0 && (
              <ul style={{ paddingInlineStart: 18, margin: '4px 0' }}>
                {items.map((item, i) => (
                  <li key={i}>{item.qty != null && item.qty !== 1 ? `${item.qty} × ` : ''}{item.name}{item.amount != null ? ` — ${fmtMoney(item.amount)}` : ''}</li>
                ))}
              </ul>
            )}
            {edit && (
              <label style={{ display: 'inline-flex', gap: 6, alignItems: 'center', marginTop: 4 }}>
                Category
                <select className="input" aria-label={`Category for ${vendor} on ${receipt.expense_date}`} value={receipt.category} disabled={edit.pending !== null}
                  onChange={(e) => edit.change(receipt.id, e.target.value)}>
                  {!edit.categories.some((c) => c.key === receipt.category) && <option value={receipt.category}>{category}</option>}
                  {edit.categories.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
                </select>
              </label>
            )}
          </li>
        );
      })}
    </ul>
  );
}
