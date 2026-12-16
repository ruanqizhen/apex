import { describe, it, expect } from 'vitest';
import { consumptionSystem } from './consumptionSystem';
import { collisionSystem } from './collisionSystem';
import { WorldState, EntityType, AIState, AIEntity, Player } from '../types';
import { SpatialHashGridImpl } from '../spatialHash';
import { EntityPool } from '../entityPool';

// 玩家半径固定 20、Lvl 2，方便手算 reach：
// 普通可吃 reach = 20 + entity.radius；狂热 = 20*1.5 + entity.radius；
// 致命 reach 恒为 20 + entity.radius。
function createMockState(clockMs = 10000): WorldState {
  const player: Player = {
    id: 'player',
    type: EntityType.Player,
    position: { x: 0, y: 0 },
    velocity: { x: 0, y: 0 },
    facing: 0,
    mass: Math.PI * 20 * 20,
    radius: 20,
    isAlive: true,
    poolIndex: -1,
    baseSpeed: 3.5,
    isDashing: false,
    dashHeldMs: 0,
    comboCount: 0,
    comboLastEatAt: 0,
    frenzyUntil: null,
    mutations: [],
    evolutionLevel: 2,
    isInvulnerableUntil: null,
    lastRehashRadius: 20,
    magnetUntil: null,
    shieldActive: false,
    inkCooldownUntil: null,
  };
  return {
    status: 'playing',
    logicalClockMs: clockMs,
    player,
    entities: new Map(),
    spatialHash: new SpatialHashGridImpl(80),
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

let entitySeq = 0;
function addEntity(
  state: WorldState,
  type: EntityType,
  radius: number,
  x: number,
  overrides: Partial<AIEntity> = {}
): AIEntity {
  const entity: AIEntity = {
    id: `${type}_${entitySeq++}`,
    type,
    position: { x, y: 0 },
    velocity: { x: 0, y: 0 },
    facing: Math.PI,
    mass: Math.PI * radius * radius,
    radius,
    isAlive: true,
    poolIndex: -1,
    aiState: AIState.Wander,
    perceptionRadius: 200,
    baseSpeed: 3,
    wanderTarget: { x: 0, y: 0 },
    targetEntityId: null,
    speciesIndex: 0,
    frozenUntil: null,
    ...overrides,
  };
  state.entities.set(entity.id, entity);
  state.spatialHash.insert(entity);
  return entity;
}

// 按游戏内 tick 顺序跑：先碰撞、后吞噬
function runTick(state: WorldState) {
  collisionSystem(state);
  consumptionSystem(state, new EntityPool(), () => {});
}

describe('competitor eating (collision must not push prey out of reach)', () => {
  it('eats a smaller competitor that overlaps the player', () => {
    const state = createMockState();
    // 竞品半径 15、距离 30 < 半径和 35，重叠中
    const competitor = addEntity(state, EntityType.Competitor, 15, 30);
    runTick(state);
    expect(state.entities.has(competitor.id)).toBe(false);
    expect(state.stats.totalEaten).toBe(1);
  });

  it('tadpole touching a competitor dies instead of being pushed away', () => {
    const state = createMockState();
    state.player.evolutionLevel = 1;
    state.player.radius = 10;
    state.player.lastRehashRadius = 10;
    // 竞品半径 12、距离 15 < 半径和 22
    addEntity(state, EntityType.Competitor, 12, 15);
    runTick(state);
    expect(state.status).toBe('death_animation');
  });

  it('still collides with a bigger competitor that cannot be eaten', () => {
    const state = createMockState();
    // 竞品半径 30 > 玩家 20，距离 40 < 半径和 50，重叠中
    const competitor = addEntity(state, EntityType.Competitor, 30, 40);
    runTick(state);
    // 没被吃，且被弹性碰撞推开到相切
    expect(state.entities.has(competitor.id)).toBe(true);
    const dist = Math.hypot(
      competitor.position.x - state.player.position.x,
      competitor.position.y - state.player.position.y
    );
    expect(dist).toBeCloseTo(50, 5);
  });
});

describe('engulf multiplier amplifies the player reach, not the prey', () => {
  it('frenzy lets the player eat prey beyond normal reach', () => {
    // 猎物半径 5、距离 32：普通 reach 25 吃不到，狂热 reach 35 吃得到
    const normal = createMockState();
    const preyA = addEntity(normal, EntityType.Prey, 5, 32);
    runTick(normal);
    expect(normal.entities.has(preyA.id)).toBe(true);

    const frenzy = createMockState();
    frenzy.player.frenzyUntil = 15000;
    const preyB = addEntity(frenzy, EntityType.Prey, 5, 32);
    runTick(frenzy);
    expect(frenzy.entities.has(preyB.id)).toBe(false);
  });

  it('engulf mutation stacks amplify the player reach', () => {
    const state = createMockState();
    state.player.mutations = [{ id: 'mut_engulf', stacks: 2 }]; // 1.2^2 = 1.44
    // reach = 20*1.44 + 5 = 33.8 > 距离 32
    const prey = addEntity(state, EntityType.Prey, 5, 32);
    runTick(state);
    expect(state.entities.has(prey.id)).toBe(false);
  });

  it('frenzy does not let a predator kill from farther away', () => {
    const state = createMockState();
    state.player.frenzyUntil = 15000;
    // 掠食者半径 40（20 < 40*0.77，致命），距离 65：
    // 致命 reach = 60，吃不到玩家；旧公式 20 + 40*1.5 = 80 会误杀
    addEntity(state, EntityType.Predator, 40, 65);
    runTick(state);
    expect(state.status).toBe('playing');
  });

  it('predator inside lethal reach still kills during frenzy', () => {
    const state = createMockState();
    state.player.frenzyUntil = 15000;
    addEntity(state, EntityType.Predator, 40, 55); // 距离 55 < 致命 reach 60
    runTick(state);
    expect(state.status).toBe('death_animation');
  });
});

describe('prey size rule', () => {
  it('cannot eat prey bigger than the player', () => {
    const state = createMockState();
    // 猎物半径 25 > 玩家 20，距离 30 在 reach 45 内、重叠中
    const prey = addEntity(state, EntityType.Prey, 25, 30);
    runTick(state);
    expect(state.entities.has(prey.id)).toBe(true);
    expect(state.stats.totalEaten).toBe(0);
  });

  it('eats prey smaller than the player', () => {
    const state = createMockState();
    const prey = addEntity(state, EntityType.Prey, 15, 30);
    runTick(state);
    expect(state.entities.has(prey.id)).toBe(false);
  });
});

describe('shield deflect', () => {
  it('stuns the predator for a controlled 1200ms and keeps player out of the hash', () => {
    const state = createMockState(10000);
    state.player.shieldActive = true;
    const predator = addEntity(state, EntityType.Predator, 40, 50);
    runTick(state);
    expect(state.status).toBe('playing');
    expect(state.player.shieldActive).toBe(false);
    expect(predator.chargePhase).toBe('stunned');
    expect(predator.chargeTimer).toBe(11200);
    // 玩家从未入空间哈希，护盾弹开后也不该被塞进去
    const nearby = state.spatialHash.queryNearby(state.player.position, 500);
    expect(nearby).not.toContain('player');
  });
});
