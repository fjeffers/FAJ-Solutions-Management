import { afterEach, describe, expect, it, vi } from 'vitest';

const rpc = vi.fn(async (name: string) => (
  name === 'wf_tech_photo_target'
    ? { data: { wo_id: '00000000-0000-0000-0000-000000000001' }, error: null }
    : { data: { ok: true }, error: null }
));
const upload = vi.fn(async () => ({ error: null }));
const remove = vi.fn(async () => ({ error: null }));

vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ rpc }) }));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    storage: {
      from: () => ({
        upload,
        remove,
        getPublicUrl: (path: string) => ({ data: { publicUrl: `https://files.test/${path}` } }),
      }),
    },
  }),
}));

const { POST } = await import('./route');
const hash = 'a'.repeat(64);

function request(contentHash: string | null = hash) {
  const form = new FormData();
  form.set('wo_number', 'FLN5104');
  form.set('file', new File(['jpeg'], 'photo.jpg', { type: 'image/jpeg' }));
  if (contentHash != null) form.set('content_hash', contentHash);
  return POST(new Request('http://localhost/api/tech/photo', { method: 'POST', body: form }));
}

afterEach(() => {
  rpc.mockReset();
  rpc.mockImplementation(async (name: string) => (
    name === 'wf_tech_photo_target'
      ? { data: { wo_id: '00000000-0000-0000-0000-000000000001' }, error: null }
      : { data: { ok: true }, error: null }
  ));
  upload.mockClear();
  remove.mockClear();
});

describe('POST /api/tech/photo', () => {
  it('passes the source photo hash to the database', async () => {
    const response = await request();

    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('wf_tech_add_photo', expect.objectContaining({ p_content_hash: hash }));
  });

  it('rejects an invalid source photo hash before upload', async () => {
    const response = await request('not-a-hash');

    expect(response.status).toBe(400);
    expect(upload).not.toHaveBeenCalled();
  });

  it('returns a clear conflict and removes the uploaded duplicate', async () => {
    rpc.mockImplementation(async (name: string) => (
      name === 'wf_tech_photo_target'
        ? { data: { wo_id: '00000000-0000-0000-0000-000000000001' }, error: null }
        : { data: { ok: false, reason: 'duplicate_photo' }, error: null }
    ));

    const response = await request();

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ ok: false, error: 'Duplicate photo. Take or choose a different photo.' });
    expect(remove).toHaveBeenCalledOnce();
  });

  it('accepts an older queued photo without a hash', async () => {
    const response = await request(null);

    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('wf_tech_add_photo', expect.objectContaining({ p_content_hash: null }));
  });
});
