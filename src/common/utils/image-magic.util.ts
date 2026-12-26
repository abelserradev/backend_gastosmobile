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

function esJpeg(buf: Buffer): boolean {
  return (
    buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff
  );
}

function esWebp(buf: Buffer): boolean {
  return (
    buf.length >= 12 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  );
}

function esGif(buf: Buffer): boolean {
  if (buf.length < 6) {
    return false;
  }
  const gif = buf.toString('ascii', 0, 6);
  return gif === 'GIF87a' || gif === 'GIF89a';
}

export function detectarMimeImagen(buf: Buffer): DetectedImageMime | null {
  if (!buf || buf.length === 0) {
    return null;
  }
  if (esJpeg(buf)) {
    return 'image/jpeg';
  }
  if (startsWithBytes(buf, PNG_SIG)) {
    return 'image/png';
  }
  if (esWebp(buf)) {
    return 'image/webp';
  }
  if (esGif(buf)) {
    return 'image/gif';
  }
  if (esHeifFtyp(buf)) {
    return 'image/heic';
  }
  return null;
}

export function esBufferImagenReal(buf: Buffer): boolean {
  return detectarMimeImagen(buf) !== null;
}

const RECEIPT_MIMES = new Set<DetectedImageMime>([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

/** with-receipt no acepta GIF/HEIC aunque OCR sí los reconozca. */
export function detectarMimeComprobante(
  buf: Buffer,
): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  const mime = detectarMimeImagen(buf);
  if (mime && RECEIPT_MIMES.has(mime)) {
    return mime as 'image/jpeg' | 'image/png' | 'image/webp';
  }
  return null;
}
