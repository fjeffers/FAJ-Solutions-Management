import type { WfQuestion, WfTask } from './wf';

export function usesTaskReport(tasks: readonly WfTask[], questions: readonly WfQuestion[]): boolean {
  return questions.length === 0 && tasks.some((task) => task.section !== 'inventory' && (task.kind === 'text' || task.kind === 'yes_no'));
}

const NOTES_HEADING = 'Additional notes:';

export function taskReportAdditionalNotes(value: string): string {
  if (!value.startsWith('Completion report')) return value.trim();
  const marker = `\n\n${NOTES_HEADING}\n`;
  const index = value.indexOf(marker);
  return index < 0 ? '' : value.slice(index + marker.length).trim();
}

export function buildTaskReport(tasks: readonly WfTask[], additionalNotes = ''): string {
  const work = tasks.filter((task) => task.section !== 'inventory');
  const groups = work.reduce<{ id: string; title: string; tasks: WfTask[] }[]>((out, task) => {
    const id = task.groupId || task.id;
    const group = out.find((item) => item.id === id);
    if (group) group.tasks.push(task);
    else out.push({ id, title: task.groupTitle || task.label, tasks: [task] });
    return out;
  }, []);

  const lines = ['Completion report'];
  for (const group of groups) {
    lines.push('', group.title);
    for (const task of group.tasks) {
      if (task.kind === 'photo') {
        lines.push(`Photo: ${task.done ? 'Uploaded' : 'Not uploaded'}`);
      } else if (task.kind === 'text') {
        lines.push(`${task.label}: ${task.note.trim() || 'Not entered'}`);
      } else if (task.kind === 'yes_no') {
        lines.push(`${task.label}: ${task.answer === 'yes' ? 'Yes' : task.answer === 'no' ? 'No' : 'Not answered'}`);
        if (task.note.trim()) lines.push(`Details: ${task.note.trim()}`);
      } else {
        lines.push(`${task.label}: ${task.done ? 'Completed' : 'Not completed'}`);
      }
    }
  }
  if (additionalNotes.trim()) lines.push('', NOTES_HEADING, additionalNotes.trim());
  return lines.join('\n');
}
