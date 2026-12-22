// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { dropQueuedPhoto, queuedPhotos, type QueuedPhoto } from '@/lib/photo-queue';
import * as toast from '@/lib/toast';
import { wfJobFromTech } from '@/lib/wf';
import TechPortalPage from './page';

const rpc = vi.hoisted(() => vi.fn(async (_name: string): Promise<{ data: unknown; error: null }> => ({ data: [], error: null })));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => client }));
vi.mock('@/lib/photo-queue', () => ({ queuedPhotos: vi.fn(), dropQueuedPhoto: vi.fn() }));
vi.mock('@/components/tools/DocViewer', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/tools/DocViewer')>();
  return { ...actual, default: (props: Parameters<typeof actual.default>[0]) =>
    props.name === 'Unsigned return.pdf'
      ? <button onClick={() => props.onSign?.(new Blob(['%PDF-1.7']), 'Unsigned return')}>Fill in &amp; sign</button>
      : <actual.default {...props} /> };
});
vi.mock('@/components/tools/PdfEditor', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/tools/PdfEditor')>();
  return { ...actual, default: (props: Parameters<typeof actual.default>[0]) =>
    props.name === 'Unsigned return (signed)'
      ? <button onClick={() => void props.onSend?.({
        blob: new Blob(['%PDF-1.7']), name: props.name!, kind: 'Signed document', pages: 1, forTech: false, signed: true,
      })}>Send signed correction</button>
      : <actual.default {...props} /> };
});
vi.mock('@/lib/tech-portal', () => ({
  fetchTechProfile: async () => ({ name: 'Tech', w9_received: true, contract_signed_at: '2026-12-01' }),
  fetchTechUnread: async () => 0,
  fetchTechDmUnread: async () => 0,
  fetchTechPortalToken: async () => null,
}));
vi.mock('@/lib/tech-wf', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/tech-wf')>(),
  fetchWfTechJobs: async () => [currentJob],
  fetchTechFilesStamp: async () => ({}),
  fetchCloseoutLists: async () => [],
}));

const router = { replace: vi.fn() };
const client = { rpc, auth: { getSession: async () => ({ data: { session: { user: { id: 'tech' } } }, error: null }) } };
const job = wfJobFromTech({ id: 'job', wo_number: '1', wo_status: 'Assigned', my_response: 'accepted' });
let currentJob = job;

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  localStorage.clear();
  currentJob = job;
  rpc.mockImplementation(async () => ({ data: [], error: null }));
});

function setupQueue(...photos: QueuedPhoto[]) {
  vi.mocked(queuedPhotos).mockImplementation(async (uid, woNumber) =>
    photos.filter((p) => p.uid === uid && (!woNumber || p.woNumber === woNumber)));
  vi.mocked(dropQueuedPhoto).mockImplementation(async (id) => {
    const i = photos.findIndex((p) => p.id === id);
    if (i >= 0) photos.splice(i, 1);
  });
}

function photo(id: string): QueuedPhoto {
  return {
    id, uid: 'tech', woNumber: job.number, blob: new Blob(['jpeg']), takenAt: '2026-12-16T15:00:00Z',
    lat: null, lng: null, accuracy: null, source: 'camera',
  };
}

it('uploads a queued photo only once when startup and job entry overlap', async () => {
  window.history.replaceState(null, '', '/tech?wo=job');
  setupQueue(photo('queued'));
  vi.stubGlobal('URL', Object.assign(class extends URL {}, {
    createObjectURL: () => 'blob:waiting',
    revokeObjectURL: () => {},
  }));
  const accepted = { ok: true, json: async () => ({ ok: true, url: '/photo.jpg' }) };
  const firstUpload = Promise.withResolvers<typeof accepted>();
  const upload = vi.fn().mockReturnValueOnce(firstUpload.promise).mockResolvedValue(accepted);
  vi.stubGlobal('fetch', async (path: string) => path === '/api/tech/photo'
    ? upload() : { ok: true, json: async () => ({ ok: true }) });

  render(<TechPortalPage />);
  await waitFor(() => expect(queuedPhotos).toHaveBeenCalledWith('tech', job.number));
  expect(upload).toHaveBeenCalledTimes(1);

  await act(async () => { firstUpload.resolve(accepted); });
  await waitFor(() => expect(vi.mocked(queuedPhotos).mock.calls.filter(([, number]) => number === job.number)).toHaveLength(3));
  expect(upload).toHaveBeenCalledTimes(1);
  expect(dropQueuedPhoto).toHaveBeenCalledExactlyOnceWith('queued');
});

it('keeps a refused photo without a toast and continues sending other photos', async () => {
  setupQueue(photo('held'), photo('ready'));
  const toastError = vi.spyOn(toast, 'toastError');
  const accepted = { ok: true, json: async () => ({ ok: true, url: '/photo.jpg' }) };
  const upload = vi.fn()
    .mockResolvedValueOnce({ ok: false, json: async () => ({ error: 'This job is on hold.' }) })
    .mockResolvedValue(accepted);
  vi.stubGlobal('fetch', async (path: string) => path === '/api/tech/photo'
    ? upload() : { ok: true, json: async () => ({ ok: true }) });

  render(<TechPortalPage />);
  await waitFor(() => expect(dropQueuedPhoto).toHaveBeenCalledWith('ready'));
  expect(upload).toHaveBeenCalledTimes(2);
  expect(dropQueuedPhoto).toHaveBeenCalledExactlyOnceWith('ready');
  expect(await queuedPhotos('tech')).toMatchObject([{ id: 'held' }]);
  expect(toastError).not.toHaveBeenCalled();
});

it('shows the standard structured closeout on every technician job', async () => {
  window.history.replaceState(null, '', '/tech?wo=job');
  setupQueue();
  vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => ({ ok: true }) }));

  render(<TechPortalPage />);

  expect(await screen.findByText('Is the job complete?')).toBeTruthy();
  expect(screen.getByText('Is anything missing?')).toBeTruthy();
  expect(screen.getByText('Who was your contact on site?')).toBeTruthy();
  expect(screen.getByText('Additional notes (optional)')).toBeTruthy();
});

it('marks an incomplete closeout red and requires what is outstanding', async () => {
  window.history.replaceState(null, '', '/tech?wo=job');
  setupQueue();
  vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => ({ ok: true }) }));

  render(<TechPortalPage />);

  const question = (await screen.findByText('Is the job complete?')).parentElement!;
  const no = Array.from(question.querySelectorAll('button')).find((button) => button.textContent === 'No')!;
  fireEvent.click(no);
  expect(no.style.color).toBe('var(--wf-danger)');
  const outstanding = screen.getByLabelText('What is still outstanding?') as HTMLTextAreaElement;
  expect(outstanding.required).toBe(true);
});

it('puts the work heading and site above the work tabs without repeating the address', async () => {
  window.history.replaceState(null, '', '/tech?wo=job');
  setupQueue();
  vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => ({ ok: true }) }));
  currentJob = { ...job, title: 'Cable repair', serviceType: 'Network / IT', date: '2026-12-22', startTime: '09:00',
    siteName: 'West office', street: '100 Main St', city: 'Easton', state: 'PA', pocName: 'Site Lead', pocPhone: '555-0100',
    pocEmail: 'site@example.test', description: 'Trace and repair the existing cable. '.repeat(6).trim(),
    tasks: wfJobFromTech({ wo_tasks: [
      { id: 'material', label: 'Patch cable', section: 'inventory', kind: 'inventory' },
      { id: 'task', label: 'Test cable' },
    ] }).tasks };

  render(<TechPortalPage />);

  const heading = await screen.findByRole('heading', { name: 'Cable repair' });
  const address = screen.getByRole('button', { name: '100 Main St, Easton, PA' });
  const headerOrder = [heading, screen.getByText(/Tue Dec 22, 9:00 AM/), address,
    screen.getByText('Site contact: Site Lead'), screen.getByText(currentJob.description), screen.getByRole('tablist')];
  headerOrder.slice(1).forEach((node, index) => {
    expect(headerOrder[index].compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  expect(heading.parentElement?.textContent).toContain('West office');
  expect(screen.getAllByText('100 Main St, Easton, PA')).toHaveLength(1);
  expect(screen.getByRole('link', { name: '555-0100' }).getAttribute('href')).toBe('tel:5550100');
  expect(screen.getByRole('link', { name: 'site@example.test' }).getAttribute('href')).toBe('mailto:site@example.test');
  expect(screen.getByText(currentJob.description).closest('details')).toBeNull();
  expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Materials', 'Tasks / Deliverables']);
  expect(screen.queryByRole('group', { name: 'Client links' })).toBeNull();
  expect(screen.queryByRole('group', { name: 'Job documents' })).toBeNull();
});

it.each([true, false])('shows client links and documents right after the scope (checklist: %s)', async (checklist) => {
  window.history.replaceState(null, '', '/tech?wo=job');
  setupQueue();
  vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => ({ ok: true }) }));
  currentJob = { ...job, description: 'Swap the switch.', capture: checklist ? ['checklist'] : ['photos'] };
  rpc.mockImplementation(async (name) => ({
    error: null,
    data: name === 'wf_tech_job_links' ? ['https://client.example/portal']
      : name === 'wf_tech_site_links' ? { survey: 'https://client.example/survey' }
      : name === 'wf_tech_job_files' ? [
        { name: 'Rack.jpg', url: 'https://files.example/rack.jpg' },
        { name: 'Legacy Plan.doc', url: 'https://files.example/storage/v1/object/public/deliverables/wo-docs/plan.doc' },
        { name: 'Inventory.xlsm', url: 'https://files.example/inventory.xlsm' },
        { name: 'Archive.zip', url: 'https://files.example/archive.zip' },
        ...['pdf', 'docx', 'xls', 'xlsx', 'csv'].map((ext) => ({ name: `Example.${ext}`, url: `https://files.example/example.${ext}` })),
      ] : [],
  }));

  render(<TechPortalPage />);

  const clientLinks = await screen.findByRole('group', { name: 'Client links' });
  const documentLinks = await screen.findByRole('group', { name: 'Job documents' });
  const order = [screen.getByText('Swap the switch.'), clientLinks, documentLinks];
  order.slice(1).forEach((node, index) => {
    expect(order[index].compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  const portal = within(clientLinks).getByRole('link', { name: 'client.example/portal' });
  expect(portal.getAttribute('href')).toBe('https://client.example/portal');
  expect(portal.getAttribute('target')).toBe('_blank');
  expect(within(clientLinks).getByRole('link', { name: /Fill in the site survey/ })).toBeTruthy();
  const legacy = within(documentLinks).getByRole('link', { name: /Legacy Plan\.doc DOC · Download/ });
  expect(legacy.getAttribute('href')).toContain('?download=Legacy%20Plan.doc');
  expect(legacy.getAttribute('target')).toBe('_blank');
  expect(within(documentLinks).getByRole('link', { name: /Archive\.zip ZIP · Download/ })).toBeTruthy();
  expect(within(documentLinks).getByRole('link', { name: /Inventory\.xlsm XLSM · Download/ })).toBeTruthy();
  for (const ext of ['pdf', 'docx', 'xls', 'xlsx', 'csv']) {
    expect(within(documentLinks).getByRole('button', { name: `Example.${ext} ${ext.toUpperCase()}` })).toBeTruthy();
  }
  fireEvent.click(within(documentLinks).getByRole('button', { name: 'Rack.jpg JPG' }));
  const viewer = await screen.findByRole('dialog', { name: 'Rack.jpg' });
  expect(within(viewer).getByRole('img', { name: 'Rack.jpg' }).getAttribute('src')).toBe('https://files.example/rack.jpg');
  fireEvent.click(within(viewer).getByRole('button', { name: 'Close' }));
  expect(screen.queryByRole('tab', { name: 'Documents' })).toBeNull();
  expect(screen.getAllByText('Rack.jpg')).toHaveLength(1);
});

it.each([true, false])('refreshes shared PDFs in the scope header (checklist: %s)', async (checklist) => {
  window.history.replaceState(null, '', '/tech?wo=job');
  setupQueue();
  vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => ({ ok: true }) }));
  currentJob = { ...job, capture: checklist ? ['checklist'] : ['photos'],
    tasks: checklist ? wfJobFromTech({ wo_tasks: [{ id: 'task', label: 'Test cable' }] }).tasks : [] };
  let shared = false;
  rpc.mockImplementation(async (name) => ({
    error: null,
    data: name === 'wf_tech_job_files' ? [{ name: 'Plan.pdf', url: 'https://files.example/plan.pdf' }]
      : name === 'wf_tech_job_docs' && shared
      ? [{ id: 'shared', name: 'New client form.pdf', kind: 'Form', shared: true, created_at: '2026-12-22' }]
      : [],
  }));
  render(<TechPortalPage />);
  await waitFor(() => expect(rpc).toHaveBeenCalledWith('wf_tech_job_docs', { p_wo_number: job.number }));
  expect(screen.queryByText('New client form.pdf')).toBeNull();

  shared = true;
  fireEvent.click(await screen.findByRole('button', { name: 'Refresh documents' }));

  const headerDocs = await screen.findByRole('group', { name: 'Job documents' });
  expect(await within(headerDocs).findByRole('button', { name: 'New client form.pdf PDF · Open & sign' })).toBeTruthy();
});

it('keeps the open PDF editor mounted when a checklist-free job goes on hold', async () => {
  window.history.replaceState(null, '', '/tech?wo=job');
  setupQueue();
  vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => ({ ok: true }) }));
  currentJob = { ...job, capture: ['photos'] };
  rpc.mockImplementation(async (name) => ({ error: null, data: name === 'wf_tech_tools_on' ? true : [] }));

  render(<TechPortalPage />);
  fireEvent.click(await screen.findByRole('button', { name: 'Tools' }));
  fireEvent.click(screen.getByRole('button', { name: /Sign a PDF/ }));
  const editor = await screen.findByRole('dialog', { name: 'Edit and sign a PDF' });

  currentJob = { ...currentJob, officeStatus: 'On Hold' };
  fireEvent(document, new Event('visibilitychange'));

  expect(await screen.findByText('On hold, view only')).toBeTruthy();
  expect(screen.queryByRole('group', { name: 'Job documents' })).toBeNull();
  expect(screen.getByRole('dialog', { name: 'Edit and sign a PDF' })).toBe(editor);
});

it('reloads Tools when the office releases a checklist-free job opened on hold', async () => {
  window.history.replaceState(null, '', '/tech?wo=job');
  setupQueue();
  vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => ({ ok: true }) }));
  currentJob = { ...job, capture: ['photos'], officeStatus: 'On Hold' };
  rpc.mockImplementation(async (name) => ({
    error: null, data: name === 'wf_tech_tools_on' ? currentJob.officeStatus !== 'On Hold' : [],
  }));

  render(<TechPortalPage />);
  expect(await screen.findByText('On hold, view only')).toBeTruthy();
  await waitFor(() => expect(rpc).toHaveBeenCalledWith('wf_tech_tools_on', { p_wo_number: job.number }));
  expect(screen.queryByRole('button', { name: 'Tools' })).toBeNull();

  currentJob = { ...currentJob, officeStatus: 'Assigned' };
  fireEvent.click(screen.getByRole('button', { name: 'Refresh', hidden: true }));

  fireEvent.click(await screen.findByRole('button', { name: 'Tools' }));
  expect(screen.getByRole('button', { name: /Sign a PDF/ })).toBeTruthy();
});

it('shows an empty Materials panel when enabled independently of Checklist', async () => {
  window.history.replaceState(null, '', '/tech?wo=job');
  setupQueue();
  currentJob = wfJobFromTech({ id: job.id, wo_number: job.number, wo_status: 'Assigned', my_response: 'accepted', capture: ['materials'] });
  render(<TechPortalPage />);
  expect(await screen.findByRole('tab', { name: 'Materials' })).toBeTruthy();
  expect(screen.getByRole('tabpanel', { name: 'Materials' }).textContent).toContain('No inventory items have been added');
  expect(screen.queryByRole('tab', { name: 'Tasks / Deliverables' })).toBeNull();
});

it('hides Materials and its checkout requirements without removing required work', async () => {
  window.history.replaceState(null, '', '/tech?wo=job');
  setupQueue();
  currentJob = wfJobFromTech({ id: job.id, wo_number: job.number, wo_status: 'Assigned', my_response: 'accepted',
    capture: ['checklist', 'no-materials'], wo_tasks: [
      { id: 'cable', label: 'Patch cable', section: 'inventory', kind: 'inventory' },
      { id: 'work', label: 'Test cable' },
    ] });
  render(<TechPortalPage />);
  expect(await screen.findByRole('tab', { name: 'Tasks / Deliverables' })).toBeTruthy();
  expect(screen.queryByRole('tab', { name: 'Materials' })).toBeNull();
  expect(screen.queryByText(/Inventory Pending/)).toBeNull();
  fireEvent.click(screen.getAllByRole('button', { name: 'Finish / Check out' }).at(-1)!);
  expect(screen.getByText('Complete 1 required work item')).toBeTruthy();
  expect(screen.queryByText(/required inventory item/)).toBeNull();
});

it.each([[false, false], [true, false], [false, true], [true, true]])('requires the named sheet for final checkout (day flow: %s, must sign: %s)', async (dayFlow, mustSign) => {
  window.history.replaceState(null, '', '/tech?wo=job');
  setupQueue();
  if (dayFlow) currentJob = { ...job, dayFlow: true, myDay: [{ kind: 'in', at: new Date().toISOString() }] };
  let returned = false;
  let signed = false;
  rpc.mockImplementation(async (name) => ({
    data: name === 'wf_tech_job_files' ? [{
      name: 'Customer sign-off.pdf', url: 'https://files.example/signoff.pdf', required_signoff: true, signoff_returned: returned,
      must_sign: mustSign, signoff_signed: signed,
    }] : [],
    error: null,
  }));
  render(<TechPortalPage />);
  expect(await screen.findByRole('button', { name: mustSign ? /Customer sign-off.pdf.*Required.*Sign and send/ : /Customer sign-off.pdf.*Required.*Fill in and send/ })).toBeTruthy();
  fireEvent.click(screen.getAllByRole('button', { name: 'Finish / Check out' }).at(-1)!);
  if (dayFlow) {
    expect(screen.getByRole('button', { name: 'Coming back to this site' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'This site is finished' }));
  }
  expect(screen.getByText('Send the required sign-off sheet: Customer sign-off.pdf')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Finish anyway|Can't finish these/ })).toBeNull();
  const scroll = vi.fn();
  screen.getByRole('group', { name: 'Job documents' }).scrollIntoView = scroll;
  fireEvent.click(screen.getAllByRole('button', { name: 'Go to it' })[0]);
  await waitFor(() => expect(scroll).toHaveBeenCalled());
  returned = true;
  if (mustSign) {
    fireEvent.click(screen.getByRole('button', { name: 'Refresh documents' }));
    expect(await screen.findByRole('button', { name: /Customer sign-off.pdf.*Required.*Needs signature/ })).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Finish / Check out' }).at(-1)!);
    if (dayFlow) fireEvent.click(screen.getByRole('button', { name: 'This site is finished' }));
    expect(screen.getByText('Send the required sign-off sheet: Customer sign-off.pdf — needs signature')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Finish anyway|Can't finish these/ })).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: 'Go to it' })[0]);
    signed = true;
  }
  fireEvent.click(screen.getByRole('button', { name: 'Refresh documents' }));
  expect(await screen.findByRole('button', { name: /Customer sign-off.pdf.*Required.*Returned/i })).toBeTruthy();
  fireEvent.click(screen.getAllByRole('button', { name: 'Finish / Check out' }).at(-1)!);
  if (dayFlow) fireEvent.click(screen.getByRole('button', { name: 'This site is finished' }));
  expect(screen.queryByText(/Send the required sign-off sheet: Customer sign-off.pdf/)).toBeNull();
});

it('links a signature added to a previously returned PDF to its original sheet', async () => {
  window.history.replaceState(null, '', '/tech?wo=job');
  setupQueue();
  const source = 'https://files.example/storage/v1/object/public/deliverables/wo-docs/Customer-signoff.pdf';
  let signed = false;
  rpc.mockImplementation(async (name) => ({
    data: name === 'wf_tech_job_files' ? [{
      name: 'Customer sign-off.pdf', url: source, required_signoff: true, must_sign: true, signoff_returned: true, signoff_signed: signed,
    }] : name === 'wf_tech_job_docs' ? [{
      id: 'returned', name: 'Unsigned return', kind: 'Signed document', pages: 1, created_at: '2026-12-16T15:00:00Z',
      signoff_source_url: source,
    }] : [],
    error: null,
  }));
  vi.stubGlobal('URL', Object.assign(class extends URL {}, {
    createObjectURL: () => 'blob:returned-pdf',
    revokeObjectURL: () => {},
  }));
  const send = vi.fn(async (body: FormData) => {
    signed = body.get('source_url') === source && body.get('signoff_signed') === 'true';
    return { ok: true, json: async () => ({ ok: true }) };
  });
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => path === '/api/tech/doc'
    ? send(init?.body as FormData)
    : { ok: true, blob: async () => new Blob(['%PDF-1.7']), json: async () => ({ ok: true }) });

  render(<TechPortalPage />);
  expect(await screen.findByRole('button', { name: /Customer sign-off.pdf.*Needs signature/ })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /Unsigned return.*Sent/ }));
  fireEvent.click(await screen.findByRole('button', { name: 'Fill in & sign' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send signed correction' }));
  expect(await screen.findByRole('button', { name: /Customer sign-off.pdf.*Signed and returned/ })).toBeTruthy();
  expect(send).toHaveBeenCalledTimes(1);
});

it.each([false, true])('opens the existing finish dialog (day flow: %s)', async (dayFlow) => {
  window.history.replaceState(null, '', '/tech?wo=job');
  setupQueue();
  vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => ({ ok: true }) }));
  if (dayFlow) currentJob = { ...job, dayFlow: true, myDay: [{ kind: 'in', at: new Date().toISOString() }] };

  render(<TechPortalPage />);

  const shortcuts = await screen.findAllByRole('button', { name: 'Finish / Check out' });
  fireEvent.click(shortcuts.at(-1)!);
  if (dayFlow) {
    expect(screen.getByRole('button', { name: 'Coming back to this site' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'This site is finished' })).toBeTruthy();
  } else {
    expect(screen.getByText('Almost there')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Go to it' }).length).toBeGreaterThan(0);
  }
});

it('does not offer day-flow checkout before arrival', async () => {
  window.history.replaceState(null, '', '/tech?wo=job');
  setupQueue();
  vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => ({ ok: true }) }));
  currentJob = { ...job, dayFlow: true, myDay: [] };

  render(<TechPortalPage />);

  await screen.findByText('Is the job complete?');
  expect(screen.queryByRole('button', { name: 'Finish / Check out' })).toBeNull();
});

it('reveals a clipped work tab when selecting it with the keyboard', async () => {
  window.history.replaceState(null, '', '/tech?wo=job');
  setupQueue();
  vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => ({ ok: true }) }));
  currentJob = { ...job, tasks: wfJobFromTech({ wo_tasks: [
    { id: 'material', label: 'Patch cable', section: 'inventory', kind: 'inventory' },
    { id: 'task', label: 'Test cable' },
  ] }).tasks };
  render(<TechPortalPage />);

  const tasks = await screen.findByRole('tab', { name: 'Tasks / Deliverables' });
  const materials = screen.getByRole('tab', { name: 'Materials' });
  const bar = screen.getByRole('tablist', { name: 'Work sections' });
  Object.defineProperty(bar, 'clientWidth', { value: 220 });
  vi.spyOn(tasks, 'getBoundingClientRect').mockReturnValue(new DOMRect(170, 0, 80, 44));

  fireEvent.keyDown(materials, { key: 'End' });

  expect(document.activeElement).toBe(tasks);
  expect(tasks.getAttribute('aria-selected')).toBe('true');
  expect(bar.scrollLeft).toBe(30);
  fireEvent.keyDown(tasks, { key: 'Home' });
  expect(document.activeElement).toBe(materials);
});

it('takes the job day guide to the required work panel without scrolling back to its tab', async () => {
  window.history.replaceState(null, '', '/tech?wo=job');
  setupQueue();
  vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => ({ ok: true }) }));
  currentJob = { ...job, checkedInAt: new Date().toISOString(),
    tasks: wfJobFromTech({ wo_tasks: [{ id: 'task', label: 'Test cable' }] }).tasks };
  render(<TechPortalPage />);

  const tasks = await screen.findByRole('tab', { name: 'Tasks / Deliverables' });
  const scrollPanel = vi.fn();
  const scrollTab = vi.fn();
  Object.defineProperty(document.getElementById('fs-work-panels'), 'scrollIntoView', { value: scrollPanel });
  Object.defineProperty(tasks, 'scrollIntoView', { value: scrollTab });
  fireEvent.click(screen.getByRole('button', { name: /More job information/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Go' }));

  expect(scrollPanel).toHaveBeenCalledTimes(1);
  expect(scrollTab).not.toHaveBeenCalled();
});

it('keeps report and finish shortcuts on jobs without a checklist', async () => {
  window.history.replaceState(null, '', '/tech?wo=job');
  setupQueue();
  vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => ({ ok: true }) }));
  currentJob = { ...job, capture: ['notes'] };
  render(<TechPortalPage />);

  const shortcuts = within(await screen.findByRole('navigation', { name: 'Job shortcuts' }));
  expect(screen.queryByRole('tablist', { name: 'Work sections' })).toBeNull();
  expect(shortcuts.getByRole('button', { name: 'Job report' })).toBeTruthy();
  expect(shortcuts.getByRole('button', { name: 'Finish / Check out' })).toBeTruthy();
});

it('uses the photo section scroll offset when the job day guide jumps to photos', async () => {
  window.history.replaceState(null, '', '/tech?wo=job');
  setupQueue();
  vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => ({ ok: true }) }));
  currentJob = { ...job, capture: ['photos'], photoRequired: true, checkedInAt: new Date().toISOString() };
  render(<TechPortalPage />);

  fireEvent.click(await screen.findByRole('button', { name: /More job information/ }));
  const photos = document.getElementById('fs-go-photos')!;
  const scrollSection = vi.fn();
  const scrollCard = vi.fn();
  Object.defineProperty(photos, 'scrollIntoView', { value: scrollSection });
  Object.defineProperty(photos.firstElementChild, 'scrollIntoView', { value: scrollCard });
  fireEvent.click(screen.getByRole('button', { name: 'Go' }));

  expect(photos.classList.contains('fs-job-jump')).toBe(true);
  expect(scrollSection).toHaveBeenCalledTimes(1);
  expect(scrollCard).not.toHaveBeenCalled();
});
