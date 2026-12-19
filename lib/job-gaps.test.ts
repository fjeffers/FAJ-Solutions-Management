import { describe, it, expect } from 'vitest';
import { jobGaps } from './job-gaps';
import { wfJobFromOwner } from './wf';

const job = (o: Record<string, unknown> = {}) => wfJobFromOwner({
  id: 'a', wo_number: '101', wo_status: 'Work Done', contractor_names: ['Dana'], contractor_name: 'Dana',
  wo_tasks: [{ id: 't1', label: 'Pull 12 drops', completed: true }, { id: 't2', label: 'Label both ends', completed: false }],
  custom_qa: [
    { id: 'q1', label: 'Serial number?', type: 'text', answer: 'SN-1' },
    { id: 'q2', label: 'How many drops tested?', type: 'number', answer: '' },
    { id: 'q3', label: 'Manager signature', type: 'signature', answer: ' ' },
  ],
  closeout: { done: ['Before photos'], skipped: { 'Cable test results': 'Tester broke' }, sign_skip: { reason: 'Manager not on site', at: '2026-10-18T15:00:00Z' } },
  signature_required: true, photo_required: true, closeout_notes: '', ...o,
});
const items = ['Before photos', 'Cable test results', 'Work area cleaned up'];

describe('what the tech left undone', () => {
  it('lists every item not filled in, one line each', () => {
    expect(jobGaps(job(), items, 0).map((g) => g.text)).toEqual([
      'Checklist not done: Label both ends',
      'Not answered: How many drops tested?',
      'Not signed: Manager signature',
      "Couldn't be done: Cable test results (Tester broke)",
      'Deliverable not done: Work area cleaned up',
      'No customer signature: Manager not on site',
      'No photos of the work',
      'No notes from the tech on what was done',
    ]);
  });

  it('is empty when everything was done, and asks only for what the office asked for', () => {
    const done = job({
      wo_tasks: [{ id: 't1', label: 'Pull 12 drops', completed: true }],
      custom_qa: [{ id: 'q1', label: 'Serial number?', type: 'text', answer: 'SN-1' }],
      closeout: { done: items, signoff: { name: 'Pat', signed_at: '2026-10-18T15:00:00Z' } },
      closeout_notes: 'Ran and tested 12 drops.',
    });
    expect(jobGaps(done, items, 3)).toEqual([]);
    // No signature or photos asked for: none missing, even with none taken.
    const plain = job({ wo_tasks: [], custom_qa: [], closeout: { done: [] }, signature_required: false, photo_required: false, closeout_notes: 'Done.' });
    expect(jobGaps(plain, [], 0)).toEqual([]);
  });

  it('leaves out what the job did not ask for (a client portal job: time, miles, receipts)', () => {
    const portal = job({ capture: ['travel', 'odometer', 'receipts'] });
    expect(jobGaps(portal, items, 0)).toEqual([]);
    // Notes asked for: only the missing notes show.
    expect(jobGaps(job({ capture: ['travel', 'notes'] }), items, 0).map((g) => g.kind)).toEqual(['notes']);
  });

  it('reports an explained No once and ignores its hidden required photo', () => {
    const failed = job({
      wo_tasks: [
        { id: 'q1', label: 'Was POS 1 installed?', group_id: 'pos-1', group_title: 'POS 1', section: 'work', kind: 'yes_no', required: true, completed: true, answer: 'no', note: 'Counter was not ready' },
        { id: 'p1', label: 'POS 1 photo', group_id: 'pos-1', group_title: 'POS 1', section: 'work', kind: 'photo', required: true, completed: false },
      ],
      custom_qa: [], closeout: { done: [] }, signature_required: false, photo_required: false, closeout_notes: 'Done.',
    });
    expect(jobGaps(failed, [], 0)).toEqual([
      { kind: 'skipped', text: "Couldn't be done: POS 1 (Counter was not ready)" },
    ]);
  });

  it('still reports a No without its own reason', () => {
    const failed = job({
      wo_tasks: [{ id: 'q1', label: 'Was POS 1 installed?', group_title: 'POS 1', section: 'work', kind: 'yes_no', required: true, completed: true, answer: 'no', note: '' }],
      custom_qa: [], closeout: { done: [] }, signature_required: false, photo_required: false, closeout_notes: 'Done.',
    });
    expect(jobGaps(failed, [], 0)).toEqual([{ kind: 'task', text: 'Not completed: POS 1 (no reason given)' }]);
  });
});
