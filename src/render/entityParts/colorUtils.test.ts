import { describe, it, expect } from 'vitest';
import { hexToRgba, darkenColor, lightenColor } from './colorUtils';

describe('hexToRgba', () => {
  it('converts 6-digit hex', () => {
    expect(hexToRgba('#ff7f32', 0.5)).toBe('rgba(255, 127, 50, 0.5)');
  });

  it('expands 3-digit hex', () => {
    expect(hexToRgba('#f80', 1)).toBe('rgba(255, 136, 0, 1)');
  });

  it('respects 8-digit hex alpha (multiplies)', () => {
    // #ff000080 的 alpha 约 0.502，再乘 0.5 约 0.251
    const out = hexToRgba('#ff000080', 0.5);
    expect(out).toMatch(/^rgba\(255, 0, 0, 0\.25/);
  });

  it('applies alpha to rgba input instead of ignoring it (squid fin color)', () => {
    // 乌贼 finColor 是 rgba，finAlpha 之前完全不生效
    expect(hexToRgba('rgba(6, 182, 212, 0.7)', 0.85)).toBe('rgba(6, 182, 212, 0.595)');
  });

  it('returns unparseable colors unchanged', () => {
    expect(hexToRgba('not-a-color', 0.5)).toBe('not-a-color');
  });
});

describe('darkenColor / lightenColor', () => {
  it('darkens 6-digit hex', () => {
    expect(darkenColor('#808080', 10)).toBe('#676767'); // 128 - round(2.55*10)=25 -> 103=0x67
  });

  it('expands 3-digit hex before darkening', () => {
    // #888 = rgb(136,136,136)，darken 0 应原样等值
    expect(darkenColor('#888', 0)).toBe('#888888');
    expect(lightenColor('#888', 0)).toBe('#888888');
  });

  it('actually adjusts rgba input and preserves alpha', () => {
    const out = darkenColor('rgba(100, 150, 200, 0.7)', 10);
    expect(out).toBe('rgba(75, 125, 175, 0.7)');
  });

  it('supports fractional and negative hsl hue', () => {
    expect(darkenColor('hsl(45.5, 80%, 50%)', 10)).toBe('hsl(45.5, 80%, 40%)');
    expect(lightenColor('hsl(-30, 80%, 50%)', 10)).toBe('hsl(-30, 80%, 60%)');
  });

  it('preserves hsla alpha', () => {
    expect(darkenColor('hsla(200, 80%, 50%, 0.5)', 10)).toBe('hsla(200, 80%, 40%, 0.5)');
  });

  it('returns original color on parse failure instead of black/white', () => {
    expect(darkenColor('garbage', 20)).toBe('garbage');
    expect(lightenColor('garbage', 20)).toBe('garbage');
  });

  it('clamps at black and white', () => {
    expect(darkenColor('#102030', 100)).toBe('#000000');
    expect(lightenColor('#e0d0c0', 100)).toBe('#ffffff');
  });
});

describe('cache', () => {
  it('returns consistent results on repeated calls', () => {
    const a = darkenColor('#3a6ea5', 15);
    const b = darkenColor('#3a6ea5', 15);
    expect(a).toBe(b);
    const c = hexToRgba('#3a6ea5', 0.3);
    const d = hexToRgba('#3a6ea5', 0.3);
    expect(c).toBe(d);
  });
});
