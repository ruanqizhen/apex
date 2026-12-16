// src/engine/systems/comboFrenzySystem.ts

import { WorldState, ParticleEvent, Player } from '../types';
import { GAME_CONFIG } from '../../config/gameConfig';
import { SoundManager } from '../soundManager';

// 连击衰减开始时间：UI 倒计时和本系统共用同一规则，避免两边口径不一致。
export function getComboDecayStartMs(player: Pick<Player, 'mutations' | 'evolutionLevel'>): number {
  const hasComboGuard = player.mutations.some((m) => m.id === 'mut_combo_guard');
  // 连击守护把衰减窗口延长到与新手期相同的 5000ms
  if (hasComboGuard) return GAME_CONFIG.COMBO_DECAY_START_EARLY_MS;
  if (player.evolutionLevel <= 1) return GAME_CONFIG.COMBO_DECAY_START_EARLY_MS;
  return GAME_CONFIG.COMBO_DECAY_START_MS;
}

// 距上次进食 elapsedMs 时应扣除的连击层数：到达衰减窗口的瞬间
// （elapsed == decayStart）扣第一层，之后每 COMBO_DECAY_RATE_MS 扣一层。
// 之前是 floor((elapsed-decayStart)/500)，elapsed==decayStart 时为 0，
// 第一步晚了 500ms，与 UI 倒计时口径差半秒。
export function getComboDecaySteps(elapsedMs: number, decayStartMs: number): number {
  if (elapsedMs < decayStartMs) return 0;
  return Math.floor((elapsedMs - decayStartMs) / GAME_CONFIG.COMBO_DECAY_RATE_MS) + 1;
}

export function comboFrenzySystem(
  state: WorldState,
  emitParticle: (p: Omit<ParticleEvent, 'id' | 'createdAt'>) => void
) {
  const player = state.player;
  if (!player.isAlive) return;

  const clock = state.logicalClockMs;

  // 1. 检查 Frenzy 是否激活中
  if (player.frenzyUntil !== null) {
    if (clock >= player.frenzyUntil) {
      // 狂热时间结束，重置 comboCount，重置 frenzyUntil
      player.frenzyUntil = null;
      player.comboCount = 0;
    }
    return; // 狂热期间 comboCount 不会衰减
  }

  // 2. 检查是否触发狂热 (comboCount 达到 15)
  if (player.comboCount >= GAME_CONFIG.COMBO_MAX) {
    // 获取狂热延续突变层数 (若拥有则持续 7000ms，否则 5000ms)
    const hasFrenzyExtend = player.mutations.some(m => m.id === 'mut_frenzy_extend');
    const duration = hasFrenzyExtend ? 7000 : GAME_CONFIG.FRENZY_DURATION_MS;

    player.frenzyUntil = clock + duration;

    // 播放狂热模式触发音效
    SoundManager.playFrenzyTrigger();

    // 触发连击狂热全屏闪光/光环粒子
    emitParticle({
      kind: 'combo_flash',
      position: { ...player.position },
      ttlMs: 700,
      meta: {
        radius: player.radius * 6.0
      }
    });
    return;
  }

  // 3. 处理 combo 衰减 (PRD 5.3)
  if (player.comboCount > 0) {
    const decayStart = getComboDecayStartMs(player);

    const elapsed = clock - player.comboLastEatAt;
    const decaySteps = getComboDecaySteps(elapsed, decayStart);

    if (decaySteps > 0) {
      player.comboCount = Math.max(0, player.comboCount - decaySteps);

      // 把 comboLastEatAt 向前推进已扣除的步数对应的时长，
      // 下一步正好在 COMBO_DECAY_RATE_MS 后触发，不重复扣也不跳步。
      player.comboLastEatAt += decaySteps * GAME_CONFIG.COMBO_DECAY_RATE_MS;
    }
  }
}
