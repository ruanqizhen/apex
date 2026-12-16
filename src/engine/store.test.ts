import { describe, it, expect, vi, beforeEach } from 'vitest';

// store 会调 SoundManager 播音；Node 环境没有 window/AudioContext，整体 mock 掉
vi.mock('./soundManager', () => ({
  SoundManager: {
    playClick: vi.fn(),
    playLevelUp: vi.fn(),
    playItemPickup: vi.fn(),
    playGameOver: vi.fn(),
    playInkSkill: vi.fn(),
    setMuted: vi.fn(),
    updateDashSound: vi.fn(),
    resumeContext: vi.fn(),
  },
}));

import { gameStore } from './store';
import { GAME_CONFIG, getLevelUpThreshold } from '../config/gameConfig';

describe('store 状态机修复', () => {
  beforeEach(() => {
    gameStore.setState({
      status: 'playing',
      logicalClockMs: 10000,
      pendingEvolutionChoices: null,
      player: {
        ...gameStore.getState().player,
        isDashing: false,
        evolutionLevel: 0,
        mass: GAME_CONFIG.INITIAL_MASS,
        mutations: [],
      },
    });
  });

  it('setDashing(false) 在选卡状态也生效（松手不被吞）', () => {
    gameStore.setState({
      status: 'paused_evolution',
      player: { ...gameStore.getState().player, isDashing: true },
    });
    gameStore.getState().actions.setDashing(false);
    expect(gameStore.getState().player.isDashing).toBe(false);
  });

  it('setDashing(true) 在非游玩状态不生效', () => {
    gameStore.setState({ status: 'paused_evolution' });
    gameStore.getState().actions.setDashing(true);
    expect(gameStore.getState().player.isDashing).toBe(false);
  });

  it('冲刺下限按等级：高等级质量低于阈值一半时禁止冲刺', () => {
    // Lvl 2 阈值 408，下限 204；质量 150 虽高于初始下限 50，仍不许冲刺
    gameStore.setState({
      player: {
        ...gameStore.getState().player,
        evolutionLevel: 2,
        mass: getLevelUpThreshold(2) * 0.4,
      },
    });
    gameStore.getState().actions.setDashing(true);
    expect(gameStore.getState().player.isDashing).toBe(false);

    gameStore.setState({
      player: { ...gameStore.getState().player, mass: getLevelUpThreshold(2) },
    });
    gameStore.getState().actions.setDashing(true);
    expect(gameStore.getState().player.isDashing).toBe(true);
  });

  it('applyMutation 拒绝不在待选列表里的卡（不白白消耗升级）', () => {
    const card = GAME_CONFIG.MUTATION_POOL[0];
    const other = GAME_CONFIG.MUTATION_POOL[1];
    gameStore.setState({
      status: 'paused_evolution',
      pendingEvolutionChoices: [card],
    });
    gameStore.getState().actions.applyMutation(other.id);
    expect(gameStore.getState().status).toBe('paused_evolution');
    expect(gameStore.getState().player.evolutionLevel).toBe(0);
    expect(gameStore.getState().player.mutations).toHaveLength(0);
  });

  it('applyMutation 选待选卡正常升级并清冲刺', () => {
    const card = GAME_CONFIG.MUTATION_POOL[0];
    gameStore.setState({
      status: 'paused_evolution',
      pendingEvolutionChoices: [card],
      player: { ...gameStore.getState().player, isDashing: true },
    });
    gameStore.getState().actions.applyMutation(card.id);
    const s = gameStore.getState();
    expect(s.status).toBe('playing'); // Lvl 0->1 不是大突破
    expect(s.player.evolutionLevel).toBe(1);
    expect(s.player.isDashing).toBe(false);
    expect(s.player.mutations).toEqual([{ id: card.id, stacks: 1 }]);
    expect(s.pendingEvolutionChoices).toBeNull();
  });
});
