import { maskFromRgba, type TrackAnalysis } from '../core/track';

/** Every track is rescaled so its longest side is this many px (world units). */
export const TRACK_SIZE = 900;

export interface LoadedTrack {
  name: string;
  width: number;
  height: number;
  /** The rescaled image, drawn as the track background. */
  image: HTMLCanvasElement;
  analysis: TrackAnalysis;
}

/**
 * Normalise any image to TRACK_SIZE on its longest side (so the robot is a
 * sensible size on photos and small drawings alike), paint it over white,
 * then run the pure thresholding pipeline on its pixels.
 */
function analyse(source: CanvasImageSource, srcW: number, srcH: number, name: string): LoadedTrack {
  if (!srcW || !srcH) throw new Error('Image has no size');
  const scale = TRACK_SIZE / Math.max(srcW, srcH);
  const width = Math.max(1, Math.round(srcW * scale));
  const height = Math.max(1, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('2D canvas not available');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, width, height);

  const { data } = ctx.getImageData(0, 0, width, height);
  return { name, width, height, image: canvas, analysis: maskFromRgba(data, width, height) };
}

async function fromBlob(blob: Blob, name: string): Promise<LoadedTrack> {
  const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  try {
    return analyse(bitmap, bitmap.width, bitmap.height, name);
  } finally {
    bitmap.close();
  }
}

export async function loadTrackFromUrl(url: string, name: string): Promise<LoadedTrack> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not load ${url} (${res.status})`);
  return fromBlob(await res.blob(), name);
}

export async function loadTrackFromFile(file: File): Promise<LoadedTrack> {
  if (!file.type.startsWith('image/')) throw new Error(`${file.name} is not an image`);
  return fromBlob(file, file.name);
}
