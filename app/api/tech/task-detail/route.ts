import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';

const STATUSES = new Set(['received', 'missing', 'quantity_off', 'yes', 'no']);

type TaskRow = Record<string, unknown>;

export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try { body = await req.json() as Record<string, unknown>; }
  catch { return NextResponse.json({ ok: false, error: 'Bad request.' }, { status: 400 }); }

  const number = String(body.number ?? '').trim();
  const taskId = String(body.task ?? '').trim();
  const rawStatus = body.status == null ? '' : String(body.status);
  const status = rawStatus || null;
  const note = String(body.note ?? '').trim().slice(0, 500);
  if (!number || !taskId || (status !== null && !STATUSES.has(status))) {
    return NextResponse.json({ ok: false, error: 'Invalid task update.' }, { status: 400 });
  }

  const field = await createClient('field');
  const { data: target, error: targetError } = await field.rpc('wf_tech_photo_target', { p_wo_number: number });
  const woId = (target as { wo_id?: string } | null)?.wo_id;
  if (targetError || !woId) {
    return NextResponse.json({ ok: false, error: 'That job is closed or no longer yours.' }, { status: 403 });
  }

  const admin = createAdminClient();
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const { data: workOrder, error: readError } = await admin.from('work_orders').select('wo_tasks, updated_at').eq('id', woId).single();
    if (readError || !Array.isArray(workOrder?.wo_tasks) || !workOrder.updated_at) {
      return NextResponse.json({ ok: false, error: "Couldn't load the checklist." }, { status: 500 });
    }

    let found = false;
    const at = status ? new Date().toISOString() : null;
    const tasks = (workOrder.wo_tasks as TaskRow[]).map((task) => {
      if (String(task.id ?? '') !== taskId) return task;
      found = true;
      const next = { ...task, completed: status !== null, completed_at: at };
      if (task.kind === 'yes_no') {
        const sameAnswer = status !== null && task.answer === status && typeof task.completed_at === 'string';
        return { ...next, completed_at: sameAnswer ? task.completed_at : at, answer: status, note };
      }
      return { ...next, inventory_status: status, note };
    });
    if (!found) return NextResponse.json({ ok: false, error: 'That checklist item no longer exists.' }, { status: 404 });

    const changedAt = new Date().toISOString();
    const { data: updated, error: updateError } = await admin.from('work_orders')
      .update({ wo_tasks: tasks, updated_at: changedAt })
      .eq('id', woId)
      .eq('updated_at', workOrder.updated_at)
      .select('id');
    if (updateError) return NextResponse.json({ ok: false, error: "Couldn't save the checklist." }, { status: 500 });
    if (updated?.length) return NextResponse.json({ ok: true });
  }
  return NextResponse.json({ ok: false, error: 'The checklist changed. Try again.' }, { status: 409 });
}
