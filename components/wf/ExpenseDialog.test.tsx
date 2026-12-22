// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { EXPENSE_CATEGORIES } from '@/lib/expenses';
import { wfJobFromTech } from '@/lib/wf';
import ExpenseDialog from './ExpenseDialog';

vi.mock('@/lib/use-expense-categories', () => ({ useExpenseCategories: () => ({ list: EXPENSE_CATEGORIES }) }));
vi.mock('@/lib/photo-stamp', () => ({ shrinkPhoto: async (file: File) => file, stampPhoto: vi.fn() }));
vi.mock('@/lib/toast', () => ({ toastError: vi.fn(), toastSuccess: vi.fn() }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('reads an uploaded receipt automatically and sends the extracted details with the technician’s category', async () => {
  const result = { vendor: 'City Garage', amount: 15, date: '2026-10-20', category: 'tolls_parking', items: [{ name: 'Daily parking', qty: 1, amount: 15 }] };
  const read = Promise.withResolvers<typeof result>();
  const request = vi.fn(async (url: string, _init: RequestInit) => ({
    ok: true,
    json: async () => url === '/api/tech/read-photo' ? { ok: true, result: await read.promise, source: 'ai' } : { ok: true },
  }));
  vi.stubGlobal('fetch', request);
  vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL: () => 'blob:receipt', revokeObjectURL: () => {} }));
  const onSaved = vi.fn();
  const job = wfJobFromTech({ id: 'job', wo_number: '1' });
  render(<ExpenseDialog job={job} initialFile={new File(['receipt'], 'receipt.jpg', { type: 'image/jpeg' })} onClose={() => {}} onSaved={onSaved} />);
  await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  const [path, init] = request.mock.calls[0];
  expect(path).toBe('/api/tech/read-photo');
  expect((init.body as FormData).get('kind')).toBe('receipt');
  fireEvent.click(screen.getByRole('button', { name: 'Other' }));
  read.resolve(result);
  expect(await screen.findByDisplayValue('City Garage')).toBeTruthy();
  expect(screen.getByText('Daily parking')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Other' }).getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  const [submit, saved] = request.mock.calls[1];
  const form = saved.body as FormData;
  expect(submit).toBe('/api/tech/expense');
  expect(form.get('category')).toBe('other');
  expect(JSON.parse(String(form.get('ai')))).toEqual(result);
});
