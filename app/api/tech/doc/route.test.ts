import { afterEach, expect, it, vi } from 'vitest';

const sourceUrl = 'https://files.example/storage/v1/object/public/deliverables/wo-docs/Sign-off.pdf';
const insert = vi.fn(async (_row: Record<string, unknown>) => ({ error: null }));
const upload = vi.fn(async () => ({ error: null }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    rpc: async (name: string) => ({ data: name === 'tech_me' ? { name: 'Tech' } : { wo_id: 'work-order' }, error: null }),
  }),
}));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({
        data: { user_id: 'office', doc_urls: [sourceUrl], required_signoff_urls: [sourceUrl] }, error: null,
      }) }) }),
      insert,
    }),
    storage: { from: () => ({ upload }) },
  }),
}));

const { POST } = await import('./route');
afterEach(() => vi.clearAllMocks());

function send(source?: string, signed?: boolean) {
  const body = new FormData();
  body.set('wo_number', '1');
  body.set('file', new File(['%PDF-1.7'], 'returned.pdf', { type: 'application/pdf' }));
  if (source) body.set('source_url', source);
  if (signed !== undefined) body.set('signoff_signed', String(signed));
  return POST(new Request('http://localhost/api/tech/doc', { method: 'POST', body }));
}

it('links a returned PDF only to a required attachment of this work order', async () => {
  const invalid = await send(sourceUrl.replace('Sign-off.pdf', 'Something-else.pdf'));
  expect(invalid.status).toBe(400);
  expect(upload).not.toHaveBeenCalled();
  const accepted = await send(sourceUrl);
  expect(accepted.status).toBe(200);
  expect(insert).toHaveBeenCalledWith(expect.objectContaining({ wo_id: 'work-order', signoff_source_url: sourceUrl, signoff_signed: false }));
});

it('records the editor signature flag on a linked return', async () => {
  expect((await send(sourceUrl, true)).status).toBe(200);
  expect(insert).toHaveBeenCalledWith(expect.objectContaining({ signoff_source_url: sourceUrl, signoff_signed: true }));
});

it('does not require the new database column for ordinary uploads', async () => {
  expect((await send(undefined, true)).status).toBe(200);
  expect(insert.mock.calls[0]?.[0]).not.toHaveProperty('signoff_source_url');
  expect(insert.mock.calls[0]?.[0]).not.toHaveProperty('signoff_signed');
});
