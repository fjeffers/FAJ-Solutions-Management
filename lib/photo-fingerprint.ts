import { photoContentHash } from './photo-hash';
import { shrinkPhoto } from './photo-stamp';

const FINGERPRINT_MAX_SIDE = 480;

/**
 * A small, deterministic JPEG derived from the original photo. The API hashes
 * these same bytes, which verifies the fingerprint without sending a full-size
 * phone image beside the stamped evidence.
 */
export async function photoFingerprintSource(file: Blob): Promise<{ blob: Blob; hash: string }> {
  const blob = await shrinkPhoto(file, FINGERPRINT_MAX_SIDE);
  return { blob, hash: await photoContentHash(blob) };
}
