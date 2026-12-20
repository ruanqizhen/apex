// src/render/CanvasRenderer.ts

import { GameStore } from '../engine/store';
import { drawBackground } from './drawBackground';
import { drawEntity, squidStealthAlpha } from './drawEntity';
import { drawParticles } from './drawParticles';
import { AIEntity, EntityType, OceanCurrent, Player } from '../engine/types';
import { GAME_CONFIG } from '../config/gameConfig';

let canvasEl: HTMLCanvasElement | null = null;
let canvasCtx: CanvasRenderingContext2D | null = null;
let fps = 0;
let lastFpsUpdate = 0;
let frameCount = 0;

// 调试面板默认关闭：仅开发模式，或线上显式加 ?debug=1 时才显示。
// 之前正式版无条件显示（宽屏即画），属于误留到线上的调试信息。
const isDebugOverlayEnabled =
  import.meta.env.DEV ||
  (typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('debug'));

export const CanvasRenderer = {
  init(canvas: HTMLCanvasElement) {
    canvasEl = canvas;
    canvasCtx = canvas.getContext('2d');
  },

  render(state: GameStore) {
    if (!canvasCtx) return;
    const ctx = canvasCtx;
    const { canvasWidth, canvasHeight, camera, player, entities, particles, logicalClockMs } = state;

    // DPR：canvas backing store 可能按 devicePixelRatio 放大（App 负责尺寸），
    // state.canvasWidth 仍是 CSS 像素。推导 dpr 后把变换设到 CSS 像素坐标系，
    // 后面所有绘制（清屏、全屏特效、相机变换）都按 CSS 像素写；
    // dpr=1 时 setTransform 是恒等变换，行为与之前完全一致。
    const dpr =
      canvasEl && canvasWidth > 0 && canvasEl.width > 0
        ? canvasEl.width / canvasWidth
        : 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const isFrenzy = player.frenzyUntil !== null && player.frenzyUntil > logicalClockMs;
    const isKillCam = state.killCamUntil !== null && state.killCamUntil > logicalClockMs;

    // 1. 清屏并绘制海洋渐变背景与星斑
    drawBackground(ctx, canvasWidth, canvasHeight, camera, logicalClockMs, isFrenzy);

    // 2. 变换到相机世界坐标系进行实体渲染
    const cx = canvasWidth / 2;
    const cy = canvasHeight / 2;

    ctx.save();
    // 相机居中玩家：移动到屏幕中心 -> 相机缩放 -> 反向移动到相机世界位置
    ctx.translate(cx, cy);
    ctx.scale(camera.scale, camera.scale);
    ctx.translate(-camera.position.x, -camera.position.y);

    // 绘制深海涌流可视化
    this.renderCurrentsWorld(ctx, state.currents, logicalClockMs, camera.scale);

    // 绘制普通 AI 生态实体（视口裁剪：实体上限约 148、生成范围是视口
    // 对角线 1.0-2.5 倍，多数在屏外，之前无条件全量精绘）
    const viewHalfW = canvasWidth / 2 / camera.scale;
    const viewHalfH = canvasHeight / 2 / camera.scale;
    entities.forEach((entity) => {
      if (!entity.isAlive) return;
      // 身体+尾巴最远伸到约 2.5 个半径，留 3 倍余量
      const margin = entity.radius * 3;
      if (
        Math.abs(entity.position.x - camera.position.x) > viewHalfW + margin ||
        Math.abs(entity.position.y - camera.position.y) > viewHalfH + margin
      ) {
        return;
      }
      drawEntity(ctx, entity, state);
    });

    // 绘制玩家自己
    if (player.isAlive) {
      drawEntity(ctx, player, state);
    }

    // 绘制爆发与拖尾粒子 (传入玩家坐标、朝向、半径用于吞噬物理吸入动画)
    drawParticles(ctx, particles, logicalClockMs, player.position, player.facing, player.radius);

    // 可吃 / 致命 / 吃不动轮廓：仍在相机变换内，用世界坐标画，线宽除以缩放保持屏上等粗。
    // 死亡过场跳过威胁圈/危险箭头/小地图：相机已聚焦杀手，位置口径对不上，
    // 且过场里这些 UI 层只会分散注意力。
    if (state.status !== 'death_animation') {
      this.renderThreatRings(ctx, state);
    }

    ctx.restore();

    // 绘制全屏狂热后处理特效 (PRD 5.3)
    if (isFrenzy) {
      ctx.save();
      const grad = ctx.createRadialGradient(
        canvasWidth / 2, canvasHeight / 2, Math.min(canvasWidth, canvasHeight) * 0.2,
        canvasWidth / 2, canvasHeight / 2, Math.max(canvasWidth, canvasHeight) * 0.7
      );
      grad.addColorStop(0, 'rgba(244, 197, 66, 0.0)');
      grad.addColorStop(0.5, 'rgba(244, 197, 66, 0.05)');
      grad.addColorStop(1, 'rgba(244, 197, 66, 0.22)');
      
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, canvasWidth, canvasHeight);
      ctx.restore();
    }

    // 击杀特写全屏暗角效果
    if (isKillCam) {
      ctx.save();
      const vigGrad = ctx.createRadialGradient(
        canvasWidth / 2, canvasHeight / 2, Math.min(canvasWidth, canvasHeight) * 0.25,
        canvasWidth / 2, canvasHeight / 2, Math.max(canvasWidth, canvasHeight) * 0.65
      );
      vigGrad.addColorStop(0, 'rgba(0, 0, 0, 0.0)');
      vigGrad.addColorStop(0.6, 'rgba(0, 0, 0, 0.15)');
      vigGrad.addColorStop(1, 'rgba(0, 0, 0, 0.5)');
      ctx.fillStyle = vigGrad;
      ctx.fillRect(0, 0, canvasWidth, canvasHeight);
      ctx.restore();
    }

    // 被大鱼吞噬特写死亡电影感暗角与遮幅
    if (state.status === 'death_animation' && state.deathCinematic) {
      const death = state.deathCinematic;
      const progress = Math.min(1.0, (logicalClockMs - death.startClockMs) / death.durationMs);

      ctx.save();
      const deathGrad = ctx.createRadialGradient(
        canvasWidth / 2, canvasHeight / 2, Math.min(canvasWidth, canvasHeight) * 0.2,
        canvasWidth / 2, canvasHeight / 2, Math.max(canvasWidth, canvasHeight) * 0.7
      );
      const intensity = Math.min(1.0, progress * 1.5);
      deathGrad.addColorStop(0, 'rgba(40, 5, 5, 0.0)');
      deathGrad.addColorStop(0.5, `rgba(180, 20, 20, ${0.15 * intensity})`);
      deathGrad.addColorStop(1, `rgba(30, 0, 0, ${0.65 * intensity})`);
      ctx.fillStyle = deathGrad;
      ctx.fillRect(0, 0, canvasWidth, canvasHeight);

      // 上下电影遮幅黑边（Cinema Letterbox）
      const barHeight = Math.min(canvasHeight * 0.08, 48) * intensity;
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, canvasWidth, barHeight);
      ctx.fillRect(0, canvasHeight - barHeight, canvasWidth, barHeight);
      ctx.restore();
    }

    // 危险预警指示器（死亡过场跳过，理由同威胁圈）
    if (state.status !== 'death_animation') {
      this.renderDangerIndicators(ctx, state);
    }

    // 3. 绘制 Debug Overlay：仅调试模式展示，避免移动端遮挡操作与视野，
    // 也避免正式版玩家看到 FPS/AI 数量等内部信息。
    if (canvasWidth >= 1024 && isDebugOverlayEnabled) {
      this.renderDebugOverlay(ctx, state);
    }

    // 4. 迷你地图（死亡过场跳过）
    if (state.status !== 'death_animation') {
      this.renderMinimap(ctx, state);
    }
  },

  // 深海涌流世界坐标绘制（在相机变换内调用）
  renderCurrentsWorld(ctx: CanvasRenderingContext2D, currents: OceanCurrent[], clock: number, cameraScale: number) {
    for (const current of currents) {
      const age = clock - current.createdAt;
      // 衰减透明度：最后 25% 时间渐出
      const fadeStart = current.ttlMs * 0.75;
      const alpha = age > fadeStart
        ? 0.35 * (1.0 - (age - fadeStart) / (current.ttlMs - fadeStart))
        : 0.35;
      if (alpha <= 0.01) continue;

      ctx.save();
      ctx.translate(current.position.x, current.position.y);
      ctx.rotate(current.direction);

      // 绘制流带底色（半透明蓝白色椭圆）
      const halfLen = current.length * 0.5;
      const halfWid = current.width * 0.5;
      ctx.globalAlpha = alpha * 0.4;
      ctx.fillStyle = 'rgba(120, 200, 255, 0.5)';
      ctx.beginPath();
      ctx.ellipse(0, 0, halfLen, halfWid, 0, 0, Math.PI * 2);
      ctx.fill();

      // 绘制流线粒子（动态偏移产生流动感）
      ctx.globalAlpha = alpha;
      // 流带长度是玩家半径的 12-28 倍，半径指数增长后 length/20 可达上万条线
      // 每帧 stroke——10 关后卡顿的真根源。封顶 120 条，分布仍铺满流带。
      const lineCount = Math.min(120, Math.floor(current.length / 20));
      const timeOffset = (clock * current.speed * 0.005) % (current.length * 0.8);
      for (let i = 0; i < lineCount; i++) {
        const baseX = -halfLen + (i / lineCount) * current.length;
        const x = ((baseX + timeOffset + halfLen) % current.length) - halfLen;
        const ySpread = (Math.sin(i * 2.7 + clock * 0.001) * 0.6) * halfWid;
        // 线长按屏上约 12px 放大，早期（cameraScale 大）保持原样
        const lineLen = Math.max(8 + Math.sin(i * 1.3) * 4, 12 / cameraScale);

        ctx.strokeStyle = `rgba(180, 230, 255, ${0.5 + Math.sin(i * 1.7 + clock * 0.002) * 0.3})`;
        ctx.lineWidth = 1.5 / cameraScale;
        ctx.beginPath();
        ctx.moveTo(x, ySpread);
        ctx.lineTo(x + lineLen, ySpread);
        ctx.stroke();
      }

      ctx.restore();
    }
  },

  // 威胁分类：与 consumptionSystem 的判定口径一致（不要只看体型）。
  // Lvl 0-1 时任何鱼类接触都致命；2 级起按半径分可吃 / 致命 / 吃不动。
  // 浮游生物、道具、宝石不画轮廓（前者太小太多，后者已有专属样式）。
  classifyThreat(entity: AIEntity, player: Player): 'edible' | 'lethal' | 'too-big' | null {
    if (!entity.isAlive) return null;
    if (
      entity.type === EntityType.Plankton ||
      entity.type === EntityType.Item ||
      entity.type === EntityType.Gem ||
      entity.type === EntityType.Player
    ) {
      return null;
    }
    if (player.evolutionLevel <= 1) return 'lethal';
    if (entity.radius <= player.radius) return 'edible';
    if (
      entity.type === EntityType.Predator &&
      player.radius < entity.radius * GAME_CONFIG.PREDATOR_LETHAL_THRESHOLD
    ) {
      return 'lethal';
    }
    return 'too-big';
  },

  // 鱼类威胁轮廓：绿 = 可吃，红（呼吸脉动）= 致命，灰虚线 = 吃不动也不致命
  renderThreatRings(ctx: CanvasRenderingContext2D, state: GameStore) {
    const { canvasWidth, canvasHeight, camera, player, entities, logicalClockMs } = state;
    if (!player.isAlive) return;

    const viewHalfW = canvasWidth / 2 / camera.scale;
    const viewHalfH = canvasHeight / 2 / camera.scale;

    entities.forEach((entity) => {
      const threat = this.classifyThreat(entity, player);
      if (!threat) return;

      // 只画视口内的，避免全图扫一遍的绘制开销和屏外残影
      if (
        Math.abs(entity.position.x - camera.position.x) > viewHalfW + entity.radius + 10 ||
        Math.abs(entity.position.y - camera.position.y) > viewHalfH + entity.radius + 10
      ) {
        return;
      }

      ctx.save();
      // 乌贼隐形时轮廓同步变淡，不再全亮出卖位置
      const stealth = squidStealthAlpha(entity, player);
      if (stealth !== null) ctx.globalAlpha = stealth;
      ctx.lineWidth = 1.5 / camera.scale;
      if (threat === 'edible') {
        ctx.strokeStyle = 'rgba(52, 211, 153, 0.65)';
      } else if (threat === 'lethal') {
        const pulse = 0.55 + 0.35 * Math.sin(logicalClockMs * 0.008);
        ctx.strokeStyle = `rgba(255, 68, 85, ${pulse})`;
      } else {
        ctx.strokeStyle = 'rgba(156, 163, 175, 0.55)';
        ctx.setLineDash([6 / camera.scale, 5 / camera.scale]);
      }
      ctx.beginPath();
      ctx.arc(entity.position.x, entity.position.y, entity.radius + 3 / camera.scale, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    });
  },

  // 危险预警系统：屏幕边缘红色箭头和泛红光
  renderDangerIndicators(ctx: CanvasRenderingContext2D, state: GameStore) {
    const { canvasWidth, canvasHeight, camera, player, entities, logicalClockMs } = state;
    if (!player.isAlive) return;

    const screenDiagonal = Math.hypot(canvasWidth, canvasHeight);
    const viewportDiagonal = screenDiagonal / camera.scale;
    const cx = canvasWidth / 2;
    const cy = canvasHeight / 2;

    entities.forEach((entity) => {
      if (!entity.isAlive || entity.type !== EntityType.Predator) return;
      // 只对真正致命的掠食者预警：玩家长大后可吃的掠食者之前同时有
      // 绿色可吃圈和红色危险箭头/泛红，自相矛盾
      if (this.classifyThreat(entity, player) !== 'lethal') return;
      // 乌贼完全隐形时不预警（标记会出卖隐形机制）
      const stealth = squidStealthAlpha(entity, player);
      if (stealth !== null && stealth <= 0.1) return;

      const dx = entity.position.x - player.position.x;
      const dy = entity.position.y - player.position.y;
      const dist = Math.hypot(dx, dy);

      // 只对距离在 viewportDiagonal * 0.7 以内的掠食者显示预警
      if (dist > viewportDiagonal * 0.7) return;

      // 检查是否在屏幕外
      const screenX = cx + (dx) * camera.scale;
      const screenY = cy + (dy) * camera.scale;
      const margin = 60;
      const isOffscreen = screenX < -margin || screenX > canvasWidth + margin || screenY < -margin || screenY > canvasHeight + margin;

      // 计算方向角
      const angle = Math.atan2(dy, dx);
      const edgeMargin = 50;

      // 将指示器钉在屏幕边缘
      let indicatorX = cx + Math.cos(angle) * (canvasWidth * 0.45);
      let indicatorY = cy + Math.sin(angle) * (canvasHeight * 0.45);
      // 限制在屏幕范围内
      indicatorX = Math.max(edgeMargin, Math.min(canvasWidth - edgeMargin, indicatorX));
      indicatorY = Math.max(edgeMargin, Math.min(canvasHeight - edgeMargin, indicatorY));

      // 距离越近箭头越大越亮
      const closeness = 1.0 - Math.min(1.0, dist / (viewportDiagonal * 0.7));
      // 半隐形乌贼的箭头同步变淡
      const arrowAlpha = (0.3 + closeness * 0.6) * (stealth ?? 1);
      const arrowSize = 8 + closeness * 12;

      // 绘制红色三角形箭头
      if (isOffscreen || dist < viewportDiagonal * 0.5) {
        ctx.save();
        ctx.translate(indicatorX, indicatorY);
        ctx.rotate(angle);
        ctx.globalAlpha = arrowAlpha;

        // 箭头主体
        ctx.fillStyle = '#ff3344';
        ctx.beginPath();
        ctx.moveTo(arrowSize, 0);
        ctx.lineTo(-arrowSize * 0.6, -arrowSize * 0.5);
        ctx.lineTo(-arrowSize * 0.3, 0);
        ctx.lineTo(-arrowSize * 0.6, arrowSize * 0.5);
        ctx.closePath();
        ctx.fill();

        // 发光效果
        ctx.shadowColor = '#ff3344';
        ctx.shadowBlur = 12 + closeness * 15;
        ctx.fill();
        ctx.shadowBlur = 0;

        ctx.restore();
      }

      // 屏幕边缘泛红呼吸光（距离 < viewportDiagonal * 0.35 时激活）
      if (dist < viewportDiagonal * 0.35) {
        const dangerIntensity = 1.0 - dist / (viewportDiagonal * 0.35);
        const pulse = 0.5 + 0.5 * Math.sin(logicalClockMs * 0.008);
        const edgeAlpha = dangerIntensity * pulse * 0.25 * (stealth ?? 1);

        ctx.save();
        // 沿掠食者方向在对应屏幕边绘制红色渐变
        const gradX = cx + Math.cos(angle) * canvasWidth * 0.55;
        const gradY = cy + Math.sin(angle) * canvasHeight * 0.55;
        const grad = ctx.createRadialGradient(gradX, gradY, 0, gradX, gradY, canvasWidth * 0.35);
        grad.addColorStop(0, `rgba(255, 40, 40, ${edgeAlpha})`);
        grad.addColorStop(1, 'rgba(255, 40, 40, 0.0)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, canvasWidth, canvasHeight);
        ctx.restore();
      }
    });
  },

  // 迷你地图
  renderMinimap(ctx: CanvasRenderingContext2D, state: GameStore) {
    const { canvasWidth, canvasHeight, camera, player, entities, currents, logicalClockMs } = state;
    if (!player.isAlive) return;

    const isMobile = canvasWidth < 768;
    const mapSize = isMobile ? 86 : 130;
    // 移动端置于左下角或右上角避让右手操作区
    const mapX = isMobile ? 16 : canvasWidth - mapSize - 20;
    const mapY = isMobile ? 86 : canvasHeight - mapSize - 20;
    const mapCenterX = mapX + mapSize / 2;
    const mapCenterY = mapY + mapSize / 2;

    // 地图覆盖范围
    const screenDiagonal = Math.hypot(canvasWidth, canvasHeight);
    const mapRange = (screenDiagonal / camera.scale) * 2.0;
    const mapScale = mapSize / mapRange;

    ctx.save();

    // 绘制圆形裁剪区域
    ctx.beginPath();
    ctx.arc(mapCenterX, mapCenterY, mapSize / 2, 0, Math.PI * 2);
    ctx.clip();

    // 背景
    ctx.fillStyle = 'rgba(2, 7, 18, 0.7)';
    ctx.fillRect(mapX, mapY, mapSize, mapSize);

    // 绘制海流带
    ctx.globalAlpha = 0.35;
    for (const current of currents) {
      const relX = (current.position.x - player.position.x) * mapScale + mapCenterX;
      const relY = (current.position.y - player.position.y) * mapScale + mapCenterY;
      ctx.save();
      ctx.translate(relX, relY);
      ctx.rotate(current.direction);
      ctx.fillStyle = 'rgba(100, 180, 255, 0.5)';
      const halfLen = current.length * 0.5 * mapScale;
      const halfWid = current.width * 0.5 * mapScale;
      ctx.beginPath();
      ctx.ellipse(0, 0, Math.max(2, halfLen), Math.max(1, halfWid), 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    ctx.globalAlpha = 1.0;

    // 绘制实体
    entities.forEach((entity) => {
      if (!entity.isAlive) return;
      const relX = (entity.position.x - player.position.x) * mapScale + mapCenterX;
      const relY = (entity.position.y - player.position.y) * mapScale + mapCenterY;

      // 检查是否在迷你地图范围内
      const distFromCenter = Math.hypot(relX - mapCenterX, relY - mapCenterY);
      if (distFromCenter > mapSize / 2 - 2) return;

      if (entity.type === EntityType.Plankton) {
        // 淡青小圆点：主食来源，之前小地图上完全没有
        ctx.fillStyle = 'rgba(165, 243, 252, 0.5)';
        ctx.beginPath();
        ctx.arc(relX, relY, 1, 0, Math.PI * 2);
        ctx.fill();
      } else if (
        entity.type === EntityType.Predator ||
        entity.type === EntityType.Prey ||
        entity.type === EntityType.Competitor
      ) {
        // 颜色 = 威胁（与世界轮廓同口径），形状 = 种类：掠食者三角形，其余圆点
        const threat = this.classifyThreat(entity, player);
        const color =
          threat === 'edible'
            ? 'rgba(100, 200, 130, 0.85)'
            : threat === 'lethal'
              ? '#ff4455'
              : 'rgba(156, 163, 175, 0.7)';
        if (entity.type === EntityType.Predator) {
          ctx.fillStyle = color;
          ctx.save();
          // 乌贼隐形时小地图标记同步变淡，不再全亮红三角出卖位置
          const stealth = squidStealthAlpha(entity, player);
          if (stealth !== null) ctx.globalAlpha = stealth;
          ctx.translate(relX, relY);
          ctx.rotate(entity.facing);
          ctx.beginPath();
          ctx.moveTo(4, 0);
          ctx.lineTo(-2.5, -2.5);
          ctx.lineTo(-2.5, 2.5);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        } else {
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.arc(relX, relY, 1.5, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (entity.type === EntityType.Item) {
        // 白色闪烁菱形
        const blink = 0.5 + 0.5 * Math.sin(logicalClockMs * 0.01 + entity.position.x);
        ctx.fillStyle = `rgba(255, 255, 255, ${blink})`;
        ctx.save();
        ctx.translate(relX, relY);
        ctx.rotate(Math.PI / 4);
        ctx.fillRect(-2.5, -2.5, 5, 5);
        ctx.restore();
      } else if (entity.type === EntityType.Gem) {
        // 金色闪烁小菱形
        const blink = 0.6 + 0.4 * Math.sin(logicalClockMs * 0.012 + entity.position.y);
        ctx.fillStyle = `rgba(244, 197, 66, ${blink})`;
        ctx.save();
        ctx.translate(relX, relY);
        ctx.rotate(Math.PI / 4);
        ctx.fillRect(-2, -2, 4, 4);
        ctx.restore();
      }
    });

    // 绘制玩家（金色中心点）
    ctx.fillStyle = '#F4C542';
    ctx.shadowColor = '#F4C542';
    ctx.shadowBlur = 6;
    ctx.beginPath();
    ctx.arc(mapCenterX, mapCenterY, 3.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;

    ctx.restore();

    // 绘制圆形边框
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.15)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(mapCenterX, mapCenterY, mapSize / 2, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // 图例：只在游玩相关状态下画，避免开始屏角落多一行说明。
    // paused 时小地图照常绘制，图例也一并显示（之前漏了 paused，
    // 暂停时只有地图没有图例）。
    if (
      state.status === 'playing' ||
      state.status === 'paused' ||
      state.status === 'paused_evolution' ||
      state.status === 'upgrade_animation'
    ) {
      ctx.save();
      ctx.font = '10px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.fillText('绿可吃 · 红致命 · 灰吃不动', mapCenterX, Math.max(12, mapY - 8));
      ctx.restore();
    }
  },

  renderDebugOverlay(ctx: CanvasRenderingContext2D, state: GameStore) {
    const now = performance.now();
    frameCount++;
    if (now - lastFpsUpdate >= 1000) {
      fps = Math.round((frameCount * 1000) / (now - lastFpsUpdate));
      frameCount = 0;
      lastFpsUpdate = now;
    }

    ctx.save();
    // 渲染半透明黑底
    ctx.fillStyle = 'rgba(2, 7, 18, 0.65)';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.15)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(15, 110, 210, 150, 8);
    ctx.fill();
    ctx.stroke();

    ctx.font = 'bold 11px Courier New, monospace';
    ctx.fillStyle = '#4ade80';
    ctx.fillText(`SYSTEM MONITOR [APEX]`, 25, 128);
    
    ctx.fillStyle = '#f3f4f6';
    ctx.fillText(`FPS:            ${fps}`, 25, 150);
    ctx.fillText(`ACTIVE AI:      ${state.entities.size}`, 25, 168);
    ctx.fillText(`PARTICLES:      ${state.particles.length}`, 25, 186);
    ctx.fillText(`CAM SCALE:      ${state.camera.scale.toFixed(4)}`, 25, 204);
    ctx.fillText(`LOGIC CLOCK:    ${(state.logicalClockMs / 1000).toFixed(1)}s`, 25, 222);
    ctx.fillText(`SURVIVED:       ${(state.stats.survivalMs / 1000).toFixed(1)}s`, 25, 240);
    
    ctx.restore();
  }
};
