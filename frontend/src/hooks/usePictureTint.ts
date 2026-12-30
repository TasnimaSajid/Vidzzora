import { useCallback, useState } from 'react';

export type Rgb = readonly [number, number, number];

const W = 36;
const H = 64;
/** How far in from the left, right and top edge a pixel still counts as background. */
const EDGE = 4;
let canvas: HTMLCanvasElement | null = null;

/** The colour most of a picture's edge has: its background, not the average, which would be mud. */
export function edgeColour(px: Uint8ClampedArray, w: number, h: number, edge: number): Rgb | null {
  const groups = new Map<number, [n: number, r: number, g: number, b: number]>();
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (y >= edge && x >= edge && x < w - edge) continue;
      const i = (y * w + x) * 4;
      if (px[i + 3] < 128) continue;
      const key = ((px[i] >> 5) << 6) | ((px[i + 1] >> 5) << 3) | (px[i + 2] >> 5);
      const g = groups.get(key) ?? [0, 0, 0, 0];
      groups.set(key, [g[0] + 1, g[1] + px[i], g[2] + px[i + 1], g[3] + px[i + 2]]);
    }
  }
  const top = [...groups.values()].sort((a, b) => b[0] - a[0])[0];
  return top ? [Math.round(top[1] / top[0]), Math.round(top[2] / top[0]), Math.round(top[3] / top[0])] : null;
}

const channel = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
/** Black or white, whichever reads better on the colour. One of the two always has a contrast of at least 4.5:1. */
export function inkOn([r, g, b]: Rgb): '#000000' | '#ffffff' {
  const light = 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
  return (light + 0.05) / 0.05 >= 1.05 / (light + 0.05) ? '#000000' : '#ffffff';
}

function sample(source: HTMLImageElement | HTMLVideoElement): Rgb | null {
  canvas ??= document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const c = canvas.getContext('2d', { willReadFrequently: true });
  if (!c) return null;
  try {
    c.drawImage(source, 0, 0, W, H);
    return edgeColour(c.getImageData(0, 0, W, H).data, W, H, EDGE);
  } catch {
    // A picture from another address cannot be read. The tint then stays as it was.
    return null;
  }
}

/** The background colour of the picture on show, to paint the space around it with. */
export function usePictureTint() {
  const [tint, setTint] = useState<Rgb | null>(null);
  const read = useCallback((source: HTMLImageElement | HTMLVideoElement) => {
    const next = sample(source);
    // Frames of one scene differ by a hair, so a colour that is as good as the same is left alone.
    if (next) setTint((now) => (now && now.every((v, i) => Math.abs(v - next[i]) < 6) ? now : next));
  }, []);
  return { tint, setTint, read };
}
