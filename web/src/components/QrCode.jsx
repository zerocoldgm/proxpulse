import { useMemo } from 'react';
import { encodeQr } from '../../../shared/qrcode.js';

/**
 * QR Code SVG generato localmente al 100% (nessuna chiamata esterna).
 * Sfondo bianco con bordo di quiet-zone da 3 moduli per scansione istantanea anche in tema scuro.
 * @param {{ value: string, size?: number, label?: string }} props
 */
export function QrCode({ value, size = 180, label = 'Codice QR' }) {
  const qr = useMemo(() => {
    try {
      return value ? encodeQr(value) : null;
    } catch {
      return null;
    }
  }, [value]);

  if (!qr) return null;

  const pad = 3;
  const view = qr.size + pad * 2;
  const rects = [];
  for (let r = 0; r < qr.size; r++) {
    for (let c = 0; c < qr.size; c++) {
      if (qr.modules[r][c]) rects.push(`M${c + pad},${r + pad}h1v1h-1z`);
    }
  }

  return (
    <div className="inline-block rounded-2xl border border-line bg-white p-2.5 shadow-sm">
      <svg
        role="img"
        aria-label={label}
        width={size}
        height={size}
        viewBox={`0 0 ${view} ${view}`}
        shapeRendering="crispEdges"
        className="block"
      >
        <rect width={view} height={view} fill="#ffffff" />
        <path d={rects.join('')} fill="#0b1120" />
      </svg>
    </div>
  );
}
