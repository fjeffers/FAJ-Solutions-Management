import { describe, expect, it } from 'vitest';
import { buildTaskReport, taskReportAdditionalNotes, usesTaskReport } from './task-report';
import type { WfTask } from './wf';

const task = (overrides: Partial<WfTask>): WfTask => ({
  id: 'task', label: 'Task', category: '', done: false, groupId: 'group', groupTitle: 'Record firewall',
  groupDetails: '', groupColors: [], section: 'work', kind: 'check', photoLabel: '', required: true,
  inventoryStatus: null, note: '', answer: null, ...overrides,
});

describe('task completion reports', () => {
  it('uses task entries when there are no separate report questions', () => {
    expect(usesTaskReport([task({ kind: 'text' })], [])).toBe(true);
    expect(usesTaskReport([task({ kind: 'text' })], [{ id: 'q', label: 'Question', type: 'text', answer: '' }])).toBe(false);
  });

  it('builds one report from text, photo, and completion task state', () => {
    const report = buildTaskReport([
      task({ id: 'serial', kind: 'text', label: 'Serial number', note: 'ABC123', done: true }),
      task({ id: 'mac', kind: 'text', label: 'MAC address', note: '00:11:22:33:44:55', done: true }),
      task({ id: 'photo', kind: 'photo', label: 'Firewall label', done: true }),
    ]);
    expect(report).toContain('Serial number: ABC123');
    expect(report).toContain('MAC address: 00:11:22:33:44:55');
    expect(report).toContain('Photo: Uploaded');
  });

  it('preserves technician notes without nesting an older generated report', () => {
    const report = buildTaskReport([task({ done: true })], 'Called Savannah before leaving.');
    expect(taskReportAdditionalNotes(report)).toBe('Called Savannah before leaving.');
    expect(taskReportAdditionalNotes('Existing note')).toBe('Existing note');
  });
});
