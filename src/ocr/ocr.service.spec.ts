import { BadRequestException } from '@nestjs/common';
import { OcrService } from './ocr.service';

const PNG_HEADER = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

describe('OcrService validación de imagen', () => {
  const recognizeText = jest.fn();
  let service: OcrService;

  beforeEach(() => {
    recognizeText.mockReset();
    recognizeText.mockResolvedValue('TOTAL 10,00');
    service = new OcrService(
      { recognizeText } as never,
      { isEnabled: () => false } as never,
      { canConsume: () => Promise.resolve(false) } as never,
      { isEnabled: () => false } as never,
    );
  });

  it('acepta un PNG real aunque el nombre sea irrelevante', async () => {
    const result = await service.parseInvoice(
      PNG_HEADER,
      'factura.bin',
      'image/png',
    );
    expect(recognizeText).toHaveBeenCalled();
    expect(result.rawText).toBeDefined();
  });

  it('rechaza un buffer de texto disfrazado de .png', async () => {
    const fake = Buffer.from('soy texto plano, no un png');
    await expect(
      service.parseInvoice(fake, 'comprobante.png', 'image/png'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(recognizeText).not.toHaveBeenCalled();
  });

  it('sigue rechazando archivos de más de 10MB', async () => {
    const huge = Buffer.alloc(10 * 1024 * 1024 + 1, 0xff);
    huge[0] = 0xff;
    huge[1] = 0xd8;
    huge[2] = 0xff;
    await expect(
      service.parseInvoice(huge, 'grande.jpg', 'image/jpeg'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(recognizeText).not.toHaveBeenCalled();
  });
});
