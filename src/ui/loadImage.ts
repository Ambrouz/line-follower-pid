import { chooseTrackScale, estimateLineWidth, maskFromRgba, type TrackAnalysis } from '../core/track';

/** Longest side (px) of the quick first pass used to measure the line width. */
const PROBE_SIDE = 2400;

export interface LoadedTrack {
  name: string;
  width: number;
  height: number;
  /** The image at track resolution, drawn as the track background. */
  image: HTMLCanvasElement;
  analysis: TrackAnalysis;
  /** Measured line width in track px. */
  lineWidth: number;
  /** Original image size in px. */
  sourceWidth: number;
  sourceHeight: number;
}

interface Raster {
  canvas: HTMLCanvasElement;
  analysis: TrackAnalysis;
}

/** Draw the source over white at `scale` and threshold it. */
function rasterize(source: CanvasImageSource, srcW: number, srcH: number, scale: number): Raster {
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
  return { canvas, analysis: maskFromRgba(data, width, height) };
}

/**
 * Built-in tracks load at their native size (their start poses are in those
 * pixels). Uploads are auto-scaled: a quick probe measures the line width,
 * then the image is rasterised so the line is the width the robot is built
 * for. That keeps the detail in big photos and nearby parts of the line from
 * merging under the sensors.
 */
async function fromBlob(blob: Blob, name: string, autoScale: boolean): Promise<LoadedTrack> {
  const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  try {
    const srcW = bitmap.width;
    const srcH = bitmap.height;
    if (!srcW || !srcH) throw new Error('image has no size');

    let scale = 1;
    if (autoScale) {
      const probeScale = Math.min(1, PROBE_SIDE / Math.max(srcW, srcH));
      const probe = rasterize(bitmap, srcW, srcH, probeScale);
      const widthAtSource = estimateLineWidth(probe.analysis.mask) / probeScale;
      scale = chooseTrackScale(srcW, srcH, widthAtSource);
    }

    const { canvas, analysis } = rasterize(bitmap, srcW, srcH, scale);
    return {
      name,
      width: canvas.width,
      height: canvas.height,
      image: canvas,
      analysis,
      lineWidth: estimateLineWidth(analysis.mask),
      sourceWidth: srcW,
      sourceHeight: srcH,
    };
  } finally {
    bitmap.close();
  }
}

export async function loadTrackFromUrl(url: string, name: string): Promise<LoadedTrack> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return fromBlob(await res.blob(), name, false);
}

export async function loadTrackFromFile(file: File): Promise<LoadedTrack> {
  if (!file.type.startsWith('image/')) throw new Error(`${file.name} is not an image`);
  return fromBlob(file, file.name, true);
}
