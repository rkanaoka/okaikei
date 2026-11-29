// Exportação dos QR Codes das mesas como cartões para display A7 (74 × 105 mm, retrato),
// um PNG por mesa a 300 DPI, todos dentro de um .zip. Tudo é gerado no navegador (funciona offline).
import QRCode from 'qrcode';
import { zipSync } from 'fflate';
import { BRAND } from './shared';

const DPI = 300;
const mm = (v: number) => Math.round((v / 25.4) * DPI);
export const A7_WIDTH = mm(74);    // 874 px
export const A7_HEIGHT = mm(105);  // 1240 px

const FONT = 'Poppins, system-ui, -apple-system, "Segoe UI", sans-serif';

/** Escreve o texto centralizado, reduzindo a fonte até caber na largura. */
function fitText(ctx: CanvasRenderingContext2D, text: string, y: number, size: number, weight: number, color: string) {
  const maxWidth = A7_WIDTH - mm(10);
  let px = size;
  do { ctx.font = `${weight} ${px}px ${FONT}`; px -= 2; } while (ctx.measureText(text).width > maxWidth && px > 20);
  ctx.fillStyle = color;
  ctx.fillText(text, A7_WIDTH / 2, y);
}

/** Desenha o QR com módulos de tamanho inteiro (bordas nítidas na impressão). */
function drawQr(ctx: CanvasRenderingContext2D, url: string, top: number, maxSize: number) {
  const { modules } = QRCode.create(url, { errorCorrectionLevel: 'Q' }); // 25% de correção: tolera reflexo/arranhão
  const scale = Math.floor(maxSize / modules.size);
  const side = scale * modules.size;
  const x0 = Math.round((A7_WIDTH - side) / 2);
  const y0 = top + Math.round((maxSize - side) / 2);
  ctx.fillStyle = '#000';
  for (let row = 0; row < modules.size; row++) {
    for (let col = 0; col < modules.size; col++) {
      if (modules.get(row, col)) ctx.fillRect(x0 + col * scale, y0 + row * scale, scale, scale);
    }
  }
}

export function drawTableCard(label: string, url: string): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = A7_WIDTH;
  canvas.height = A7_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Este navegador não permite gerar imagens');

  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, A7_WIDTH, A7_HEIGHT);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  // Faixa da marca
  ctx.fillStyle = BRAND.navy;
  ctx.fillRect(0, 0, A7_WIDTH, mm(16));
  ctx.fillStyle = BRAND.orange;
  ctx.fillRect(0, mm(16), A7_WIDTH, mm(1.2));
  fitText(ctx, 'BODOGAMI', mm(8.3), 72, 900, BRAND.yellow);

  // Identificação da mesa
  fitText(ctx, label, mm(27), 112, 900, BRAND.navy);

  // QR Code (área branca ao redor garante a zona de silêncio)
  drawQr(ctx, url, mm(36), mm(54));

  fitText(ctx, 'Aponte a câmera do celular', mm(95.5), 42, 700, BRAND.navy);
  fitText(ctx, 'para ver o cardápio e fazer seu pedido', mm(100), 34, 400, '#555555');
  return canvas;
}

// ── PNG: grava a resolução (pHYs) para a impressão sair no tamanho físico A7 ─────────────────────
function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c ^= bytes[i];
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}

export function withDpi(png: Uint8Array, dpi = DPI): Uint8Array {
  const pixelsPerMeter = Math.round(dpi / 0.0254);
  const chunk = new Uint8Array(21); // tamanho(4) + tipo(4) + dados(9) + CRC(4)
  const view = new DataView(chunk.buffer);
  view.setUint32(0, 9);
  chunk.set([0x70, 0x48, 0x59, 0x73], 4); // "pHYs"
  view.setUint32(8, pixelsPerMeter);
  view.setUint32(12, pixelsPerMeter);
  chunk[16] = 1; // unidade: metro
  view.setUint32(17, crc32(chunk.subarray(4, 17)));
  const afterIhdr = 33; // assinatura (8) + chunk IHDR (25); o canvas não grava pHYs próprio
  const out = new Uint8Array(png.length + chunk.length);
  out.set(png.subarray(0, afterIhdr), 0);
  out.set(chunk, afterIhdr);
  out.set(png.subarray(afterIhdr), afterIhdr + chunk.length);
  return out;
}

function canvasToPng(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) return reject(new Error('Falha ao gerar a imagem PNG'));
      blob.arrayBuffer().then((b) => resolve(new Uint8Array(b)), reject);
    }, 'image/png');
  });
}

const slug = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** "Mesa Externa 2" → "mesa-externa-002.png" (zeros à esquerda para ordenar corretamente). */
export const cardFileName = (label: string) => `${slug(label).replace(/\d+$/, (n) => n.padStart(3, '0')) || 'mesa'}.png`;

/** Gera o .zip com um PNG por mesa. `cards`: rótulo exibido + endereço codificado no QR. */
export async function buildTableCardsZip(
  cards: Array<{ label: string; url: string }>,
  onProgress?: (done: number) => void,
): Promise<Blob> {
  // Garante a fonte da marca quando disponível; sem internet cai na fonte do sistema.
  try { await Promise.all([900, 700, 400].map((w) => document.fonts.load(`${w} 40px Poppins`))); } catch { /* fallback */ }

  const files: Record<string, Uint8Array> = {};
  for (let i = 0; i < cards.length; i++) {
    const { label, url } = cards[i];
    let name = cardFileName(label);
    for (let n = 2; files[name]; n++) name = cardFileName(label).replace(/\.png$/, `-${n}.png`);
    files[name] = withDpi(await canvasToPng(drawTableCard(label, url)));
    onProgress?.(i + 1);
  }
  return new Blob([zipSync(files, { level: 6 }) as BlobPart], { type: 'application/zip' });
}
