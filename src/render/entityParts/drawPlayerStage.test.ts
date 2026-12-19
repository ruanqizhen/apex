import { describe, it, expect } from 'vitest';
import { getPlayerStage, getPlayerStageSpecies, getPlayerStageHue, getPlayerLook, getMorphLevel, PLAYER_STAGE_NAMES } from './drawPlayerStage';
import { getSpecies } from '../fishSpecies';
import { EntityType } from '../../engine/types';

const base = getSpecies(EntityType.Player, 0);

describe('getPlayerStage', () => {
  it('maps levels to the five stages on the existing 2-level milestones', () => {
    expect(getPlayerStage(0)).toBe(0);
    expect(getPlayerStage(1)).toBe(0);
    expect(getPlayerStage(2)).toBe(1);
    expect(getPlayerStage(3)).toBe(1);
    expect(getPlayerStage(4)).toBe(2);
    expect(getPlayerStage(5)).toBe(2);
    expect(getPlayerStage(6)).toBe(3);
    expect(getPlayerStage(7)).toBe(3);
    expect(getPlayerStage(8)).toBe(4);
    expect(getPlayerStage(15)).toBe(4);
  });

  it('has a name for every stage', () => {
    expect(PLAYER_STAGE_NAMES).toEqual(['小蝌蚪', '鱼宝宝', '青年鱼', '深海掠食者', '利维坦']);
  });
});

describe('getPlayerStageSpecies', () => {
  it('leaves the tadpole stage untouched', () => {
    expect(getPlayerStageSpecies(base, 0)).toBe(base);
    expect(getPlayerStageSpecies(base, 1)).toBe(base);
  });

  it('baby fry is rounder, with a much bigger eye and a fan tail', () => {
    const fry = getPlayerStageSpecies(base, 2);
    expect(fry.bodyAspect).toBeLessThan(base.bodyAspect);
    expect(fry.eyeSize).toBeGreaterThan(base.eyeSize);
    expect(fry.tailShape).toBe('fan');
  });

  it('each later stage gets longer, smaller-eyed and sharper-tailed than the fry', () => {
    const fry = getPlayerStageSpecies(base, 4); // Lvl 2/3 是蝌蚪系外观，4 级起鱼形
    const juvenile = getPlayerStageSpecies(base, 5);
    const predator = getPlayerStageSpecies(base, 6);
    const leviathan = getPlayerStageSpecies(base, 8);
    expect(juvenile.bodyAspect).toBeGreaterThan(fry.bodyAspect);
    expect(predator.bodyAspect).toBeGreaterThan(juvenile.bodyAspect);
    expect(leviathan.bodyAspect).toBeGreaterThan(predator.bodyAspect);
    expect(predator.eyeSize).toBeLessThan(fry.eyeSize);
    expect(predator.tailShape).toBe('forked');
    expect(predator.eyeColor).not.toBe(base.eyeColor);
    expect(leviathan.tailSize).toBeGreaterThan(predator.tailSize);
  });

  it('does not mutate the base species', () => {
    getPlayerStageSpecies(base, 6);
    expect(base.bodyAspect).toBe(1.5);
    expect(base.eyeSize).toBe(0.18);
    expect(base.tailShape).toBe('crescent');
  });
});

describe('getPlayerStageHue', () => {
  it('hue drifts gradually: pale gold fry, orange-red predator, deep gold leviathan', () => {
    expect(getPlayerStageHue(2)).toBe(44.5);
    expect(getPlayerStageHue(5)).toBe(45.5);
    expect(getPlayerStageHue(7)).toBe(30);
    expect(getPlayerStageHue(9)).toBe(42);
    // 级内插值：相邻整数之间是中间值，不是突变
    expect(getPlayerStageHue(6.5)).toBe(35);
  });
});

describe('per-level look', () => {
  it('interpolates look between level keyframes', () => {
    const at2 = getPlayerLook(2);
    const at25 = getPlayerLook(2.5);
    const at3 = getPlayerLook(3);
    expect(at25.bodyAspect).toBeGreaterThan(at2.bodyAspect);
    expect(at25.bodyAspect).toBeLessThan(at3.bodyAspect);
    expect(at25.finScale).toBeGreaterThan(at2.finScale);
    expect(at25.blush).toBeLessThan(at2.blush);
  });

  it('every level step changes aspect by a similar small amount', () => {
    const steps: number[] = [];
    for (let lvl = 2; lvl < 9; lvl++) {
      steps.push(getPlayerLook(lvl + 1).bodyAspect - getPlayerLook(lvl).bodyAspect);
    }
    for (const step of steps) {
      expect(step).toBeGreaterThan(0.05);
      expect(step).toBeLessThan(0.3); // 2-3 级刻意更接近蝌蚪，3->4 稍大一步追回
    }
  });

  it('features fade in and out gradually instead of popping', () => {
    expect(getPlayerLook(2).blush).toBe(1);
    expect(getPlayerLook(4).blush).toBeGreaterThan(0);
    expect(getPlayerLook(6).blush).toBeGreaterThan(0); // 6 级还留一点腮红作中间态
    expect(getPlayerLook(7).blush).toBe(0);
    expect(getPlayerLook(5).brow).toBeLessThan(getPlayerLook(7).brow);
    expect(getPlayerLook(7).crown).toBe(0);
    expect(getPlayerLook(8).crown).toBeGreaterThan(0);
    expect(getPlayerLook(9).crown).toBe(1);
  });

  it('appearance changes once per level, no within-level morph', () => {
    const player = { evolutionLevel: 1, mass: 183 } as any;
    expect(getMorphLevel(player)).toBe(1);
    player.mass = 400; // 级内吃再多外观也不变
    expect(getMorphLevel(player)).toBe(1);
    player.evolutionLevel = 2;
    expect(getMorphLevel(player)).toBe(2);
  });
});
