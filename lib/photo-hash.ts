export async function photoContentHash(file: Blob): Promise<string> {
  const bytes = await file.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function isDuplicatePhotoHash(hash: string, existing: Array<string | null | undefined>): boolean {
  return existing.some((value) => value === hash);
}
