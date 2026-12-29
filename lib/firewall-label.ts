import { readCodes, readText } from './read-text';

export type FirewallIdentifiers = { serial: string; mac: string };

const cleanValue = (value: string) => value.trim().replace(/^[#:\s-]+|[\s,;]+$/g, '');

export function parseFirewallIdentifiers(raw: string): FirewallIdentifiers {
  const lines = raw.replace(/\r/g, '').split('\n').map((line) => line.trim()).filter(Boolean);
  let serial = '';
  let mac = '';

  for (const line of lines) {
    if (!mac && /\b(?:mac|ethernet address)\b/i.test(line)) {
      const separated = line.match(/\b(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}\b/i);
      const compact = line.match(/\b[0-9a-f]{12}\b/i);
      mac = (separated?.[0] ?? compact?.[0] ?? '').toUpperCase();
    }
    if (!serial) {
      const match = line.match(/\b(?:serial(?:\s+(?:number|no\.?))?|s\/n|sn)\b\s*[:#-]?\s*([a-z0-9][a-z0-9._/-]{3,})/i);
      if (match && !/^(?:number|no\.?)$/i.test(match[1])) serial = cleanValue(match[1]);
    }
  }

  if (!mac) {
    const separated = raw.match(/\b(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}\b/i);
    if (separated) mac = separated[0].toUpperCase();
  }
  return { serial, mac };
}

async function photoCanvas(file: File): Promise<HTMLCanvasElement> {
  let image: ImageBitmap | HTMLImageElement;
  let objectUrl = '';
  try {
    image = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    objectUrl = URL.createObjectURL(file);
    image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("That label photo couldn't be opened."));
      element.src = objectUrl;
    });
  }
  const width = 'naturalWidth' in image ? image.naturalWidth : image.width;
  const height = 'naturalHeight' in image ? image.naturalHeight : image.height;
  const scale = Math.min(1, 2400 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  return canvas;
}

export async function readFirewallIdentifiers(file: File): Promise<FirewallIdentifiers> {
  const canvas = await photoCanvas(file);
  const [codes, words] = await Promise.all([readCodes(canvas), readText(canvas)]);
  return parseFirewallIdentifiers([words, ...codes.map((code) => code.text)].filter(Boolean).join('\n'));
}
