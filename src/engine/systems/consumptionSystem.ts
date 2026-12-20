// src/engine/systems/consumptionSystem.ts

import { WorldState, EntityType, AIEntity, ParticleEvent, ItemType, AIState } from '../types';
import { GAME_CONFIG } from '../../config/gameConfig';
import { EntityPool } from '../entityPool';
import { getSpecies } from '../../render/fishSpecies';
import { SoundManager } from '../soundManager';
import { parseColorToRgb } from '../math';

let gemIdCounter = 0;

export function consumptionSystem(
  state: WorldState,
  pool: EntityPool,
  emitParticle: (p: Omit<ParticleEvent, 'id' | 'createdAt'>) => void
) {
  const player = state.player;
  if (!player.isAlive) return;

  const clock = state.logicalClockMs;

  // 1. 获取吞噬判定半径乘数 (深渊巨口突变: 每层 +20%，乘算)
  const engulfStacks = player.mutations.find(m => m.id === 'mut_engulf')?.stacks || 0;
  let eatEngulfMultiplier = Math.pow(1.2, engulfStacks);

  // 狂热模式下判定半径 ×1.5
  const isFrenzy = player.frenzyUntil !== null && player.frenzyUntil > clock;
  if (isFrenzy) {
    eatEngulfMultiplier *= GAME_CONFIG.FRENZY_EAT_RADIUS_MULTIPLIER;
  }

  // 2. 收集所有与玩家可能接触的实体
  // 查询半径要覆盖最大判定距离：狂热时可吃 reach = player.radius*1.5 + entity.radius，
  // 掠食者半径可达玩家约 2.5 倍，致命 reach = player.radius + 2.5*player.radius；
  // 空间哈希只按实体中心存格子，查太小会漏掉中心在包围盒外的大鱼。
  const nearbyIds = state.spatialHash.queryNearby(player.position, player.radius * 4.5);

  const eatableCandidates: AIEntity[] = [];
  const lethalPredators: AIEntity[] = [];

  for (let i = 0; i < nearbyIds.length; i++) {
    const entity = state.entities.get(nearbyIds[i]);
    if (!entity || !entity.isAlive) continue;

    const dist = Math.hypot(entity.position.x - player.position.x, entity.position.y - player.position.y);
    // 巨口/狂热乘数放大的是玩家的吞噬半径；致命判定不吃乘数，
    // 否则狂热时掠食者隔更远就能咬死玩家，与突变描述相反。
    const eatReach = player.radius * eatEngulfMultiplier + entity.radius;
    const lethalReach = player.radius + entity.radius;

    if (player.evolutionLevel <= 1) {
      if (entity.type === EntityType.Plankton || entity.type === EntityType.Item) {
        if (dist < eatReach) eatableCandidates.push(entity);
      } else if (entity.type === EntityType.Prey || entity.type === EntityType.Competitor || entity.type === EntityType.Predator) {
        if (dist < lethalReach) lethalPredators.push(entity);
      }
    } else {
      // Prey 与竞品/掠食者同口径：比玩家大就吃不动；
      // Plankton/Item/Gem 无条件可吃。
      const isEatable =
        entity.type === EntityType.Gem ||
        entity.type === EntityType.Plankton ||
        entity.type === EntityType.Item ||
        entity.radius <= player.radius;
      if (isEatable) {
        if (dist < eatReach) eatableCandidates.push(entity);
      } else if (entity.type === EntityType.Predator && player.radius < entity.radius * GAME_CONFIG.PREDATOR_LETHAL_THRESHOLD) {
        if (dist < lethalReach) lethalPredators.push(entity);
      }
    }
  }

  // 3. 按半径从小到大排序依次结算
  eatableCandidates.sort((a, b) => a.radius - b.radius);

  for (let i = 0; i < eatableCandidates.length; i++) {
    const entity = eatableCandidates[i];
    if (!entity.isAlive) continue;

    const dist = Math.hypot(entity.position.x - player.position.x, entity.position.y - player.position.y);
    const reach = player.radius * eatEngulfMultiplier + entity.radius;

    if (dist < reach) {
      entity.isAlive = false;

      if (entity.type === EntityType.Item) {
        SoundManager.playItemPickup();
        if (entity.itemType === ItemType.Magnet) {
          player.magnetUntil = clock + 10000;
        } else if (entity.itemType === ItemType.Freeze) {
          state.entities.forEach((e) => {
            if (e.isAlive && e.type !== EntityType.Item && e.type !== EntityType.Gem) {
              e.frozenUntil = clock + 5000;
            }
          });
          emitParticle({
            kind: 'freeze_wave',
            position: { ...player.position },
            ttlMs: 600,
            meta: {
              radius: player.radius * 8.0
            }
          });
        } else if (entity.itemType === ItemType.Shield) {
          player.shieldActive = true;
        }

        emitParticle({
          kind: 'item_pickup',
          position: { ...entity.position },
          ttlMs: 500,
          meta: {
            colorType: entity.itemType === ItemType.Magnet ? 0 : entity.itemType === ItemType.Freeze ? 1 : 2
          }
        });
      } else if (entity.type === EntityType.Gem) {
        SoundManager.playItemPickup();
        const gemMass = entity.gemValue || 0;
        player.mass += gemMass;
        if (player.mass > state.stats.maxMassReached) {
          state.stats.maxMassReached = player.mass;
        }
        emitParticle({
          kind: 'gem_pickup',
          position: { ...entity.position },
          ttlMs: 600,
          meta: {
            radius: entity.radius * 2,
            gemValue: gemMass
          }
        });
      } else {
        if (entity.type === EntityType.Plankton) {
          SoundManager.playBitePlankton();
        } else {
          SoundManager.playGulp();
        }

        const gutStacks = player.mutations.find(m => m.id === 'mut_efficient_gut')?.stacks || 0;
        const efficiency = GAME_CONFIG.EAT_EFFICIENCY * (1.0 + 0.1 * gutStacks);

        // 转化率（2026-12-18 后期均衡）：食物大小随玩家等比缩放，
        // 不压转化率的话质量是指数增长、后期几秒升一级。
        // 猎物 0.13、竞品 0.07、掠食者 0.25（旧值 0.30/0.15/1.0；
        // 掠食者旧版全额转化，旧生成的大鱼被玩家长大后反吃，
        // 一条就涨一倍多，是雪球失控的主因）。浮游生物全额，
        // 前两级节奏不变。
        let massGain = entity.mass * efficiency;
        if (entity.type === EntityType.Competitor) {
          massGain *= 0.10; // 生态互吃后竞品更肥也更难抓，转化略升
        } else if (entity.type === EntityType.Prey) {
          massGain *= 0.18; // 生态竞争食物，玩家转化略升补偿
        } else if (entity.type === EntityType.Predator) {
          massGain *= 0.25;
        }
        player.mass += massGain;

        player.comboCount = Math.min(GAME_CONFIG.COMBO_MAX, player.comboCount + 1);
        player.comboLastEatAt = clock;

        state.stats.totalEaten += 1;
        if (player.mass > state.stats.maxMassReached) {
          state.stats.maxMassReached = player.mass;
        }

        const species = getSpecies(entity.type, entity.speciesIndex ?? 0);
        const { r: colorR, g: colorG, b: colorB } = parseColorToRgb(species.bodyColor);

        emitParticle({
          kind: 'eat_burst',
          position: { ...entity.position },
          ttlMs: 400 + Math.random() * 200,
          meta: {
            radius: entity.radius,
            colorR,
            colorG,
            colorB
          }
        });

        emitParticle({
          kind: 'eaten_prey',
          position: { ...entity.position },
          ttlMs: 250,
          meta: {
            radius: entity.radius,
            colorR,
            colorG,
            colorB,
            facing: entity.facing
          }
        });

        // 经验宝石掉落
        const isBigKill = entity.type === EntityType.Competitor ||
          (entity.type === EntityType.Predator && entity.radius <= player.radius);
        if (isBigKill && player.evolutionLevel >= 2) {
          const gemRadius = Math.max(4, entity.radius * 0.3);
          const gemMassValue = entity.mass * 0.10; // 宝石同为转化的一部分，旧值 0.3 与竞品/掠食者转化一起下调
          const gemEntity = pool.acquireAIEntity();
          const gemId = `gem_${gemIdCounter++}`;
          gemEntity.id = gemId;
          gemEntity.type = EntityType.Gem;
          gemEntity.position = { ...entity.position };
          gemEntity.velocity = { x: 0, y: 0 };
          gemEntity.facing = 0;
          gemEntity.mass = Math.PI * gemRadius * gemRadius;
          gemEntity.radius = gemRadius;
          gemEntity.isAlive = true;
          gemEntity.aiState = AIState.Idle;
          gemEntity.perceptionRadius = 0;
          gemEntity.baseSpeed = 0;
          gemEntity.wanderTarget = { x: 0, y: 0 };
          gemEntity.targetEntityId = null;
          gemEntity.speciesIndex = 0;
          gemEntity.itemType = undefined;
          gemEntity.flockId = undefined;
          gemEntity.gemValue = gemMassValue;
          gemEntity.ttlUntil = clock + 8000;
          state.entities.set(gemId, gemEntity);
          state.spatialHash.insert(gemEntity);
        }

        // 击杀特写
        if (isBigKill && state.killCamUntil === null) {
          state.killCamUntil = clock + 300;
        }
      }

      // 从地图与空间哈希中回收
      state.spatialHash.remove(entity);
      state.entities.delete(entity.id);
      pool.releaseAIEntity(entity);
    }
  }

  // 4. 增长检测与重哈希
  if (player.radius > player.lastRehashRadius * 1.5) {
    player.lastRehashRadius = player.radius;
    state.spatialHash.cellSize = player.radius * 4;
    state.spatialHash.clear();
    state.entities.forEach((entity) => {
      if (entity.isAlive) {
        state.spatialHash.insert(entity);
      }
    });
  }

  // 5. 致命结算
  if (lethalPredators.length > 0 && (!player.isInvulnerableUntil || player.isInvulnerableUntil <= clock)) {
    const predator = lethalPredators[0];

    const shieldIndex = player.mutations.findIndex(m => m.id === 'mut_shield');
    const hasBoneArmor = shieldIndex !== -1 && player.mutations[shieldIndex].stacks > 0;
    const hasBubbleShield = player.shieldActive;

    // 当有气泡护盾或骨板（骨化重甲）时，被大鱼咬中触发强力弹开与无敌，绝不被吃掉
    if (hasBubbleShield || hasBoneArmor) {
      if (hasBubbleShield) {
        player.shieldActive = false;
      } else if (hasBoneArmor) {
        player.mutations[shieldIndex].stacks -= 1;
        if (player.mutations[shieldIndex].stacks === 0) {
          player.mutations.splice(shieldIndex, 1);
        }
      }

      // 播放护盾金属/结晶格挡反弹音效
      SoundManager.playShieldDeflect();

      // 赋予 1800ms 充足无敌帧
      player.isInvulnerableUntil = clock + 1800;

      const dx = player.position.x - predator.position.x;
      const dy = player.position.y - predator.position.y;
      const dist = Math.hypot(dx, dy);
      const nx = dist > 0.001 ? dx / dist : 1;
      const ny = dist > 0.001 ? dy / dist : 0;

      const prevPredatorPos = { ...predator.position };

      // 强力弹开我方小鱼（弹射到安全距离外）
      const safePushDist = player.radius + predator.radius + 120;
      player.position.x = predator.position.x + nx * safePushDist;
      player.position.y = predator.position.y + ny * safePushDist;
      player.velocity = { x: nx * player.baseSpeed * 3.5, y: ny * player.baseSpeed * 3.5 };
      player.facing = Math.atan2(ny, nx);

      // 反作用力震退并眩晕大鱼 (1200ms)，使其无法立即黏身追击
      predator.position.x -= nx * 50;
      predator.position.y -= ny * 50;
      predator.velocity = { x: -nx * predator.baseSpeed * 1.5, y: -ny * predator.baseSpeed * 1.5 };
      predator.frozenUntil = clock + 1200;
      predator.chargePhase = 'stunned';
      predator.chargeTimer = clock + 1200;

      // 立即同步更新空间哈希网格位置（玩家从未入哈希，不要对玩家调 update，
      // 否则会把 player id 塞进格子且位置永不更新）
      state.spatialHash.update(predator, prevPredatorPos);

      // 产生撞击护盾破裂爆碎粒子特效
      emitParticle({
        kind: 'shield_break',
        position: {
          x: predator.position.x + nx * predator.radius,
          y: predator.position.y + ny * predator.radius,
        },
        ttlMs: 800,
        meta: { isBubble: hasBubbleShield ? 1 : 0 }
      });
    } else {
      // 真正没有护盾/骨板时，才触发被大鱼吞食过场动画 (2000ms 完整吞食特写)
      const durationMs = 2000;
      state.status = 'death_animation';

      const dx = player.position.x - predator.position.x;
      const dy = player.position.y - predator.position.y;
      const targetFacing = Math.atan2(dy, dx);
      predator.facing = targetFacing;

      state.deathCinematic = {
        killerId: predator.id,
        killerSpeciesIndex: predator.speciesIndex,
        killerType: predator.type,
        killerRadius: predator.radius,
        killerPosition: { ...predator.position },
        killerFacing: targetFacing,
        playerStartPosition: { ...player.position },
        playerStartRadius: player.radius,
        playerStartFacing: player.facing,
        startClockMs: clock,
        durationMs: durationMs,
        hasBitten: false,
      };

      SoundManager.playDevoured();
    }
  }
  ecosystemEating(state, pool, emitParticle);
}

// ──────────────────────────────────────────────
// 生态互吃：竞品吃浮游生物/猎物，掠食者吃猎物/竞品。
// 世界自己运转，玩家既能趁掠食者吃饱的窗口期行动，
// 也能等竞品长肥了再吃。克制点：
// - 前两级不启用（不抢蝌蚪的浮游生物）
// - 体型封顶：竞品不超过玩家 1.05 倍半径，掠食者不超过 2.2 倍，
//   不会雪球成无敌巨兽；转化率与玩家吃同类一致
// - 掠食者吃完进入 5 秒饱食期，期间不追玩家
// ──────────────────────────────────────────────
function ecosystemEating(
  state: WorldState,
  pool: EntityPool,
  emitParticle: (p: Omit<ParticleEvent, 'id' | 'createdAt'>) => void
) {
  const player = state.player;
  if (player.evolutionLevel < 2 || state.status !== 'playing') return;
  const clock = state.logicalClockMs;
  const eaten: AIEntity[] = [];

  state.entities.forEach((eater) => {
    if (!eater.isAlive) return;
    if (eater.type !== EntityType.Competitor && eater.type !== EntityType.Predator) return;
    if (eater.frozenUntil && eater.frozenUntil > clock) return;
    // 只结算它正在追的觅食目标，路过顺手吃不算，免得密度被无声清光
    const targetId = eater.targetEntityId;
    if (!targetId || targetId === player.id) return;
    const prey = state.entities.get(targetId);
    if (!prey || !prey.isAlive || eaten.includes(prey)) return;
    const dist = Math.hypot(prey.position.x - eater.position.x, prey.position.y - eater.position.y);
    if (dist >= eater.radius + prey.radius * 0.55) return; // 嘴在身体前端，够到就算咬住

    const gainFactor =
      prey.type === EntityType.Plankton ? 0.3 :
      prey.type === EntityType.Prey ? 0.13 : 0.07;
    const capRadius = player.radius * (eater.type === EntityType.Predator ? 1.9 : 0.95);
    const capMass = Math.PI * capRadius * capRadius;
    const oldRadius = eater.radius;
    eater.mass = Math.min(capMass, eater.mass + prey.mass * gainFactor);
    eater.radius = Math.sqrt(eater.mass / Math.PI);
    if (eater.radius > oldRadius && eater.type === EntityType.Competitor) {
      // 竞品长大略提速；掠食者长大不提速不扩感知，免得越吃越无敌
      eater.baseSpeed *= Math.pow(eater.radius / oldRadius, 0.5);
    }
    eater.gulpUntil = clock + 300;
    eater.targetEntityId = null;
    if (eater.type === EntityType.Predator) {
      eater.satiatedUntil = clock + 6000;
    }
    eaten.push(prey);

    const species = getSpecies(prey.type, prey.speciesIndex ?? 0);
    const { r: colorR, g: colorG, b: colorB } = parseColorToRgb(species.bodyColor);
    emitParticle({
      kind: 'eat_burst',
      position: { ...prey.position },
      ttlMs: 400,
      meta: { radius: prey.radius, colorR, colorG, colorB },
    });
  });

  for (const prey of eaten) {
    prey.isAlive = false;
    state.spatialHash.remove(prey);
    pool.releaseAIEntity(prey);
    state.entities.delete(prey.id);
  }
}
