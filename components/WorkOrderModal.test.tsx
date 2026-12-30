// @vitest-environment jsdom
//
// Fred, 2026-10-05: "cant edit work orders". Save stayed greyed out on every
// job without a tech (about 30 open ones), with nothing saying why. A job only
// needs its number to save; no tech yet is normal ("Needs a tech" on Dispatch).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { WorkOrder } from '@/lib/types';

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: null } }) },
    from: () => ({ select: () => ({ maybeSingle: async () => ({ data: null }), eq: () => ({ order: async () => ({ data: [] }) }) }) }),
  }),
}));
vi.mock('@/lib/toast', () => ({ toastError: () => {}, toastSuccess: () => {}, toastInfo: () => {} }));
vi.mock('@/components/WOTimeLogs', () => ({ default: () => null }));
vi.mock('@/components/HoursView', () => ({ JobDays: () => null }));
vi.mock('@/components/WorkOrderChatPanel', () => ({ default: () => null }));

import WorkOrderModal from './WorkOrderModal';
import { setFieldsNow, EMPTY_FIELDS } from '@/lib/custom-fields';
import { mergeWorkOrderTasks } from '@/lib/wo-task-merge';

const NO_TECH = {
  id: 'wo1', wo_number: '19101322', title: 'CHERRY HILL', contractor_name: '', contractor_names: null,
  wo_status: 'Open', total_amount: 250, source_platform: 'Internal', archived_at: null,
} as unknown as WorkOrder;

afterEach(() => { cleanup(); setFieldsNow(EMPTY_FIELDS); });

describe('Edit job', () => {
  it('renames and removes individual SimplySub tasks with the same ID', async () => {
    const first = { id: 'simplysub-task-1', category: 'On Site' as const, label: 'Rack A', completed: false, completed_at: null };
    const second = { ...first, label: 'Rack B' };
    const original = [first, second];
    const latest = [first, { ...second, completed: true, note: 'Verified Rack B' }];
    const onSave = vi.fn();
    const { container } = render(<WorkOrderModal item={{ ...NO_TECH, wo_tasks: original }} latestTasks={latest} contractors={[]} questionTemplates={[]} onSave={onSave} onClose={() => {}} />);
    container.querySelector<HTMLElement>('#woe-sec-scope')!.scrollIntoView = vi.fn();
    await userEvent.click(screen.getByRole('button', { name: /^Scope$/ }));
    await userEvent.type(screen.getByDisplayValue('Rack B'), ' ports');
    const firstRow = screen.getByDisplayValue('Rack A').parentElement!;
    await userEvent.click(within(firstRow).getByTitle('Remove'));
    expect(screen.queryByDisplayValue('Rack A')).toBeNull();
    expect(screen.getByDisplayValue('Rack B ports')).toBeTruthy();
    expect(screen.getByText('1 of 1 done')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    const [draft] = onSave.mock.calls[0];
    expect(mergeWorkOrderTasks(original, draft.wo_tasks, latest, draft.taskDraftKeys))
      .toEqual([{ ...latest[1], label: 'Rack B ports' }]);
  });

  it('shows technician completion without losing a draft task label', async () => {
    const task = { id: 'ports', category: 'On Site' as const, label: 'Verify ports', completed: false, completed_at: null };
    const item = { ...NO_TECH, wo_tasks: [task] };
    const props = { item, contractors: [], questionTemplates: [], onSave: vi.fn(), onClose: vi.fn() };
    const { container, rerender } = render(<WorkOrderModal {...props} latestTasks={item.wo_tasks} />);
    container.querySelector<HTMLElement>('#woe-sec-scope')!.scrollIntoView = vi.fn();
    await userEvent.click(screen.getByRole('button', { name: /^Scope$/ }));
    await userEvent.type(screen.getByDisplayValue('Verify ports'), ' in Rack B');
    rerender(<WorkOrderModal {...props} latestTasks={[{ ...task, completed: true, completed_at: '2026-12-15T18:25:00Z' }]} />);
    expect(screen.getByDisplayValue('Verify ports in Rack B')).toBeTruthy();
    expect(screen.getByText('1 of 1 done')).toBeTruthy();
  });

  it('lets the office require an attached PDF without requiring other files', async () => {
    const pdf = 'https://files.example/storage/v1/object/public/deliverables/wo-docs/Sign-off.pdf';
    const zip = pdf.replace('.pdf', '.zip');
    const onSave = vi.fn();
    render(<WorkOrderModal item={{ ...NO_TECH, doc_urls: [pdf, zip] }} contractors={[]} questionTemplates={[]} onSave={onSave} onClose={() => {}} />);
    const sheet = screen.getByRole('checkbox', { name: 'Require sign-off sheet: Sign-off.pdf' });
    const mustSign = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Must be signed: Sign-off.pdf' });
    expect(mustSign.disabled).toBe(true);
    await userEvent.click(sheet);
    expect(mustSign.disabled).toBe(false);
    expect(mustSign.checked).toBe(false);
    await userEvent.click(mustSign);
    expect(screen.queryByRole('checkbox', { name: /\.zip/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ required_signoff_urls: [pdf], doc_urls: [pdf, zip] }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ signed_signoff_urls: [pdf] }));
  });

  it.each([true, false])('saves a Materials override without changing the checklist or signature (initially on: %s)', async (enabled) => {
    const onSave = vi.fn();
    const item = { ...NO_TECH, capture: ['checklist', 'signature'],
      wo_tasks: enabled ? [{ id: 'cable', category: 'On Site' as const, label: 'Patch cable', completed: false, completed_at: null, section: 'inventory' as const }] : [] };
    render(<WorkOrderModal item={item} contractors={[]} questionTemplates={[]} onSave={onSave} onClose={() => {}} />);
    const materials = screen.getByRole('button', { name: 'Materials', pressed: enabled });
    await userEvent.click(materials);
    expect(materials.getAttribute('aria-pressed')).toBe(String(!enabled));
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      capture: ['checklist', 'signature', enabled ? 'no-materials' : 'materials'],
      wo_tasks: item.wo_tasks,
    }));
  });

  it('lets the office attach a document outside the usual office file types', async () => {
    const onUploadDoc = vi.fn().mockResolvedValue('https://files.example/packet.zip');
    const { container } = render(<WorkOrderModal item={{ ...NO_TECH, doc_urls: ['https://files.example/plan.pdf'] }} contractors={[]} questionTemplates={[]} onSave={() => {}} onClose={() => {}} onUploadDoc={onUploadDoc} />);
    const input = container.querySelector<HTMLInputElement>('input[type="file"]:not([accept])')!;
    const file = new File(['contents'], 'packet.zip', { type: 'application/zip' });
    await userEvent.upload(input, file);
    expect(onUploadDoc).toHaveBeenCalledExactlyOnceWith(file);
  });

  it('saves a job that has no tech yet', async () => {
    const onSave = vi.fn();
    render(<WorkOrderModal item={NO_TECH} contractors={[]} questionTemplates={[]} onSave={onSave} onClose={() => {}} />);
    const save = screen.getByRole('button', { name: 'Save Changes' });
    expect((save as HTMLButtonElement).disabled).toBe(false);
    await userEvent.click(save);
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0][0]).toMatchObject({ id: 'wo1', wo_number: '19101322', contractor_name: '', contractor_names: null });
  });

  it('says why Save is off when the number is missing', () => {
    render(<WorkOrderModal item={{ ...NO_TECH, wo_number: '' }} contractors={[]} questionTemplates={[]} onSave={() => {}} onClose={() => {}} />);
    expect((screen.getByRole('button', { name: 'Save Changes' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Add a work order number to save.')).toBeTruthy();
  });

  it("saves Fred's own fields with the job (Settings -> Custom fields)", async () => {
    setFieldsNow({ ...EMPTY_FIELDS, jobs: [{ id: 'gate', label: 'Gate code', kind: 'text', options: [], hidden: false }] });
    const onSave = vi.fn();
    render(<WorkOrderModal item={{ ...NO_TECH, custom: { old: 'kept' } }} contractors={[]} questionTemplates={[]} onSave={onSave} onClose={() => {}} />);
    await userEvent.type(screen.getByLabelText('Gate code'), '4321#');
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(onSave.mock.calls[0][0].custom).toEqual({ old: 'kept', gate: '4321#' });
  });

  it('fills a new job from a pasted tracker row, and saves nothing until Save', async () => {
    const onSave = vi.fn();
    render(<WorkOrderModal item={null} nextWoNumber="19101414" contractors={[]} questionTemplates={[]} onSave={onSave} onClose={() => {}} />);
    const row = ['LDS-1103', '5333202', '10/26/2026', '8:00 AM', '10/30/2026', 'Pending Tech Assignment', '', '', 'Legacy', '6420 Morganton Road', 'FAYETTEVILLE', 'NC', '#N/A',
      'https://drive.google.com/drive/folders/abc', '.', '', 'https://app.smartsheet.com/b/form/01a1', 'Dwayne Cudjoe', '678-760-2268', 'cudjoedwayne@yahoo.com',
      'Kendell Newbold', '470-263-5337', 'kendallnewbold@gmail.com', 'Cabling', 'LDS-1103 - 5333202 - FAYETTEVILLE'].join('\t');
    const box = screen.getByLabelText('Tracker row');
    await userEvent.click(box);
    await userEvent.paste(row);
    await userEvent.click(screen.getByRole('button', { name: 'Fill in' }));
    expect(onSave).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: /Create Work Order/ }));
    expect(onSave.mock.calls[0][0]).toMatchObject({
      wo_number: '19101414', external_wo_id: 'LDS-1103', client_reference: '5333202', client_status: 'Pending Tech Assignment', client_program: 'Legacy',
      start_date: '2026-10-26', start_time: '08:00', end_date: '2026-10-30', site_address: '6420 Morganton Road', site_city: 'Fayetteville', site_state: 'NC',
      contractor_names: ['Dwayne Cudjoe', 'Kendell Newbold'], checkout_link: 'https://app.smartsheet.com/b/form/01a1',
    });
  });

  it('keeps each fact in one place: Client & ticket no longer repeats the address, date or techs', async () => {
    render(<WorkOrderModal item={{ ...NO_TECH, external_wo_id: 'LDS-1103', client_reference: '5333202', site_address: '6420 Morganton Road', site_city: 'Fayetteville',
      site_state: 'NC', site_zip: '28314', start_date: '2026-10-26', start_time: '08:00', contractor_names: ['Dwayne Cudjoe'], contractor_name: 'Dwayne Cudjoe' } as WorkOrder}
      contractors={[]} questionTemplates={[]} onSave={() => {}} onClose={() => {}} />);
    expect(screen.getByRole('heading', { name: 'Client & ticket' })).toBeTruthy();
    expect(screen.queryByLabelText('Marketplace street address')).toBeNull();
    expect(screen.queryByLabelText('Marketplace start date')).toBeNull();
    expect(screen.queryByText('Techs on site')).toBeNull();
  });

  it('removes a section: Marketplace and Pay come off, and what was in them is cleared on Save', async () => {
    const onSave = vi.fn();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<WorkOrderModal item={{ ...NO_TECH, external_wo_id: 'LDS-1103', customer_name: 'LDS', source_platform: 'NetView',
      contractor_names: ['Dwayne Cudjoe'], contractor_name: 'Dwayne Cudjoe', contractor_pay: { 'Dwayne Cudjoe': 300 } } as WorkOrder}
      contractors={[]} questionTemplates={[]} onSave={onSave} onClose={() => {}} />);
    await userEvent.click(screen.getByRole('button', { name: 'Remove Marketplace' }));
    await userEvent.click(screen.getByRole('button', { name: 'Remove Pay' }));
    expect(screen.queryByRole('button', { name: /^Marketplace/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove Details' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(onSave.mock.calls[0][0]).toMatchObject({ external_wo_id: null, customer_name: null, source_platform: 'Internal', contractor_pay: null });
    vi.restoreAllMocks();
  });

  // Fred, 2026-10-24: "every time I take out pay, it comes right back". The price stayed on the job and
  // rebuilt its Labour line when it opened again, and the mileage was worked out again from the address.
  it('keeps Pay off after Save: the job opens again without it', async () => {
    const onSave = vi.fn();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const priced = { ...NO_TECH, total_amount: 500, pay_addons: [], billable_miles: null, site_address: '6420 Morganton Road', site_city: 'Fayetteville', site_state: 'NC' } as unknown as WorkOrder;
    render(<WorkOrderModal item={priced} contractors={[]} questionTemplates={[]} onSave={onSave} onClose={() => {}} />);
    await userEvent.click(screen.getByRole('button', { name: 'Remove Pay' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    const saved = onSave.mock.calls[0][0] as WorkOrder;
    expect(saved).toMatchObject({ total_amount: 0, billable_miles: 0, pay_addons: [], contractor_pay: null });
    cleanup();
    render(<WorkOrderModal item={saved} contractors={[]} questionTemplates={[]} onSave={() => {}} onClose={() => {}} />);
    expect(screen.queryByRole('button', { name: /^Pay/ })).toBeNull();
    vi.restoreAllMocks();
  });
});

describe('Next step strip', () => {
  it('a job with no tech says so and the button opens the Tech card', async () => {
    render(<WorkOrderModal item={NO_TECH} contractors={[]} questionTemplates={[]} onSave={() => {}} onClose={() => {}} />);
    expect(screen.getByText('No tech on this job yet.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Pick a tech' })).toBeTruthy();
  });

  it('work done: Review and approve moves the status, saved with Save', async () => {
    const onSave = vi.fn();
    const done = { ...NO_TECH, contractor_name: 'Paul Gibbs', contractor_names: ['Paul Gibbs'], wo_status: 'Work Done' } as unknown as WorkOrder;
    render(<WorkOrderModal item={done} contractors={[]} questionTemplates={[]} onSave={onSave} onClose={() => {}} />);
    await userEvent.click(screen.getByRole('button', { name: 'Review and approve' }));
    expect(screen.getByText(/Press Save changes to keep it/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Make the invoice' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(onSave.mock.calls[0][0]).toMatchObject({ wo_status: 'Approved' });
  });

  it('an invoiced job asks to mark it paid', () => {
    const appr = { ...NO_TECH, contractor_name: 'Paul Gibbs', contractor_names: ['Paul Gibbs'], wo_status: 'Approved' } as unknown as WorkOrder;
    render(<WorkOrderModal item={appr} invoiced contractors={[]} questionTemplates={[]} onSave={() => {}} onClose={() => {}} />);
    expect(screen.getByRole('button', { name: 'Mark paid' })).toBeTruthy();
  });
});
