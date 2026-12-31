// @vitest-environment jsdom
//
// The Job log's pictures on the Gaffney job (WO 19101401): the receipts, the
// odometer and the site photos, each with a check mark. Tapping it leaves the
// picture out of the log, saved on the job; nothing is deleted. Fred,
// 2026-10-25: "put a x or check mark to add and remove photos"; "i can label
// then as recipe or none recipes"; a declined receipt "stay on the app".
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, within, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { EnrichedWorkOrder } from '@/lib/types';

vi.mock('@/lib/toast', () => ({ toastError: vi.fn(), toastSuccess: vi.fn(), toastInfo: vi.fn() }));
vi.mock('@/lib/job-log-xlsx', () => ({ downloadJobLogXlsx: vi.fn(async () => {}) }));
vi.mock('@/lib/job-log-invoice', async (original) => ({ ...(await original<typeof import('@/lib/job-log-invoice')>()), downloadInvoiceXlsx: vi.fn(async () => {}) }));

const at = (day: string, hhmm: string) => new Date(`2026-10-${day}T${hhmm}:00-04:00`).toISOString();
const tables: Record<string, Record<string, unknown>[]> = {
  job_punches: [],
  wo_photos: [{ id: 'ph1', url: 'https://example.test/site.jpg', taken_at: at('21', '08:28'), lat: null, lng: null, contractor_name: 'Paul Gibbs' }],
  job_expenses: [
    { id: 'x1', contractor_name: 'Paul Gibbs', category: 'materials', vendor: "Lowe's", amount: 104.17, expense_date: '2026-10-21', status: 'approved', receipt_path: 'r/lowes.jpg' },
    { id: 'x2', contractor_name: 'Paul Gibbs', category: 'fuel', vendor: 'Circle K', amount: 76.75, expense_date: '2026-10-21', status: 'declined', decline_reason: 'duplicate', receipt_path: 'r/again.jpg' },
  ],
  job_odometer: [{ id: 'o1', contractor_name: 'Paul Gibbs', at: at('19', '07:10'), moment: 'start', reading: 41200, photo_path: 'odo/start.jpg' }],
  work_orders: [{ job_log_left_out: [], job_log_receipt_photos: [] }],
  job_day_events: [],
  // Paul's odometer on 10/19, as the Hours screen has it.
  field_sheet_days: [{ id: 's1', day: '2026-10-19', tech: 'Paul Gibbs', edits: { odoStart: 41200, odoEnd: 41218 }, added: false, hidden: false }],
};
const updates: Record<string, unknown>[] = [];
// Tables whose read fails.
const readFails = new Set<string>();
// Rows written with upsert (the rates), by table.
const upserts: { table: string; row: Record<string, unknown>; onConflict?: string }[] = [];
// How long each save takes; the first one slow, to check a quick run of taps still lands in order.
let saveDelays: number[] = [];
// Which saves fail, in order.
let saveFails: boolean[] = [];
// The punches come back only once this settles, to hold the log loading.
let punchesHeld: Promise<void> = Promise.resolve();
// How many times each table was read.
const reads: Record<string, number> = {};
function query(table: string) {
  reads[table] = (reads[table] ?? 0) + 1;
  const chain: Record<string, unknown> = {};
  for (const m of ['select', 'eq', 'in', 'order']) chain[m] = () => chain;
  chain.then = (ok: (v: unknown) => unknown) => (table === 'job_punches' ? punchesHeld : Promise.resolve())
    .then(() => ({ data: tables[table] ?? [], error: null })).then(ok);
  chain.maybeSingle = async () => (readFails.has(table) ? { data: null, error: { message: 'offline' } } : { data: (tables[table] ?? [])[0] ?? null, error: null });
  chain.upsert = async (row: Record<string, unknown>, opts?: { onConflict?: string }) => {
    await new Promise((ok) => setTimeout(ok, saveDelays.shift() ?? 0));
    upserts.push({ table, row, onConflict: opts?.onConflict });
    return { error: null };
  };
  chain.update = (row: Record<string, unknown>) => ({
    eq: async () => {
      await new Promise((ok) => setTimeout(ok, saveDelays.shift() ?? 0));
      updates.push(row);
      return { error: saveFails.shift() ? { message: 'offline' } : null };
    },
  });
  return chain;
}
const storage = { from: () => ({ createSignedUrls: async (paths: string[]) => ({ data: paths.map((p) => ({ path: p, signedUrl: `https://signed.test/${p}` })) }) }) };
const rpc = vi.fn();
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({
  from: (t: string) => query(t), storage, rpc,
  auth: { getUser: async () => ({ data: { user: { email: 'fred@faj.test', user_metadata: { full_name: 'Fred' } } } }) },
}) }));
vi.stubGlobal('fetch', async (url: string) => ({ ok: true, json: async () => (url === '/api/jobs/day-photo' ? { ok: true, url: 'https://example.test/added.jpg' } : []) }));
// The stamp draws on a canvas, which the test browser hasn't got.
vi.mock('@/lib/photo-stamp', () => ({ stampPhoto: async () => new Blob(['jpeg'], { type: 'image/jpeg' }) }));

const { default: JobLogReport } = await import('./JobLogReport');
const { downloadJobLogXlsx } = await import('@/lib/job-log-xlsx');
const { downloadInvoiceXlsx } = await import('@/lib/job-log-invoice');
const wo = {
  id: 'wo', wo_number: '19101401', title: 'Gaffney', contractor_names: ['Paul Gibbs'], contractor_name: 'Paul Gibbs',
  start_date: '2026-10-19', end_date: '2026-10-23', wo_status: 'Open', capture: [], custom_qa: [], wo_tasks: [],
} as unknown as EnrichedWorkOrder;

afterEach(() => { cleanup(); updates.length = 0; upserts.length = 0; saveDelays = []; saveFails = []; rpc.mockReset(); });

// The pictures are on the invoice only, which the log opens on (Fred, 2026-10-31: "the pictures are only for the invioce nothing else").
function renderInvoice() {
  render(<JobLogReport w={wo} deliverables={[]} onClose={() => {}} />);
}

// The log opens on the invoice (Fred, 2026-10-31: "make invoice the default view"); these check the tech copy.
function renderLog(ui: React.ReactElement) {
  const r = render(ui);
  fireEvent.click(screen.getAllByRole('button', { name: /tech copy/i })[0]);
  return r;
}

it('loads new punches and photos on focus without reloading saved log choices', async () => {
  const oldPhotos = tables.wo_photos;
  const oldPunches = tables.job_punches;
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  try {
    renderInvoice();
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Edit invoice' }).disabled).toBe(false));
    await waitFor(() => expect(document.querySelector('img[src="https://example.test/site.jpg"]')).toBeTruthy());
    const choiceReads = reads.work_orders;
    const photoReads = reads.wo_photos;
    const punchReads = reads.job_punches;
    tables.wo_photos = [...oldPhotos, { ...oldPhotos[0], id: 'ph2', url: 'https://example.test/new.jpg' }];
    tables.job_punches = [
      { at: at('21', '13:00'), kind: 'in', contractor_name: 'Paul Gibbs' },
      { at: at('21', '14:00'), kind: 'out', contractor_name: 'Paul Gibbs' },
    ];
    fireEvent(window, new Event('focus'));
    expect(reads.wo_photos).toBe(photoReads + 1);
    expect(reads.job_punches).toBe(punchReads + 1);
    await waitFor(() => expect(document.querySelector('img[src="https://example.test/new.jpg"]')).toBeTruthy());
    fireEvent.click(screen.getAllByRole('button', { name: /tech copy/i })[0]);
    expect(await screen.findByText('1:00 PM')).toBeTruthy();
    expect(reads.work_orders).toBe(choiceReads);
  } finally {
    tables.wo_photos = oldPhotos;
    tables.job_punches = oldPunches;
    visibility.mockRestore();
  }
});

it('shows visit rows, daily and job hours, mileage, and approved receipt details with parking separate', async () => {
  const oldPunches = tables.job_punches;
  const oldExpenses = tables.job_expenses;
  const punch = (day: string, time: string, kind: string) => ({ at: at(day, time), kind, contractor_name: 'Paul Gibbs' });
  tables.job_punches = [
    punch('19', '08:00', 'in'), punch('19', '10:00', 'out'), punch('19', '11:00', 'in'), punch('19', '12:30', 'out'),
    punch('20', '08:00', 'in'), punch('20', '10:00', 'out'),
  ];
  tables.job_expenses = [...oldExpenses, {
    id: 'parking', contractor_name: 'Paul Gibbs', category: 'tolls_parking', vendor: null, amount: 15,
    expense_date: '2026-10-20', status: 'approved', ai: { vendor: 'City Garage', items: [{ name: 'Daily parking', qty: 1, amount: 15 }] },
  }, {
    id: 'pending', category: 'meals', vendor: 'Pending Cafe', amount: 10, expense_date: '2026-10-20', status: 'submitted',
  }];
  try {
    renderLog(<JobLogReport w={wo} deliverables={[]} onClose={() => {}} />);
    const firstDay = (await screen.findByText('10/19/2026 subtotal')).closest('tr')!;
    expect(within(firstDay).getByText('3.5')).toBeTruthy();
    expect(within(screen.getByText('10/20/2026 subtotal').closest('tr')!).getByText('2')).toBeTruthy();
    expect(within(screen.getByText('Overall total worked').closest('tr')!).getByText('5.5')).toBeTruthy();
    expect(screen.getByText('11:00 AM')).toBeTruthy();
    expect(within(screen.getByText('Overall total miles').closest('tr')!).getByText('18')).toBeTruthy();
    expect(screen.getByText('Overall total parking')).toBeTruthy();
    expect(screen.queryByText('Overall total other receipts')).toBeNull();
    expect(screen.getByText('Daily parking — $15.00')).toBeTruthy();
    expect(screen.queryByText('Pending Cafe')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Client copy (rates)' }));
    expect(screen.getByText('Daily parking — $15.00')).toBeTruthy();
    expect(screen.queryByText('Pending Cafe')).toBeNull();
  } finally {
    tables.job_punches = oldPunches;
    tables.job_expenses = oldExpenses;
  }
});

it('allows the office to recategorize a pending receipt without publishing it', async () => {
  const old = tables.job_expenses;
  tables.job_expenses = [{ id: 'pending', category: 'meals', vendor: 'Local Garage', amount: 15, expense_date: '2026-10-20', status: 'submitted' }];
  rpc.mockImplementation(async (_name, args) => {
    tables.job_expenses[0].category = args.p_category;
    return { data: true, error: null };
  });
  try {
    renderInvoice();
    fireEvent.click(await screen.findByText('Receipts for office review (1)'));
    const input = await screen.findByRole('combobox', { name: 'Category for Local Garage on 2026-10-20' });
    fireEvent.change(input, { target: { value: 'tolls_parking' } });
    await waitFor(() => expect((input as HTMLSelectElement).value).toBe('tolls_parking'));
    expect(rpc).toHaveBeenCalledWith('wf_owner_edit_expense_category', { p_id: 'pending', p_category: 'tolls_parking' });
    fireEvent.click(screen.getByRole('button', { name: 'Client copy (rates)' }));
    expect(screen.queryByText('Local Garage')).toBeNull();
  } finally {
    tables.job_expenses = old;
  }
});

it('shows that required mileage is missing without inventing a mileage entry', async () => {
  const old = tables.field_sheet_days;
  tables.field_sheet_days = [];
  try {
    renderLog(<JobLogReport w={{ ...wo, capture: ['odometer'] }} deliverables={[]} onClose={() => {}} />);
    expect(await screen.findByText(/Mileage was requested but hasn.t been recorded/)).toBeTruthy();
    expect(screen.queryByText('Overall total miles')).toBeNull();
  } finally {
    tables.field_sheet_days = old;
  }
});

describe('Job log pictures', () => {
  it('has no pictures on the job log, only on the invoice', async () => {
    renderLog(<JobLogReport w={wo} deliverables={[]} onClose={() => {}} />);
    await screen.findByRole('heading', { name: 'Mileage' });
    expect(screen.queryByAltText(/odometer start/i)).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Receipts' })).toBeNull();
    expect(screen.queryByRole('button', { name: /add photos/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /client copy/i }));
    expect(screen.queryByAltText(/odometer start/i)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Invoice' }));
    expect(await screen.findByAltText(/odometer start/i)).toBeTruthy();
  });

  it('has the receipts, the odometer and the site photos; a declined receipt is marked and never printed', async () => {
    renderInvoice();
    expect(await screen.findByRole('button', { name: /leave out of the log: materials, lowe's: \$104\.17/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /leave out of the log: odometer start: 41,200/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /leave out of the log: photo/i })).toBeTruthy();
    const declined = screen.getByAltText(/declined: fuel, circle k: \$76\.75 \(duplicate\)/i);
    expect(declined.closest('.jl-avoid')!.classList.contains('no-print')).toBe(true);
    // It has its ✗ like every picture (Fred, 2026-10-26: "remove on every photo and receipt").
    expect(screen.getByRole('button', { name: /leave out of the log: declined: fuel, circle k/i })).toBeTruthy();
  });

  it('labels a site photo a receipt, and it moves to the receipts', async () => {
    const user = userEvent.setup();
    renderInvoice();
    const chips = within(await screen.findByRole('group', { name: /label photo/i }));
    await user.click(chips.getByRole('button', { name: 'Receipt' }));
    await waitFor(() => expect(updates.at(-1)).toEqual({ job_log_left_out: [], job_log_receipt_photos: ['ph1'] }));
    const receipts = screen.getByRole('heading', { name: 'Receipts' }).parentElement!;
    expect(within(receipts).getByAltText(/receipt photo/i)).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Photos' })).toBeNull();
  });

  it('leaves a picture out with its check mark, and puts it back with the x, saved on the job', async () => {
    const user = userEvent.setup();
    renderInvoice();
    await user.click(await screen.findByRole('button', { name: /leave out of the log: photo/i }));
    await waitFor(() => expect(updates.at(-1)).toEqual({ job_log_left_out: ['photo:ph1'], job_log_receipt_photos: [] }));
    await user.click(screen.getByLabelText(/pictures left out \(1\)/i));
    const back = screen.getByRole('button', { name: /put back in the log: photo/i });
    expect(back.closest('.jl-avoid')!.classList.contains('no-print')).toBe(true);
    await user.click(back);
    await waitFor(() => expect(updates.at(-1)).toEqual({ job_log_left_out: [], job_log_receipt_photos: [] }));
  });

  it('takes a picture out with its ✗ and says the client won’t see it; a ✓ puts it back (Fred, 2026-10-26)', async () => {
    const user = userEvent.setup();
    renderInvoice();
    const take = await screen.findByRole('button', { name: /leave out of the log: materials, lowe's/i });
    expect(take.getAttribute('title')).toMatch(/tap ✗ to take it out; it stays on the job/i);
    // The mark Fred sees: ✗ on a picture in the log, ✓ on one left out.
    expect([!!take.querySelector('svg.lucide-x'), !!take.querySelector('svg.lucide-check')]).toEqual([true, false]);
    expect(screen.queryByText(/not in the job log: the client won’t see it/i)).toBeNull();
    await user.click(take);
    await user.click(screen.getByLabelText(/pictures left out \(1\)/i));
    const back = screen.getByRole('button', { name: /put back in the log: materials, lowe's/i });
    expect(back.getAttribute('title')).toMatch(/tap ✓ to put it back/i);
    expect([!!back.querySelector('svg.lucide-x'), !!back.querySelector('svg.lucide-check')]).toEqual([false, true]);
    expect(back.parentElement!.textContent).toMatch(/not in the job log: the client won’t see it\. still on the job\./i);
    expect(back.closest('.jl-avoid')!.classList.contains('no-print')).toBe(true);
    await waitFor(() => expect(updates.at(-1)).toEqual({ job_log_left_out: ['receipt:x1'], job_log_receipt_photos: [] }));
  });

  it('takes a picture out of the log on screen too, until "Pictures left out" is ticked (Fred: "why am still see the one i removed")', async () => {
    const user = userEvent.setup();
    renderInvoice();
    await user.click(await screen.findByRole('button', { name: /leave out of the log: materials, lowe's/i }));
    expect(screen.queryByAltText(/materials, lowe's/i)).toBeNull();
    expect(screen.queryByRole('button', { name: /put back in the log: materials, lowe's/i })).toBeNull();
    const toast = (await import('@/lib/toast')).toastSuccess as unknown as ReturnType<typeof vi.fn>;
    expect(toast).toHaveBeenCalledWith(expect.stringMatching(/taken out of the job log\. it’s still on the job/i));
    // The others stay, and the declined receipt still shows, marked.
    expect(screen.getByRole('button', { name: /leave out of the log: odometer start/i })).toBeTruthy();
    expect(screen.getByAltText(/declined: fuel, circle k/i)).toBeTruthy();
    await user.click(screen.getByLabelText(/pictures left out \(1\)/i));
    expect(screen.getByAltText(/materials, lowe's/i).closest('.jl-avoid')!.classList.contains('no-print')).toBe(true);
    await user.click(screen.getByRole('button', { name: /put back in the log: materials, lowe's/i }));
    expect(screen.queryByLabelText(/pictures left out/i)).toBeNull();
    // Taken out again, it goes off the screen again.
    await user.click(screen.getByRole('button', { name: /leave out of the log: materials, lowe's/i }));
    expect(screen.queryByAltText(/materials, lowe's/i)).toBeNull();
    expect((screen.getByLabelText(/pictures left out \(1\)/i) as HTMLInputElement).checked).toBe(false);
  });

  it('takes a declined receipt off the screen with its ✗ too (Fred: "remove on every photo and receipt")', async () => {
    const user = userEvent.setup();
    renderInvoice();
    await user.click(await screen.findByRole('button', { name: /leave out of the log: declined: fuel, circle k/i }));
    await waitFor(() => expect(updates.at(-1)).toEqual({ job_log_left_out: ['receipt:x2'], job_log_receipt_photos: [] }));
    expect(screen.queryByAltText(/circle k/i)).toBeNull();
    await user.click(screen.getByLabelText(/pictures left out \(1\)/i));
    const back = screen.getByRole('button', { name: /put back in the log: declined: fuel, circle k/i });
    expect(back.parentElement!.textContent).toMatch(/declined/i);
    expect(back.parentElement!.textContent).toMatch(/not in the job log: the client won’t see it/i);
  });

  it('says a picture is taken out only once that is saved (Greptile on PR #24)', async () => {
    const toast = await import('@/lib/toast');
    (toast.toastSuccess as unknown as ReturnType<typeof vi.fn>).mockClear();
    saveFails = [true];
    renderInvoice();
    fireEvent.click(await screen.findByRole('button', { name: /leave out of the log: materials, lowe's/i }));
    await waitFor(() => expect(toast.toastError).toHaveBeenCalledWith(expect.stringMatching(/didn't save/i)));
    expect(toast.toastSuccess).not.toHaveBeenCalled();
    // Back where it was.
    expect(screen.getByRole('button', { name: /leave out of the log: materials, lowe's/i })).toBeTruthy();
  });

  it('takes the next picture off the screen after the dates hide the ones left out (Greptile on PR #24)', async () => {
    const user = userEvent.setup();
    renderInvoice();
    await user.click(await screen.findByRole('button', { name: /leave out of the log: materials, lowe's: \$104/i }));
    await user.click(screen.getByLabelText(/pictures left out \(1\)/i));
    // Only 10/19: the 10/21 receipt left out isn't in these dates, so neither is the box.
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-10-19' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-10-19' } });
    expect(screen.queryByLabelText(/pictures left out/i)).toBeNull();
    await user.click(screen.getByRole('button', { name: /leave out of the log: odometer start/i }));
    expect(screen.queryByAltText(/odometer start/i)).toBeNull();
    expect((screen.getByLabelText(/pictures left out \(1\)/i) as HTMLInputElement).checked).toBe(false);
  });

  it('has Download on every picture, named for the job, what it is, whose and the day, and an Add photos button (Fred, 2026-10-26)', async () => {
    renderInvoice();
    const lowes = await screen.findByRole('link', { name: /download materials, lowe's: \$104\.17/i });
    expect(lowes.getAttribute('download')).toBe("WO 19101401 Materials Lowe's $104.17 Paul Gibbs 10-21-2026.jpg");
    expect(lowes.classList.contains('no-print')).toBe(true);
    expect(screen.getByRole('link', { name: /download odometer start: 41,200/i }).getAttribute('download')).toBe('WO 19101401 Odometer start 41200 Paul Gibbs 10-19-2026.jpg');
    expect(screen.getByRole('link', { name: /download photo/i }).getAttribute('download')).toBe('WO 19101401 Photo Paul Gibbs 10-21-2026.jpg');
    expect(screen.getByRole('button', { name: /add photos/i })).toBeTruthy();
  });

  it('reads only the photos again after the office adds some, so a choice tapped meanwhile stays (Greptile on PR #23)', async () => {
    const before = tables.wo_photos;
    try {
      renderInvoice();
      await screen.findByRole('link', { name: /download photo/i });
      const choicesRead = reads.work_orders;
      tables.wo_photos = [...before, { id: 'ph2', url: 'https://example.test/added.jpg', taken_at: at('22', '12:00'), lat: null, lng: null, contractor_name: 'Office' }];
      fireEvent.change(screen.getByLabelText('Pictures to add to the job'), { target: { files: [new File(['x'], 'a.jpg', { type: 'image/jpeg' })] } });
      fireEvent.click(screen.getByRole('button', { name: 'Add to the job' }));
      await waitFor(() => expect(screen.getAllByRole('link', { name: /download photo/i })).toHaveLength(2));
      expect(reads.work_orders).toBe(choicesRead);
      // The one just added is marked New, as it sits under its own day among the others
      // (Fred, 2026-10-26: "when i add a photo it not saving on the job log").
      const added = screen.getAllByAltText(/^photo/i).find((img) => img.getAttribute('src') === 'https://example.test/added.jpg')!;
      expect(added.parentElement!.textContent).toMatch(/^New/);
      const first = screen.getAllByAltText(/^photo/i).find((img) => img.getAttribute('src') === 'https://example.test/site.jpg')!;
      expect(first.parentElement!.textContent).not.toMatch(/New/);
    } finally {
      tables.wo_photos = before;
    }
  });

  it('saves a PNG receipt as a PNG (Greptile on PR #23)', async () => {
    const before = tables.job_expenses;
    tables.job_expenses = [{ id: 'x4', contractor_name: 'Paul Gibbs', category: 'materials', vendor: 'Home Depot', amount: 12.5, expense_date: '2026-10-20', status: 'approved', receipt_path: 'r/office_1.png' }];
    try {
      renderInvoice();
      const link = await screen.findByRole('link', { name: /download materials, home depot/i });
      expect(link.getAttribute('download')).toBe('WO 19101401 Materials Home Depot $12.50 Paul Gibbs 10-20-2026.png');
    } finally {
      tables.job_expenses = before;
    }
  });

  it('keeps every choice from a quick run of taps, even when a save is slow', async () => {
    saveDelays = [80, 0];
    renderInvoice();
    fireEvent.click(await screen.findByRole('button', { name: /leave out of the log: photo/i }));
    // The first save is still going when the second tap comes.
    await new Promise((ok) => setTimeout(ok, 20));
    fireEvent.click(screen.getByRole('button', { name: /leave out of the log: odometer start/i }));
    await waitFor(() => expect(updates).toHaveLength(2));
    expect(updates.at(-1)).toEqual({ job_log_left_out: ['photo:ph1', 'odo:o1'], job_log_receipt_photos: [] });
  });

  it('shows a PDF receipt as a link to open, not a broken picture', async () => {
    const before = tables.job_expenses;
    tables.job_expenses = [{ id: 'x3', contractor_name: null, category: 'hotel', vendor: 'Quality Inn', amount: 350.74, expense_date: '2026-10-20', status: 'approved', receipt_path: 'r/hotel.pdf' }];
    try {
      renderInvoice();
      const link = await screen.findByRole('link', { name: /^lodging, quality inn: \$350\.74/i });
      expect(link.getAttribute('href')).toBe('https://signed.test/r/hotel.pdf');
      expect(screen.queryByAltText(/quality inn/i)).toBeNull();
    } finally {
      tables.job_expenses = before;
    }
  });

  it('ends the invoice with the odometer, the receipts and the hotels (Fred: "at the end i want to add pictures of the odometer, receipt and hotels")', async () => {
    const before = tables.job_expenses;
    tables.job_expenses = [...before, { id: 'x5', contractor_name: 'Paul Gibbs', category: 'hotel', vendor: 'Quality Inn', amount: 402.5, expense_date: '2026-10-21', status: 'approved', receipt_path: 'r/hotel.jpg' }];
    try {
      renderInvoice();
      await screen.findByAltText(/lodging, quality inn/i);
      fireEvent.click(screen.getByRole('button', { name: 'Invoice' }));
      const page = screen.getByRole('table').closest('.jl-page') as HTMLElement;
      expect(within(page).getAllByRole('heading').map((h) => h.textContent)).toEqual(['Odometer', 'Receipts', 'Hotels', 'Photos']);
      const section = (name: string) => within(page).getByRole('heading', { name }).parentElement!;
      expect(within(section('Odometer')).getByAltText(/odometer start: 41,200/i)).toBeTruthy();
      expect(within(section('Receipts')).getByAltText(/materials, lowe's: \$104\.17/i)).toBeTruthy();
      expect(within(section('Receipts')).queryByAltText(/quality inn/i)).toBeNull();
      expect(within(section('Hotels')).getByAltText(/lodging, quality inn: \$402\.50/i)).toBeTruthy();
      // The pictures start on a page of their own, after the invoice.
      expect(section('Odometer').parentElement!.classList.contains('jl-pics')).toBe(true);
      // A picture taken out of the job log is off the invoice too.
      fireEvent.click(within(section('Hotels')).getByRole('button', { name: /leave out of the log: lodging/i }));
      expect(within(page).queryByRole('heading', { name: 'Hotels' })).toBeNull();
      await waitFor(() => expect(updates.at(-1)).toEqual({ job_log_left_out: ['receipt:x5'], job_log_receipt_photos: [] }));
    } finally {
      tables.job_expenses = before;
    }
  });

  it('ends the invoice with the photos too, and a photo labeled there moves to its section (Fred: "any pictures i added also it need to be edited")', async () => {
    const user = userEvent.setup();
    renderInvoice();
    await screen.findByAltText(/odometer start/i);
    fireEvent.click(screen.getByRole('button', { name: 'Invoice' }));
    const page = screen.getByRole('table').closest('.jl-page') as HTMLElement;
    expect(within(page).getAllByRole('heading').map((h) => h.textContent)).toEqual(['Odometer', 'Receipts', 'Photos']);
    await user.click(within(page).getByRole('group', { name: /label photo/i }).querySelector('button:nth-child(4)')!);
    await waitFor(() => expect(updates.at(-1)).toEqual({ job_log_left_out: [], job_log_receipt_photos: ['hotel:ph1'] }));
    expect(within(page).getAllByRole('heading').map((h) => h.textContent)).toEqual(['Odometer', 'Receipts', 'Hotels']);
    expect(within(within(page).getByRole('heading', { name: 'Hotels' }).parentElement!).getByAltText(/hotel receipt photo/i)).toBeTruthy();
    await user.click(within(page).getByRole('group', { name: /label hotel receipt photo/i }).querySelector('button:nth-child(2)')!);
    await waitFor(() => expect(updates.at(-1)).toEqual({ job_log_left_out: [], job_log_receipt_photos: ['odo:ph1'] }));
    expect(within(within(page).getByRole('heading', { name: 'Odometer' }).parentElement!).getByAltText(/odometer photo/i)).toBeTruthy();
    await user.click(within(page).getByRole('group', { name: /label odometer photo/i }).querySelector('button:nth-child(1)')!);
    await waitFor(() => expect(updates.at(-1)).toEqual({ job_log_left_out: [], job_log_receipt_photos: [] }));
    expect(within(page).getAllByRole('heading').map((h) => h.textContent)).toEqual(['Odometer', 'Receipts', 'Photos']);
  });

  it('still saves a tap made while an earlier save fails', async () => {
    saveDelays = [80, 0];
    saveFails = [true, false];
    renderInvoice();
    fireEvent.click(await screen.findByRole('button', { name: /leave out of the log: photo/i }));
    await new Promise((ok) => setTimeout(ok, 20));
    fireEvent.click(screen.getByRole('button', { name: /leave out of the log: odometer start/i }));
    await waitFor(() => expect(updates).toHaveLength(2));
    expect(updates.at(-1)).toEqual({ job_log_left_out: ['photo:ph1', 'odo:o1'], job_log_receipt_photos: [] });
    fireEvent.click(screen.getByLabelText(/pictures left out \(2\)/i));
    expect(screen.getByRole('button', { name: /put back in the log: odometer start/i })).toBeTruthy();
  });

  it("shows each day's miles with the odometer, and the total (Fred: \"i don't see the mileages on the job logs\")", async () => {
    renderLog(<JobLogReport w={wo} deliverables={[]} onClose={() => {}} />);
    const table = (await screen.findByRole('heading', { name: 'Mileage' })).nextElementSibling as HTMLElement;
    const cells = [...table.querySelectorAll('tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent));
    // Laid out like the hours (Fred, 2026-10-30): name and date on every row, the tech's total, then the overall total.
    expect(cells).toEqual([
      ['Paul Gibbs', '10/19/2026', '41,200', '41,218', '18'],
      ['Paul Gibbs total miles · 1 day', '18'],
      ['Overall total miles', '18'],
    ]);
  });
});

describe('Job log deliverable exceptions', () => {
  it('prints a No deliverable and its reason for the client', async () => {
    const reportWo = {
      ...wo,
      capture: ['checklist'],
      wo_tasks: [{
        id: 'pos-1-question', label: 'Was POS 1 installed?', category: 'On Site',
        group_id: 'pos-1', group_title: 'POS 1', section: 'work', kind: 'yes_no',
        completed: true, completed_at: at('21', '12:00'), answer: 'no',
        note: 'Counter was not ready',
      }],
    } as EnrichedWorkOrder;
    renderLog(<JobLogReport w={reportWo} deliverables={[]} onClose={() => {}} />);
    expect(await screen.findByText('POS 1')).toBeTruthy();
    expect(screen.getByText('No')).toBeTruthy();
    expect(screen.getByText('Reason: Counter was not ready')).toBeTruthy();
  });
});

describe('Job log tech pay', () => {
  it('always offers Record tech pay even when the work order has no calculated pay', async () => {
    const onPayTech = vi.fn();
    renderLog(<JobLogReport w={wo} deliverables={[]} onClose={() => {}} onPayTech={onPayTech} />);
    const button = await screen.findByRole('button', { name: 'Record tech pay' });
    fireEvent.click(button);
    expect(onPayTech).toHaveBeenCalledOnce();
  });
});

describe('Job log meals, materials and other receipts', () => {
  // Fred, 2026-10-30: below the hours and the mileage, "the same with ... food then materials etc",
  // and "meals get entered by receipt so does materials": what the tech said the receipt was for.
  it("lists each tech's receipts and total, the lead tech first, then the overall total", async () => {
    const before = tables.job_expenses;
    const ex = (id: string, tech: string, category: string, vendor: string | null, amount: number, day: string, status = 'approved') =>
      ({ id, contractor_name: tech, category, vendor, amount, expense_date: `2026-10-${day}`, status, decline_reason: null, receipt_path: `r/${id}.jpg` });
    tables.job_expenses = [
      ex('m1', 'Kendell Newbold', 'meals', 'Bojangles', 12.25, '19'),
      ex('m2', 'Paul Gibbs', 'meals', 'Waffle House', 18.5, '19'),
      ex('t1', 'Paul Gibbs', 'materials', "Lowe's", 47.48, '20'),
      ex('t2', 'Paul Gibbs', 'materials', "Lowe's", 104.17, '21'),
      ex('h1', 'Paul Gibbs', 'hotel', 'Quality Inn', 350.74, '18'),
      { ...ex('f1', 'Paul Gibbs', 'fuel', null, 76.75, '21'), note: ' Van, drive home ' },
      // Neither is on the log: one declined, one still waiting on Fred.
      ex('f2', 'Paul Gibbs', 'fuel', 'Circle K', 76.75, '21', 'declined'),
      ex('m3', 'Kendell Newbold', 'meals', 'Subway', 9.99, '20', 'submitted'),
    ];
    try {
      renderLog(<JobLogReport w={{ ...wo, contractor_names: ['Kendell Newbold', 'Paul Gibbs'], lead_contractor_name: 'Paul Gibbs' } as EnrichedWorkOrder} deliverables={[]} onClose={() => {}} />);
      const rows = async (name: string) => {
        const table = (await screen.findByRole('heading', { name })).nextElementSibling as HTMLElement;
        return [...table.querySelectorAll('tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent));
      };
      expect(await rows('Meals')).toEqual([
        ['Paul Gibbs', '10/19/2026', 'Waffle House', '$18.50'],
        ['Paul Gibbs total meals · 1 receipt', '$18.50'],
        ['Kendell Newbold', '10/19/2026', 'Bojangles', '$12.25'],
        ['Kendell Newbold total meals · 1 receipt', '$12.25'],
        ['Overall total meals', '$30.75'],
      ]);
      expect(await rows('Materials')).toEqual([
        ['Paul Gibbs', '10/20/2026', "Lowe's", '$47.48'],
        ['Paul Gibbs', '10/21/2026', "Lowe's", '$104.17'],
        ['Paul Gibbs total materials · 2 receipts', '$151.65'],
        ['Overall total materials', '$151.65'],
      ]);
      expect(screen.getByText('Kendell Newbold: no materials on this job.')).toBeTruthy();
      expect(await rows('Hotels')).toEqual([
        ['Paul Gibbs', '10/18/2026', 'Quality Inn', '$350.74'],
        ['Paul Gibbs total hotels · 1 receipt', '$350.74'],
        ['Kendell Newbold', '10/18/2026', 'Quality Inn', '$350.74'],
        ['Kendell Newbold total hotels · 1 receipt', '$350.74'],
        ['Overall total hotels', '$701.48'],
      ]);
      expect(await rows('Other receipts')).toEqual([
        ['Paul Gibbs', '10/21/2026', 'Fuel · Van, drive home', '—', '$76.75'],
        ['Paul Gibbs total · 1 receipt', '$76.75'],
        ['Overall total other receipts', '$76.75'],
      ]);
      // The same totals at the top.
      expect(screen.getByText('Meals', { selector: 'div' }).nextElementSibling!.textContent).toBe('$30.75');
      expect(screen.getByText('Materials', { selector: 'div' }).nextElementSibling!.textContent).toBe('$151.65');
      expect(screen.getByText('Hotels', { selector: 'div' }).nextElementSibling!.textContent).toBe('$701.48');
      expect(screen.getByText('Other receipts', { selector: 'div' }).nextElementSibling!.textContent).toBe('$76.75');
      expect(screen.getByText('JOB TOTAL').parentElement!.textContent)
        .toBe('JOB TOTALMileage 18Hotels $701.48Meals $30.75Materials $151.65Other receipts $76.75');
      // Only some days picked: the line speaks for those dates, not the whole job (Greptile on PR #38).
      fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-10-20' } });
      expect(await screen.findByText('Kendell Newbold: no materials in these dates.')).toBeTruthy();
    } finally {
      tables.job_expenses = before;
    }
  });
});

describe('Job log, each tech on their own', () => {
  // Fred, 2026-10-29: "Show all of Paul hours and total, Kendall total ... Paul and Kendall separated grouping".
  it("lists the lead tech's days and total first, then the helper's, then all techs", async () => {
    const before = tables.job_punches;
    tables.job_punches = [
      { contractor_name: 'Kendell Newbold', kind: 'in', at: at('19', '07:37'), lat: null, lng: null, accuracy: null },
      { contractor_name: 'Paul Gibbs', kind: 'in', at: at('19', '07:37'), lat: null, lng: null, accuracy: null },
      { contractor_name: 'Kendell Newbold', kind: 'out', at: at('19', '17:37'), lat: null, lng: null, accuracy: null },
      { contractor_name: 'Paul Gibbs', kind: 'out', at: at('19', '17:37'), lat: null, lng: null, accuracy: null },
      { contractor_name: 'Kendell Newbold', kind: 'in', at: at('20', '07:50'), lat: null, lng: null, accuracy: null },
      { contractor_name: 'Paul Gibbs', kind: 'in', at: at('20', '07:50'), lat: null, lng: null, accuracy: null },
      { contractor_name: 'Kendell Newbold', kind: 'out', at: at('20', '18:09'), lat: null, lng: null, accuracy: null },
      { contractor_name: 'Paul Gibbs', kind: 'out', at: at('20', '12:20'), lat: null, lng: null, accuracy: null },
    ];
    try {
      // Fred, 2026-10-29: "Lead tech first and then helper tech": Paul leads, though Kendell is listed first.
      renderLog(<JobLogReport w={{ ...wo, contractor_names: ['Kendell Newbold', 'Paul Gibbs'], lead_contractor_name: 'Paul Gibbs' } as EnrichedWorkOrder} deliverables={[]} onClose={() => {}} />);
      // The heading shows "Loading…" first; wait for the table itself (CodeRabbit on PR #35).
      const heading = await screen.findByRole('heading', { name: 'Time on site' });
      const table = await waitFor(() => {
        const next = heading.nextElementSibling?.querySelector('table');
        expect(next?.tagName).toBe('TABLE');
        expect(next!.querySelectorAll('tbody tr').length).toBeGreaterThan(1);
        return next as HTMLElement;
      });
      // Fred, 2026-10-29: "Paul 10/23 8am to 5pm total 9 ... Final Hours 19 hours ... Overall total worked 36",
      // and "Don't show the money all we want to see is how much was on site".
      // Laid out like Fred's own sheet (2026-10-30): Name | date | clock in | clock out | break | hours, the date with its year.
      expect([...table.querySelectorAll('thead th')].map((th) => th.textContent)).toEqual(['Name', 'Date', 'Clock in', 'Clock out', 'Break', 'Hours']);
      const rows = [...table.querySelectorAll('tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent));
      expect(rows).toEqual([
        ['Paul Gibbs', '10/19/2026', '7:37 AM', '5:37 PM', '—', '10'],
        ['10/19/2026 subtotal', '10'],
        ['Paul Gibbs', '10/20/2026', '7:50 AM', '12:20 PM', '—', '4.5'],
        ['10/20/2026 subtotal', '4.5'],
        ['Paul Gibbs final hours · 2 days', '14.5'],
        ['Kendell Newbold', '10/19/2026', '7:37 AM', '5:37 PM', '—', '10'],
        ['10/19/2026 subtotal', '10'],
        ['Kendell Newbold', '10/20/2026', '7:50 AM', '6:09 PM', '—', '10.32'],
        ['10/20/2026 subtotal', '10.32'],
        ['Kendell Newbold final hours · 2 days', '20.32'],
        ['Overall total worked', '34.82'],
      ]);
      expect(within(table).queryByText(/\$/)).toBeNull();
      // The summary at the top shows the same hours as the table's last line.
      expect(screen.getByText('Hours on site').nextElementSibling!.textContent).toBe('34.82');
    } finally {
      tables.job_punches = before;
    }
  });
  it('ends with the overall total worked when one tech did the job', async () => {
    const before = tables.job_punches;
    tables.job_punches = [
      { contractor_name: 'Paul Gibbs', kind: 'in', at: at('19', '08:00'), lat: null, lng: null, accuracy: null },
      { contractor_name: 'Paul Gibbs', kind: 'out', at: at('19', '17:00'), lat: null, lng: null, accuracy: null },
    ];
    try {
      renderLog(<JobLogReport w={wo} deliverables={[]} onClose={() => {}} />);
      const heading = await screen.findByRole('heading', { name: 'Time on site' });
      const table = await waitFor(() => {
        const next = heading.nextElementSibling?.querySelector('table');
        expect(next?.tagName).toBe('TABLE');
        return next as HTMLElement;
      });
      const rows = [...table.querySelectorAll('tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent));
      expect(rows).toEqual([
        ['Paul Gibbs', '10/19/2026', '8:00 AM', '5:00 PM', '—', '9'],
        ['10/19/2026 subtotal', '9'],
        ['Paul Gibbs final hours · 1 day', '9'],
        ['Overall total worked', '9'],
      ]);
    } finally {
      tables.job_punches = before;
    }
  });
});

describe('Job log saved as a PDF', () => {
  it('is named for the site, its city and the days on the sheet, and the page gets its own name back after', async () => {
    const before = tables.field_sheet_days;
    // Paul drove down on Sunday 10/18, the day before the job's dates.
    tables.field_sheet_days = [...before, { id: 's0', day: '2026-10-18', tech: 'Paul Gibbs', edits: { miles: 458 }, added: true, hidden: false }];
    document.title = 'FAJ Solutions';
    try {
      const gaffney = { ...wo, external_wo_id: 'LDS-1110', customer_name: 'LDS', site_name: 'LDS Site 5011876', site_city: 'Gaffney', site_state: 'SC' } as EnrichedWorkOrder;
      const { unmount } = renderLog(<JobLogReport w={gaffney} deliverables={[]} onClose={() => {}} />);
      await waitFor(() => expect(document.title).toBe('LDS-1110 Site 5011876 — Gaffney, SC · 10-18-2026 – 10-23-2026'));
      fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-10-19' } });
      fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-10-19' } });
      expect(document.title).toBe('LDS-1110 Site 5011876 — Gaffney, SC · 10-19-2026');
      unmount();
      expect(document.title).toBe('FAJ Solutions');
    } finally {
      tables.field_sheet_days = before;
    }
  });

  it('heads the page with the client WO, the site number and address, the schedule and the technicians (Fred, 2026-10-30)', async () => {
    const gaffney = { ...wo, external_wo_id: 'LDS-1110', customer_name: 'LDS', site_name: 'LDS Site 5011876', site_address: '701 West Buford Street', site_city: 'Gaffney', site_state: 'SC' } as EnrichedWorkOrder;
    renderLog(<JobLogReport w={gaffney} deliverables={[]} onClose={() => {}} />);
    const head = screen.getByText('Client WO #:').parentElement!.parentElement!;
    expect([...head.children].map((d) => d.textContent)).toEqual([
      'Client WO #: LDS-1110', 'Site number: 5011876', 'Site address: 701 West Buford Street, Gaffney, SC',
      'Schedule: Mon, Oct 19 – Fri, Oct 23, 2026', 'Technician: Paul Gibbs',
    ]);
  });

  it('can’t be printed until the job’s days are in, so the PDF never goes without its dates', async () => {
    let release = () => {};
    punchesHeld = new Promise((ok) => { release = ok; });
    try {
      const gaffney = { ...wo, external_wo_id: 'LDS-1110', customer_name: 'LDS', site_name: 'LDS Site 5011876', site_city: 'Gaffney', site_state: 'SC' } as EnrichedWorkOrder;
      renderLog(<JobLogReport w={gaffney} deliverables={[]} onClose={() => {}} />);
      const print = screen.getByRole('button', { name: /print \/ save as pdf/i }) as HTMLButtonElement;
      expect(print.disabled).toBe(true);
      expect(document.title).toBe('LDS-1110 Site 5011876 — Gaffney, SC');
      release();
      await waitFor(() => expect(print.disabled).toBe(false));
      expect(document.title).toBe('LDS-1110 Site 5011876 — Gaffney, SC · 10-19-2026 – 10-23-2026');
    } finally {
      punchesHeld = Promise.resolve();
    }
  });
});

describe('Job log edited by the office', () => {
  // Fred, 2026-10-30: "Used this layout with what we have and I need to edit all of it hours time milages
  // materials etc all of it", in the app and in Excel ("Both"), with no billable total ("No, keep it off").
  const rowsOf = (heading: HTMLElement) => [...(heading.nextElementSibling as HTMLElement).querySelectorAll('tbody tr')]
    .map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent));
  const withPunches = async (run: () => Promise<void>) => {
    const before = tables.job_punches;
    tables.job_punches = [
      { contractor_name: 'Paul Gibbs', kind: 'in', at: at('19', '08:00'), lat: null, lng: null, accuracy: null },
      { contractor_name: 'Paul Gibbs', kind: 'out', at: at('19', '17:00'), lat: null, lng: null, accuracy: null },
    ];
    try { await run(); } finally { tables.job_punches = before; }
  };

  it('uses one edit button from every copy and opens all invoice fields together', () => withPunches(async () => {
    renderLog(<JobLogReport w={wo} deliverables={[]} onClose={() => {}} />);
    const edits = await screen.findAllByRole('button', { name: 'Edit invoice' });
    expect(edits).toHaveLength(1);
    await waitFor(() => expect((edits[0] as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(edits[0]);
    expect(screen.getByRole('button', { name: /save invoice/i })).toBeTruthy();
    expect(screen.getByLabelText('Invoice #')).toBeTruthy();
    expect(screen.getByLabelText('$ per hour, Paul Gibbs')).toBeTruthy();
    expect(screen.getByLabelText('Hours, Paul Gibbs, 10/19/2026')).toBeTruthy();
    expect(screen.getByLabelText('Miles, Paul Gibbs, 10/19/2026')).toBeTruthy();
    expect(screen.getByLabelText('Material, Paul Gibbs, 10/21/2026')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /edit time sheet/i })).toBeNull();
  }));

  it('shows a day as the office retimed it on the Hours screen, in place of its clock-ins (Fred: "edit the time sheet and it shows on the job logs")', () => withPunches(async () => {
    const before = tables.field_sheet_days;
    // Paul clocked 8:00 to 5:00 on 10/19; the office set 8:30 to 5:00 with a 30-minute lunch on the Hours screen.
    tables.field_sheet_days = [{ id: 's1', day: '2026-10-19', tech: 'Paul Gibbs', edits: { odoStart: 41200, odoEnd: 41218, arrived: '08:30', leftSite: '17:00', lunch: 30 }, added: false, hidden: false }];
    try {
      renderLog(<JobLogReport w={wo} deliverables={[]} onClose={() => {}} />);
      const heading = await screen.findByRole('heading', { name: 'Time on site' });
      await waitFor(() => expect(rowsOf(heading)[0]).toEqual(['Paul Gibbs', '10/19/2026', '8:30 AM', '5:00 PM', '0.5', '8']));
      expect(rowsOf(heading)).toHaveLength(4);
      expect(screen.getByText('Hours on site').nextElementSibling!.textContent).toBe('8');
    } finally {
      tables.field_sheet_days = before;
    }
  }));

  it('leaves a day hidden on the Hours screen off the job log', () => withPunches(async () => {
    const before = tables.field_sheet_days;
    tables.field_sheet_days = [{ id: 's1', day: '2026-10-19', tech: 'Paul Gibbs', edits: { odoStart: 41200, odoEnd: 41218 }, added: false, hidden: true }];
    try {
      renderLog(<JobLogReport w={wo} deliverables={[]} onClose={() => {}} />);
      await screen.findByRole('button', { name: /edit invoice/i });
      await waitFor(() => expect(screen.getByRole('heading', { name: 'Materials' })).toBeTruthy());
      expect(screen.queryByRole('heading', { name: 'Time on site' })).toBeNull();
      expect(screen.queryByRole('heading', { name: 'Mileage' })).toBeNull();
    } finally {
      tables.field_sheet_days = before;
    }
  }));

  it('saves total hours from the invoice and shows them on the job log', () => withPunches(async () => {
    renderLog(<JobLogReport w={wo} deliverables={[]} onClose={() => {}} />);
    const edit = await screen.findByRole('button', { name: 'Edit invoice' });
    await waitFor(() => expect((edit as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(edit);
    fireEvent.change(screen.getByLabelText('Hours, Paul Gibbs, 10/19/2026'), { target: { value: '8' } });
    fireEvent.click(screen.getByRole('button', { name: /save invoice/i }));
    await screen.findByRole('button', { name: 'Edit invoice' });
    fireEvent.click(await screen.findByRole('button', { name: 'Tech copy (no rates)' }));
    expect(rowsOf(screen.getByRole('heading', { name: 'Time on site' }))[0][5]).toBe('8');
  }));

  it('shows the sheet the job has saved, and starts over from the app when asked', async () => {
    const before = tables.work_orders;
    tables.work_orders = [{ job_log_left_out: [], job_log_receipt_photos: [], job_log_sheet: {
      time: [{ tech: 'Paul Gibbs', day: '2026-10-19', in: '07:00', out: '15:00', brk: 0 }], miles: [], meals: [], materials: [], other: [],
    } }];
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    try {
      renderLog(<JobLogReport w={wo} deliverables={[]} onClose={() => {}} />);
      expect(rowsOf(await screen.findByRole('heading', { name: 'Time on site' }))[0]).toEqual(['Paul Gibbs', '10/19/2026', '7:00 AM', '3:00 PM', '—', '8']);
      // Its miles were taken out, so there's no mileage; the receipts too.
      expect(screen.queryByRole('heading', { name: 'Mileage' })).toBeNull();
      expect(screen.queryByRole('heading', { name: 'Materials' })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: /start over from the app/i }));
      await waitFor(() => expect(updates.at(-1)).toEqual({ job_log_sheet: null }));
      // The app's again: no clock-ins on this job, the Field Sheet's 18 miles and the Lowe's receipt.
      expect(rowsOf(await screen.findByRole('heading', { name: 'Mileage' }))[0]).toEqual(['Paul Gibbs', '10/19/2026', '41,200', '41,218', '18']);
      expect(screen.queryByRole('heading', { name: 'Time on site' })).toBeNull();
      expect(screen.queryByRole('button', { name: /start over from the app/i })).toBeNull();
    } finally {
      tables.work_orders = before;
      confirm.mockRestore();
    }
  });

  it("saves Excel as Fred's workbook with the log's rows, named like the PDF", async () => {
    vi.mocked(downloadJobLogXlsx).mockClear();
    const gaffney = { ...wo, external_wo_id: 'LDS-1110', customer_name: 'LDS', site_name: 'LDS Site 5011876', site_city: 'Gaffney', site_state: 'SC' } as EnrichedWorkOrder;
    renderLog(<JobLogReport w={gaffney} deliverables={[]} onClose={() => {}} />);
    const excel = screen.getByRole('button', { name: /excel/i }) as HTMLButtonElement;
    await waitFor(() => expect(excel.disabled).toBe(false));
    fireEvent.click(excel);
    expect(downloadJobLogXlsx).toHaveBeenCalledWith(
      'LDS-1110 Site 5011876 — Gaffney, SC · 10-19-2026 – 10-23-2026 · Time sheet.xlsx',
      expect.objectContaining({
        miles: [{ tech: 'Paul Gibbs', day: '2026-10-19', start: 41200, end: 41218, miles: 18 }],
        materials: [{ tech: 'Paul Gibbs', day: '2026-10-21', store: "Lowe's", amount: 104.17 }],
      }),
      { title: 'Gaffney', lines: ['Client: LDS · Client WO #: LDS-1110 · FAJ WO #: 19101401', 'Site: LDS Site 5011876 — Gaffney, SC', 'Technician: Paul Gibbs'], range: 'Whole job', crew: ['Paul Gibbs'] },
      // The tech's copy: no rates, no charges.
      undefined,
      undefined,
    );
  });

  it("makes a client's copy with each tech's rates and the dollars, and a tech's copy without (Fred: \"the client just asked for this\")", () => withPunches(async () => {
    vi.mocked(downloadJobLogXlsx).mockClear();
    renderLog(<JobLogReport w={wo} deliverables={[]} onClose={() => {}} />);
    const print = await screen.findByRole('button', { name: /print \/ save as pdf/i }) as HTMLButtonElement;
    await waitFor(() => expect(print.disabled).toBe(false));
    // The tech's copy first: no rates, no charges.
    expect(screen.getByRole('button', { name: 'Tech copy (no rates)' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByLabelText('$ per hour, Paul Gibbs')).toBeNull();
    expect(screen.queryByText('Rate')).toBeNull();
    expect(screen.queryByText('TOTAL CHARGES')).toBeNull();
    const techTitle = document.title;

    fireEvent.click(screen.getByRole('button', { name: 'Client copy (rates)' }));
    expect(document.title).toBe(`${techTitle} · Client copy`);
    // The rates table starts with a row for each tech on the sheet; with no rate set, nothing's charged, and Fred is told whose.
    expect((screen.getByLabelText('Name, rate row 1') as HTMLSelectElement).value).toBe('Paul Gibbs');
    // No client copy with no rates on it, so never one saying $0.00 (CodeRabbit on PR #40).
    expect(print.disabled).toBe(true);
    expect((screen.getByRole('button', { name: /excel/i }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Set a rate and save it to print the client’s copy.')).toBeTruthy();
    expect(screen.getByText('Not charged (no rates): Paul Gibbs.')).toBeTruthy();
    expect(screen.queryByText('TOTAL CHARGES')).toBeNull();
    fireEvent.change(screen.getByLabelText('$ per hour, Paul Gibbs'), { target: { value: '65' } });
    // The miles in cents (Fred: "Cent per mile"): 70 is $0.70 a mile.
    fireEvent.change(screen.getByLabelText('Per mile, Paul Gibbs'), { target: { value: '70' } });
    // The total as they're typed (Fred: "i enter the rates and it shows the total"), the invoice's: the hours, the miles
    // and the materials. The page waits for the save, so even the browser's own print never has rates that aren't kept
    // (CodeRabbit on PR #40).
    expect(screen.getByText('Total $701.77')).toBeTruthy();
    expect(screen.queryByText('TOTAL CHARGES')).toBeNull();
    // Saved before it's printed, so what the client gets is what's kept.
    expect(print.disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: /save rates/i }));
    await waitFor(() => expect(print.disabled).toBe(false));
    expect(upserts).toEqual([{ table: 'job_log_rates', row: expect.objectContaining({ wo_id: 'wo', rates: { 'Paul Gibbs': { hour: 65, mile: 0.7 } } }), onConflict: 'wo_id' }]);
    expect(screen.queryByText(/Not charged/)).toBeNull();
    // Each row of the hours gets the rate and its dollars, and the miles the mileage rate (Fred: "in the hours should
    // get the rate and the same for the milage gets the milages rate"); the totals have the dollars too.
    expect(rowsOf(screen.getByRole('heading', { name: 'Time on site' }))).toEqual([
      ['Paul Gibbs', '10/19/2026', '8:00 AM', '5:00 PM', '—', '9', '$65.00/hr', '$585.00'],
      ['10/19/2026 subtotal', '9', '', ''],
      ['Paul Gibbs final hours · 1 day', '9', '', '$585.00'],
      ['Overall total worked', '9', '', '$585.00'],
    ]);
    expect(rowsOf(screen.getByRole('heading', { name: 'Mileage' }))).toEqual([
      ['Paul Gibbs', '10/19/2026', '41,200', '41,218', '18', '$0.70/mi', '$12.60'],
      ['Paul Gibbs total miles · 1 day', '18', '', '$12.60'],
      ['Overall total miles', '18', '', '$12.60'],
    ]);
    expect(screen.getByText('TOTAL CHARGES').parentElement!.textContent).toBe('TOTAL CHARGESHours $585.00Mileage $12.60Total $597.60');
    // Under it, the breakdown: each tech's hours, the hours' total, the mileage, the receipts on the copy, and all of it
    // added up (Fred: "the break down ... then all it all up together for an over all total").
    expect(rowsOf(screen.getByRole('heading', { name: 'Breakdown' }))).toEqual([
      ['Paul Gibbs hours · 9 × $65.00/hr', '$585.00'],
      ['Hours total', '$585.00'],
      ['Paul Gibbs mileage · 18 mi × $0.70/mi', '$12.60'],
      ['Mileage total', '$12.60'],
      ['Materials', '$104.17'],
    ]);
    expect(screen.getByText('OVERALL TOTAL').parentElement!.textContent).toBe('OVERALL TOTAL$701.77');
    // The bottom band now explains every category included in the copy.
    expect(screen.getByText('JOB TOTAL').parentElement!.textContent).toBe('JOB TOTALHours 9Mileage 18Materials $104.17');

    fireEvent.click(screen.getByRole('button', { name: /excel/i }));
    expect(downloadJobLogXlsx).toHaveBeenCalledWith(expect.stringMatching(/ · Client time sheet\.xlsx$/), expect.anything(), expect.anything(),
      { 'Paul Gibbs': { hour: 65, mile: 0.7 } }, expect.objectContaining({ total: 701.77 }));
    // The receipts' tables can come off the log; the charges stay the invoice's (Fred, 2026-10-31: "the job log and
    // invoice is not matching up").
    fireEvent.click(screen.getByRole('checkbox', { name: 'Materials' }));
    expect(screen.queryByRole('heading', { name: 'Materials' })).toBeNull();
    expect(screen.getByText('OVERALL TOTAL').parentElement!.textContent).toBe('OVERALL TOTAL$701.77');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Materials' }));

    // Back to the tech's copy: none of it.
    fireEvent.click(screen.getByRole('button', { name: 'Tech copy (no rates)' }));
    expect(document.title).toBe(techTitle);
    expect(screen.queryByText(/TOTAL CHARGES|OVERALL TOTAL|\$585|\$65\.00/)).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Breakdown' })).toBeNull();
    expect(rowsOf(screen.getByRole('heading', { name: 'Time on site' }))[0]).toEqual(['Paul Gibbs', '10/19/2026', '8:00 AM', '5:00 PM', '—', '9']);
  }));

  it('has a table to add a tech\'s rates or take them out (Fred: "on the job log give me a table to add or remove rates")', () => withPunches(async () => {
    tables.job_log_rates = [{ rates: { 'Paul Gibbs': { hour: 65, mile: 0.7 } } }];
    const helper = { ...wo, contractor_names: ['Paul Gibbs', 'Kendell Newbold'] } as EnrichedWorkOrder;
    try {
      renderLog(<JobLogReport w={helper} deliverables={[]} onClose={() => {}} />);
      const print = await screen.findByRole('button', { name: /print \/ save as pdf/i }) as HTMLButtonElement;
      await waitFor(() => expect(print.disabled).toBe(false));
      fireEvent.click(screen.getByRole('button', { name: 'Client copy (rates)' }));
      await waitFor(() => expect((screen.getByLabelText('$ per hour, Paul Gibbs') as HTMLInputElement).value).toBe('65'));
      // Kendell's on the job: added with his own rate, per hour only; an empty box isn't charged.
      fireEvent.click(screen.getByRole('button', { name: /add a rate/i }));
      expect((screen.getByLabelText('Name, rate row 2') as HTMLSelectElement).value).toBe('Kendell Newbold');
      expect((screen.getByRole('button', { name: /add a rate/i }) as HTMLButtonElement).disabled).toBe(true);
      fireEvent.change(screen.getByLabelText('$ per hour, Kendell Newbold'), { target: { value: '55' } });
      expect(print.disabled).toBe(true);
      fireEvent.click(screen.getByRole('button', { name: /save rates/i }));
      await waitFor(() => expect(print.disabled).toBe(false));
      expect(upserts.at(-1)!.row).toMatchObject({ rates: { 'Paul Gibbs': { hour: 65, mile: 0.7 }, 'Kendell Newbold': { hour: 55, mile: null } } });
      expect(screen.getByText('TOTAL CHARGES').parentElement!.textContent).toBe('TOTAL CHARGESHours $585.00Mileage $12.60Total $597.60');
      // Paul's rates taken out: he isn't charged, and Fred is told.
      fireEvent.click(screen.getByRole('button', { name: 'Take out Paul Gibbs' }));
      fireEvent.click(screen.getByRole('button', { name: /save rates/i }));
      await waitFor(() => expect(upserts.at(-1)!.row).toMatchObject({ rates: { 'Kendell Newbold': { hour: 55, mile: null } } }));
      // His rows keep the columns with no rate or dollars on them.
      await waitFor(() => expect(rowsOf(screen.getByRole('heading', { name: 'Time on site' }))[0]).toEqual(['Paul Gibbs', '10/19/2026', '8:00 AM', '5:00 PM', '—', '9', '—', '—']));
      expect(screen.getByText('TOTAL CHARGES').parentElement!.textContent).toBe('TOTAL CHARGESHours $0.00Mileage $0.00Total $0.00');
      expect(screen.getByText('Not charged (no rates): Paul Gibbs.')).toBeTruthy();
    } finally {
      delete tables.job_log_rates;
    }
  }));

  it('keeps the rates on the job: the client copy has them when the log opens again, to the decimal typed', () => withPunches(async () => {
    tables.job_log_rates = [{ rates: { 'Paul Gibbs': { hour: 65, mile: 0.725 } } }];
    try {
      renderLog(<JobLogReport w={wo} deliverables={[]} onClose={() => {}} />);
      const print = await screen.findByRole('button', { name: /print \/ save as pdf/i }) as HTMLButtonElement;
      await waitFor(() => expect(print.disabled).toBe(false));
      fireEvent.click(screen.getByRole('button', { name: 'Client copy (rates)' }));
      await waitFor(() => expect((screen.getByLabelText('$ per hour, Paul Gibbs') as HTMLInputElement).value).toBe('65'));
      expect(print.disabled).toBe(false);
      // $0.725 a mile shows as typed, so 18 × it = $13.05 can be checked (Greptile on PR #40).
      expect(rowsOf(screen.getByRole('heading', { name: 'Mileage' }))[0]).toEqual(['Paul Gibbs', '10/19/2026', '41,200', '41,218', '18', '$0.725/mi', '$13.05']);
      expect(screen.getByText('TOTAL CHARGES').parentElement!.textContent).toBe('TOTAL CHARGESHours $585.00Mileage $13.05Total $598.05');
    } finally {
      delete tables.job_log_rates;
    }
  }));

  it('puts the hours together at one rate, or separate at each tech\'s (Fred: "give me the options for together or separate hours")', () => withPunches(async () => {
    tables.job_log_rates = [{ rates: { 'Paul Gibbs': { hour: 65, mile: 0.7 } } }];
    vi.mocked(downloadJobLogXlsx).mockClear();
    try {
      renderLog(<JobLogReport w={wo} deliverables={[]} onClose={() => {}} />);
      const print = await screen.findByRole('button', { name: /print \/ save as pdf/i }) as HTMLButtonElement;
      await waitFor(() => expect(print.disabled).toBe(false));
      fireEvent.click(screen.getByRole('button', { name: 'Client copy (rates)' }));
      await waitFor(() => expect((screen.getByLabelText('$ per hour, Paul Gibbs') as HTMLInputElement).value).toBe('65'));
      const separate = screen.getByRole('button', { name: 'Separate (each tech’s rate)' }), together = screen.getByRole('button', { name: 'Together (one rate)' });
      expect(separate.getAttribute('aria-pressed')).toBe('true');
      // Together: one $ per hour for all the hours (Fred: "the rate is changing 100, 90, 60", "not a flat rate hourly");
      // each tech's own isn't used meanwhile.
      fireEvent.click(together);
      expect(together.getAttribute('aria-pressed')).toBe('true');
      expect((screen.getByLabelText('$ per hour, Paul Gibbs') as HTMLInputElement).disabled).toBe(true);
      expect(screen.getByText('Type the $ per hour for all the hours.')).toBeTruthy();
      fireEvent.change(screen.getByLabelText('$ per hour, all techs'), { target: { value: '100' } });
      // 9 hours × $100, 18 miles × $0.70 and the materials, as typed; saved before it's printed.
      expect(screen.getByText('Total $1,016.77')).toBeTruthy();
      expect(print.disabled).toBe(true);
      fireEvent.click(screen.getByRole('button', { name: /save rates/i }));
      await waitFor(() => expect(print.disabled).toBe(false));
      expect(upserts.at(-1)!.row).toMatchObject({ rates: { 'Paul Gibbs': { hour: 65, mile: 0.7 } }, all_hours_rate: 100 });
      expect(rowsOf(screen.getByRole('heading', { name: 'Time on site' }))[0]).toEqual(['Paul Gibbs', '10/19/2026', '8:00 AM', '5:00 PM', '—', '9', '$100.00/hr', '$900.00']);
      expect(rowsOf(screen.getByRole('heading', { name: 'Breakdown' }))).toEqual([
        ['All techs’ hours · 9 × $100.00/hr', '$900.00'],
        ['Paul Gibbs mileage · 18 mi × $0.70/mi', '$12.60'],
        ['Mileage total', '$12.60'],
        ['Materials', '$104.17'],
      ]);
      expect(screen.getByText('OVERALL TOTAL').parentElement!.textContent).toBe('OVERALL TOTAL$1,016.77');
      fireEvent.click(screen.getByRole('button', { name: /excel/i }));
      expect(downloadJobLogXlsx).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), expect.anything(),
        { 'Paul Gibbs': { hour: 100, mile: 0.7 } }, expect.objectContaining({ total: 1016.77 }));
      // Separate again: each tech's own rate, on their own line.
      fireEvent.click(separate);
      fireEvent.click(screen.getByRole('button', { name: /save rates/i }));
      await waitFor(() => expect(upserts.at(-1)!.row).toMatchObject({ all_hours_rate: null }));
      await waitFor(() => expect(rowsOf(screen.getByRole('heading', { name: 'Breakdown' }))[0]).toEqual(['Paul Gibbs hours · 9 × $65.00/hr', '$585.00']));
    } finally {
      delete tables.job_log_rates;
    }
  }));

  it('opens with the hours together when that was saved', () => withPunches(async () => {
    tables.job_log_rates = [{ rates: { 'Paul Gibbs': { hour: 65, mile: 0.7 } }, all_hours_rate: '90' }];
    try {
      renderLog(<JobLogReport w={wo} deliverables={[]} onClose={() => {}} />);
      const print = await screen.findByRole('button', { name: /print \/ save as pdf/i }) as HTMLButtonElement;
      await waitFor(() => expect(print.disabled).toBe(false));
      fireEvent.click(screen.getByRole('button', { name: 'Client copy (rates)' }));
      await waitFor(() => expect(screen.getByRole('button', { name: 'Together (one rate)' }).getAttribute('aria-pressed')).toBe('true'));
      expect((screen.getByLabelText('$ per hour, all techs') as HTMLInputElement).value).toBe('90');
      expect(print.disabled).toBe(false);
      expect(rowsOf(screen.getByRole('heading', { name: 'Breakdown' }))[0]).toEqual(['All techs’ hours · 9 × $90.00/hr', '$810.00']);
    } finally {
      delete tables.job_log_rates;
    }
  }));

  it('makes the invoice in the client\'s own layout (Fred: "this how the client want the layout to look", "mirror it exactly")', () => withPunches(async () => {
    const before = tables.job_expenses;
    tables.job_expenses = [...before,
      { id: 'm1', contractor_name: 'Paul Gibbs', category: 'meals', vendor: 'Waffle House', amount: 18.97, expense_date: '2026-10-19', status: 'approved', receipt_path: 'r/meal.jpg' },
      { id: 'h1', contractor_name: 'Paul Gibbs', category: 'hotel', vendor: 'Quality Inn', amount: 402.5, expense_date: '2026-10-19', status: 'approved', receipt_path: 'r/hotel.jpg' }];
    tables.job_log_rates = [{
      rates: { 'Paul Gibbs': { hour: 50, mile: 0.6 } },
      invoice: { qbo: { id: 'qb1', number: 'QB-1042', total: 986.44, at: '2026-10-31T12:00:00Z' } },
    }];
    vi.mocked(downloadInvoiceXlsx).mockClear();
    const goldsboro = { ...wo, customer_name: 'TeamNetView', title: 'LDS1106 Site 5006643 — Goldsboro, NC', site_address: '1000 Eleventh Street', site_city: 'Goldsboro', site_state: 'NC', site_zip: '27530' } as EnrichedWorkOrder;
    try {
      renderLog(<JobLogReport w={goldsboro} deliverables={[]} onClose={() => {}} />);
      const print = await screen.findByRole('button', { name: /print \/ save as pdf/i }) as HTMLButtonElement;
      await waitFor(() => expect(print.disabled).toBe(false));
      fireEvent.click(screen.getByRole('button', { name: 'Invoice' }));
      expect(screen.getByRole('button', { name: /download invoice pdf/i })).toBeTruthy();
      const quickBooks = screen.getByRole('button', { name: /send to quickbooks/i });
      const netview = screen.getByRole('link', { name: /open netview link/i });
      expect(quickBooks.nextElementSibling).toBe(netview);
      // One thing: no rates box or invoice box beside it; it's edited right on the invoice (Fred: "the invoice need to
      // be one ... so we edit job log it shows as an invoice").
      expect(screen.queryByRole('button', { name: /save rates/i })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: /edit invoice/i }));
      expect(print.disabled).toBe(true);
      expect((screen.getByLabelText('$ per hour, Paul Gibbs') as HTMLInputElement).value).toBe('50');
      fireEvent.change(screen.getByLabelText('Invoice #'), { target: { value: '1240' } });
      // LDS work bills TeamNetView.
      expect((screen.getByLabelText('Bill to') as HTMLInputElement).placeholder).toBe('TeamNetView');
      fireEvent.click(screen.getByRole('button', { name: /save invoice/i }));
      await waitFor(() => expect(print.disabled).toBe(false));
      expect(upserts.at(-1)!.row).toMatchObject({ invoice: { number: '1240', terms: 30, labor: 'Installation of Cabling for refresh project', meal: 50, billTo: 'TeamNetView' } });
      await waitFor(() => {
        const params = new URL((screen.getByRole('link', { name: /open netview link/i }) as HTMLAnchorElement).href).searchParams;
        expect(params.get('entry.1582831326')).toBe('QB-1042');
        expect(params.get('entry.116346627')).toBe('2026-10-21');
        expect(params.get('entry.1719028500')).toBe('$50.00/hr');
        expect(params.has('entry.1596223790')).toBe(false);
        expect(params.has('entry.2058828780')).toBe(false);
        expect(params.get('entry.1510356417')).toBe('986.44');
      });
      // On a phone it scrolls sideways rather than being cut off.
      expect(screen.getByRole('table').closest('.jl-invoice-scroll')).toBeTruthy();
      // The time sheet wasn't changed, so it isn't saved: the log still follows the app.
      expect(updates.some((u) => 'job_log_sheet' in u)).toBe(false);
      expect(document.title).toMatch(/ · Invoice 1240$/);
      // F.A.J at the top, who it's billed and shipped to, its terms.
      expect(screen.getByText('F.A.J Solutions LLC')).toBeTruthy();
      expect(screen.getByText('TeamNetView')).toBeTruthy();
      expect(screen.getByText('1000 Eleventh Street, Goldsboro, NC 27530')).toBeTruthy();
      expect(screen.getByText('Net 30')).toBeTruthy();
      // Paul as the lead: his hours, meals, mileage, the materials (before the hotel) and the hotel, day by day.
      const rows = [...screen.getByRole('table').querySelectorAll('tr')].map((tr) => [...tr.querySelectorAll('th, td')].map((c) => c.textContent));
      expect(rows).toEqual([
        ['Date', 'Item', 'Description', 'Qty', 'Rate', 'Amount'],
        ['Lead', 'Paul Gibbs', 'Total Hours', '9.00', '$50.00', '$450.00'],
        ['10/19/2026', 'Labor', 'Installation of Cabling for refresh project', '9.00', '$50.00', '$450.00'],
        ['', 'Meal receipts', '', '$18.97', '$18.97'],
        ['10/19/2026', 'Meal receipt', 'Waffle House', '', '$18.97', '$18.97'],
        ['', 'Total Milage', '', '$10.80'],
        ['10/19/2026', 'Mileage', 'Mileage from Home to Goldsboro NC', '18', '$0.60', '$10.80'],
        ['', 'Materials receipts', '', '$104.17', '$104.17'],
        ['10/21/2026', 'Materials receipt', "Lowe's", '', '$104.17', '$104.17'],
        ['', 'Total Travel', '', '$402.50'],
        ['10/19/2026', 'Hotel', 'Quality Inn – Hotel charge for the week', '1', '$402.50', '$402.50'],
        ['', 'Lead Total', '', '$986.44'],
        ['Totals'],
        ['Labor', '', '$450.00'], ['Mileage', '', '$10.80'], ['Meals', '', '$18.97'],
        ['Materials', '', '$104.17'],
        ['Travel', '', '$402.50'], ['Total Invoice', '', '$986.44'],
      ]);
      // Not the job log: the invoice alone.
      expect(screen.queryByText('JOB LOG')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: /excel/i }));
      expect(downloadInvoiceXlsx).toHaveBeenCalledWith(expect.stringMatching(/ · Invoice 1240\.xlsx$/), expect.objectContaining({ totals: {
        labor: 450, mileage: 10.8, mealReceipts: 18.97, meals: 18.97,
        materialReceipts: 104.17, materials: 104.17, travel: 402.5, total: 986.44,
      } }),
        expect.objectContaining({ billTo: 'TeamNetView', shipTo: ['LDS1106 Site 5006643 — Goldsboro, NC', '1000 Eleventh Street, Goldsboro, NC 27530'] }));
      // The tech's copy is the job log again.
      fireEvent.click(screen.getByRole('button', { name: 'Tech copy (no rates)' }));
      expect(screen.getByText('JOB LOG')).toBeTruthy();
      expect(screen.queryByText('F.A.J Solutions LLC')).toBeNull();
    } finally {
      tables.job_expenses = before;
      delete tables.job_log_rates;
    }
  }));

  it('saves the invoice alone when its lines weren\'t changed, with two techs on a day', async () => {
    const before = tables.job_punches;
    const punch = (contractor_name: string, kind: string, hhmm: string) => ({ contractor_name, kind, at: at('19', hhmm), lat: null, lng: null, accuracy: null });
    // Both in at 8: the time sheet has Kendell first that day, as the clock-ins came, the invoice the lead first.
    tables.job_punches = [punch('Kendell Newbold', 'in', '08:00'), punch('Paul Gibbs', 'in', '08:00'), punch('Kendell Newbold', 'out', '16:30'), punch('Paul Gibbs', 'out', '17:00')];
    tables.job_log_rates = [{ rates: { 'Paul Gibbs': { hour: 50, mile: 0.6 }, 'Kendell Newbold': { hour: 50, mile: 0.6 } } }];
    try {
      renderLog(<JobLogReport w={{ ...wo, contractor_names: ['Paul Gibbs', 'Kendell Newbold'] } as EnrichedWorkOrder} deliverables={[]} onClose={() => {}} />);
      const print = await screen.findByRole('button', { name: /print \/ save as pdf/i }) as HTMLButtonElement;
      await waitFor(() => expect(print.disabled).toBe(false));
      fireEvent.click(screen.getByRole('button', { name: 'Invoice' }));
      fireEvent.click(screen.getByRole('button', { name: /edit invoice/i }));
      fireEvent.change(screen.getByLabelText('Invoice #'), { target: { value: '1241' } });
      // Billed to as typed.
      fireEvent.change(screen.getByLabelText('Bill to'), { target: { value: 'TeamNetView' } });
      // The browser's own print, while it's edited, has a note and not the unsaved invoice (Greptile on PR #44).
      expect(document.querySelector('.jl-print-only')!.textContent).toBe('The invoice is being changed. Save it, then print it.');
      // A change while it saves stays, still to save (Greptile on PR #44).
      saveDelays = [80];
      fireEvent.click(screen.getByRole('button', { name: /save invoice/i }));
      fireEvent.change(screen.getByLabelText('Invoice #'), { target: { value: '1242' } });
      await waitFor(() => expect(upserts).toHaveLength(1));
      expect(upserts[0].row).toMatchObject({ invoice: { number: '1241', billTo: 'TeamNetView' } });
      await waitFor(() => expect((screen.getByLabelText('Invoice #') as HTMLInputElement).value).toBe('1242'));
      expect(print.disabled).toBe(true);
      fireEvent.click(screen.getByRole('button', { name: /save invoice/i }));
      await waitFor(() => expect(print.disabled).toBe(false));
      expect(upserts.at(-1)!.row).toMatchObject({ invoice: { number: '1242' } });
      expect(document.querySelector('.jl-print-only')).toBeNull();
      // The log still follows the app: a new clock-in will show.
      expect(updates.some((u) => 'job_log_sheet' in u)).toBe(false);
    } finally {
      tables.job_punches = before;
      delete tables.job_log_rates;
    }
  });

  it('keeps each tech\'s mileage their own: a helper\'s drive added or changed is his only (Fred: "i need each tech milage to be individually")', async () => {
    const before = tables.job_punches;
    const punch = (contractor_name: string, kind: string, day: string, hhmm: string) => ({ contractor_name, kind, at: at(day, hhmm), lat: null, lng: null, accuracy: null });
    tables.job_punches = [punch('Paul Gibbs', 'in', '19', '08:00'), punch('Kendell Newbold', 'in', '19', '08:00'), punch('Paul Gibbs', 'out', '19', '17:00'), punch('Kendell Newbold', 'out', '19', '17:00'),
      punch('Paul Gibbs', 'in', '20', '08:00'), punch('Kendell Newbold', 'in', '20', '08:00'), punch('Paul Gibbs', 'out', '20', '17:00'), punch('Kendell Newbold', 'out', '20', '17:00')];
    tables.job_log_rates = [{ rates: { 'Paul Gibbs': { hour: 50, mile: 0.6 }, 'Kendell Newbold': { hour: 50, mile: 0.6 } } }];
    try {
      renderLog(<JobLogReport w={{ ...wo, contractor_names: ['Paul Gibbs', 'Kendell Newbold'] } as EnrichedWorkOrder} deliverables={[]} onClose={() => {}} />);
      const print = await screen.findByRole('button', { name: /print \/ save as pdf/i }) as HTMLButtonElement;
      await waitFor(() => expect(print.disabled).toBe(false));
      fireEvent.click(screen.getByRole('button', { name: 'Invoice' }));
      fireEvent.click(screen.getByRole('button', { name: /edit invoice/i }));
      // Paul drove 18 miles on the 19th; Kendell entered none, so his are his own: none.
      expect((screen.getByLabelText('Miles, Paul Gibbs, 10/19/2026') as HTMLInputElement).value).toBe('18');
      expect((screen.getByLabelText('Miles, Kendell Newbold, 10/19/2026') as HTMLInputElement).value).toBe('');
      // His miles typed, and a drive added on his section, are his only; Paul's stay as they are.
      fireEvent.change(screen.getByLabelText('Miles, Kendell Newbold, 10/19/2026'), { target: { value: '30' } });
      fireEvent.click(screen.getByRole('button', { name: 'Add mileage, Kendell Newbold' }));
      fireEvent.change(screen.getByLabelText('Miles, Kendell Newbold, 10/21/2026'), { target: { value: '200' } });
      expect((screen.getByLabelText('Miles, Kendell Newbold, 10/19/2026') as HTMLInputElement).value).toBe('30');
      expect((screen.getByLabelText('Miles, Paul Gibbs, 10/19/2026') as HTMLInputElement).value).toBe('18');
      expect(screen.queryByLabelText('Miles, Paul Gibbs, 10/21/2026')).toBeNull();
    } finally {
      tables.job_punches = before;
      delete tables.job_log_rates;
    }
  });

  it("carries rates typed on the client's copy, not yet saved, into the invoice and saves them with it (CodeRabbit on PR #44)", () => withPunches(async () => {
    tables.job_log_rates = [{ rates: { 'Paul Gibbs': { hour: 50, mile: 0.6 } } }];
    try {
      renderLog(<JobLogReport w={wo} deliverables={[]} onClose={() => {}} />);
      const print = await screen.findByRole('button', { name: /print \/ save as pdf/i }) as HTMLButtonElement;
      await waitFor(() => expect(print.disabled).toBe(false));
      fireEvent.click(screen.getByRole('button', { name: 'Client copy (rates)' }));
      await waitFor(() => expect((screen.getByLabelText('$ per hour, Paul Gibbs') as HTMLInputElement).value).toBe('50'));
      fireEvent.change(screen.getByLabelText('$ per hour, Paul Gibbs'), { target: { value: '70' } });
      fireEvent.click(screen.getByRole('button', { name: 'Invoice' }));
      fireEvent.click(screen.getByRole('button', { name: /edit invoice/i }));
      expect((screen.getByLabelText('$ per hour, Paul Gibbs') as HTMLInputElement).value).toBe('70');
      fireEvent.click(screen.getByRole('button', { name: /save invoice/i }));
      await waitFor(() => expect(print.disabled).toBe(false));
      expect(upserts.at(-1)!.row).toMatchObject({ rates: { 'Paul Gibbs': { hour: 70, mile: 0.6 } } });
    } finally {
      delete tables.job_log_rates;
    }
  }));

  it('shrinks the invoice to a phone\'s screen, or shows it full size to swipe (Fred: "This my phone view", "Both")', () => withPunches(async () => {
    tables.job_log_rates = [{ rates: { 'Paul Gibbs': { hour: 50, mile: 0.6 } } }];
    const beforeExpenses = tables.job_expenses;
    tables.job_expenses = [...beforeExpenses,
      { id: 'phone-meal', contractor_name: 'Paul Gibbs', category: 'meals', vendor: 'Waffle House', amount: 18.97, expense_date: '2026-10-19', status: 'approved', receipt_path: 'r/meal.jpg' }];
    // A phone: 428px for the invoice's 856.
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 428 });
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    try {
      renderLog(<JobLogReport w={wo} deliverables={[]} onClose={() => {}} />);
      const print = await screen.findByRole('button', { name: /print \/ save as pdf/i }) as HTMLButtonElement;
      await waitFor(() => expect(print.disabled).toBe(false));
      fireEvent.click(screen.getByRole('button', { name: 'Invoice' }));
      const zoom = () => (document.querySelector('.jl-invoice-zoom') as HTMLElement).getAttribute('style') ?? '';
      await waitFor(() => expect(zoom()).toContain('zoom: 0.5'));
      fireEvent.click(screen.getByRole('button', { name: 'Full size (swipe sideways)' }));
      expect(zoom()).not.toContain('zoom');
      fireEvent.click(screen.getByRole('button', { name: 'Fit to screen' }));
      expect(zoom()).toContain('zoom: 0.5');
      // Edited on a phone: each tech's days are boxes to type in over the invoice, which shows finished, fit to the
      // screen (Fred, 2026-11-06: "once I click on that edit button, I should see basically all that right there").
      fireEvent.click(screen.getByRole('button', { name: /edit invoice/i }));
      expect(zoom()).toContain('zoom: 0.5');
      expect(screen.queryByRole('button', { name: /fit to screen|full size/i })).toBeNull();
      const days = screen.getByRole('region', { name: 'Days, Paul Gibbs' });
      const hours = within(days).getByLabelText('Hours, Paul Gibbs, 10/19/2026');
      const restaurant = within(days).getByLabelText('Meal restaurant, Paul Gibbs, 10/19/2026');
      expect(document.querySelector('.jl-invoice input')).toBeNull();
      fireEvent.change(hours, { target: { value: '8' } });
      fireEvent.change(restaurant, { target: { value: 'Ale House' } });
      expect(document.querySelector('.jl-invoice')!.textContent).toContain('400.00');
      expect(document.querySelector('.jl-invoice')!.textContent).toContain('Ale House');
      // 07:00 in, 09:00 out: 2 hours, $100 at $50, and the invoice shows only the hours (Fred, 2026-11-06).
      fireEvent.change(within(days).getByLabelText('In time, Paul Gibbs, 10/19/2026'), { target: { value: '07:00' } });
      fireEvent.change(within(days).getByLabelText('Out time, Paul Gibbs, 10/19/2026'), { target: { value: '09:00' } });
      expect((within(days).getByLabelText('Hours, Paul Gibbs, 10/19/2026') as HTMLInputElement).value).toBe('2');
      expect(document.querySelector('.jl-invoice')!.textContent).toContain('100.00');
      expect(document.querySelector('.jl-invoice')!.textContent).not.toMatch(/07:00|7:00/);
      expect(within(days).getByRole('button', { name: 'Add mileage, Paul Gibbs' })).toBeTruthy();
      // A hotel's date, name and amount (Fred, 2026-11-09: "date for the hotel and hotel name and the amount?").
      fireEvent.click(within(days).getByRole('button', { name: 'Add a hotel, Paul Gibbs' }));
      const hotelNames = within(days).getAllByLabelText(/^Hotel name, Paul Gibbs/);
      const hotelRow = hotelNames.at(-1)!.closest('[data-hotel-row]') as HTMLElement;
      expect(within(hotelRow).getByLabelText(/^Hotel day, Paul Gibbs/)).toBeTruthy();
      expect(within(hotelRow).getByLabelText(/^Hotel amount, Paul Gibbs/)).toBeTruthy();
      fireEvent.change(hotelNames.at(-1)!, { target: { value: 'Hampton Inn Wilmington' } });
      expect(document.querySelector('.jl-invoice')!.textContent).toContain('Hampton Inn Wilmington – Hotel charge');
    } finally {
      delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientWidth;
      vi.unstubAllGlobals();
      delete tables.job_log_rates;
      tables.job_expenses = beforeExpenses;
    }
  }));

  it('adds a line on a day in the dates picked, so it shows to fill in (Greptile on PR #44)', () => withPunches(async () => {
    tables.job_log_rates = [{ rates: { 'Paul Gibbs': { hour: 50, mile: 0.6 } } }];
    try {
      renderLog(<JobLogReport w={wo} deliverables={[]} onClose={() => {}} />);
      const print = await screen.findByRole('button', { name: /print \/ save as pdf/i }) as HTMLButtonElement;
      await waitFor(() => expect(print.disabled).toBe(false));
      fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-10-19' } });
      fireEvent.click(screen.getByRole('button', { name: 'Invoice' }));
      fireEvent.click(screen.getByRole('button', { name: /edit invoice/i }));
      fireEvent.click(screen.getByRole('button', { name: 'Add hours, Paul Gibbs' }));
      expect(screen.getAllByLabelText('Hours, Paul Gibbs, 10/19/2026')).toHaveLength(2);
    } finally {
      delete tables.job_log_rates;
    }
  }));

  it('edits the hours, meals and days right on the invoice, and the time sheet with them', () => withPunches(async () => {
    tables.job_log_rates = [{ rates: { 'Paul Gibbs': { hour: 50, mile: 0.6 } } }];
    const before = tables.job_expenses;
    tables.job_expenses = [...before,
      { id: 'm1', contractor_name: 'Paul Gibbs', category: 'meals', vendor: 'Waffle House', amount: 18.97, expense_date: '2026-10-19', status: 'approved', receipt_path: 'r/meal.jpg' }];
    try {
      renderLog(<JobLogReport w={wo} deliverables={[]} onClose={() => {}} />);
      const print = await screen.findByRole('button', { name: /print \/ save as pdf/i }) as HTMLButtonElement;
      await waitFor(() => expect(print.disabled).toBe(false));
      fireEvent.click(screen.getByRole('button', { name: 'Invoice' }));
      fireEvent.click(screen.getByRole('button', { name: /edit invoice/i }));
      // The day's hours: 8 at $50; the day's meals: $60 of receipts, $50 allowed.
      fireEvent.change(screen.getByLabelText('Hours, Paul Gibbs, 10/19/2026'), { target: { value: '8' } });
      fireEvent.change(screen.getByLabelText('Meals, Paul Gibbs, 10/19/2026'), { target: { value: '60' } });
      fireEvent.change(screen.getByLabelText('Meal restaurant, Paul Gibbs, 10/19/2026'), { target: { value: 'Ale House' } });
      // A day added, then its hours.
      fireEvent.click(screen.getByRole('button', { name: 'Add hours, Paul Gibbs' }));
      fireEvent.change(screen.getByLabelText('Hours, Paul Gibbs, 10/20/2026'), { target: { value: '6' } });
      // A material added on the lead's part, before the hotel (Fred: "under lead tech before hotel").
      expect((screen.getByLabelText('Material store, Paul Gibbs, 10/21/2026') as HTMLInputElement).value).toBe("Lowe's");
      fireEvent.click(screen.getByRole('button', { name: 'Add a material, Paul Gibbs' }));
      fireEvent.change(screen.getByLabelText('Material store, Paul Gibbs, 10/19/2026'), { target: { value: 'Home Depot' } });
      fireEvent.change(screen.getByLabelText('Material, Paul Gibbs, 10/19/2026'), { target: { value: '25' } });
      const cells = (label: string) => [...screen.getByLabelText(label).closest('tr')!.querySelectorAll('td')].map((c) => c.textContent);
      // The day's line, with its in and out time boxes while it's edited.
      expect(cells('Hours, Paul Gibbs, 10/20/2026').slice(1, 3)).toEqual(['Labor', 'Installation of Cabling for refresh projectInOut']);
      expect(screen.getByLabelText('In time, Paul Gibbs, 10/20/2026')).toBeTruthy();
      expect(screen.getByText('Total Hours').closest('tr')!.textContent).toContain('$700.00');
      fireEvent.click(screen.getByRole('button', { name: /save invoice/i }));
      await waitFor(() => expect(print.disabled).toBe(false));
      // Saved as the job log's time sheet: the tech's copy shows it too.
      const saved = updates.find((u) => 'job_log_sheet' in u)!.job_log_sheet as { time: { day: string; hours?: number }[]; meals: { amount: number; store: string }[] };
      expect(saved.time.map((r) => [r.day, r.hours])).toEqual([['2026-10-19', 8], ['2026-10-20', 6]]);
      expect(saved.meals.map((r) => [r.store, r.amount])).toEqual([['Ale House', 60]]);
      expect((saved as unknown as { materials: { day: string; store: string; amount: number }[] }).materials.map((r) => [r.day, r.store, r.amount]))
        .toEqual([['2026-10-19', 'Home Depot', 25], ['2026-10-21', "Lowe's", 104.17]]);
      const rows = [...screen.getByRole('table').querySelectorAll('tr')].map((tr) => [...tr.querySelectorAll('th, td')].map((c) => c.textContent));
      expect(rows.slice(1, 6)).toEqual([
        ['Lead', 'Paul Gibbs', 'Total Hours', '14.00', '$50.00', '$700.00'],
        ['10/19/2026', 'Labor', 'Installation of Cabling for refresh project', '8.00', '$50.00', '$400.00'],
        ['10/20/2026', 'Labor', 'Installation of Cabling for refresh project', '6.00', '$50.00', '$300.00'],
        ['', 'Meal receipts', '', '$60.00', '$50.00'],
        ['10/19/2026', 'Meal receipt', 'Ale House', '', '$60.00', '$50.00'],
      ]);
      fireEvent.click(screen.getByRole('button', { name: 'Tech copy (no rates)' }));
      expect(rowsOf(screen.getByRole('heading', { name: 'Time on site' }))[0][5]).toBe('8');
    } finally {
      tables.job_expenses = before;
      delete tables.job_log_rates;
    }
  }));

  it('types each tech\'s $ per hour and rate per mile in the box at the invoice\'s top (Fred: "should be able to add the rates for per hour and mileage")', () => withPunches(async () => {
    renderLog(<JobLogReport w={wo} deliverables={[]} onClose={() => {}} />);
    const print = await screen.findByRole('button', { name: /print \/ save as pdf/i }) as HTMLButtonElement;
    await waitFor(() => expect(print.disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Invoice' }));
    fireEvent.click(screen.getByRole('button', { name: /edit invoice/i }));
    // In the box at the top, which a phone shows; not off to the right in the table's Rate column.
    const box = screen.getByRole('group', { name: 'Rates on the invoice' });
    expect(within(screen.getByRole('table')).queryByLabelText('$ per hour, Paul Gibbs')).toBeNull();
    fireEvent.change(within(box).getByLabelText('$ per hour, Paul Gibbs'), { target: { value: '50' } });
    // In cents, 60, or as Fred writes it, .652 (Fred: "Cent per mile", ".652 per mile").
    fireEvent.change(within(box).getByLabelText('Per mile, Paul Gibbs'), { target: { value: '60' } });
    expect(screen.getByText('Total Hours').closest('tr')!.textContent).toContain('$50.00');
    fireEvent.click(screen.getByRole('button', { name: 'Add mileage, Paul Gibbs' }));
    const miles = screen.getAllByLabelText(/^Miles, Paul Gibbs, /).at(-1)!;
    fireEvent.change(miles, { target: { value: '100' } });
    expect(miles.closest('tr')!.textContent).toContain('$0.60');
    expect(miles.closest('tr')!.textContent).toContain('$60.00');
    // All the hours at one rate: that one box, and each tech's rate per mile still.
    fireEvent.click(screen.getByRole('button', { name: 'Together (one rate)' }));
    expect(within(box).queryByLabelText('$ per hour, Paul Gibbs')).toBeNull();
    expect((within(box).getByLabelText('Per mile, Paul Gibbs') as HTMLInputElement).value).toBe('60');
    fireEvent.click(screen.getByRole('button', { name: 'Separate (each tech’s rate)' }));
    fireEvent.change(within(box).getByLabelText('Per mile, Paul Gibbs'), { target: { value: '.652' } });
    expect(miles.closest('tr')!.textContent).toContain('$0.652');
    expect(miles.closest('tr')!.textContent).toContain('$65.20');
    fireEvent.click(screen.getByRole('button', { name: /save invoice/i }));
    await waitFor(() => expect(print.disabled).toBe(false));
    expect(upserts.at(-1)!.row).toMatchObject({ rates: { 'Paul Gibbs': { hour: 50, mile: 0.652 } }, all_hours_rate: null });
    // Opened again: the rate kept, shown as Fred writes it.
    fireEvent.click(screen.getByRole('button', { name: /edit invoice/i }));
    expect((screen.getByLabelText('Per mile, Paul Gibbs') as HTMLInputElement).value).toBe('.652');
  }));

  it('puts hotels and rental fuel on their own lines in the breakdown', () => withPunches(async () => {
    const before = tables.job_expenses;
    tables.job_expenses = [...before,
      { id: 'h1', contractor_name: 'Paul Gibbs', category: 'hotel', vendor: 'Quality Inn', amount: 350.74, expense_date: '2026-10-19', status: 'approved', receipt_path: 'r/hotel.jpg' },
      { id: 'f1', contractor_name: 'Paul Gibbs', category: 'fuel', vendor: 'Circle K', amount: 40, expense_date: '2026-10-19', status: 'approved', receipt_path: 'r/fuel.jpg' }];
    tables.job_log_rates = [{ rates: { 'Paul Gibbs': { hour: 65, mile: 0.7 } } }];
    try {
      renderLog(<JobLogReport w={wo} deliverables={[]} onClose={() => {}} />);
      const print = await screen.findByRole('button', { name: /print \/ save as pdf/i }) as HTMLButtonElement;
      await waitFor(() => expect(print.disabled).toBe(false));
      fireEvent.click(screen.getByRole('button', { name: 'Client copy (rates)' }));
      await waitFor(() => expect(screen.getByRole('heading', { name: 'Breakdown' })).toBeTruthy());
      expect(rowsOf(screen.getByRole('heading', { name: 'Breakdown' })).slice(-2)).toEqual([
        ['Paul Gibbs hotel', '$350.74'],
        ['Paul Gibbs rental vehicle fuel', '$40.00'],
      ]);
      expect(screen.getByText('OVERALL TOTAL').parentElement!.textContent).toBe('OVERALL TOTAL$1,092.51');
    } finally {
      tables.job_expenses = before;
      delete tables.job_log_rates;
    }
  }));

  it('keeps a rate changed while the rates were saving (Greptile on PR #40)', () => withPunches(async () => {
    renderLog(<JobLogReport w={wo} deliverables={[]} onClose={() => {}} />);
    const print = await screen.findByRole('button', { name: /print \/ save as pdf/i }) as HTMLButtonElement;
    await waitFor(() => expect(print.disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Client copy (rates)' }));
    fireEvent.change(screen.getByLabelText('$ per hour, Paul Gibbs'), { target: { value: '65' } });
    saveDelays = [50];
    fireEvent.click(screen.getByRole('button', { name: /save rates/i }));
    // Changed again before that save is back.
    fireEvent.change(screen.getByLabelText('$ per hour, Paul Gibbs'), { target: { value: '70' } });
    await waitFor(() => expect(upserts).toHaveLength(1));
    expect(upserts[0].row).toMatchObject({ rates: { 'Paul Gibbs': { hour: 65, mile: null } } });
    // The 70 stays in the box, still to save, so nothing prints until it is.
    await waitFor(() => expect(screen.getByText('Save the rates, then print or download.')).toBeTruthy());
    expect((screen.getByLabelText('$ per hour, Paul Gibbs') as HTMLInputElement).value).toBe('70');
    expect(print.disabled).toBe(true);
  }));

  it("won't save over the rates, or print a client copy, when the saved rates didn't load (Greptile, CodeRabbit on PR #40)", () => withPunches(async () => {
    readFails.add('job_log_rates');
    try {
      renderLog(<JobLogReport w={wo} deliverables={[]} onClose={() => {}} />);
      const print = await screen.findByRole('button', { name: /print \/ save as pdf/i }) as HTMLButtonElement;
      await waitFor(() => expect(print.disabled).toBe(false));
      fireEvent.click(screen.getByRole('button', { name: 'Client copy (rates)' }));
      expect(screen.getByRole('alert').textContent).toMatch(/saved rates didn’t load/);
      expect(print.disabled).toBe(true);
      expect((screen.getByRole('button', { name: /excel/i }) as HTMLButtonElement).disabled).toBe(true);
      fireEvent.change(screen.getByLabelText('$ per hour, Paul Gibbs'), { target: { value: '65' } });
      expect((screen.getByRole('button', { name: /save rates/i }) as HTMLButtonElement).disabled).toBe(true);
      // The tech's copy has no rates, so it prints as ever.
      fireEvent.click(screen.getByRole('button', { name: 'Tech copy (no rates)' }));
      expect(print.disabled).toBe(false);
    } finally {
      readFails.delete('job_log_rates');
    }
  }));
});
