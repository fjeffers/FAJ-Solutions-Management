import type { WoTask } from '@/lib/types';

export function mergeWorkOrderTasks(original: WoTask[], draft: WoTask[], latest: WoTask[]): WoTask[] {
  const originals = new Map(original.map((task) => [task.id, task]));
  const drafts = new Map(draft.map((task) => [task.id, task]));
  const latestIds = new Set(latest.map((task) => task.id));
  const merged = latest.flatMap((task) => {
    const before = originals.get(task.id);
    if (!before) return [task];
    const edit = drafts.get(task.id);
    if (!edit) return [];
    const changes = Object.fromEntries(
      (Object.keys({ ...before, ...edit }) as (keyof WoTask)[])
        .filter((key) => JSON.stringify(before[key]) !== JSON.stringify(edit[key]))
        .map((key) => [key, edit[key]]),
    );
    return [{ ...task, ...changes }];
  });
  return [...merged, ...draft.filter((task) => !originals.has(task.id) && !latestIds.has(task.id))];
}
