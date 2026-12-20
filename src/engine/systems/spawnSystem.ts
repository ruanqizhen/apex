import { WorldState, EntityType, AIState, Vector2, ItemType } from '../types';
import { GAME_CONFIG, getRadiusFromMass } from '../../config/gameConfig';
import { EntityPool } from '../entityPool';
import { SPECIES_COUNT_MAP } from '../../render/fishSpecies';

let entityIdCounter = 0;
let flockIdCounter = 0;
// 上次道具生成时的逻辑时钟。道具每 5 秒最多刷一个，用时间戳判断，
// 不要用「跨过 5 秒边界」——生成检查本身有 300ms 间隔门，两个网格
// 不对齐时边界 tick 会被间隔门吞掉，实际变成约 15 秒才刷一个。
// 时钟每局从 0 重新开始：时间戳大于当前时钟说明是上一局的残留，
// 视为可刷（见下方判断）。
let lastItemSpawnAt = -Infinity;

interface TypeCounts {
  plankton: number;
  prey: number;
  competitor: number;
  predator: number;
  item: number;
}

function getRandomInRing(center: Vector2, innerRadius: number, outerRadius: number): Vector2 {
  const angle = Math.random() * Math.PI * 2;
  const radius = innerRadius + Math.random() * (outerRadius - innerRadius);
  return {
    x: center.x + Math.cos(angle) * radius,
    y: center.y + Math.sin(angle) * radius,
  };
}

function computeCounts(state: WorldState): TypeCounts {
  const c: TypeCounts = { plankton: 0, prey: 0, competitor: 0, predator: 0, item: 0 };
  state.entities.forEach((entity) => {
    if (entity.type === EntityType.Plankton) c.plankton++;
    else if (entity.type === EntityType.Prey) c.prey++;
    else if (entity.type === EntityType.Competitor) c.competitor++;
    else if (entity.type === EntityType.Predator) c.predator++;
    else if (entity.type === EntityType.Item) c.item++;
  });
  return c;
}

function resolveSpawnParams(
  type: EntityType,
  player: WorldState['player'],
  playerInitialRadius: number
): { radius: number; perceptionRadius: number; baseSpeed: number } {
  let radius = 14;
  let perceptionRadius = 0;
  let baseSpeed = 0.08;

  if (type === EntityType.Item) {
    // 道具半径随玩家体型缩放并钳制：之前固定 14，Lvl 0 时比玩家还大，
    // Lvl 8+ 时小得几乎看不见。baseSpeed 为 0，静止漂移（aiSystem 也跳过）。
    radius = Math.max(8, Math.min(30, player.radius * 0.45));
    perceptionRadius = 0;
    baseSpeed = 0;
  } else if (player.evolutionLevel <= 1) {
    if (type === EntityType.Plankton) {
      radius = playerInitialRadius * (0.20 + Math.random() * 0.15);
      perceptionRadius = 0;
      baseSpeed = 0.5;
    } else if (type === EntityType.Prey) {
      radius = player.radius * (1.35 + Math.random() * 0.5);
      perceptionRadius = radius * 7.5;
      baseSpeed = GAME_CONFIG.BASE_SPEED * (0.8 + Math.random() * 0.3) * 0.6;
    } else if (type === EntityType.Competitor) {
      radius = player.radius * (1.9 + Math.random() * 0.6);
      perceptionRadius = radius * 5.0;
      baseSpeed = GAME_CONFIG.BASE_SPEED * (0.95 + Math.random() * 0.2) * 0.7;
    } else if (type === EntityType.Predator) {
      radius = player.radius * (2.8 + Math.random() * 2.7);
      perceptionRadius = radius * 6.0;
      baseSpeed = GAME_CONFIG.BASE_SPEED * (0.5 + Math.random() * 0.15) * 0.75;
    }
  } else {
    if (type === EntityType.Plankton) {
      radius = player.radius * (0.04 + Math.random() * 0.05);
      perceptionRadius = 0;
      baseSpeed = 0.5;
    } else if (type === EntityType.Prey) {
      const rRatio = GAME_CONFIG.PREY_RADIUS_RATIO_MIN + Math.random() * (GAME_CONFIG.PREY_RADIUS_RATIO_MAX - GAME_CONFIG.PREY_RADIUS_RATIO_MIN);
      radius = player.radius * rRatio;
      perceptionRadius = radius * 7.5;
      baseSpeed = GAME_CONFIG.BASE_SPEED * (0.8 + Math.random() * 0.3) * Math.pow(radius / playerInitialRadius, 0.95);
    } else if (type === EntityType.Competitor) {
      const rRatio = GAME_CONFIG.COMPETITOR_RADIUS_RATIO_MIN + Math.random() * (GAME_CONFIG.COMPETITOR_RADIUS_RATIO_MAX - GAME_CONFIG.COMPETITOR_RADIUS_RATIO_MIN);
      radius = player.radius * rRatio;
      perceptionRadius = radius * 5.0;
      baseSpeed = GAME_CONFIG.BASE_SPEED * (0.95 + Math.random() * 0.2) * Math.pow(radius / playerInitialRadius, 0.95);
    } else if (type === EntityType.Predator) {
      const rRatio = GAME_CONFIG.PREDATOR_RADIUS_RATIO_MIN + Math.random() * (GAME_CONFIG.PREDATOR_RADIUS_RATIO_MAX - GAME_CONFIG.PREDATOR_RADIUS_RATIO_MIN);
      radius = player.radius * rRatio;
      // 感知与速度封顶（2026-12-18 后期均衡）：掠食者速度还乘
      // (半径/初始半径)^0.95 的体型因子，平均体型约玩家 1.7 倍时
      // 这一项就是 ~1.65 倍；旧 speedScale 涨到 0.9+ 后追击速度达
      // 玩家 1.7 倍、攻击 2.1 倍，冲刺（1.8 倍）都甩不掉。
      // 新上限使追击约玩家 1.0（Lvl 2）→1.2 倍（Lvl 8+），
      // 冲刺能拉开、走位有意义。感知同理从 20 倍玩家半径压到 ~15 倍。
      perceptionRadius = radius * Math.min(9.0, 5.5 + player.evolutionLevel * 0.35);
      const speedScale = Math.min(0.70, 0.52 + player.evolutionLevel * 0.022);
      baseSpeed = GAME_CONFIG.BASE_SPEED * (speedScale + Math.random() * 0.15) * Math.pow(radius / playerInitialRadius, 0.95);
    }
  }
  return { radius, perceptionRadius, baseSpeed };
}

export function spawnSystem(
  state: WorldState,
  dt: number,
  canvasWidth: number,
  canvasHeight: number,
  pool: EntityPool
) {
  const player = state.player;
  if (!player.isAlive) return;

  const screenDiagonal = Math.hypot(canvasWidth, canvasHeight);
  const viewportDiagonal = screenDiagonal / state.camera.scale;

  const reclaimDistance = viewportDiagonal * GAME_CONFIG.RECLAIM_DIAGONAL_RATIO;
  state.entities.forEach((entity, id) => {
    const dist = Math.hypot(entity.position.x - player.position.x, entity.position.y - player.position.y);
    const isExpiredGem = entity.type === EntityType.Gem && entity.ttlUntil !== undefined && entity.ttlUntil <= state.logicalClockMs;
    if (dist > reclaimDistance || isExpiredGem) {
      state.spatialHash.remove(entity);
      pool.releaseAIEntity(entity);
      state.entities.delete(id);
    }
  });

  const checkInterval = 300;
  const prevClock = state.logicalClockMs - dt;
  const currInterval = Math.floor(state.logicalClockMs / checkInterval);
  const prevInterval = Math.floor(prevClock / checkInterval);
  if (currInterval <= prevInterval) return;

  const spawnInner = viewportDiagonal * GAME_CONFIG.SPAWN_INNER_DIAGONAL_RATIO;
  const spawnOuter = viewportDiagonal * GAME_CONFIG.SPAWN_OUTER_DIAGONAL_RATIO;
  const initialPlayerRadius = getRadiusFromMass(GAME_CONFIG.INITIAL_MASS);
  const level = player.evolutionLevel;

  // 实体上限的实际口径在这里（gameConfig 里没有对应的静态上限）：
  // Lvl 0/1 刻意压低密度保护新手；Lvl 2 起掠食者 2→11、竞品 8→16
  // 随等级线性增加，猎物 52→28 递减。浮游生物上限读 GAME_CONFIG.MAX_PLANKTON。
  let dynamicMaxPredators = 0;
  let dynamicMaxPrey = 60;
  let dynamicMaxCompetitors = 5;
  if (level === 0) {
    dynamicMaxPredators = 0;
    dynamicMaxCompetitors = 2;
    dynamicMaxPrey = 8;
  } else if (level === 1) {
    dynamicMaxPredators = 1;
    dynamicMaxCompetitors = 4;
    dynamicMaxPrey = 12;
  } else {
    // 2026-12-18 后期均衡：旧上限掠食者 16/竞品 30，屏上密度
    // 随等级涨太多——竞品既是主要食物（涨得快）又挤满画面。
    // 新上限掠食者 11/竞品 16，猎物下限抬到 28 保证后期不缺小鱼。
    dynamicMaxPredators = Math.min(11, 2 + Math.round((level - 2) * 1.3));
    dynamicMaxPrey = Math.max(28, 52 - (level - 2) * 3);
    dynamicMaxCompetitors = Math.min(16, 8 + Math.floor((level - 2) * 1.5));
  }
  const dynamicMaxPlankton = level === 0 ? 30 : level === 1 ? 40 : GAME_CONFIG.MAX_PLANKTON;

  // --- core spawn helpers (defined before use, no inner function declarations) ---
  const trySpawnSingle = (type: EntityType): boolean => {
    const { radius, perceptionRadius, baseSpeed } = resolveSpawnParams(type, player, initialPlayerRadius);

    let finalPos: Vector2 | null = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      const candidatePos = getRandomInRing(player.position, spawnInner, spawnOuter);
      if (Math.hypot(candidatePos.x - player.position.x, candidatePos.y - player.position.y) < radius + player.radius) continue;
      let overlap = false;
      // 查询半径要罩得住「中心在远处、身体伸过来」的大鱼：掠食者半径
      // 最高约玩家 2.5 倍（Lvl 0-1 更高），只查 radius*2 会漏检。
      const nearbyIds = state.spatialHash.queryNearby(candidatePos, radius + player.radius * 3.0);
      for (let j = 0; j < nearbyIds.length; j++) {
        const other = state.entities.get(nearbyIds[j]);
        if (other && other.isAlive) {
          const d = Math.hypot(candidatePos.x - other.position.x, candidatePos.y - other.position.y);
          if (d < radius + other.radius) { overlap = true; break; }
        }
      }
      if (!overlap) { finalPos = candidatePos; break; }
    }
    if (!finalPos) return false;

    const entity = pool.acquireAIEntity();
    const id = "entity_" + (entityIdCounter++);
    entity.id = id;
    entity.type = type;
    entity.position = finalPos;
    entity.velocity = { x: (Math.random() - 0.5) * baseSpeed, y: (Math.random() - 0.5) * baseSpeed };
    entity.facing = Math.random() * Math.PI * 2;
    entity.mass = Math.PI * radius * radius;
    entity.radius = radius;
    entity.isAlive = true;
    entity.aiState = AIState.Wander;
    entity.perceptionRadius = perceptionRadius;
    entity.baseSpeed = baseSpeed;
    entity.wanderTarget = { x: 0, y: 0 };
    entity.targetEntityId = null;
    entity.chaseStartedAt = undefined;
    entity.giveUpUntil = undefined;
    entity.satiatedUntil = undefined;
    entity.gulpUntil = undefined;
    entity.speciesIndex = Math.floor(Math.random() * (SPECIES_COUNT_MAP[type] || 1));
    entity.flockId = undefined;
    entity.gemValue = undefined;
    entity.ttlUntil = undefined;
    const itemTypes = [ItemType.Magnet, ItemType.Freeze, ItemType.Shield] as const;
    entity.itemType = type === EntityType.Item
      ? itemTypes[Math.floor(Math.random() * 3)] as unknown as ItemType
      : undefined;

    state.entities.set(id, entity);
    state.spatialHash.insert(entity);
    return true;
  };

  const trySpawnFlock = (flockId: string, count: number): number => {
    // 基本重叠检查：鱼群中心附近已有大鱼就换个位置重试，
    // 几次都撞上就放弃（返回 0，调用处回退到单体生成）。
    // 之前完全不查，整群可能直接刷进掠食者身体里。
    let centerPos: Vector2 | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      const candidate = getRandomInRing(player.position, spawnInner, spawnOuter);
      let blocked = false;
      const nearbyIds = state.spatialHash.queryNearby(candidate, player.radius * 3.0);
      for (let j = 0; j < nearbyIds.length; j++) {
        const other = state.entities.get(nearbyIds[j]);
        if (other && other.isAlive) {
          const d = Math.hypot(candidate.x - other.position.x, candidate.y - other.position.y);
          if (d < other.radius + player.radius * 0.5) { blocked = true; break; }
        }
      }
      if (!blocked) { centerPos = candidate; break; }
    }
    if (!centerPos) return 0;
    const sharedSpeciesIndex = Math.floor(Math.random() * (SPECIES_COUNT_MAP[EntityType.Prey] || 1));
    let spawnedCount = 0;
    for (let i = 0; i < count; i++) {
      const { radius, perceptionRadius, baseSpeed } = resolveSpawnParams(EntityType.Prey, player, initialPlayerRadius);
      const offsetAngle = Math.random() * Math.PI * 2;
      const offsetDist = Math.random() * radius * 2.5;
      const pos: Vector2 = {
        x: centerPos.x + Math.cos(offsetAngle) * offsetDist,
        y: centerPos.y + Math.sin(offsetAngle) * offsetDist,
      };
      const entity = pool.acquireAIEntity();
      const id = "entity_" + (entityIdCounter++);
      entity.id = id;
      entity.type = EntityType.Prey;
      entity.position = pos;
      entity.velocity = { x: (Math.random() - 0.5) * baseSpeed, y: (Math.random() - 0.5) * baseSpeed };
      entity.facing = Math.random() * Math.PI * 2;
      entity.mass = Math.PI * radius * radius;
      entity.radius = radius;
      entity.isAlive = true;
      entity.aiState = AIState.Wander;
      entity.perceptionRadius = perceptionRadius;
      entity.baseSpeed = baseSpeed;
      entity.wanderTarget = { ...centerPos };
      entity.targetEntityId = null;
      entity.chaseStartedAt = undefined;
      entity.giveUpUntil = undefined;
    entity.satiatedUntil = undefined;
    entity.gulpUntil = undefined;
      entity.speciesIndex = sharedSpeciesIndex;
      entity.flockId = flockId;
      entity.itemType = undefined;
      entity.gemValue = undefined;
      entity.ttlUntil = undefined;
      state.entities.set(id, entity);
      state.spatialHash.insert(entity);
      spawnedCount++;
    }
    return spawnedCount;
  };

  // --- counting + spawn orchestration ---
  let { plankton: planktonCount, prey: preyCount, competitor: competitorCount, predator: predatorCount, item: itemCount } = computeCounts(state);

  if (planktonCount < dynamicMaxPlankton) {
    const needed = dynamicMaxPlankton - planktonCount;
    let spawned = 0;
    for (let i = 0; i < Math.min(needed, 10); i++) {
      if (trySpawnSingle(EntityType.Plankton)) spawned++;
    }
    planktonCount += spawned;
  }

  if (preyCount < dynamicMaxPrey) {
    const batchSize = Math.min(dynamicMaxPrey - preyCount, 7); // 生态互吃消耗猎物，补充加快
    for (let i = 0; i < batchSize; i++) {
      // 先定实际群大小再判断上限：之前守卫写死 +4，群大小可达 5，
      // 能超上限 1 条。
      const flockSize = 3 + Math.floor(Math.random() * 3);
      if (Math.random() < 0.4 && preyCount + flockSize <= dynamicMaxPrey) {
        const flockId = "flock_" + (flockIdCounter++);
        const spawned = trySpawnFlock(flockId, flockSize);
        if (spawned > 0) {
          preyCount += spawned;
          i += spawned - 1;
        } else if (trySpawnSingle(EntityType.Prey)) {
          // 鱼群中心几次都撞上大鱼，回退单体生成
          preyCount++;
        }
      } else {
        if (trySpawnSingle(EntityType.Prey)) preyCount++;
      }
    }
  }

  if (competitorCount < dynamicMaxCompetitors) {
    for (let i = 0; i < Math.min(dynamicMaxCompetitors - competitorCount, 2); i++) {
      if (trySpawnSingle(EntityType.Competitor)) competitorCount++;
    }
  }

  if (predatorCount < dynamicMaxPredators) {
    for (let i = 0; i < Math.min(dynamicMaxPredators - predatorCount, 2); i++) {
      if (trySpawnSingle(EntityType.Predator)) predatorCount++;
    }
  }

  if (itemCount < 3) {
    // 距上次道具生成满 5 秒才刷下一个；lastItemSpawnAt 大于当前时钟
    // 说明是上一局残留（时钟每局从 0 开始），同样视为可刷。
    // 生成失败（没找到不重叠位置）不更新时间戳，下个检查周期重试。
    const sinceLastItem = state.logicalClockMs - lastItemSpawnAt;
    if (sinceLastItem >= 5000 || lastItemSpawnAt > state.logicalClockMs) {
      if (trySpawnSingle(EntityType.Item)) {
        itemCount++;
        lastItemSpawnAt = state.logicalClockMs;
      }
    }
  }
}