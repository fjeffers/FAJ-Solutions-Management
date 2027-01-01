import { describe, expect, it } from 'vitest';
import { selectableContractors } from './selectable-contractors';

const contractors = [
  { id: 'active', name: 'Active Tech', on_hold: false },
  { id: 'held', name: 'Held Tech', on_hold: true },
];

describe('selectableContractors', () => {
  it('hides held technicians from new selections', () => {
    expect(selectableContractors(contractors)).toEqual([contractors[0]]);
  });

  it('keeps a held technician already selected by name or ID', () => {
    expect(selectableContractors(contractors, ['Held Tech'])).toContain(contractors[1]);
    expect(selectableContractors(contractors, ['held'])).toContain(contractors[1]);
  });
});
