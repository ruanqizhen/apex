// src/engine/entityPool.ts

import { AIEntity, EntityType, AIState } from './types';

export class EntityPool {
  private aiEntities: AIEntity[] = [];
  // 记录当前在池中的对象，防同一实体被 release 两次后发给两个使用者
  private pooled = new Set<AIEntity>();

  acquireAIEntity(): AIEntity {
    const pooledEntity = this.aiEntities.pop();
    if (pooledEntity) {
      this.pooled.delete(pooledEntity);
      pooledEntity.isAlive = true;
      return pooledEntity;
    }

    return {
      id: "",
      type: EntityType.Prey,
      position: { x: 0, y: 0 },
      velocity: { x: 0, y: 0 },
      facing: 0,
      mass: 0,
      radius: 0,
      isAlive: true,
      aiState: AIState.Idle,
      perceptionRadius: 0,
      baseSpeed: 0,
      wanderTarget: { x: 0, y: 0 },
      targetEntityId: null,
      speciesIndex: 0,
      itemType: undefined,
      frozenUntil: null,
      chargeTimer: undefined,
      chargePhase: undefined,
      chargeTarget: undefined,
    };
  }

  releaseAIEntity(entity: AIEntity): void {
    if (this.pooled.has(entity)) return; // 重复回收：忽略，避免同一对象入池两次
    // 全部字段清回安全默认值。生成路径目前会逐个覆盖，但不能靠这个
    // 保证：新生成路径漏写一个字段，就会带着上一条命的状态出生
    // （追击计时、冷静期、鱼群 ID、宝石值/过期时间都曾是这类残留）。
    entity.isAlive = false;
    entity.id = "";
    entity.type = EntityType.Prey;
    entity.position = { x: 0, y: 0 };
    entity.velocity = { x: 0, y: 0 };
    entity.facing = 0;
    entity.mass = 0;
    entity.radius = 0;
    entity.aiState = AIState.Idle;
    entity.perceptionRadius = 0;
    entity.baseSpeed = 0;
    entity.wanderTarget = { x: 0, y: 0 };
    entity.targetEntityId = null;
    entity.speciesIndex = 0;
    entity.itemType = undefined;
    entity.frozenUntil = null;
    entity.chaseStartedAt = undefined;
    entity.giveUpUntil = undefined;
    entity.satiatedUntil = undefined;
    entity.gulpUntil = undefined;
    entity.chargeTimer = undefined;
    entity.chargePhase = undefined;
    entity.chargeTarget = undefined;
    entity.flockId = undefined;
    entity.gemValue = undefined;
    entity.ttlUntil = undefined;
    this.pooled.add(entity);
    this.aiEntities.push(entity);
  }
}
