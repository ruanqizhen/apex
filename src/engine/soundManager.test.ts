import { describe, it, expect } from 'vitest';
import { BGM_CHORDS, BGM_CHORD_SECONDS, BGM_MELODY_SCALE, nextMelodyIndex } from './soundManager';

describe('BGM chord pad', () => {
  it('cycles four chords, each a three-note voicing', () => {
    expect(BGM_CHORDS).toHaveLength(4);
    for (const chord of BGM_CHORDS) {
      expect(chord).toHaveLength(3);
    }
    expect(BGM_CHORD_SECONDS).toBe(8);
  });

  it('keeps every pad note in the audible, non-throbbing range', () => {
    // 旧版是 50Hz 次低音嗡鸣；新版最低音也要在普通喇叭能放出的范围，
    // 最高音不超过中音区，避免垫乐抢戏。
    for (const chord of BGM_CHORDS) {
      for (const freq of chord) {
        expect(freq).toBeGreaterThanOrEqual(80);
        expect(freq).toBeLessThanOrEqual(400);
      }
    }
  });

  it('voices each chord low to high', () => {
    for (const chord of BGM_CHORDS) {
      expect(chord[0]).toBeLessThan(chord[1]);
      expect(chord[1]).toBeLessThan(chord[2]);
    }
  });
});

describe('BGM melody', () => {
  it('is an ascending pentatonic scale', () => {
    expect(BGM_MELODY_SCALE).toHaveLength(6);
    for (let i = 1; i < BGM_MELODY_SCALE.length; i++) {
      expect(BGM_MELODY_SCALE[i]).toBeGreaterThan(BGM_MELODY_SCALE[i - 1]);
    }
  });

  it('random walk mostly steps one note, sometimes two, never more', () => {
    const last = BGM_MELODY_SCALE.length - 1;
    for (let prev = 0; prev <= last; prev++) {
      for (let r = 0; r < 1; r += 0.01) {
        const idx = nextMelodyIndex(prev, r);
        expect(idx).toBeGreaterThanOrEqual(0);
        expect(idx).toBeLessThanOrEqual(last);
        expect(Math.abs(idx - prev)).toBeLessThanOrEqual(2);
      }
    }
  });

  it('reflects at the scale boundaries instead of sticking', () => {
    // 最低音再往下走两格 -> 反弹回第 2 格；最高音往上同理
    expect(nextMelodyIndex(0, 0)).toBe(2);
    expect(nextMelodyIndex(BGM_MELODY_SCALE.length - 1, 0.99)).toBe(
      BGM_MELODY_SCALE.length - 3
    );
  });
});
