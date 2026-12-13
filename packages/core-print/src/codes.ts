// QR codes and Code 128 barcodes as inline SVG for print templates (03 §11 `qr`, `barcode`) —
// no network, no scripts; the PDF keeps them as vectors.
import { encode } from 'uqr';

const escape = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

/** QR code (ECC M) as an SVG; `sizeMm` is the printed width. */
export function qrSvg(text: string, sizeMm = 24): string {
  const qr = encode(text, { ecc: 'M', border: 2 });
  const n = qr.size;
  let path = '';
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) if (qr.data[y]![x]) path += `M${x} ${y}h1v1h-1z`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" class="qr" role="img" aria-label="${escape(text)}" viewBox="0 0 ${n} ${n}" width="${sizeMm}mm" height="${sizeMm}mm" shape-rendering="crispEdges"><rect width="${n}" height="${n}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
}

// Code 128 patterns (bar/space widths) for values 0–106.
const PATTERNS = [
  '212222',
  '222122',
  '222221',
  '121223',
  '121322',
  '131222',
  '122213',
  '122312',
  '132212',
  '221213',
  '221312',
  '231212',
  '112232',
  '122132',
  '122231',
  '113222',
  '123122',
  '123221',
  '223211',
  '221132',
  '221231',
  '213212',
  '223112',
  '312131',
  '311222',
  '321122',
  '321221',
  '312212',
  '322112',
  '322211',
  '212123',
  '212321',
  '232121',
  '111323',
  '131123',
  '131321',
  '112313',
  '132113',
  '132311',
  '211313',
  '231113',
  '231311',
  '112133',
  '112331',
  '132131',
  '113123',
  '113321',
  '133121',
  '313121',
  '211331',
  '231131',
  '213113',
  '213311',
  '213131',
  '311123',
  '311321',
  '331121',
  '312113',
  '312311',
  '332111',
  '314111',
  '221411',
  '431111',
  '111224',
  '111422',
  '121124',
  '121421',
  '141122',
  '141221',
  '112214',
  '112412',
  '122114',
  '122411',
  '142112',
  '142211',
  '241211',
  '221114',
  '413111',
  '241112',
  '134111',
  '111242',
  '121142',
  '121241',
  '114212',
  '124112',
  '124211',
  '411212',
  '421112',
  '421211',
  '212141',
  '214121',
  '412121',
  '111143',
  '111341',
  '131141',
  '114113',
  '114311',
  '411113',
  '411311',
  '113141',
  '114131',
  '311141',
  '411131',
  '211412',
  '211214',
  '211232',
  '2331112',
];
const START_B = 104;
const STOP = 106;

/** Code 128 (set B: printable ASCII) as an SVG with the text below. */
export function barcodeSvg(text: string, heightMm = 12): string {
  const clean = [...text].filter((c) => c >= ' ' && c <= '~').join('');
  const values = [START_B, ...[...clean].map((c) => c.charCodeAt(0) - 32)];
  const checksum = values.reduce((sum, v, i) => sum + v * (i === 0 ? 1 : i), 0) % 103;
  const codes = [...values, checksum, STOP];
  let x = 10; // quiet zone
  let bars = '';
  for (const code of codes) {
    const widths = PATTERNS[code]!.split('').map(Number);
    widths.forEach((w, i) => {
      if (i % 2 === 0) bars += `M${x} 0h${w}v40h-${w}z`;
      x += w;
    });
  }
  const width = x + 10;
  return `<svg xmlns="http://www.w3.org/2000/svg" class="barcode" role="img" aria-label="${escape(clean)}" viewBox="0 0 ${width} 52" height="${heightMm}mm" preserveAspectRatio="xMinYMid meet"><rect width="${width}" height="52" fill="#fff"/><path d="${bars}" fill="#000"/><text x="${width / 2}" y="50" font-size="9" text-anchor="middle" font-family="monospace">${escape(clean)}</text></svg>`;
}
