import { expect, test } from 'vitest';
import { edgeColour, inkOn } from './usePictureTint';

const paint = (w: number, h: number, at: (x: number, y: number) => number[]) =>
  new Uint8ClampedArray(Array.from({ length: w * h }, (_, i) => [...at(i % w, Math.floor(i / w)), 255]).flat());

test('takes the background, not the figure in the middle', () => {
  const px = paint(36, 64, (x) => (x > 8 && x < 28 ? [0, 0, 0] : [255, 225, 30]));
  expect(edgeColour(px, 36, 64, 4)).toEqual([255, 225, 30]);
});

test('takes the larger of two backgrounds instead of mixing them', () => {
  const px = paint(36, 64, (_, y) => (y < 16 ? [70, 180, 230] : [255, 140, 40]));
  expect(edgeColour(px, 36, 64, 4)).toEqual([255, 140, 40]);
});

test('words on the colour stay readable', () => {
  expect(inkOn([255, 225, 30])).toBe('#000000');
  expect(inkOn([18, 23, 48])).toBe('#ffffff');
});
