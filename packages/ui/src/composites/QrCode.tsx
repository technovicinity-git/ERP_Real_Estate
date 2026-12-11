// QR code (e.g. the TOTP enrollment link, 09 §1). Always dark modules on a white quiet zone,
// in light and dark themes alike: scanners need that contrast. Drawn as one SVG path, so it
// stays sharp at any size. Exposed as an image with a text alternative (`label`); the same
// information must also be offered as text next to it (e.g. the setup key).
import { useMemo } from 'react';
import { encode } from 'uqr';

import { cn } from '../lib/cn.js';

export interface QrCodeProps {
  /** The encoded text, e.g. an `otpauth://` URI. */
  value: string;
  /** Text alternative, e.g. "QR code to add Nexus ERP to your authenticator app". */
  label: string;
  /** Rendered width and height in CSS pixels. Default 192. */
  size?: number;
  className?: string;
}

export function QrCode({ value, label, size = 192, className }: QrCodeProps) {
  const { path, modules } = useMemo(() => {
    // Medium error correction; border 4 = the quiet zone the QR specification asks for.
    const qr = encode(value, { ecc: 'M', border: 4 });
    let d = '';
    qr.data.forEach((row, y) => {
      row.forEach((dark, x) => {
        if (dark) d += `M${x} ${y}h1v1h-1z`;
      });
    });
    return { path: d, modules: qr.size };
  }, [value]);

  return (
    <svg
      role="img"
      aria-label={label}
      data-slot="qr-code"
      viewBox={`0 0 ${modules} ${modules}`}
      width={size}
      height={size}
      shapeRendering="crispEdges"
      className={cn('rounded-md bg-white', className)}
    >
      <rect width={modules} height={modules} fill="#ffffff" />
      <path d={path} fill="#000000" />
    </svg>
  );
}
