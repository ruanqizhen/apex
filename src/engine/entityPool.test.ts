import { describe, it, expect } from 'vitest';
import { EntityPool } from './entityPool';
import { EntityType, AIState } from './types';

describe('EntityPool', () => {
  it('double release does not hand the same object out twice', () => {
    const pool = new EntityPool();
    const a = pool.acquireAIEntity();
    pool.releaseAIEntity(a);
    pool.releaseAIEntity(a); // 重复回收应被忽略
    const b = pool.acquireAIEntity();
    const c = pool.acquireAIEntity();
    expect(b).toBe(a);
    expect(c).not.toBe(b);
  });

  it('release clears every field back to safe defaults', () => {
    const pool = new EntityPool();
    const e = pool.acquireAIEntity();
    // 模拟一条命里沾上的全部状态
    e.id = 'entity_42';
    e.type = EntityType.Predator;
    e.position = { x: 100, y: 200 };
    e.velocity = { x: 3, y: 4 };
    e.facing = 1.5;
    e.mass = 9999;
    e.radius = 56;
    e.aiState = AIState.Pursue;
    e.perceptionRadius = 400;
    e.baseSpeed = 2.5;
    e.wanderTarget = { x: 50, y: 60 };
    e.targetEntityId = 'player';
    e.speciesIndex = 4;
    e.frozenUntil = 123456;
    e.chaseStartedAt = 1000;
    e.giveUpUntil = 9000;
    e.chargePhase = 'charging';
    e.chargeTimer = 2000;
    e.chargeTarget = { x: 1, y: 2 };
    e.flockId = 'flock_7';
    e.gemValue = 300;
    e.ttlUntil = 8000;

    pool.releaseAIEntity(e);
    const reused = pool.acquireAIEntity();

    expect(reused).toBe(e);
    expect(reused.isAlive).toBe(true); // acquire 时置回
    expect(reused.id).toBe('');
    expect(reused.type).toBe(EntityType.Prey);
    expect(reused.position).toEqual({ x: 0, y: 0 });
    expect(reused.velocity).toEqual({ x: 0, y: 0 });
    expect(reused.facing).toBe(0);
    expect(reused.mass).toBe(0);
    expect(reused.radius).toBe(0);
    expect(reused.aiState).toBe(AIState.Idle);
    expect(reused.perceptionRadius).toBe(0);
    expect(reused.baseSpeed).toBe(0);
    expect(reused.wanderTarget).toEqual({ x: 0, y: 0 });
    expect(reused.targetEntityId).toBeNull();
    expect(reused.speciesIndex).toBe(0);
    expect(reused.itemType).toBeUndefined();
    expect(reused.frozenUntil).toBeNull();
    expect(reused.chaseStartedAt).toBeUndefined();
    expect(reused.giveUpUntil).toBeUndefined();
    expect(reused.chargePhase).toBeUndefined();
    expect(reused.chargeTimer).toBeUndefined();
    expect(reused.chargeTarget).toBeUndefined();
    expect(reused.flockId).toBeUndefined();
    expect(reused.gemValue).toBeUndefined();
    expect(reused.ttlUntil).toBeUndefined();
  });

  it('acquire after release returns the pooled object, marked alive', () => {
    const pool = new EntityPool();
    const a = pool.acquireAIEntity();
    pool.releaseAIEntity(a);
    expect(a.isAlive).toBe(false);
    const b = pool.acquireAIEntity();
    expect(b).toBe(a);
    expect(b.isAlive).toBe(true);
  });
});
