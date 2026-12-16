import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';

const rpc = vi.fn(async (name: string, _args?: Record<string, unknown>): Promise<{ data: unknown; error: unknown }> => (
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
const sourceBytes = 'original phone photo';
const hash = createHash('sha256').update(sourceBytes).digest('hex');

function request(contentHash: string | null = hash, includeSource = true) {
  const form = new FormData();
  form.set('wo_number', 'FLN5104');
  form.set('file', new File(['jpeg'], 'photo.jpg', { type: 'image/jpeg' }));
  if (includeSource) form.set('source_file', new File([sourceBytes], 'source.jpg', { type: 'image/jpeg' }));
  form.set('upload_id', 'upload_12345678');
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
    expect(rpc).toHaveBeenCalledWith('wf_tech_add_photo', expect.objectContaining({
      p_content_hash: hash,
      p_upload_id: 'upload_12345678',
    }));
  });

  it('rejects an invalid source photo hash before upload', async () => {
    const response = await request('not-a-hash');

    expect(response.status).toBe(400);
    expect(upload).not.toHaveBeenCalled();
  });

  it('rejects a source hash that does not match the uploaded source bytes', async () => {
    const response = await request('a'.repeat(64));

    expect(response.status).toBe(400);
    expect(upload).not.toHaveBeenCalled();
  });

  it('server-hashes the stamped image from an older client without source bytes', async () => {
    const response = await request(hash, false);

    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('wf_tech_add_photo', expect.objectContaining({
      p_content_hash: createHash('sha256').update('jpeg').digest('hex'),
    }));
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

  it('server-hashes an older queued photo without a claimed hash', async () => {
    const response = await request(null, false);

    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('wf_tech_add_photo', expect.objectContaining({
      p_content_hash: createHash('sha256').update('jpeg').digest('hex'),
    }));
  });

  it('cleans up the retry upload and returns the original URL when already saved', async () => {
    rpc.mockImplementation(async (name: string) => (
      name === 'wf_tech_photo_target'
        ? { data: { wo_id: '00000000-0000-0000-0000-000000000001' }, error: null }
        : { data: { ok: true, already_saved: true, url: 'https://files.test/original.jpg' }, error: null }
    ));

    const response = await request();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, url: 'https://files.test/original.jpg' });
    expect(remove).toHaveBeenCalledOnce();
  });
  it('falls back to the original database signature before the migrations run', async () => {
    rpc.mockImplementation(async (name: string, args?: Record<string, unknown>) => {
      if (name === 'wf_tech_photo_target') return { data: { wo_id: '00000000-0000-0000-0000-000000000001' }, error: null };
      return args && 'p_content_hash' in args
        ? { data: null, error: { code: 'PGRST202' } }
        : { data: { ok: true }, error: null };
    });

    const response = await request();

    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenLastCalledWith('wf_tech_add_photo', expect.not.objectContaining({ p_content_hash: expect.anything() }));
    expect(remove).not.toHaveBeenCalled();
  });

  it('keeps the hash check when only the first duplicate-photo migration has run', async () => {
    rpc.mockImplementation(async (name: string, args?: Record<string, unknown>) => {
      if (name === 'wf_tech_photo_target') return { data: { wo_id: '00000000-0000-0000-0000-000000000001' }, error: null };
      return args && 'p_upload_id' in args
        ? { data: null, error: { code: 'PGRST202' } }
        : { data: { ok: false, reason: 'duplicate_photo' }, error: null };
    });

    const response = await request();

    expect(response.status).toBe(409);
    expect(rpc).toHaveBeenLastCalledWith('wf_tech_add_photo', expect.objectContaining({ p_content_hash: hash }));
  });
});
