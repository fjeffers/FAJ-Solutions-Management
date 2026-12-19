import { afterEach, describe, expect, it, vi } from 'vitest';

const rpc = vi.fn(async () => ({ data: { wo_id: 'wo-1' }, error: null }));
const update = vi.fn();
const fresh = () => ({ id: 'q1', label: 'Was POS 1 installed?', kind: 'yes_no', completed: false, answer: null, note: '' } as Record<string, unknown>);
let current = fresh();
const from = vi.fn(() => ({
  select: () => ({ eq: () => ({ single: async () => ({
    data: {
      wo_tasks: [current],
      updated_at: '2026-12-14T12:00:00.000Z',
    },
    error: null,
  }) }) }),
  update: (row: Record<string, unknown>) => {
    update(row);
    return {
      eq: () => ({
        eq: () => ({
          select: async () => ({ data: [{ id: 'wo-1' }], error: null }),
        }),
      }),
    };
  },
}));

vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ rpc }) }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ from }) }));

const { POST } = await import('./route');

afterEach(() => {
  rpc.mockClear();
  update.mockClear();
  from.mockClear();
  current = fresh();
});

describe('POST /api/tech/task-detail', () => {
  it('persists the trimmed explanation with a No answer', async () => {
    const response = await POST(new Request('http://localhost/api/tech/task-detail', {
      method: 'POST',
      body: JSON.stringify({ number: '19101401', task: 'q1', status: 'no', note: '  Counter was not ready  ' }),
    }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(update.mock.calls[0][0]).toMatchObject({
      wo_tasks: [expect.objectContaining({
        id: 'q1', completed: true, answer: 'no', note: 'Counter was not ready',
      })],
    });
  });

  it('keeps the original answer time when only the explanation changes', async () => {
    current = { id: 'q1', label: 'Was POS 1 installed?', kind: 'yes_no', completed: true, completed_at: '2026-12-14T11:00:00.000Z', answer: 'no', note: 'Old' };
    await POST(new Request('http://localhost/api/tech/task-detail', {
      method: 'POST',
      body: JSON.stringify({ number: '19101401', task: 'q1', status: 'no', note: 'Counter was not ready' }),
    }));
    expect(update.mock.calls[0][0]).toMatchObject({
      wo_tasks: [expect.objectContaining({ completed_at: '2026-12-14T11:00:00.000Z', note: 'Counter was not ready' })],
    });
  });
});
