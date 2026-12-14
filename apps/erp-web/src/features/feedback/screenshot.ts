// Screenshots for feedback (P9-13), without a library: the browser's own screen capture
// (getDisplayMedia — the user picks the tab and can say no) or an image file the user picks.
// Either way the picture is drawn on a canvas, scaled to at most MAX_SIDE px and saved as JPEG,
// lowering the quality until it fits FEEDBACK_SCREENSHOT_MAX_BYTES. Nothing leaves the browser
// until the user presses Send.
import { FEEDBACK_SCREENSHOT_MAX_BYTES } from '@nexus/contracts';

export const MAX_SIDE = 1600;
const QUALITIES = [0.85, 0.7, 0.55, 0.4, 0.3];

export interface Screenshot {
  mime: 'image/jpeg';
  /** Base64 without the data: prefix. */
  data: string;
  /** A data: URL for the preview (allowed by the CSP's img-src). */
  preview: string;
}

export class ScreenshotError extends Error {
  constructor(readonly reason: 'unsupported' | 'cancelled' | 'unreadable' | 'tooLarge') {
    super(reason);
  }
}

export function canCaptureScreen(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.mediaDevices?.getDisplayMedia === 'function'
  );
}

/** The scaled size of a w×h picture so that neither side exceeds `max`. */
export function fitWithin(w: number, h: number, max = MAX_SIDE): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

/** Bytes of a base64 string once decoded. */
export function base64Bytes(data: string): number {
  const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
  return (data.length / 4) * 3 - padding;
}

function encode(source: CanvasImageSource, w: number, h: number): Screenshot {
  const { width, height } = fitWithin(w, h);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new ScreenshotError('unreadable');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(source, 0, 0, width, height);
  for (const q of QUALITIES) {
    const url = canvas.toDataURL('image/jpeg', q);
    const data = url.slice(url.indexOf(',') + 1);
    if (base64Bytes(data) <= FEEDBACK_SCREENSHOT_MAX_BYTES)
      return { mime: 'image/jpeg', data, preview: url };
  }
  throw new ScreenshotError('tooLarge');
}

/** One frame of a tab or screen the user shares; the share stops right after. */
export async function captureScreen(): Promise<Screenshot> {
  if (!canCaptureScreen()) throw new ScreenshotError('unsupported');
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: false,
      // Chrome offers "this tab" first; other browsers ignore it.
      preferCurrentTab: true,
    } as DisplayMediaStreamOptions);
  } catch {
    throw new ScreenshotError('cancelled');
  }
  const video = document.createElement('video');
  try {
    video.muted = true;
    video.srcObject = stream;
    await video.play();
    // Let the picker's own overlay disappear before taking the frame.
    await new Promise((r) => setTimeout(r, 400));
    return encode(video, video.videoWidth, video.videoHeight);
  } finally {
    for (const track of stream.getTracks()) track.stop();
    video.srcObject = null;
  }
}

/** An image file the user picked (any format the browser can draw). */
export async function readImageFile(file: File): Promise<Screenshot> {
  if (!file.type.startsWith('image/')) throw new ScreenshotError('unreadable');
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new ScreenshotError('unreadable');
  }
  try {
    return encode(bitmap, bitmap.width, bitmap.height);
  } finally {
    bitmap.close();
  }
}
