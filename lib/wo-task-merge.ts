import type { WoTask } from '@/lib/types';

type TaskEntry = { key: string; task: WoTask };

export function keyWorkOrderTasks(tasks: WoTask[]): TaskEntry[] {
  const occurrences = new Map<string, number>();
  return tasks.map((task) => {
    const occurrence = occurrences.get(task.id) ?? 0;
    occurrences.set(task.id, occurrence + 1);
    return { key: JSON.stringify([task.id, occurrence]), task };
  });
}

export function mergeWorkOrderTaskEntries(original: WoTask[], draft: TaskEntry[], latest: WoTask[]): TaskEntry[] {
  const originals = new Map(keyWorkOrderTasks(original).map(({ key, task }) => [key, task]));
  const drafts = new Map(draft.map(({ key, task }) => [key, task]));
  const latestEntries = keyWorkOrderTasks(latest);
  const latestKeys = new Set(latestEntries.map(({ key }) => key));
  const merged = latestEntries.flatMap((entry) => {
    const { key, task } = entry;
    const before = originals.get(key);
    if (!before) return [entry];
    const edit = drafts.get(key);
    if (!edit) return [];
    const changes = Object.fromEntries(
      (Object.keys({ ...before, ...edit }) as (keyof WoTask)[])
        .filter((key) => JSON.stringify(before[key]) !== JSON.stringify(edit[key]))
        .map((key) => [key, edit[key]]),
    );
    return [{ key, task: { ...task, ...changes } }];
  });
  return [...merged, ...draft.filter(({ key }) => !originals.has(key) && !latestKeys.has(key))];
}

export function mergeWorkOrderTasks(original: WoTask[], draft: WoTask[], latest: WoTask[], draftKeys?: string[]): WoTask[] {
  const entries = keyWorkOrderTasks(draft).map((entry, i) => ({ ...entry, key: draftKeys?.[i] ?? entry.key }));
  return mergeWorkOrderTaskEntries(original, entries, latest).map(({ task }) => task);
}
