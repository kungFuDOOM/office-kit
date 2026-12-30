import { describe, expect, it } from 'vitest';
import { cameraAxis, pickScale } from '../src/render/camera';

describe('camera', () => {
  it('centers rooms smaller than the view', () => {
    expect(cameraAxis(50, 300, 100)).toBe(-100);
  });

  it('follows the focus and stops at the room edges', () => {
    expect(cameraAxis(500, 200, 1000)).toBe(400);
    expect(cameraAxis(10, 200, 1000)).toBe(0);
    expect(cameraAxis(990, 200, 1000)).toBe(800);
  });

  it('uses whole number zoom that keeps characters large on phones', () => {
    const phones: [number, number, number][] = [
      [667, 375, 2],
      [844, 390, 3],
      [932, 430, 3],
    ];
    for (const [w, h, dpr] of phones) {
      const scale = pickScale(w * dpr, h * dpr, 32, true);
      expect(Number.isInteger(scale)).toBe(true);
      expect((48 * scale) / dpr).toBeGreaterThanOrEqual(60);
    }
    expect(pickScale(1920, 1080, 32, false)).toBe(3);
    expect(pickScale(200, 100, 32, false)).toBe(1);
  });
});
