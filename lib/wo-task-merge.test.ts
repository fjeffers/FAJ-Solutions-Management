import { describe, expect, it } from 'vitest';
import type { WoTask } from '@/lib/types';
import { mergeWorkOrderTasks } from './wo-task-merge';

const task = (id: string, extra: Partial<WoTask> = {}): WoTask => ({
  id, category: 'On Site', label: id, completed: false, completed_at: null, ...extra,
});

describe('mergeWorkOrderTasks', () => {
  it('preserves fresh progress while applying only fields the office changed', () => {
    const original = task('ports', { kind: 'yes_no', note: 'Old note', group_colors: [{ label: 'Port', color: 'blue' }] });
    const latest = {
      ...original, completed: true, completed_at: '2026-12-15T18:25:00Z', answer: 'yes' as const,
      note: 'Both racks verified', photo_label: 'Rack B', group_colors: [{ label: 'Port', color: 'green' }],
    };
    const draft = { ...original, label: 'Verify ports', group_colors: [{ label: 'Port', color: 'blue' }] };
    expect(mergeWorkOrderTasks([original], [draft], [latest])).toEqual([{ ...latest, label: 'Verify ports' }]);
  });

  it('lets an explicit edit win for that field, including clearing an answer', () => {
    const original = task('ports', { answer: 'no', note: 'Wrong port' });
    const latest = { ...original, completed: true, note: 'Updated notes', answer: 'yes' as const };
    expect(mergeWorkOrderTasks([original], [{ ...original, answer: null }], [latest]))
      .toEqual([{ ...latest, answer: null }]);
  });

  it('keeps additions and deletions from both sides without matching tasks by index', () => {
    const kept = task('kept');
    const removedByOffice = task('removed-by-office');
    const removedOnServer = task('removed-on-server');
    const newOnServer = task('new-on-server');
    const newInOffice = task('new-in-office');
    expect(mergeWorkOrderTasks(
      [kept, removedByOffice, removedOnServer],
      [newInOffice, { ...kept, label: 'Renamed' }, removedOnServer],
      [removedByOffice, newOnServer, { ...kept, completed: true }],
    )).toEqual([newOnServer, { ...kept, completed: true, label: 'Renamed' }, newInOffice]);
  });
});
