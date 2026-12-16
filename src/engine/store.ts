// src/engine/store.ts

import { createStore } from 'zustand/vanilla';
import { WorldState, Player, AIEntity, ParticleEvent, Vector2, EntityType, GameStoreActions } from './types';
import { GAME_CONFIG, getRadiusFromMass, getLevelUpThreshold } from '../config/gameConfig';
import { SpatialHashGridImpl } from './spatialHash';
import { EntityPool } from './entityPool';
import { movementSystem } from './systems/movementSystem';
import { cameraSystem, getDesiredPixelDiameter } from './systems/cameraSystem';
import { aiSystem } from './systems/aiSystem';
import { spawnSystem } from './systems/spawnSystem';
import { collisionSystem } from './systems/collisionSystem';
import { consumptionSystem } from './systems/consumptionSystem';
import { comboFrenzySystem } from './systems/comboFrenzySystem';
import { evolutionSystem } from './systems/evolutionSystem';
import { currentSystem } from './systems/currentSystem';
import { SoundManager } from './soundManager';

export type GameStore = WorldState & {
  actions: GameStoreActions;
  // 非权威渲染期状态
  canvasWidth: number;
  canvasHeight: number;
  // 历史最高质量纪录（localStorage 持久化，结算时更新）
  bestMass: number;
};

// ── localStorage 持久化（静音设置 + 最高纪录）──
// 访问全部包 try/catch：隐私模式/无痕窗口下 localStorage 可能抛错，
// 拿不到就用默认值，不能让游戏起不来。
const MUTED_STORAGE_KEY = 'apex:muted';
const BEST_MASS_STORAGE_KEY = 'apex:bestMass';

function readPersistedMuted(): boolean {
  try {
    return localStorage.getItem(MUTED_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function readPersistedBestMass(): number {
  try {
    const v = Number(localStorage.getItem(BEST_MASS_STORAGE_KEY));
    return Number.isFinite(v) && v > 0 ? v : 0;
  } catch {
    return 0;
  }
}

function persistMuted(muted: boolean) {
  try {
    localStorage.setItem(MUTED_STORAGE_KEY, muted ? '1' : '0');
  } catch {
    // 存不下就算了，不影响游玩
  }
}

// 候选纪录超过现有纪录时写回并返回新纪录，否则原样返回
function persistBestMass(candidate: number, currentBest: number): number {
  if (candidate <= currentBest) return currentBest;
  try {
    localStorage.setItem(BEST_MASS_STORAGE_KEY, String(candidate));
  } catch {
    // 同上，忽略
  }
  return candidate;
}

// 实例化全局对象池与空间哈希网格（格子大小根据初始玩家半径动态计算：r * 4）
const initialPlayerRadius = getRadiusFromMass(GAME_CONFIG.INITIAL_MASS);
export const globalEntityPool = new EntityPool();
export const globalSpatialHash = new SpatialHashGridImpl(initialPlayerRadius * 4);

const createInitialPlayer = (): Player => ({
  id: 'player',
  type: EntityType.Player,
  position: { x: 0, y: 0 },
  velocity: { x: 0, y: 0 },
  facing: 0,
  mass: GAME_CONFIG.INITIAL_MASS,
  radius: initialPlayerRadius,
  isAlive: true,
  poolIndex: -1,
  baseSpeed: GAME_CONFIG.BASE_SPEED,
  isDashing: false,
  dashHeldMs: 0,
  comboCount: 0,
  comboLastEatAt: 0,
  frenzyUntil: null,
  mutations: [],
  evolutionLevel: 0,
  isInvulnerableUntil: null,
  lastRehashRadius: initialPlayerRadius,
  magnetUntil: null,
  shieldActive: false,
  inkCooldownUntil: null,
});

export const gameStore = createStore<GameStore>((set, get) => {
  let particleIdCounter = 0;

  return {
    status: 'start_screen',
    logicalClockMs: 0,
    player: createInitialPlayer(),
    entities: new Map<string, AIEntity>(),
    spatialHash: globalSpatialHash,
    particles: [] as ParticleEvent[],
    camera: {
      position: { x: 0, y: 0 },
      scale: 4.54,
      targetScale: 4.54,
    },
    pendingEvolutionChoices: null,
    upgradeAnimationTimer: null,
    upgradeAnimationType: null,
    upgradeOriginalLevel: 0,
    killCamUntil: null,
    deathCinematic: null,
    currents: [],
    stats: {
      totalEaten: 0,
      maxMassReached: GAME_CONFIG.INITIAL_MASS,
      survivalMs: 0,
    },
    canvasWidth: 1024,
    canvasHeight: 640,
    muted: readPersistedMuted(),
    bestMass: readPersistedBestMass(),

    actions: {
      startGame: () => {
        // 先把持久化的静音设置同步给 SoundManager（它默认不静音），再播点击音
        SoundManager.setMuted(get().muted);
        // 播放点击音效并触发 AudioContext 恢复
        SoundManager.playClick();

        // 清空实体和哈希表
        const { entities } = get();
        entities.forEach(entity => globalEntityPool.releaseAIEntity(entity));
        entities.clear();
        globalSpatialHash.clear();

        // 重新计算哈希格子大小
        const player = createInitialPlayer();
        globalSpatialHash.cellSize = player.radius * 4;

        // 根据初始玩家半径和屏幕自适应计算相机的初始缩放比例（与 cameraSystem 共用公式）
        const desiredPixelDiameter = getDesiredPixelDiameter(get().canvasWidth, get().canvasHeight);
        const initialScale = desiredPixelDiameter / (2 * player.radius);

        set({
          status: 'playing',
          logicalClockMs: 0,
          player,
          entities: new Map<string, AIEntity>(),
          particles: [],
          camera: {
            position: { x: 0, y: 0 },
            scale: initialScale,
            targetScale: initialScale,
          },
          pendingEvolutionChoices: null,
          upgradeAnimationTimer: null,
          upgradeAnimationType: null,
          upgradeOriginalLevel: 0,
          killCamUntil: null,
          deathCinematic: null,
          currents: [],
          stats: {
            totalEaten: 0,
            maxMassReached: GAME_CONFIG.INITIAL_MASS,
            survivalMs: 0,
          },
        });
      },

      resetGame: () => {
        const { actions } = get();
        actions.startGame();
      },

      setDashing: (isDashing: boolean) => {
        set((state) => {
          // 松开冲刺（false）任何状态都要生效：选卡/过场期间松手若被状态守卫
          // 吞掉，回到 playing 后无人按键还会继续冲刺扣质量。
          if (!isDashing) {
            return state.player.isDashing
              ? { player: { ...state.player, isDashing: false } }
              : {};
          }
          if (state.status !== 'playing') return {};

          // 质量下限保护：当前等级阈值的 50%（与 movementSystem 同一公式），
          // 避免高等级把自己冲回蝌蚪大小；低等级时不低于初始质量的一半。
          const minMass = Math.max(
            GAME_CONFIG.INITIAL_MASS * GAME_CONFIG.MASS_LOWER_LIMIT_PERCENT,
            getLevelUpThreshold(state.player.evolutionLevel) * 0.5
          );
          if (state.player.mass <= minMass) {
            return { player: { ...state.player, isDashing: false } };
          }
          return { player: { ...state.player, isDashing: true } };
        });
      },

      setInputDirection: (dir: Vector2) => {
        // 更新玩家速度朝向，实际更新在 movementSystem 中进行，这里仅存一个目标速度方向
        // 可以直接存入 velocity 或临时状态，为了解耦我们在 store 里仅由 movementSystem 每 tick 差值计算
        // 我们可以直接把当前的移动输入朝向记录在 velocity (作为一个指示方向) 或记录在 player 某个自定义变量中
        // 为了严格符合 BaseEntity/Player 接口，我们将方向计算直接应用在 movementSystem 中读取的鼠标状态上，
        // 或者可以在 player.velocity 里暂时保存输入方向向量（在 movementSystem 运行前）
        set((state) => {
          if (state.status !== 'playing') return {};
          return {
            player: {
              ...state.player,
              velocity: dir // 暂时将输入方向保存在 velocity 中，供 movementSystem 读取并处理成实际速度
            }
          };
        });
      },

      applyMutation: (mutationId: string) => {
        // 先用 get() 读状态算好，再 set，最后播音/发粒子：
        // 副作用不进 set updater，避免 updater 被重放时重复播音、重复叠层。
        const state = get();
        if (state.status !== 'paused_evolution') return;
        // 完整性校验：只能选本轮待选列表里的卡，防止白白消耗一次升级
        if (!state.pendingEvolutionChoices?.some((c) => c.id === mutationId)) return;
        const card = GAME_CONFIG.MUTATION_POOL.find(m => m.id === mutationId);
        if (!card) return;

        const existing = state.player.mutations.find(m => m.id === mutationId);
        const mutations = existing
          ? state.player.mutations.map(m =>
              m.id === mutationId && card.isStackable ? { ...m, stacks: m.stacks + 1 } : m
            )
          : [...state.player.mutations, { id: mutationId, stacks: 1 }];

        const currentLevel = state.player.evolutionLevel;
        const nextLevel = currentLevel + 1;
        // 检测大突破升级节点 (Tadpole->2->Fry, Fry->4->Juv, Juv->6->Pred, Pred->8->Leviathan)
        const isMajorUpgrade = nextLevel === 2 || nextLevel === 4 || nextLevel === 6 || nextLevel === 8;

        // 恢复游戏状态（若为大突破，切入 upgrade_animation 过场特写）
        set({
          status: isMajorUpgrade ? 'upgrade_animation' : 'playing',
          pendingEvolutionChoices: null,
          upgradeAnimationTimer: isMajorUpgrade ? state.logicalClockMs + 2500 : null,
          upgradeAnimationType: isMajorUpgrade
            ? (nextLevel === 2 ? 'tadpole_to_fry' : nextLevel === 4 ? 'fry_to_juv' : nextLevel === 6 ? 'juv_to_pred' : 'pred_to_levi')
            : null,
          upgradeOriginalLevel: currentLevel,
          player: {
            ...state.player,
            mutations,
            evolutionLevel: nextLevel,
            isDashing: false,
            radius: getRadiusFromMass(getLevelUpThreshold(nextLevel)),
            // 获得无敌保护
            isInvulnerableUntil: state.logicalClockMs + (isMajorUpgrade ? 3500 : 1000)
          }
        });

        // 播放升级音效
        if (isMajorUpgrade) {
          SoundManager.playLevelUp();
        } else {
          SoundManager.playClick();
        }

        if (isMajorUpgrade) {
          // 爆散金黄色全屏冲击波粒子
          get().actions.emitParticle({
            kind: 'combo_flash',
            position: { ...state.player.position },
            ttlMs: 1500,
            meta: { radius: state.player.radius * 6.5 }
          });

          // 爆散 20 个喷涌而出的黄金小粒子
          for (let i = 0; i < 20; i++) {
            const angle = Math.random() * Math.PI * 2;
            const dist = state.player.radius * (0.8 + Math.random() * 2.0);
            get().actions.emitParticle({
              kind: 'item_pickup',
              position: {
                x: state.player.position.x + Math.cos(angle) * dist,
                y: state.player.position.y + Math.sin(angle) * dist
              },
              ttlMs: 800 + Math.random() * 400,
              meta: { colorType: 2 } // 黄金发光色 (默认黄色)
            });
          }
        }
      },

      emitParticle: (particle: Omit<ParticleEvent, 'id' | 'createdAt'>) => {
        set((state) => {
          const id = `particle_${particleIdCounter++}`;
          const newParticle: ParticleEvent = {
            ...particle,
            id,
            createdAt: state.logicalClockMs,
          };
          return {
            particles: [...state.particles, newParticle]
          };
        });
      },

      triggerActiveSkill: () => {
        const state = get();
        if (state.status !== 'playing') return;
        const player = state.player;
        const clock = state.logicalClockMs;

        // 1. 检查是否拥有主动突变：mut_ink
        const hasInkMutation = player.mutations.some(m => m.id === 'mut_ink');
        if (!hasInkMutation) return;

        // 2. 检查技能冷却时间 (10秒 CD)
        if (player.inkCooldownUntil !== null && clock < player.inkCooldownUntil) return;

        // 播放主动技能音效
        SoundManager.playInkSkill();

        // 3. 喷发墨汁：在玩家身后释放
        const angle = player.facing + Math.PI; // 反方向
        const spawnDist = player.radius * 0.8;
        const inkPos = {
          x: player.position.x + Math.cos(angle) * spawnDist,
          y: player.position.y + Math.sin(angle) * spawnDist
        };

        // 产生 ink_cloud 粒子，存活 5 秒，范围半径为 120 世界单位
        get().actions.emitParticle({
          kind: 'ink_cloud',
          position: inkPos,
          ttlMs: 5000,
          meta: {
            radius: 120
          }
        });

        // 4. 设置 10 秒冷却
        set((state) => ({
          player: {
            ...state.player,
            inkCooldownUntil: clock + 10000
          }
        }));
      },

      cheatGainMass: () => {
        const state = get();
        if (state.status !== 'playing') return;
        const nextThreshold = getLevelUpThreshold(state.player.evolutionLevel + 1);
        set({
          player: {
            ...state.player,
            mass: nextThreshold
          }
        });
        // 播放作弊获取 mass 音效（非 playing 时上面已返回，不播）
        SoundManager.playItemPickup();
      },

      setCanvasSize: (width: number, height: number) => {
        set({ canvasWidth: width, canvasHeight: height });
      },

      setPaused: (paused: boolean) => {
        // 暂停时冲刺声要停：runFixedTick 只在 playing 分支更新冲刺声，
        // 不显式停的话隆隆声会在暂停菜单里一直响。
        if (paused && get().status === 'playing') {
          SoundManager.updateDashSound(false);
        }
        set((state) => {
          // 注意：不要复用 paused_evolution，那是选突变基因的专用状态，
          // 复用它会在暂停时错误弹出进化卡片。普通暂停用独立的 paused 状态，
          // 游戏循环遇到非游玩状态会自动清零累加器、冻结逻辑时钟，
          // 因此暂停期间世界静止、解冻后不会瞬间跳跃。
          if (paused && state.status === 'playing') {
            return {
              status: 'paused',
              player: { ...state.player, isDashing: false },
            };
          } else if (!paused && state.status === 'paused') {
            return { status: 'playing' };
          }
          return {};
        });
      },

      quitToMenu: () => {
        SoundManager.updateDashSound(false);
        const { entities } = get();
        const nextBestMass = persistBestMass(get().stats.maxMassReached, get().bestMass);
        entities.forEach((entity) => globalEntityPool.releaseAIEntity(entity));
        entities.clear();
        globalSpatialHash.clear();
        set({
          status: 'start_screen',
          logicalClockMs: 0,
          player: createInitialPlayer(),
          entities: new Map<string, AIEntity>(),
          particles: [],
          pendingEvolutionChoices: null,
          upgradeAnimationTimer: null,
          upgradeAnimationType: null,
          upgradeOriginalLevel: 0,
          killCamUntil: null,
          deathCinematic: null,
          currents: [],
          stats: {
            totalEaten: 0,
            maxMassReached: GAME_CONFIG.INITIAL_MASS,
            survivalMs: 0,
          },
          bestMass: nextBestMass,
        });
      },

      toggleMute: () => {
        const nextMuted = !get().muted;
        set({ muted: nextMuted });
        SoundManager.setMuted(nextMuted);
        persistMuted(nextMuted);
      },

      onLevelUp: () => {
        SoundManager.playItemPickup(); // 弹窗选择性状时的提示音
      },

      onGameOver: () => {
        SoundManager.playGameOver(); // 被吃掉/游戏结束音效
      },

      runFixedTick: (dt: number) => {
        set((state) => {
          if (
            state.status !== 'playing' &&
            state.status !== 'upgrade_animation' &&
            state.status !== 'death_animation'
          )
            return {};

          const nextClock = state.logicalClockMs + dt;
          
          // 过滤已过期的粒子
          const nextParticles = state.particles.filter(
            p => nextClock - p.createdAt < p.ttlMs
          );

          // 1. 如果处于大突破过场动画状态，暂停一切物理和 AI，仅处理时钟、粒子和相机缩放 (Task 2/4)
          if (state.status === 'upgrade_animation') {
            const isFinished = state.upgradeAnimationTimer !== null && nextClock >= state.upgradeAnimationTimer;

            // 过场 2.5 秒里世界冻结但逻辑时钟照走，连击/狂热/磁力/冰冻/追击等
            // 按绝对时间戳记的计时会被偷跑。过场结束时把相关时间戳整体后移
            // 过场时长，相当于这 2.5 秒对 gameplay 计时不存在。
            // isInvulnerableUntil 结束时已重置为 nextClock+1000，不重复后移。
            const shift = isFinished ? 2500 : 0;
            const shiftTs = <T extends number | null | undefined>(v: T): T =>
              v === null || v === undefined ? v : ((v + shift) as T);

            const shiftedPlayer: Player = isFinished
              ? {
                  ...state.player,
                  comboLastEatAt: state.player.comboLastEatAt + shift,
                  frenzyUntil: shiftTs(state.player.frenzyUntil) ?? null,
                  magnetUntil: shiftTs(state.player.magnetUntil) ?? null,
                  inkCooldownUntil: shiftTs(state.player.inkCooldownUntil) ?? null,
                  isInvulnerableUntil: nextClock + 1000,
                }
              : state.player;

            const shiftedEntities = isFinished
              ? new Map(
                  Array.from(state.entities.entries()).map(([id, e]) => [
                    id,
                    {
                      ...e,
                      frozenUntil: shiftTs(e.frozenUntil),
                      chaseStartedAt: shiftTs(e.chaseStartedAt),
                      giveUpUntil: shiftTs(e.giveUpUntil),
                      chargeTimer: shiftTs(e.chargeTimer),
                      ttlUntil: shiftTs(e.ttlUntil),
                    },
                  ])
                )
              : state.entities;

            const shiftedParticles = isFinished
              ? nextParticles.map((pt) => ({ ...pt, createdAt: pt.createdAt + shift }))
              : nextParticles;

            const shiftedCurrents = isFinished
              ? state.currents.map((c) => ({ ...c, createdAt: c.createdAt + shift }))
              : state.currents;

            const shiftedKillCamUntil = isFinished
              ? shiftTs(state.killCamUntil) ?? null
              : state.killCamUntil;

            const nextStats = { ...state.stats, survivalMs: state.stats.survivalMs + dt };

            const updatedStateForCamera: WorldState = {
              status: isFinished ? 'playing' : 'upgrade_animation',
              logicalClockMs: nextClock,
              player: shiftedPlayer,
              entities: shiftedEntities,
              spatialHash: state.spatialHash,
              particles: shiftedParticles,
              camera: { ...state.camera },
              pendingEvolutionChoices: state.pendingEvolutionChoices,
              upgradeAnimationTimer: isFinished ? null : state.upgradeAnimationTimer,
              upgradeAnimationType: isFinished ? null : state.upgradeAnimationType,
              upgradeOriginalLevel: state.upgradeOriginalLevel,
              killCamUntil: shiftedKillCamUntil,
              deathCinematic: null,
              currents: shiftedCurrents,
              stats: nextStats,
              muted: state.muted
            };
            cameraSystem(updatedStateForCamera, state.canvasWidth, state.canvasHeight);

            return {
              logicalClockMs: nextClock,
              particles: shiftedParticles,
              status: isFinished ? 'playing' : 'upgrade_animation',
              upgradeAnimationTimer: isFinished ? null : state.upgradeAnimationTimer,
              upgradeAnimationType: isFinished ? null : state.upgradeAnimationType,
              camera: updatedStateForCamera.camera,
              killCamUntil: shiftedKillCamUntil,
              currents: shiftedCurrents,
              entities: shiftedEntities,
              stats: nextStats,
              player: shiftedPlayer,
            };
          }

          // 2. 如果处于被大鱼吞噬特写死亡动画状态
          if (state.status === 'death_animation') {
            const death = state.deathCinematic;
            if (!death) {
              return { status: 'game_over' };
            }

            const progress = Math.min(1.0, (nextClock - death.startClockMs) / death.durationMs);
            const isFinished = progress >= 1.0;

            // 大鱼向前突进扑咬 (前 40% 阶段)
            const nextEntities = new Map(state.entities);
            const killer = nextEntities.get(death.killerId);
            if (killer && progress < 0.40) {
              const lungeSpeed = (death.killerRadius * 0.55) / (death.durationMs * 0.40 / 1000);
              killer.position.x += Math.cos(killer.facing) * lungeSpeed * (dt / 1000);
              killer.position.y += Math.sin(killer.facing) * lungeSpeed * (dt / 1000);
            }

            // 在 0.40 咬合瞬间产生血沫/吞食水花粒子
            let updatedDeath = death;
            if (progress >= 0.40 && !death.hasBitten) {
              updatedDeath = { ...death, hasBitten: true };
              const mouthX = killer
                ? killer.position.x + Math.cos(killer.facing) * killer.radius * 0.85
                : death.playerStartPosition.x;
              const mouthY = killer
                ? killer.position.y + Math.sin(killer.facing) * killer.radius * 0.85
                : death.playerStartPosition.y;

              for (let pi = 0; pi < 16; pi++) {
                nextParticles.push({
                  id: `death_chomp_${nextClock}_${pi}`,
                  kind: 'eat_burst',
                  position: {
                    x: mouthX + (Math.random() - 0.5) * Math.max(death.playerStartRadius, 10) * 2.0,
                    y: mouthY + (Math.random() - 0.5) * Math.max(death.playerStartRadius, 10) * 2.0,
                  },
                  createdAt: nextClock,
                  ttlMs: 800 + Math.random() * 400,
                  meta: { isLethal: 1 },
                });
              }
            }

            const nextStats = { ...state.stats, survivalMs: state.stats.survivalMs + dt };

            const updatedStateForCamera: WorldState = {
              status: isFinished ? 'game_over' : 'death_animation',
              logicalClockMs: nextClock,
              player: state.player,
              entities: nextEntities,
              spatialHash: state.spatialHash,
              particles: nextParticles,
              camera: { ...state.camera },
              pendingEvolutionChoices: state.pendingEvolutionChoices,
              upgradeAnimationTimer: null,
              upgradeAnimationType: null,
              upgradeOriginalLevel: state.upgradeOriginalLevel,
              killCamUntil: null,
              deathCinematic: isFinished ? null : updatedDeath,
              currents: state.currents,
              stats: nextStats,
              muted: state.muted,
            };
            cameraSystem(updatedStateForCamera, state.canvasWidth, state.canvasHeight);

            if (isFinished) {
              state.actions?.onGameOver?.();
              return {
                logicalClockMs: nextClock,
                particles: nextParticles,
                status: 'game_over',
                deathCinematic: null,
                camera: updatedStateForCamera.camera,
                entities: nextEntities,
                stats: nextStats,
                // 结算时更新最高纪录并持久化
                bestMass: persistBestMass(state.stats.maxMassReached, state.bestMass),
                player: {
                  ...state.player,
                  isAlive: false,
                },
              };
            }

            return {
              logicalClockMs: nextClock,
              particles: nextParticles,
              deathCinematic: updatedDeath,
              camera: updatedStateForCamera.camera,
              entities: nextEntities,
              stats: nextStats,
            };
          }

          // 击杀特写慢动作处理 (Kill Cam)
          let effectiveDt = dt;
          const isKillCam = state.killCamUntil !== null && state.killCamUntil > nextClock;
          if (isKillCam) {
            effectiveDt = dt * 0.3; // 慢动作系数
          }
          // 清理已过期的 killCam
          const nextKillCamUntil = (state.killCamUntil !== null && state.killCamUntil <= nextClock) ? null : state.killCamUntil;

          const nextSurvivalMs = state.stats.survivalMs + dt;

          const updatedState: WorldState = {
            status: state.status,
            logicalClockMs: nextClock,
            player: { ...state.player },
            entities: new Map(state.entities),
            spatialHash: state.spatialHash,
            particles: [...nextParticles],
            camera: { ...state.camera },
            pendingEvolutionChoices: state.pendingEvolutionChoices,
            upgradeAnimationTimer: state.upgradeAnimationTimer,
            upgradeAnimationType: state.upgradeAnimationType,
            upgradeOriginalLevel: state.upgradeOriginalLevel,
            killCamUntil: nextKillCamUntil,
            deathCinematic: state.deathCinematic,
            currents: [...state.currents],
            stats: {
              ...state.stats,
              survivalMs: nextSurvivalMs
            },
            muted: state.muted,
            actions: state.actions
          };

          // 物理位移与冲刺消耗
          movementSystem(updatedState, effectiveDt, (particle: Omit<ParticleEvent, 'id' | 'createdAt'>) => {
            const id = `particle_${particleIdCounter++}`;
            updatedState.particles.push({
              ...particle,
              id,
              createdAt: nextClock,
            });
          });

          // AI状态与速度计算
          aiSystem(updatedState, effectiveDt);

          // 弹性物理碰撞
          collisionSystem(updatedState);

          // 吞噬结算
          consumptionSystem(updatedState, globalEntityPool, (particle: Omit<ParticleEvent, 'id' | 'createdAt'>) => {
            const id = `particle_${particleIdCounter++}`;
            updatedState.particles.push({
              ...particle,
              id,
              createdAt: nextClock,
            });
          });

          // 连击与狂热系统更新
          comboFrenzySystem(updatedState, (particle: Omit<ParticleEvent, 'id' | 'createdAt'>) => {
            const id = `particle_${particleIdCounter++}`;
            updatedState.particles.push({
              ...particle,
              id,
              createdAt: nextClock,
            });
          });

          // 突变进化升级检查
          evolutionSystem(updatedState);

          // 深海涌流环境系统
          currentSystem(updatedState, effectiveDt, state.canvasWidth, state.canvasHeight);

          // 动态生态补充与越界回收
          spawnSystem(updatedState, effectiveDt, state.canvasWidth, state.canvasHeight, globalEntityPool);

          // 相机居中与缩放
          cameraSystem(updatedState, state.canvasWidth, state.canvasHeight);

          // 更新冲刺气泡声音状态
          SoundManager.updateDashSound(
            updatedState.player.isAlive && updatedState.player.isDashing && updatedState.status === 'playing'
          );

          return {
            status: updatedState.status,
            logicalClockMs: updatedState.logicalClockMs,
            particles: updatedState.particles,
            stats: updatedState.stats,
            player: updatedState.player,
            camera: updatedState.camera,
            entities: updatedState.entities,
            pendingEvolutionChoices: updatedState.pendingEvolutionChoices,
            upgradeAnimationTimer: updatedState.upgradeAnimationTimer,
            upgradeAnimationType: updatedState.upgradeAnimationType,
            upgradeOriginalLevel: updatedState.upgradeOriginalLevel,
            killCamUntil: updatedState.killCamUntil,
            deathCinematic: updatedState.deathCinematic,
            currents: updatedState.currents
          };
        });
      }
    }
  };
});
