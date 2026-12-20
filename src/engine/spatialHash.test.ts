import { describe, it, expect, beforeEach } from 'vitest';
import { SpatialHashGridImpl } from './spatialHash';
import { EntityType, AIState } from './types';
import type { AIEntity } from './types';

function makeEntity(id: string, x: number, y: number, radius = 10): AIEntity {
  return {
    id,
    type: EntityType.Prey,
    position: { x, y },
    velocity: { x: 0, y: 0 },
    facing: 0,
    mass: 100,
    radius,
    isAlive: true,
    aiState: AIState.Wander,
    perceptionRadius: 100,
    baseSpeed: 1,
    wanderTarget: { x: 0, y: 0 },
    targetEntityId: null,
    speciesIndex: 0,
  };
}

describe('SpatialHashGridImpl', () => {
  let grid: SpatialHashGridImpl;

  beforeEach(() => {
    grid = new SpatialHashGridImpl(20);
  });

  it('should insert and query nearby entities', () => {
    const e1 = makeEntity('a', 0, 0);
    grid.insert(e1);
    const nearby = grid.queryNearby({ x: 0, y: 0 }, 5);
    expect(nearby).toContain('a');
  });

  it('should not return entities far away', () => {
    const e1 = makeEntity('a', 0, 0);
    const e2 = makeEntity('b', 1000, 1000);
    grid.insert(e1);
    grid.insert(e2);
    const nearby = grid.queryNearby({ x: 0, y: 0 }, 5);
    expect(nearby).toContain('a');
    expect(nearby).not.toContain('b');
  });

  it('should update position correctly', () => {
    const e1 = makeEntity('a', 0, 0);
    grid.insert(e1);
    const prev = { x: 0, y: 0 };
    e1.position = { x: 100, y: 100 };
    grid.update(e1, prev);
    expect(grid.queryNearby({ x: 0, y: 0 }, 5)).not.toContain('a');
    expect(grid.queryNearby({ x: 100, y: 100 }, 5)).toContain('a');
  });

  it('should remove entity', () => {
    const e1 = makeEntity('a', 0, 0);
    grid.insert(e1);
    grid.remove(e1);
    expect(grid.queryNearby({ x: 0, y: 0 }, 5)).not.toContain('a');
  });

  it('update on a never-inserted entity does not resurrect it into the hash', () => {
    // 玩家单独存储、从未 insert；护盾弹开路径曾对它调 update，
    // 旧实现会把 'player' id 塞进格子且位置永不更新。
    const player = makeEntity('player', 0, 0);
    const prev = { x: 0, y: 0 };
    player.position = { x: 500, y: 500 };
    grid.update(player, prev);
    expect(grid.queryNearby({ x: 500, y: 500 }, 50)).not.toContain('player');
    expect(grid.queryNearby({ x: 0, y: 0 }, 50)).not.toContain('player');
    expect(grid.cells.size).toBe(0);
  });

  it('remove works even if the entity moved without update', () => {
    const e1 = makeEntity('a', 0, 0);
    grid.insert(e1);
    e1.position = { x: 1000, y: 1000 }; // 被未走 update 的路径挪走
    grid.remove(e1);
    expect(grid.queryNearby({ x: 0, y: 0 }, 50)).not.toContain('a');
    expect(grid.cells.size).toBe(0);
  });

  it('re-inserting the same id in a new cell does not duplicate it', () => {
    const e1 = makeEntity('a', 0, 0);
    grid.insert(e1);
    e1.position = { x: 500, y: 500 };
    grid.insert(e1);
    expect(grid.queryNearby({ x: 0, y: 0 }, 50)).not.toContain('a');
    expect(grid.queryNearby({ x: 500, y: 500 }, 50)).toEqual(['a']);
  });

  it('huge radius query (late game) returns only in-box entities, fast', () => {
    // Lvl 10+ 查询半径上万、cellSize 20：包围盒上千万格，
    // 不能逐格扫空地（后期卡顿根源），改遍历已占格子
    grid.insert(makeEntity('near', 1000, -2000));
    grid.insert(makeEntity('far', 100000, 100000));
    const t0 = performance.now();
    const found = grid.queryNearby({ x: 0, y: 0 }, 50000);
    const elapsed = performance.now() - t0;
    expect(found).toContain('near');
    expect(found).not.toContain('far');
    expect(elapsed).toBeLessThan(50);
  });

  it('should clear all', () => {
    grid.insert(makeEntity('a', 0, 0));
    grid.insert(makeEntity('b', 10, 10));
    grid.clear();
    expect(grid.queryNearby({ x: 0, y: 0 }, 100)).toHaveLength(0);
  });
});
