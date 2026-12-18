import { FishSpecies } from '../fishSpecies';
import { hexToRgba, darkenColor } from './colorUtils';
import { bodyHalfHeightAt } from './drawBody';

// 鳍膜渐变：鳍根实色、鳍尖半透明，整片鳍不再是平色塑料片。
// finColor 可能是 hex 或 rgba；hexToRgba 对两者都应用 finAlpha（rgba 时相乘）。
function finGradient(
  ctx: CanvasRenderingContext2D, fromX: number, fromY: number, toX: number, toY: number,
  finColor: string, finAlpha: number
): CanvasGradient {
  const grad = ctx.createLinearGradient(fromX, fromY, toX, toY);
  grad.addColorStop(0, hexToRgba(finColor, finAlpha));
  grad.addColorStop(0.7, hexToRgba(finColor, finAlpha * 0.55));
  grad.addColorStop(1, hexToRgba(finColor, finAlpha * 0.30));
  return grad;
}

// 鳍条：从鳍基部向外缘扇形放射的细线，真鳍的骨骼感
function drawFinRays(
  ctx: CanvasRenderingContext2D, baseX: number, baseY: number,
  tips: [number, number][], alpha: number, lineWidth: number
) {
  ctx.save();
  ctx.strokeStyle = `rgba(255, 255, 255, ${alpha})`;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (const [tx, ty] of tips) {
    ctx.moveTo(baseX, baseY);
    ctx.lineTo(tx, ty);
  }
  ctx.stroke();
  ctx.restore();
}

const FROZEN_FILL = 'rgba(56, 189, 248, 0.8)';

// ══════════════════════════════════════════════
//  尾鳍：上下两叶饱满的真尾形，鳍条从尾柄扇形放射
// ══════════════════════════════════════════════
export function drawTail(
  ctx: CanvasRenderingContext2D, species: FishSpecies,
  bodyLen: number, bodyHeight: number, radius: number,
  tailSwing: number, clockMs: number, lvl: number, isFrozen: boolean, isStunned: boolean,
  speedFactor: number = 1
) {
  const tailX = -bodyLen * 0.48;
  const tailLen = radius * species.tailSize * 0.88;
  const tailSpread = radius * species.tailSize * 0.68;
  // 尾尖二次波动：主摆动之外叠加高频小幅抖动，尾鳍末端像被水带了一下
  const flutter = isFrozen || isStunned
    ? 0
    : Math.sin(clockMs * 0.018 * species.swimFrequency) * tailLen * 0.06 * speedFactor;
  const swing = tailSwing + flutter;
  const peduncleHalf = bodyHeight * 0.20;

  ctx.save();

  if (isFrozen) {
    ctx.fillStyle = FROZEN_FILL;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = Math.max(1, radius * 0.05);
    ctx.beginPath();
    ctx.moveTo(tailX, -peduncleHalf);
    ctx.lineTo(tailX - tailLen * 1.1, -tailSpread + swing);
    ctx.lineTo(tailX - tailLen * 0.4, swing);
    ctx.lineTo(tailX - tailLen * 1.1, tailSpread + swing);
    ctx.lineTo(tailX, peduncleHalf);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    return;
  }

  ctx.fillStyle = finGradient(ctx, tailX, 0, tailX - tailLen, swing, species.finColor, species.finAlpha);
  ctx.strokeStyle = hexToRgba(darkenColor(species.finColor, 15), species.finAlpha * 0.5);
  ctx.lineWidth = Math.max(0.5, radius * 0.02);

  // 各尾形的上叶尖/下叶尖/后缘中点，鳍条也朝这些点放射
  let upperTip: [number, number], lowerTip: [number, number], notch: [number, number];
  switch (species.tailShape) {
    case 'forked': {
      upperTip = [tailX - tailLen * 1.05, -tailSpread + swing];
      lowerTip = [tailX - tailLen * 1.05, tailSpread + swing];
      notch = [tailX - tailLen * 0.55, swing];
      ctx.beginPath();
      ctx.moveTo(tailX, -peduncleHalf);
      ctx.bezierCurveTo(tailX - tailLen * 0.45, -tailSpread * 0.55 + swing * 0.4,
        tailX - tailLen * 0.85, -tailSpread * 0.95 + swing * 0.8, upperTip[0], upperTip[1]);
      ctx.bezierCurveTo(tailX - tailLen * 0.8, -tailSpread * 0.45 + swing * 0.8,
        tailX - tailLen * 0.62, -tailSpread * 0.18 + swing, notch[0], notch[1]);
      ctx.bezierCurveTo(tailX - tailLen * 0.62, tailSpread * 0.18 + swing,
        tailX - tailLen * 0.8, tailSpread * 0.45 + swing * 0.8, lowerTip[0], lowerTip[1]);
      ctx.bezierCurveTo(tailX - tailLen * 0.85, tailSpread * 0.95 + swing * 0.8,
        tailX - tailLen * 0.45, tailSpread * 0.55 + swing * 0.4, tailX, peduncleHalf);
      ctx.closePath();
      break;
    }
    case 'crescent': {
      upperTip = [tailX - tailLen * 0.95, -tailSpread * 1.08 + swing];
      lowerTip = [tailX - tailLen * 0.95, tailSpread * 1.08 + swing];
      notch = [tailX - tailLen * 0.42, swing];
      ctx.beginPath();
      ctx.moveTo(tailX, -peduncleHalf);
      ctx.bezierCurveTo(tailX - tailLen * 0.55, -tailSpread * 0.6 + swing * 0.4,
        tailX - tailLen * 1.05, -tailSpread * 1.02 + swing * 0.85, upperTip[0], upperTip[1]);
      ctx.bezierCurveTo(tailX - tailLen * 0.62, -tailSpread * 0.4 + swing * 0.9,
        tailX - tailLen * 0.48, -tailSpread * 0.15 + swing, notch[0], notch[1]);
      ctx.bezierCurveTo(tailX - tailLen * 0.48, tailSpread * 0.15 + swing,
        tailX - tailLen * 0.62, tailSpread * 0.4 + swing * 0.9, lowerTip[0], lowerTip[1]);
      ctx.bezierCurveTo(tailX - tailLen * 1.05, tailSpread * 1.02 + swing * 0.85,
        tailX - tailLen * 0.55, tailSpread * 0.6 + swing * 0.4, tailX, peduncleHalf);
      ctx.closePath();
      break;
    }
    case 'fan': {
      upperTip = [tailX - tailLen * 0.85, -tailSpread * 0.8 + swing];
      lowerTip = [tailX - tailLen * 0.85, tailSpread * 0.8 + swing];
      notch = [tailX - tailLen * 1.0, swing];
      ctx.beginPath();
      ctx.moveTo(tailX, -peduncleHalf);
      ctx.bezierCurveTo(tailX - tailLen * 0.5, -tailSpread * 0.75 + swing * 0.5,
        tailX - tailLen * 0.8, -tailSpread * 0.85 + swing * 0.85, upperTip[0], upperTip[1]);
      ctx.bezierCurveTo(tailX - tailLen * 1.02, -tailSpread * 0.4 + swing,
        tailX - tailLen * 1.02, tailSpread * 0.4 + swing, lowerTip[0], lowerTip[1]);
      ctx.bezierCurveTo(tailX - tailLen * 0.8, tailSpread * 0.85 + swing * 0.85,
        tailX - tailLen * 0.5, tailSpread * 0.75 + swing * 0.5, tailX, peduncleHalf);
      ctx.closePath();
      break;
    }
    case 'pointed': {
      upperTip = [tailX - tailLen * 0.7, -tailSpread * 0.55 + swing];
      lowerTip = [tailX - tailLen * 0.7, tailSpread * 0.55 + swing];
      notch = [tailX - tailLen * 1.25, swing];
      ctx.beginPath();
      ctx.moveTo(tailX, -peduncleHalf);
      ctx.quadraticCurveTo(tailX - tailLen * 0.6, -tailSpread * 0.5 + swing * 0.6, notch[0], notch[1]);
      ctx.quadraticCurveTo(tailX - tailLen * 0.6, tailSpread * 0.5 + swing * 0.6, tailX, peduncleHalf);
      ctx.closePath();
      break;
    }
    case 'flowing':
    default: {
      upperTip = [tailX - tailLen * 1.0, -tailSpread * 0.55 + swing];
      lowerTip = [tailX - tailLen * 1.0, tailSpread * 0.55 + swing];
      notch = [tailX - tailLen * 0.8, swing];
      ctx.beginPath();
      ctx.moveTo(tailX, -peduncleHalf);
      ctx.bezierCurveTo(tailX - tailLen * 0.4, -tailSpread * 0.7 + swing * 0.3,
        tailX - tailLen * 0.75, -tailSpread * 0.75 + swing * 0.7, upperTip[0], upperTip[1]);
      ctx.bezierCurveTo(tailX - tailLen * 0.85, -tailSpread * 0.2 + swing,
        tailX - tailLen * 0.85, tailSpread * 0.2 + swing, lowerTip[0], lowerTip[1]);
      ctx.bezierCurveTo(tailX - tailLen * 0.75, tailSpread * 0.75 + swing * 0.7,
        tailX - tailLen * 0.4, tailSpread * 0.7 + swing * 0.3, tailX, peduncleHalf);
      ctx.closePath();
      break;
    }
  }
  ctx.fill();
  ctx.stroke();

  if (!isStunned) {
    const tips: [number, number][] = [];
    for (let i = 0; i < 7; i++) {
      const f = i / 6;
      // 沿后缘从上叶尖经中点到下叶尖取点
      const x = f < 0.5
        ? upperTip[0] + (notch[0] - upperTip[0]) * (f * 2)
        : notch[0] + (lowerTip[0] - notch[0]) * (f * 2 - 1);
      const y = f < 0.5
        ? upperTip[1] + (notch[1] - upperTip[1]) * (f * 2)
        : notch[1] + (lowerTip[1] - notch[1]) * (f * 2 - 1);
      tips.push([x * 0.97 + tailX * 0.03, y]);
    }
    drawFinRays(ctx, tailX, swing * 0.3, tips, lvl >= 6 ? 0.26 : 0.16, Math.max(0.5, radius * 0.02));
  }

  ctx.restore();
}

// ══════════════════════════════════════════════
//  背鳍 / 臀鳍：鳍基贴着背腹轮廓，前缘陡、后缘缓，
//  像真鱼的背鳍而不是插在背上的三角旗。幼鱼是小软鳍。
// ══════════════════════════════════════════════
function drawMedianFin(
  ctx: CanvasRenderingContext2D, species: FishSpecies,
  bodyLen: number, bodyHeight: number, radius: number, clockMs: number,
  lvl: number, isFrozen: boolean, side: 1 | -1
) {
  const isDorsal = side < 0;
  const heightRatio = isDorsal ? species.dorsalFinHeight : species.dorsalFinHeight * 0.6;
  if (heightRatio <= 0) return;
  const juvenileScale = lvl <= 3 ? 0.55 : 1;
  const finH = bodyHeight * heightRatio * 2.05 * juvenileScale;
  // 鳍基在全长上的位置：背鳍靠前中段，臀鳍靠后段（与背鳍后部相对）
  const tStart = isDorsal ? 0.30 : 0.60;
  const tEnd = isDorsal
    ? Math.min(0.86, tStart + species.dorsalFinLength * 0.62)
    : Math.min(0.90, tStart + species.dorsalFinLength * 0.45);
  const wobble = Math.sin(clockMs * 0.008 + (isDorsal ? 0 : 1.3)) * finH * 0.05;

  const basePoint = (t: number): [number, number] => [
    bodyLen * (0.52 - t),
    side * bodyHalfHeightAt(t) * bodyHeight * (isDorsal ? 0.97 : 0.93),
  ];
  // 鳍高剖面：前三分之一最高，向后渐低收进尾柄
  const finHeightAt = (f: number) => {
    // 前缘陡升到峰值（f≈0.22），之后长距离缓降收进尾柄
    const rise = Math.sin(Math.min(1, f / 0.22) * Math.PI * 0.5);
    const fall = 1 - Math.max(0, f - 0.22) * 0.85;
    return finH * (0.25 + 0.75 * rise) * fall;
  };

  ctx.save();
  if (isFrozen) {
    ctx.fillStyle = FROZEN_FILL;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = Math.max(1, radius * 0.04);
    const [sx, sy] = basePoint(tStart);
    const [ex, ey] = basePoint(tEnd);
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo((sx + ex) / 2, sy + side * finH * 1.15 + wobble);
    ctx.lineTo(ex, ey);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    return;
  }

  const [startX, startY] = basePoint(tStart);
  ctx.fillStyle = finGradient(ctx, startX, startY, startX, startY + side * finH,
    species.finColor, Math.min(1, species.finAlpha * 1.05));
  ctx.strokeStyle = hexToRgba(darkenColor(species.finColor, 15), species.finAlpha * 0.45);
  ctx.lineWidth = Math.max(0.5, radius * 0.018);

  const SAMPLES = 14;
  const edge: [number, number][] = [];
  for (let i = 0; i <= SAMPLES; i++) {
    const f = i / SAMPLES;
    const t = tStart + (tEnd - tStart) * f;
    const [bx, by] = basePoint(t);
    // 鳍尖略向后倾
    edge.push([bx - finH * 0.18 * f, by + side * finHeightAt(f) + wobble * f]);
  }
  ctx.beginPath();
  ctx.moveTo(startX, startY);
  for (const [x, y] of edge) ctx.lineTo(x, y);
  const [endX, endY] = basePoint(tEnd);
  ctx.lineTo(endX, endY);
  // 沿身体轮廓回鳍基起点
  for (let i = SAMPLES; i >= 0; i--) {
    const t = tStart + (tEnd - tStart) * (i / SAMPLES);
    const [bx, by] = basePoint(t);
    ctx.lineTo(bx, by);
  }
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // 鳍条：从鳍基向外缘
  const rayTips = edge.filter((_, i) => i % 2 === 0);
  ctx.save();
  ctx.strokeStyle = `rgba(255, 255, 255, ${lvl >= 6 ? 0.20 : 0.12})`;
  ctx.lineWidth = Math.max(0.5, radius * 0.018);
  ctx.beginPath();
  rayTips.forEach(([x, y], i) => {
    const t = tStart + (tEnd - tStart) * ((i * 2) / SAMPLES);
    const [bx, by] = basePoint(t);
    ctx.moveTo(bx, by);
    ctx.lineTo(x, y);
  });
  ctx.stroke();
  ctx.restore();

  ctx.restore();
}

export function drawDorsalFin(
  ctx: CanvasRenderingContext2D, species: FishSpecies,
  bodyLen: number, bodyHeight: number, radius: number, clockMs: number,
  lvl: number, isFrozen: boolean
) {
  drawMedianFin(ctx, species, bodyLen, bodyHeight, radius, clockMs, lvl, isFrozen, -1);
}

// 臀鳍 + 腹鳍：旧版完全没有，鱼腹是光秃秃一条线
export function drawAnalAndPelvicFins(
  ctx: CanvasRenderingContext2D, species: FishSpecies,
  bodyLen: number, bodyHeight: number, radius: number, clockMs: number,
  lvl: number, isFrozen: boolean
) {
  drawMedianFin(ctx, species, bodyLen, bodyHeight, radius, clockMs, lvl, isFrozen, 1);

  // 腹鳍：肚子前段一对小鳍，向后下方伸
  if (species.pectoralFinSize <= 0) return;
  const juvenileScale = lvl <= 3 ? 0.55 : 1;
  const finSize = radius * species.pectoralFinSize * 0.68 * juvenileScale;
  const baseX = bodyLen * 0.08;
  const baseY = bodyHalfHeightAt(0.44) * bodyHeight * 0.9;
  const sway = Math.sin(clockMs * 0.009) * 0.08;
  ctx.save();
  ctx.translate(baseX, baseY);
  ctx.rotate(0.5 + sway);
  ctx.fillStyle = isFrozen
    ? FROZEN_FILL
    : finGradient(ctx, 0, 0, -finSize, finSize * 0.7, species.finColor, species.finAlpha * 0.75);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(-finSize * 0.35, finSize * 0.75, -finSize * 1.05, finSize * 0.85);
  ctx.quadraticCurveTo(-finSize * 0.75, finSize * 0.25, -finSize * 0.25, -finSize * 0.08);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

// ══════════════════════════════════════════════
//  胸鳍：鳃盖后方一片水滴形扇鳍，划水时摆动
// ══════════════════════════════════════════════
export function drawPectoralFins(
  ctx: CanvasRenderingContext2D, species: FishSpecies,
  bodyLen: number, bodyHeight: number, radius: number,
  clockMs: number, speedFactor: number, lvl: number, isFrozen: boolean
) {
  if (species.pectoralFinSize <= 0) return;
  const juvenileScale = lvl <= 3 ? 0.6 : 1;
  const finSize = radius * species.pectoralFinSize * 1.05 * juvenileScale;
  const finX = bodyLen * 0.17;
  const finPhase = Math.sin(clockMs * 0.01 * speedFactor) * 0.22;

  for (const side of [-1, 1] as const) {
    ctx.save();
    ctx.translate(finX, side * bodyHeight * 0.24);
    ctx.rotate(side * (0.85 + finPhase));
    ctx.fillStyle = isFrozen
      ? FROZEN_FILL
      : finGradient(ctx, 0, 0, -finSize, side * finSize * 0.5, species.finColor, species.finAlpha * 0.82);
    ctx.strokeStyle = isFrozen ? '#ffffff' : hexToRgba(darkenColor(species.finColor, 15), species.finAlpha * 0.4);
    ctx.lineWidth = Math.max(0.5, radius * 0.018);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(
      -finSize * 0.25, side * finSize * 0.62,
      -finSize * 0.8, side * finSize * 0.78,
      -finSize * 1.08, side * finSize * 0.42
    );
    ctx.bezierCurveTo(
      -finSize * 0.85, side * finSize * 0.05,
      -finSize * 0.4, -side * finSize * 0.10,
      0, 0
    );
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    if (!isFrozen) {
      drawFinRays(ctx, 0, 0, [
        [-finSize * 0.95, side * finSize * 0.55],
        [-finSize * 0.88, side * finSize * 0.34],
        [-finSize * 0.72, side * finSize * 0.16],
      ], lvl >= 6 ? 0.22 : 0.14, Math.max(0.5, radius * 0.02));
    }
    ctx.restore();
  }
}

// ══════════════════════════════════════════════
//  后侧副鳍 (Lvl 8+ 利维坦独有)
// ══════════════════════════════════════════════
export function drawSecondaryFins(
  ctx: CanvasRenderingContext2D, bodyLen: number, bodyHeight: number, radius: number, clockMs: number
) {
  const finSize = radius * 0.30;
  const finX = -bodyLen * 0.24;
  const wobble = Math.sin(clockMs * 0.008) * 0.12;

  ctx.save();
  ctx.fillStyle = finGradient(ctx, finX, 0, finX - finSize, 0, '#e8b030', 0.8);

  for (const side of [-1, 1] as const) {
    ctx.save();
    ctx.translate(finX, side * bodyHeight * 0.42);
    ctx.rotate(side * (0.6 + wobble));
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(-finSize * 0.45, side * finSize * 0.9, -finSize * 1.1, side * finSize * 0.55);
    ctx.quadraticCurveTo(-finSize * 0.65, side * finSize * 0.05, 0, 0);
    ctx.fill();
    ctx.restore();
  }

  ctx.restore();
}
