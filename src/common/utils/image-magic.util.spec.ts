import { detectarMimeImagen, esBufferImagenReal } from './image-magic.util';

const PNG_HEADER = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

describe('image-magic.util', () => {
  it('reconoce un encabezado PNG mínimo', () => {
    expect(detectarMimeImagen(PNG_HEADER)).toBe('image/png');
    expect(esBufferImagenReal(PNG_HEADER)).toBe(true);
  });

  it('reconoce JPEG, WEBP, GIF y HEIC por ftyp', () => {
    expect(detectarMimeImagen(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe(
      'image/jpeg',
    );
    const webp = Buffer.alloc(12);
    webp.write('RIFF', 0, 'ascii');
    webp.write('WEBP', 8, 'ascii');
    expect(detectarMimeImagen(webp)).toBe('image/webp');
    expect(detectarMimeImagen(Buffer.from('GIF89a'))).toBe('image/gif');
    const heic = Buffer.alloc(16);
    heic.writeUInt32BE(16, 0);
    heic.write('ftyp', 4, 'ascii');
    heic.write('heic', 8, 'ascii');
    expect(detectarMimeImagen(heic)).toBe('image/heic');

    // Marca mayor desconocida y heic solo en compatible brands.
    const compatible = Buffer.alloc(24);
    compatible.writeUInt32BE(24, 0);
    compatible.write('ftyp', 4, 'ascii');
    compatible.write('xxxx', 8, 'ascii');
    compatible.write('heic', 16, 'ascii');
    expect(detectarMimeImagen(compatible)).toBe('image/heic');

    const unknownBrand = Buffer.alloc(24);
    unknownBrand.writeUInt32BE(0, 0);
    unknownBrand.write('ftyp', 4, 'ascii');
    unknownBrand.write('xxxx', 8, 'ascii');
    expect(detectarMimeImagen(unknownBrand)).toBeNull();
  });

  it('rechaza un buffer de texto aunque parezca imagen por el nombre', () => {
    const texto = Buffer.from('esto no es una imagen de factura');
    expect(detectarMimeImagen(texto)).toBeNull();
    expect(esBufferImagenReal(texto)).toBe(false);
  });
});
