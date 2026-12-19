// src/engine/systems/aiSystem.ts

import { WorldState, AIState, EntityType, AIEntity } from '../types';
import { getDistance, normalize, rotateVector } from '../math';
import { GAME_CONFIG } from '../../config/gameConfig';

// 追击超时放弃：状态回到 Wander、目标清空、开始 8 秒冷静期，
// 并把游走目标定在远离玩家的方向，让它真的游走而不是原地徘徊。
// 正在冲撞的剑鱼也一并取消冲撞，避免放弃后还把一记冲撞打完。
function giveUpChase(entity: AIEntity, player: WorldState['player'], clock: number) {
  entity.aiState = AIState.Wander;
  entity.targetEntityId = null;
  entity.chaseStartedAt = null;
  entity.giveUpUntil = clock + GAME_CONFIG.PREDATOR_CHASE_COOLDOWN_MS;
  if (entity.chargePhase === 'charging') {
    entity.chargePhase = 'normal';
    entity.chargeTimer = clock + 4000;
  }
  const away = normalize({
    x: entity.position.x - player.position.x,
    y: entity.position.y - player.position.y,
  });
  const awayDist = 300 + Math.random() * 200;
  entity.wanderTarget = {
    x: entity.position.x + away.x * awayDist,
    y: entity.position.y + away.y * awayDist,
  };
}

// 本系统只计算各实体的 velocity（每 tick 位移），不做位置积分；
// 真正的位移在 movementSystem 里统一乘 dt/TICK_MS，
// 所以 Kill Cam 慢动作（dt×0.3）对玩家、AI、剑鱼冲撞、逃跑、鱼群
// 全部生效，不需要在这里逐个缩放。dt 在本系统只用于计时口径
// （浮游生物换向间隔），不要拿它缩放速度，否则会双重缩放。
// 生态觅食目标：在感知范围内找最近的、吃得下的猎物。
// 竞品吃浮游生物/猎物，掠食者吃猎物/竞品；都只吃明显比自己小的。
function findForageTarget(
  state: WorldState, entity: AIEntity, preyTypes: EntityType[], maxRatio: number, range: number
): AIEntity | null {
  let best: AIEntity | null = null;
  let bestDist = Infinity;
  const nearbyIds = state.spatialHash.queryNearby(entity.position, range);
  for (let i = 0; i < nearbyIds.length; i++) {
    const other = state.entities.get(nearbyIds[i]);
    if (!other || !other.isAlive || other.id === entity.id) continue;
    if (!preyTypes.includes(other.type)) continue;
    if (other.radius > entity.radius * maxRatio) continue;
    const d = getDistance(entity.position, other.position);
    if (d < bestDist) { bestDist = d; best = other; }
  }
  return best;
}

export function aiSystem(state: WorldState, dt: number) {
  const player = state.player;
  const isPlayerAlive = player.isAlive;
  const clock = state.logicalClockMs;

  // 获取侧线感知突变层数
  const perceptionStacks = player.mutations.find(m => m.id === 'mut_perception')?.stacks || 0;
  // 顶级掠食者对玩家的感知范围每层 -15%，乘算
  const predatorPerceptionMultiplier = Math.pow(0.85, perceptionStacks);

  // 预计算 ink_cloud 列表，避免 O(n*m) 全扫。判定半径与 movementSystem
  // 一致：粒子 meta 里是固定 120，按玩家体型放大到至少 player.radius*2.5。
  const inkClouds: { x: number; y: number; radius: number }[] = [];
  for (let i = 0; i < state.particles.length; i++) {
    const p = state.particles[i];
    if (p.kind === 'ink_cloud') {
      inkClouds.push({
        x: p.position.x,
        y: p.position.y,
        radius: Math.max(p.meta?.radius || 120, player.radius * 2.5),
      });
    }
  }

  // 预构建 flock 索引，避免 Boids O(n²) 全扫
  const flockIndex = new Map<string, typeof state.entities extends Map<any, infer V> ? V[] : never>();
  state.entities.forEach((entity) => {
    if (!entity.isAlive) return;
    if (entity.type !== EntityType.Prey || !entity.flockId) return;
    if (!flockIndex.has(entity.flockId)) flockIndex.set(entity.flockId, [] as any);
    (flockIndex.get(entity.flockId) as any).push(entity);
  });

  const isInAnyInkCloud = (x: number, y: number): boolean => {
    for (const ink of inkClouds) {
      const dx = x - ink.x;
      const dy = y - ink.y;
      if (Math.hypot(dx, dy) < ink.radius) return true;
    }
    return false;
  };

  state.entities.forEach((entity) => {
    if (!entity.isAlive) return;
    if (entity.type === EntityType.Gem) return; // 宝石无 AI 行为
    if (entity.type === EntityType.Item) return; // 道具静止漂移，不走 Wander 游走

    // 检查冰冻状态
    const isFrozen = entity.frozenUntil !== undefined && entity.frozenUntil !== null && entity.frozenUntil > clock;
    if (isFrozen) {
      entity.velocity = { x: 0, y: 0 };
      return;
    }

    // 检查墨汁致盲：掠食者在墨汁中失去目标
    const isInInk = inkClouds.length > 0 && isInAnyInkCloud(entity.position.x, entity.position.y);
    if (isInInk && entity.type === EntityType.Predator) {
      if (entity.aiState === AIState.Pursue || entity.aiState === AIState.Attack) {
        entity.aiState = AIState.Wander;
        entity.targetEntityId = null;
        // 墨汁打断也清计时，下次再追是全新 5 秒；不设冷静期，墨汁本身就是那次放弃
        entity.chaseStartedAt = null;
      }
    }

    // 1. 浮游生物 (Plankton)
    if (entity.type === EntityType.Plankton) {
      const prevClock = clock - dt;
      const prevInterval = Math.floor(prevClock / 500);
      const currInterval = Math.floor(clock / 500);

      if (currInterval > prevInterval || (entity.velocity.x === 0 && entity.velocity.y === 0)) {
        const angle = Math.random() * Math.PI * 2;
        const driftSpeed = 0.4 + Math.random() * 0.4;
        entity.velocity = {
          x: Math.cos(angle) * driftSpeed,
          y: Math.sin(angle) * driftSpeed
        };
      }
      return;
    }

    // 2. 其他 AI 生物
    const distToPlayer = isPlayerAlive ? getDistance(entity.position, player.position) : Infinity;

    // 根据实体类型计算实际感知范围
    let actualPerception = entity.perceptionRadius;
    if (entity.type === EntityType.Predator) {
      actualPerception = entity.perceptionRadius * predatorPerceptionMultiplier;
    }

    // 3. AI 状态机状态转移 (PRD 6.3)
    if (isPlayerAlive) {
      if (entity.type === EntityType.Prey) {
        if (player.evolutionLevel <= 1) {
          entity.aiState = AIState.Wander;
          entity.targetEntityId = null;
        } else {
          // 威胁不只是玩家：附近的竞品/掠食者同样会吃它，躲最近的那个
          let threatId: string | null = distToPlayer < actualPerception ? player.id : null;
          let threatDist = threatId ? distToPlayer : Infinity;
          const nearbyIds = state.spatialHash.queryNearby(entity.position, actualPerception);
          for (let i = 0; i < nearbyIds.length; i++) {
            const other = state.entities.get(nearbyIds[i]);
            if (!other || !other.isAlive) continue;
            if (other.type !== EntityType.Competitor && other.type !== EntityType.Predator) continue;
            if (other.radius < entity.radius * 1.2) continue;
            const d = getDistance(entity.position, other.position);
            // 只躲贴脸的大鱼或正在追自己的：全感知范围都躲的话
            // 猎物整天逃窜，玩家根本抓不到（模拟里升级慢了一倍）
            const targeted = other.targetEntityId === entity.id;
            if (targeted && d < threatDist) { threatDist = d; threatId = other.id; }
          }
          if (entity.aiState !== AIState.Flee && threatId) {
            entity.aiState = AIState.Flee;
            entity.targetEntityId = threatId;
            // Boids 群体逃跑联动
            if (entity.flockId && threatId === player.id) {
              const flockMates = flockIndex.get(entity.flockId);
              if (flockMates) {
                for (const other of flockMates as any[]) {
                  if (other.id !== entity.id && other.isAlive && other.aiState !== AIState.Flee) {
                    other.aiState = AIState.Flee;
                    other.targetEntityId = player.id;
                  }
                }
              }
            }
          } else if (entity.aiState === AIState.Flee && !threatId && distToPlayer > 1.5 * actualPerception) {
            entity.aiState = AIState.Wander;
            entity.targetEntityId = null;
          } else if (entity.aiState === AIState.Flee && threatId) {
            entity.targetEntityId = threatId; // 威胁换人就换逃跑方向
          }
        }
      }
      else if (entity.type === EntityType.Competitor) {
        entity.aiState = AIState.Wander;
        // 竞品觅食：追浮游生物和猎物长大（封顶在 consumptionSystem）。
        // 前两级不抢玩家的浮游生物，免得蝌蚪没饭吃。
        if (player.evolutionLevel >= 2) {
          const cur = entity.targetEntityId ? state.entities.get(entity.targetEntityId) : null;
          if (!cur || !cur.isAlive || getDistance(entity.position, cur.position) > actualPerception * 1.5) {
            const target = findForageTarget(state, entity, [EntityType.Plankton], 0.9, actualPerception * 0.5); // 只吃近处浮游生物，不抢玩家猎物
            entity.targetEntityId = target ? target.id : null;
          }
        } else {
          entity.targetEntityId = null;
        }
      }
      else if (entity.type === EntityType.Predator) {
        if (player.evolutionLevel <= 1) {
          entity.aiState = AIState.Wander;
          entity.targetEntityId = null;
          entity.chaseStartedAt = null;
        } else if (
          (entity.aiState === AIState.Pursue || entity.aiState === AIState.Attack) &&
          entity.chaseStartedAt !== null &&
          entity.chaseStartedAt !== undefined &&
          clock - entity.chaseStartedAt >= GAME_CONFIG.PREDATOR_CHASE_MAX_MS
        ) {
          // 追击满 5 秒还没抓到：暂时放弃。Pursue 和 Attack 共用一个计时，
          // 在两者之间来回切换不会重置计时。
          giveUpChase(entity, player, clock);
        } else {
          const attackRange = entity.radius + player.radius * 1.5;

          if (entity.aiState === AIState.Idle || entity.aiState === AIState.Wander) {
            // 冷静期/饱食期内即使玩家还在感知范围内也不开追
            if (distToPlayer < actualPerception && clock >= (entity.giveUpUntil ?? 0) && clock >= (entity.satiatedUntil ?? 0)) {
              entity.aiState = AIState.Pursue;
              entity.targetEntityId = player.id;
              entity.chaseStartedAt = clock;
            }
          }
          else if (entity.aiState === AIState.Pursue) {
            if (entity.chaseStartedAt === null || entity.chaseStartedAt === undefined) {
              entity.chaseStartedAt = clock;
            }
            if (distToPlayer < attackRange) {
              entity.aiState = AIState.Attack;
            } else if (distToPlayer > 2.0 * actualPerception) {
              entity.aiState = AIState.Wander;
              entity.targetEntityId = null;
              entity.chaseStartedAt = null;
            }
          }
          else if (entity.aiState === AIState.Attack) {
            if (entity.chaseStartedAt === null || entity.chaseStartedAt === undefined) {
              entity.chaseStartedAt = clock;
            }
            if (distToPlayer >= attackRange && distToPlayer < 2.0 * actualPerception) {
              entity.aiState = AIState.Pursue;
            } else if (distToPlayer >= 2.0 * actualPerception) {
              entity.aiState = AIState.Wander;
              entity.targetEntityId = null;
              entity.chaseStartedAt = null;
            }
          }
        }
        // 没在追玩家时掠食者自己捕食（猎物/竞品），吃饱后有饱食期不追玩家，
        // 那就是玩家的窗口期。剑鱼冲撞期间不觅食。
        if (entity.aiState === AIState.Wander && player.evolutionLevel >= 2 && entity.chargePhase !== 'charging' &&
            (distToPlayer > actualPerception * 1.2 || clock < (entity.satiatedUntil ?? 0) || clock < (entity.giveUpUntil ?? 0))) {
          const cur = entity.targetEntityId ? state.entities.get(entity.targetEntityId) : null;
          if (!cur || !cur.isAlive || cur.id === player.id || getDistance(entity.position, cur.position) > actualPerception) {
            const target = findForageTarget(state, entity, [EntityType.Prey, EntityType.Competitor], 0.8, actualPerception * 0.5);
            entity.targetEntityId = target ? target.id : null;
          }
        }
      }
    } else {
      entity.aiState = AIState.Wander;
      entity.targetEntityId = null;
      entity.chaseStartedAt = null;
    }

    // 4. 根据当前状态执行行为 (计算 velocity)
    if (entity.type === EntityType.Predator && entity.speciesIndex === 4) {
      if (!entity.chargePhase) {
        entity.chargePhase = 'normal';
        entity.chargeTimer = clock + 2000;
      }

      if (entity.chargePhase === 'charging') {
        if (clock >= (entity.chargeTimer ?? 0)) {
          entity.chargePhase = 'stunned';
          entity.chargeTimer = clock + 1500;
        } else {
          const toTarget = {
            x: entity.chargeTarget!.x - entity.position.x,
            y: entity.chargeTarget!.y - entity.position.y
          };
          const distToTarget = Math.hypot(toTarget.x, toTarget.y);
          const dir = distToTarget > 0.01 ? { x: toTarget.x / distToTarget, y: toTarget.y / distToTarget } : { x: 1, y: 0 };

          entity.velocity = {
            x: dir.x * entity.baseSpeed * 3.5,
            y: dir.y * entity.baseSpeed * 3.5
          };

          entity.facing = Math.atan2(dir.y, dir.x);
          return;
        }
      }

      if (entity.chargePhase === 'stunned') {
        if (clock >= (entity.chargeTimer ?? 0)) {
          entity.chargePhase = 'normal';
          entity.chargeTimer = clock + 4000;
        } else {
          entity.velocity = {
            x: Math.cos(entity.facing) * entity.baseSpeed * 0.15,
            y: Math.sin(entity.facing) * entity.baseSpeed * 0.15
          };
          return;
        }
      }

      if (entity.chargePhase === 'normal' && (entity.aiState === AIState.Pursue || entity.aiState === AIState.Attack)) {
        if (clock >= (entity.chargeTimer ?? 0) && distToPlayer < actualPerception) {
          entity.chargePhase = 'charging';
          entity.chargeTimer = clock + 1000;
          entity.chargeTarget = { ...player.position };

          const toTarget = {
            x: entity.chargeTarget.x - entity.position.x,
            y: entity.chargeTarget.y - entity.position.y
          };
          const distToTarget = Math.hypot(toTarget.x, toTarget.y);
          const dir = distToTarget > 0.1 ? { x: toTarget.x / distToTarget, y: toTarget.y / distToTarget } : { x: 1, y: 0 };

          entity.facing = Math.atan2(dir.y, dir.x);
          entity.velocity = {
            x: dir.x * entity.baseSpeed * 3.5,
            y: dir.y * entity.baseSpeed * 3.5
          };
          return;
        }
      }
    }

    // 觅食追击：竞品/掠食者朝觅食目标游（吃在 consumptionSystem 结算）
    const forageTarget =
      (entity.type === EntityType.Competitor || entity.type === EntityType.Predator) &&
      entity.aiState === AIState.Wander && entity.targetEntityId
        ? state.entities.get(entity.targetEntityId)
        : null;
    if (forageTarget && forageTarget.isAlive) {
      const dir = normalize({
        x: forageTarget.position.x - entity.position.x,
        y: forageTarget.position.y - entity.position.y,
      });
      const chaseSpeed = entity.baseSpeed * (entity.type === EntityType.Predator ? 0.75 : 0.55);
      entity.velocity = { x: dir.x * chaseSpeed, y: dir.y * chaseSpeed };
      entity.facing = Math.atan2(dir.y, dir.x);
    }
    else if (entity.aiState === AIState.Wander || entity.aiState === AIState.Idle) {
      const distToTarget = getDistance(entity.position, entity.wanderTarget);
      if (distToTarget < 30 || (entity.wanderTarget.x === 0 && entity.wanderTarget.y === 0)) {
        const angle = Math.random() * Math.PI * 2;
        const dist = 300 + Math.random() * 400;
        entity.wanderTarget = {
          x: entity.position.x + Math.cos(angle) * dist,
          y: entity.position.y + Math.sin(angle) * dist
        };
      }

      const toTarget = {
        x: entity.wanderTarget.x - entity.position.x,
        y: entity.wanderTarget.y - entity.position.y
      };
      entity.velocity = normalize(toTarget);
      entity.velocity.x *= entity.baseSpeed * 0.6;
      entity.velocity.y *= entity.baseSpeed * 0.6;

      // Boids 鱼群行为：利用 flockIndex 避免 O(n²)
      if (entity.type === EntityType.Prey && entity.flockId) {
        const flockMates = flockIndex.get(entity.flockId) as any[] | undefined;
        if (flockMates && flockMates.length > 1) {
          let cohesionX = 0, cohesionY = 0, separationX = 0, separationY = 0;
          let flockCount = 0;
          for (const other of flockMates) {
            if (other.id === entity.id || !other.isAlive) continue;
            cohesionX += other.position.x;
            cohesionY += other.position.y;
            flockCount++;
            const sepDx = entity.position.x - other.position.x;
            const sepDy = entity.position.y - other.position.y;
            const sepDist = Math.hypot(sepDx, sepDy);
            if (sepDist < entity.radius * 3 && sepDist > 0.01) {
              separationX += (sepDx / sepDist) * (1.0 - sepDist / (entity.radius * 3));
              separationY += (sepDy / sepDist) * (1.0 - sepDist / (entity.radius * 3));
            }
          }
          if (flockCount > 0) {
            cohesionX = cohesionX / flockCount - entity.position.x;
            cohesionY = cohesionY / flockCount - entity.position.y;
            entity.velocity.x += cohesionX * 0.003 + separationX * entity.baseSpeed * 0.25;
            entity.velocity.y += cohesionY * 0.003 + separationY * entity.baseSpeed * 0.25;
          }
        }
      }
    }
    else if (entity.aiState === AIState.Flee) {
      const threatEntity = entity.targetEntityId && entity.targetEntityId !== player.id
        ? state.entities.get(entity.targetEntityId)
        : null;
      const threatPos = threatEntity && threatEntity.isAlive ? threatEntity.position : player.position;
      const oppositeDir = normalize({
        x: entity.position.x - threatPos.x,
        y: entity.position.y - threatPos.y
      });

      const noiseAngle = (Math.random() - 0.5) * (Math.PI / 3);
      const fleeDir = rotateVector(oppositeDir, noiseAngle);

      let flockOffsetX = 0, flockOffsetY = 0;
      if (entity.type === EntityType.Prey && entity.flockId) {
        const flockMates = flockIndex.get(entity.flockId) as any[] | undefined;
        if (flockMates && flockMates.length > 1) {
          let cx = 0, cy = 0, cnt = 0;
          for (const other of flockMates) {
            if (other.id === entity.id || !other.isAlive) continue;
            cx += other.position.x;
            cy += other.position.y;
            cnt++;
          }
          if (cnt > 0) {
            cx /= cnt; cy /= cnt;
            const toCenterX = cx - entity.position.x;
            const toCenterY = cy - entity.position.y;
            const toCenterLen = Math.hypot(toCenterX, toCenterY);
            if (toCenterLen > 0.1) {
              flockOffsetX = (toCenterX / toCenterLen) * 0.25;
              flockOffsetY = (toCenterY / toCenterLen) * 0.25;
            }
          }
        }
      }

      entity.velocity = {
        x: (fleeDir.x + flockOffsetX) * entity.baseSpeed,
        y: (fleeDir.y + flockOffsetY) * entity.baseSpeed
      };
    }
    else if (entity.aiState === AIState.Pursue && entity.type === EntityType.Predator) {
      const speed = entity.baseSpeed;
      const interceptTime = distToPlayer / Math.max(0.1, speed);

      const interceptPoint = {
        x: player.position.x + player.velocity.x * interceptTime,
        y: player.position.y + player.velocity.y * interceptTime
      };

      const toIntercept = {
        x: interceptPoint.x - entity.position.x,
        y: interceptPoint.y - entity.position.y
      };

      entity.velocity = normalize(toIntercept);
      entity.velocity.x *= speed;
      entity.velocity.y *= speed;
    }
    else if (entity.aiState === AIState.Attack) {
      const toPlayer = {
        x: player.position.x - entity.position.x,
        y: player.position.y - entity.position.y
      };
      entity.velocity = normalize(toPlayer);
      entity.velocity.x *= entity.baseSpeed * 1.2;
      entity.velocity.y *= entity.baseSpeed * 1.2;
    }
  });
}
