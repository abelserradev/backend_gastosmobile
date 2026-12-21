/**
 * Detección por magic bytes: el filename y el Content-Type los controla el cliente.
 * Solo aceptamos JPEG, PNG, WEBP, GIF y HEIC/HEIF (caja ftyp).
 */

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

const HEIF_BRANDS = new Set([
  'heic',
  'heix',
  'heif',
  'heim',
  'heis',
  'hevc',
  'hevx',
  'mif1',
  'msf1',
]);

export type DetectedImageMime =
  'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif' | 'image/heic';

function startsWithBytes(buf: Buffer, bytes: readonly number[]): boolean {
  if (buf.length < bytes.length) {
    return false;
  }
  return bytes.every((b, i) => buf[i] === b);
}

function leerMarca(buf: Buffer, offset: number): string {
  return buf.toString('ascii', offset, offset + 4).toLowerCase();
}

function esHeifFtyp(buf: Buffer): boolean {
  if (buf.length < 12) {
    return false;
  }
  if (buf.toString('ascii', 4, 8) !== 'ftyp') {
    return false;
  }
  if (HEIF_BRANDS.has(leerMarca(buf, 8))) {
    return true;
  }
  // iPhone a veces pone mif1 de major y heic en compatible brands.
  const boxSize = buf.readUInt32BE(0);
  const limite = Math.min(buf.length, boxSize > 0 ? boxSize : buf.length, 64);
  for (let offset = 16; offset + 4 <= limite; offset += 4) {
    if (HEIF_BRANDS.has(leerMarca(buf, offset))) {
      return true;
    }
  }
  return false;
}

export function detectarMimeImagen(buf: Buffer): DetectedImageMime | null {
  if (!buf || buf.length === 0) {
    return null;
  }
  if (
    buf.length >= 3 &&
    buf[0] === 0xff &&
    buf[1] === 0xd8 &&
    buf[2] === 0xff
  ) {
    return 'image/jpeg';
  }
  if (startsWithBytes(buf, PNG_SIG)) {
    return 'image/png';
  }
  if (
    buf.length >= 12 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }
  if (buf.length >= 6) {
    const gif = buf.toString('ascii', 0, 6);
    if (gif === 'GIF87a' || gif === 'GIF89a') {
      return 'image/gif';
    }
  }
  if (esHeifFtyp(buf)) {
    return 'image/heic';
  }
  return null;
}

export function esBufferImagenReal(buf: Buffer): boolean {
  return detectarMimeImagen(buf) !== null;
}
