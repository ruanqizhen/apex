import { describe, it, expect } from 'vitest';
import { evolutionSystem } from './evolutionSystem';
import { WorldState, EntityType, Player } from '../types';
import { SpatialHashGridImpl } from '../spatialHash';
import { getRadiusFromMass, getLevelUpThreshold } from '../../config/gameConfig';

function createMockState(status: WorldState['status']): WorldState {
  const player: Player = {
    id: 'player',
    type: EntityType.Player,
    position: { x: 0, y: 0 },
    velocity: { x: 0, y: 0 },
    facing: 0,
    // 质量已够升到 Lvl 1
    mass: getLevelUpThreshold(1),
    radius: getRadiusFromMass(getLevelUpThreshold(1)),
    isAlive: true,
    poolIndex: -1,
    baseSpeed: 3.5,
    isDashing: true,
    dashHeldMs: 0,
    comboCount: 0,
    comboLastEatAt: 0,
    frenzyUntil: null,
    mutations: [],
    evolutionLevel: 0,
    isInvulnerableUntil: null,
    lastRehashRadius: getRadiusFromMass(getLevelUpThreshold(1)),
    magnetUntil: null,
    shieldActive: false,
    inkCooldownUntil: null,
  };
  return {
    status,
    logicalClockMs: 10000,
    player,
    entities: new Map(),
    spatialHash: new SpatialHashGridImpl(20),
    particles: [],
    camera: { position: { x: 0, y: 0 }, scale: 1, targetScale: 1 },
    pendingEvolutionChoices: null,
    upgradeAnimationTimer: null,
    upgradeAnimationType: null,
    upgradeOriginalLevel: 0,
    killCamUntil: null,
    deathCinematic: null,
    currents: [],
    stats: { totalEaten: 0, maxMassReached: player.mass, survivalMs: 0 },
    muted: false,
  };
}

describe('evolutionSystem', () => {
  it('游玩中质量够时进选卡，并清掉冲刺状态', () => {
    const state = createMockState('playing');
    evolutionSystem(state);
    expect(state.status).toBe('paused_evolution');
    expect(state.pendingEvolutionChoices?.length).toBeGreaterThan(0);
    expect(state.player.isDashing).toBe(false);
  });

  it('被咬死同一 tick 不取消死亡：death_animation 时不触发升级', () => {
    // consumptionSystem 先把状态切到 death_animation，isAlive 要到
    // 死亡动画结束才置 false；此时质量够升级也不能把死亡覆盖成选卡。
    const state = createMockState('death_animation');
    evolutionSystem(state);
    expect(state.status).toBe('death_animation');
    expect(state.pendingEvolutionChoices).toBeNull();
  });

  it('非游玩状态（暂停/过场）不触发升级', () => {
    for (const status of ['paused', 'upgrade_animation', 'paused_evolution'] as const) {
      const state = createMockState(status);
      evolutionSystem(state);
      expect(state.status).toBe(status);
      expect(state.pendingEvolutionChoices).toBeNull();
    }
  });
});
