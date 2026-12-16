// src/render/drawBackground.ts

import { CameraState, Vector2 } from '../engine/types';
import { GAME_CONFIG } from '../config/gameConfig';

interface MarineSnow {
  pos: Vector2;
  radius: number;
  alpha: number;
  pulseSpeed: number;
  pulsePhase: number;
}

const snowParticles: MarineSnow[] = [];
const PARTICLE_COUNT = 150;
const BOUNDS = 8000; // 海洋雪平铺周期（世界单位），粒子坐标对它取模后相对相机绘制

// 初始化一些静态背景光斑（海洋雪）
for (let i = 0; i < PARTICLE_COUNT; i++) {
  snowParticles.push({
    pos: {
      x: (Math.random() - 0.5) * BOUNDS,
      y: (Math.random() - 0.5) * BOUNDS,
    },
    radius: Math.random() * 5 + 1.5,
    alpha: Math.random() * 0.4 + 0.15,
    pulseSpeed: Math.random() * 0.002 + 0.001,
    pulsePhase: Math.random() * Math.PI * 2,
  });
}

// 发光圆点 sprite：预渲染一次，之后 drawImage 平铺。
// 之前每个粒子每帧 arc + shadowBlur=10（150 个），shadowBlur 是
// Canvas 最贵的绘制状态之一，且不随变换缩放，纯属浪费。
let snowSprite: HTMLCanvasElement | null = null;
function getSnowSprite(): HTMLCanvasElement | null {
  if (snowSprite) return snowSprite;
  if (typeof document === 'undefined') return null;
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const sctx = canvas.getContext('2d');
  if (!sctx) return null;
  const grad = sctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(200, 245, 220, 1)');
  grad.addColorStop(0.25, 'rgba(143, 227, 176, 0.55)');
  grad.addColorStop(1, 'rgba(143, 227, 176, 0)');
  sctx.fillStyle = grad;
  sctx.fillRect(0, 0, size, size);
  snowSprite = canvas;
  return snowSprite;
}

export function drawBackground(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  camera: CameraState,
  logicalClockMs: number,
  isFrenzy?: boolean
) {
  // 1. 绘制基本屏幕渐变色（深海）
  const grad = ctx.createLinearGradient(0, 0, 0, height);
  grad.addColorStop(0, GAME_CONFIG.COLORS.BACKGROUND_TOP);
  grad.addColorStop(1, GAME_CONFIG.COLORS.BACKGROUND_BOTTOM);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // 1.5 水面光柱：3 束从水面斜射下来的柔光，随相机缓慢视差移动、随时间轻摆。
  // 之前背景只有海洋雪，画面没有“水在上面”的方向感；光柱很淡，不抢鱼的戏。
  ctx.save();
  for (let i = 0; i < 3; i++) {
    const shaftW = width * 0.12;
    const span = width + shaftW * 2;
    const baseX = ((i * 0.37 * width - camera.position.x * 0.08) % span + span) % span - shaftW;
    const sway = Math.sin(logicalClockMs * 0.0003 + i * 1.7) * 20;
    ctx.fillStyle = 'rgba(180, 220, 255, 0.045)';
    ctx.beginPath();
    ctx.moveTo(baseX + sway, 0);
    ctx.lineTo(baseX + shaftW + sway, 0);
    ctx.lineTo(baseX + shaftW + 90 + sway, height);
    ctx.lineTo(baseX + 90 + sway, height);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // 2. 绘制具有视差效果的海底光影粒子 (以 0.4x 相机速度做视差，实现 3D 深度感)
  // 粒子坐标对 BOUNDS 取模后相对相机绘制：世界无边界，玩家游多远
  // 海洋雪都铺满屏幕（之前只铺原点 ±4000，游远了背景就空了）。
  // 屏外粒子直接跳过，发光用预渲染 sprite，不再逐个 shadowBlur。
  const sprite = getSnowSprite();
  if (sprite) {
    ctx.save();
    const parallaxScale = camera.scale * 0.4;
    ctx.translate(width / 2, height / 2);
    ctx.scale(parallaxScale, parallaxScale);
    ctx.translate(-camera.position.x, -camera.position.y);

    // 视差坐标系下的可见半宽/半高（世界单位）
    const viewHalfW = width / 2 / parallaxScale;
    const viewHalfH = height / 2 / parallaxScale;
    const driftY = -(logicalClockMs * 0.05);

    for (let i = 0; i < snowParticles.length; i++) {
      const p = snowParticles[i];
      const driftX = Math.sin(logicalClockMs * p.pulseSpeed + p.pulsePhase) * 30;

      // 相对相机的偏移取模到 [-BOUNDS/2, BOUNDS/2)，等效于无限平铺
      let relX = (p.pos.x + driftX - camera.position.x) % BOUNDS;
      if (relX > BOUNDS / 2) relX -= BOUNDS;
      if (relX < -BOUNDS / 2) relX += BOUNDS;
      let relY = (p.pos.y + driftY - camera.position.y) % BOUNDS;
      if (relY > BOUNDS / 2) relY -= BOUNDS;
      if (relY < -BOUNDS / 2) relY += BOUNDS;

      const drawSize = p.radius * 4; // sprite 含光晕，比粒子本体大一圈
      if (Math.abs(relX) > viewHalfW + drawSize || Math.abs(relY) > viewHalfH + drawSize) {
        continue; // 视口裁剪
      }

      // 呼吸发光效果 (Frenzy 激活期间背景星斑亮度放大 1.6 倍)
      const currentAlpha = Math.min(
        1.0,
        p.alpha * (0.6 + 0.4 * Math.sin(logicalClockMs * p.pulseSpeed + p.pulsePhase)) * (isFrenzy ? 1.6 : 1.0)
      );
      ctx.globalAlpha = currentAlpha;
      ctx.drawImage(
        sprite,
        camera.position.x + relX - drawSize / 2,
        camera.position.y + relY - drawSize / 2,
        drawSize,
        drawSize
      );
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  // 3. 暗角：画面四边极淡地压暗，视线自然落在中央的鱼身上
  const vignette = ctx.createRadialGradient(
    width / 2, height / 2, Math.min(width, height) * 0.35,
    width / 2, height / 2, Math.max(width, height) * 0.75
  );
  vignette.addColorStop(0, 'rgba(0, 0, 10, 0)');
  vignette.addColorStop(1, 'rgba(0, 0, 10, 0.20)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, width, height);
}
