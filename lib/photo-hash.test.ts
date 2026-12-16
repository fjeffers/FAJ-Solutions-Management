import { describe, expect, it } from 'vitest';
import { webcrypto } from 'node:crypto';
import { isDuplicatePhotoHash, photoContentHash } from './photo-hash';

Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });

describe('photoContentHash', () => {
  it('returns the same hash for the same photo and a different hash for another photo', async () => {
    const first = new Blob(['first photo']);
    const copy = new Blob(['first photo']);
    const second = new Blob(['second photo']);

    expect(await photoContentHash(first)).toBe(await photoContentHash(copy));
    expect(await photoContentHash(first)).not.toBe(await photoContentHash(second));
  });

  it('finds the same source photo among sent and queued hashes', () => {
    expect(isDuplicatePhotoHash('same', [null, 'other', 'same'])).toBe(true);
    expect(isDuplicatePhotoHash('new', [undefined, 'other', 'same'])).toBe(false);
  });
});
