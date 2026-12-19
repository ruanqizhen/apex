import { FishSpecies } from '../fishSpecies';
import { EntityType, Player } from '../../engine/types';
import { darkenColor, lightenColor, hexToRgba } from './colorUtils';
import { getMorphLevel, getPlayerStageHue } from './drawPlayerStage';

// ══════════════════════════════════════════════
//  鱼身尺寸：按真鱼的长深比定体型
//  旧公式体长:体深只有约 1.3:1，鱼看起来像菱形风筝；
//  真鱼纺锤形约 2.5–3.5:1，深体型（神仙鱼/鲷鱼）约 1.9:1，
//  鱼宝宝短圆约 2.2:1。bodyAspect 越大鱼越细长。
// ══════════════════════════════════════════════
export function getBodyDims(
  radius: number, aspect: number, gulpScale: number = 1, stretch: number = 1
): { bodyLen: number; bodyHeight: number } {
  const bodyLen = radius * (0.95 + aspect * 0.68) * gulpScale * stretch;
  const lengthDepthRatio = 1.05 + aspect * 0.92;
  const bodyHeight = (bodyLen / (lengthDepthRatio * 2)) * (1 - (stretch - 1) * 0.5);
  return { bodyLen, bodyHeight };
}

// 身体轮廓剖面：t=0 鼻尖，t=1 尾柄末端，返回该处半高占 bodyHeight 的比例。
// 最深处在全长约 38%（鳃盖后方），向尾柄长距离收细——这是真鱼的纺锤形，
// 旧版最深处在正中、两头对称收尖，所以像柠檬/菱形。
export function bodyHalfHeightAt(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  // 偏态正弦：峰值前移，尾部拖长收细
  const base = Math.pow(Math.sin(Math.PI * Math.pow(clamped, 0.72)), 0.8);
  // 鼻尖钝圆（不收成针尖），尾柄保留窄柄不收成一点
  const floor = 0.16 * Math.pow(1 - clamped, 2) + 0.20 * Math.pow(clamped, 6);
  return Math.min(1, Math.max(base, floor));
}

// t 处背缘/腹缘的 y（腹缘略浅、肚子最深处稍靠后）
export function bodyEdgeY(bodyLen: number, bodyHeight: number, t: number, side: 1 | -1, bodyWave: number = 0): number {
  const x = bodyLen * (0.52 - t);
  void x;
  const half = bodyHalfHeightAt(side < 0 ? t : Math.max(0, t - 0.04)) * bodyHeight * (side < 0 ? 1 : 0.96);
  return side * half + bodyWave * Math.pow(t, 1.5);
}

// ══════════════════════════════════════════════
//  鱼身主体
// ══════════════════════════════════════════════
export function drawBody(
  ctx: CanvasRenderingContext2D, species: FishSpecies,
  bodyLen: number, bodyHeight: number, type: EntityType,
  player: Player | null, path: Path2D
) {
  const grad = ctx.createLinearGradient(0, -bodyHeight, 0, bodyHeight);

  if (type === EntityType.Player && player) {
    const lvl = player.evolutionLevel;
    const sat = Math.min(100, 82 + lvl * 3);
    const light = Math.max(35, 55 - lvl * 1.5);
    // 体色按形态分段走，不再全程同一个金色：鱼宝宝淡金（48）、
    // 青年正金（45）、掠食者橙红（30）、利维坦深金（42）
    const hue = getPlayerStageHue(getMorphLevel(player));
    grad.addColorStop(0, `hsl(${hue}, ${sat}%, ${Math.max(10, light - 18)}%)`);
    grad.addColorStop(0.28, `hsl(${hue}, ${sat}%, ${light}%)`);
    // 腹部泛白随等级渐显：4/5 级还保留蝌蚪的饱和橙金，不一步变淡金鱼
    const bellyFade = Math.max(0.25, Math.min(1, (lvl - 3) / 4));
    grad.addColorStop(0.58, `hsl(${hue + 3}, ${Math.min(100, sat + 8)}%, ${Math.min(78, light + 18 * bellyFade)}%)`);
    grad.addColorStop(0.85, `hsl(${hue + 5}, ${Math.min(100, sat + 12)}%, ${Math.min(80, light + 20 * bellyFade)}%)`);
    grad.addColorStop(1, `hsl(${hue + 6}, ${Math.min(100, sat + 10)}%, ${Math.min(84, light + 25 * bellyFade)}%)`);
  } else {
    // 反荫蔽：背深、腹浅，中间是品种主色——真鱼从上面看融进深水、
    // 从下面看融进水面光，渐变分界在侧线附近而不是正中
    grad.addColorStop(0, darkenColor(species.bodyColor, 30));
    grad.addColorStop(0.3, species.bodyColor);
    grad.addColorStop(0.62, species.bellyColor);
    grad.addColorStop(1, lightenColor(species.bellyColor, 18));
  }

  ctx.fillStyle = grad;
  ctx.fill(path);

  ctx.save();
  ctx.clip(path);

  // 背部暗带：从背缘向下淡出，压住顶部、突出身体厚度
  const dorsalShade = ctx.createLinearGradient(0, -bodyHeight, 0, bodyHeight * 0.15);
  dorsalShade.addColorStop(0, 'rgba(0, 0, 20, 0.32)');
  dorsalShade.addColorStop(1, 'rgba(0, 0, 20, 0)');
  ctx.fillStyle = dorsalShade;
  ctx.fillRect(-bodyLen * 0.6, -bodyHeight, bodyLen * 1.2, bodyHeight * 1.15);

  // 侧腹虹彩带：侧线一带淡淡的青白反光，真鱼鳞片在水里转身时的闪光
  const sheen = ctx.createLinearGradient(0, -bodyHeight * 0.45, 0, bodyHeight * 0.45);
  sheen.addColorStop(0, 'rgba(170, 225, 255, 0)');
  sheen.addColorStop(0.45, 'rgba(170, 225, 255, 0.13)');
  sheen.addColorStop(0.62, 'rgba(255, 255, 255, 0.10)');
  sheen.addColorStop(1, 'rgba(170, 225, 255, 0)');
  ctx.fillStyle = sheen;
  ctx.fillRect(-bodyLen * 0.6, -bodyHeight * 0.45, bodyLen * 1.2, bodyHeight * 0.9);

  // 腹部透光：从腹缘向上淡出，肚子看起来透亮而不是死白
  const bellyLight = ctx.createLinearGradient(0, bodyHeight * 0.25, 0, bodyHeight);
  bellyLight.addColorStop(0, 'rgba(255, 255, 255, 0)');
  bellyLight.addColorStop(1, 'rgba(255, 255, 255, 0.22)');
  ctx.fillStyle = bellyLight;
  ctx.fillRect(-bodyLen * 0.6, bodyHeight * 0.25, bodyLen * 1.2, bodyHeight * 0.75);

  // 上侧釉面高光：一团贴在背侧前半的柔光，模拟水面反光落在鱼身上
  const gloss = ctx.createRadialGradient(
    bodyLen * 0.1, -bodyHeight * 0.45, 0,
    bodyLen * 0.1, -bodyHeight * 0.45, bodyHeight * 1.15
  );
  gloss.addColorStop(0, 'rgba(255, 255, 255, 0.20)');
  gloss.addColorStop(0.6, 'rgba(255, 255, 255, 0.06)');
  gloss.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = gloss;
  ctx.fillRect(-bodyLen * 0.6, -bodyHeight, bodyLen * 1.2, bodyHeight * 2);

  ctx.restore();

  // 描边：沿体廓一圈半透明深色线，鱼和深海背景之间不再“糊”在一起。
  ctx.save();
  // 乘以当前 globalAlpha 而不是绝对赋值：乌贼隐形时描边不能漏光
  ctx.globalAlpha *= 0.35;
  ctx.strokeStyle = type === EntityType.Player && player ? '#7a5200' : darkenColor(species.bodyColor, 35);
  ctx.lineWidth = Math.max(0.3, bodyHeight * 0.045);
  ctx.stroke(path);
  ctx.restore();
}

// ══════════════════════════════════════════════
//  鱼身路径：按剖面采样真鱼轮廓
//  鼻尖 x=+0.52L（钝圆），最深处在 t≈0.38，尾柄 x=-0.48L 窄柄收尾。
//  摆动偏移随 t 增大（头稳、尾甩），整条鱼是行波而不是刚体平移。
// ══════════════════════════════════════════════
export function createBodyPath(bodyLen: number, bodyHeight: number, bodyWave: number, isSpearfish: boolean = false): Path2D {
  const path = new Path2D();
  const noseX = isSpearfish ? bodyLen * 0.95 : bodyLen * 0.52;
  const tailX = -bodyLen * 0.48;
  const span = noseX - tailX;
  const SAMPLES = 26;

  const pointAt = (t: number, side: 1 | -1): [number, number] => {
    const x = noseX - span * t;
    // 剑鱼长吻段剖面压扁：吻部是细长矛尖，不长肉
    const profileT = isSpearfish ? Math.max(0, (t - 0.3) / 0.7) : t;
    const billTaper = isSpearfish && t < 0.3 ? 0.12 + (t / 0.3) * 0.5 : 1;
    const half = bodyHalfHeightAt(side < 0 ? profileT : Math.max(0, profileT - 0.04))
      * bodyHeight * (side < 0 ? 1 : 0.96) * billTaper;
    return [x, side * half + bodyWave * Math.pow(profileT, 1.5)];
  };

  // 背缘：鼻尖 → 尾柄
  const top: [number, number][] = [];
  for (let i = 0; i <= SAMPLES; i++) top.push(pointAt(i / SAMPLES, -1));
  // 腹缘：尾柄 → 鼻尖
  const bottom: [number, number][] = [];
  for (let i = SAMPLES; i >= 0; i--) bottom.push(pointAt(i / SAMPLES, 1));
  const pts = [...top, ...bottom];

  // 用中点二次曲线把采样点连成光滑轮廓
  path.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    const [x, y] = pts[i];
    const [px, py] = pts[i - 1];
    path.quadraticCurveTo(px, py, (px + x) / 2, (py + y) / 2);
  }
  path.quadraticCurveTo(pts[pts.length - 1][0], pts[pts.length - 1][1], pts[0][0], pts[0][1]);
  path.closePath();
  return path;
}

// ══════════════════════════════════════════════
//  侧线：从鳃盖后沿体侧到尾柄的感知线
// ══════════════════════════════════════════════
export function drawLateralLine(
  ctx: CanvasRenderingContext2D, bodyLen: number, bodyHeight: number, radius: number, bodyWave: number,
  cameraScale: number = 1
) {
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
  ctx.lineWidth = Math.max(0.6 / cameraScale, radius * 0.028);
  ctx.setLineDash([5 / cameraScale, 7 / cameraScale]);
  ctx.beginPath();
  const SAMPLES = 16;
  for (let i = 0; i <= SAMPLES; i++) {
    const t = 0.24 + (i / SAMPLES) * 0.72;
    const x = bodyLen * (0.52 - t);
    // 侧线在背腹之间偏上，沿剖面起伏，尾柄处回到中线
    const y = -bodyHeight * 0.12 * bodyHalfHeightAt(t) + bodyWave * Math.pow(t, 1.5);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
}

// ══════════════════════════════════════════════
//  鳞片：行列交错的叠瓦鳞，游离缘朝尾
//  每片鳞两笔：深色下缘（鳞片之间的阴影）+ 错开一格的亮弧（鳞面反光）。
//  背部鳞最明显、向腹渐淡；头部和尾柄不长鳞。屏上太小就跳过，
//  小鱼身上画鳞只会糊成网纹——鱼宝宝本来就是光滑的。
// ══════════════════════════════════════════════
export function drawScales(
  ctx: CanvasRenderingContext2D, bodyLen: number, bodyHeight: number, radius: number, clipPath: Path2D,
  cameraScale: number = 1, strong: boolean = false, fade: number = 1
) {
  const screenLen = bodyLen * cameraScale;
  if (!strong && screenLen < 55) return;

  ctx.save();
  ctx.clip(clipPath);

  const scaleR = bodyHeight * 0.30;
  const colSpacing = scaleR * 1.05;
  const rowSpacing = scaleR * 0.92;
  const startX = bodyLen * 0.30;
  const endX = -bodyLen * 0.42;
  const baseAlpha = ctx.globalAlpha * fade;

  for (let cx = startX, col = 0; cx > endX; cx -= colSpacing, col++) {
    const t = 0.52 - cx / bodyLen;
    const half = bodyHalfHeightAt(t) * bodyHeight;
    const rowOffset = col % 2 === 0 ? 0 : rowSpacing * 0.5;
    for (let cy = -half + rowOffset; cy < half; cy += rowSpacing) {
      // 越靠腹鳞越淡；超出剖面的行跳过
      const depthFrac = (cy + half) / (half * 2 || 1);
      const fade = 1 - depthFrac * 0.55;
      // 鳞弧：圆心在鳞片前缘，弧向尾部张开
      ctx.globalAlpha = baseAlpha * fade;
      ctx.strokeStyle = strong ? 'rgba(160, 105, 0, 0.30)' : 'rgba(0, 10, 30, 0.16)';
      ctx.lineWidth = Math.max(0.5, radius * 0.022);
      ctx.beginPath();
      ctx.arc(cx, cy, scaleR, Math.PI * 0.62, Math.PI * 1.38);
      ctx.stroke();
      ctx.strokeStyle = strong ? 'rgba(255, 225, 130, 0.35)' : 'rgba(255, 255, 255, 0.13)';
      ctx.beginPath();
      ctx.arc(cx + scaleR * 0.16, cy - scaleR * 0.14, scaleR * 0.92, Math.PI * 0.66, Math.PI * 1.3);
      ctx.stroke();
    }
  }
  ctx.globalAlpha = baseAlpha;
  ctx.restore();
}

// ══════════════════════════════════════════════
//  花纹系统
// ══════════════════════════════════════════════
export function drawPattern(
  ctx: CanvasRenderingContext2D, species: FishSpecies,
  bodyLen: number, bodyHeight: number, radius: number,
  clipPath: Path2D, lvl: number, seed: number = 0
) {
  if (species.pattern === 'none') return;
  if (lvl <= 3) return; // 幼鱼鱼苗无花纹，3→4 级渐显

  ctx.save();
  ctx.clip(clipPath);
  // 花纹透明度乘以进入时的 alpha（乌贼隐形时花纹也应一起隐形）
  const baseAlpha = ctx.globalAlpha * Math.min(1, lvl - 3);

  if (species.pattern === 'bioluminescent') {
    // 发光斑点：沿身体侧面排一列带光晕的点，位置带实体种子打散
    const count = species.patternCount > 0 ? species.patternCount : 8;
    for (let i = 0; i < count; i++) {
      const f = count === 1 ? 0.5 : i / (count - 1);
      const jitter = (((seed + i * 40503) % 100) + 100) % 100 / 100 - 0.5;
      const sx = bodyLen * (0.35 - 0.75 * f);
      const sy = bodyHeight * (0.25 + jitter * 0.5) * (i % 2 === 0 ? 1 : -1);
      const dotR = radius * 0.07;
      const glow = ctx.createRadialGradient(sx, sy, 0, sx, sy, dotR * 3);
      glow.addColorStop(0, hexToRgba(species.patternColor, 0.9));
      glow.addColorStop(0.4, hexToRgba(species.patternColor, 0.35));
      glow.addColorStop(1, hexToRgba(species.patternColor, 0));
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(sx, sy, dotR * 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = hexToRgba(species.patternColor, 0.95);
      ctx.beginPath();
      ctx.arc(sx, sy, dotR, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  else if (species.pattern === 'stripes') {
    // 竖纹沿身体剖面走：条纹在背腹两端收窄、略带 S 弯，
    // 不再是等宽直条贴在鱼身上
    ctx.fillStyle = species.patternColor;
    const count = species.patternCount;
    for (let i = 0; i < count; i++) {
      const f = (i + 0.7) / (count + 0.4);
      const t = 0.16 + f * 0.68;
      const cx = bodyLen * (0.52 - t);
      const half = bodyHalfHeightAt(t) * bodyHeight;
      const stripeWidth = bodyLen * 0.045 * (0.75 + 0.35 * Math.sin(i * 1.7));
      ctx.globalAlpha = baseAlpha * (0.5 + 0.16 * Math.sin(i * 2.3));
      ctx.beginPath();
      ctx.moveTo(cx + stripeWidth * 0.4, -half);
      ctx.quadraticCurveTo(cx - stripeWidth * 0.5, -half * 0.3, cx - stripeWidth * 0.35, 0);
      ctx.quadraticCurveTo(cx - stripeWidth * 0.5, half * 0.3, cx + stripeWidth * 0.4, half * 0.96);
      ctx.lineTo(cx + stripeWidth * 1.3, half * 0.96);
      ctx.quadraticCurveTo(cx + stripeWidth * 0.7, 0, cx + stripeWidth * 1.3, -half);
      ctx.closePath();
      ctx.fill();
    }
    ctx.globalAlpha = baseAlpha;
  }
  else if (species.pattern === 'spots') {
    const count = species.patternCount;
    for (let i = 0; i < count; i++) {
      const h1 = ((((i + 1) * 2654435761 + seed * 40503) % 1000) + 1000) % 1000 / 1000;
      const h2 = ((((i + 1) * 40503 + 97 + seed * 2654435761) % 1000) + 1000) % 1000 / 1000;
      const t = 0.14 + h1 * 0.72;
      const sx = bodyLen * (0.52 - t);
      const half = bodyHalfHeightAt(t) * bodyHeight;
      const sy = (h2 * 2 - 1) * half * 0.72;
      const spotR = radius * (0.055 + h2 * 0.05);
      const spotGrad = ctx.createRadialGradient(sx, sy, 0, sx, sy, spotR * 1.2);
      spotGrad.addColorStop(0, hexToRgba(species.patternColor, 0.55));
      spotGrad.addColorStop(1, hexToRgba(species.patternColor, 0));
      ctx.fillStyle = spotGrad;
      ctx.beginPath();
      ctx.ellipse(sx, sy, spotR * 1.25, spotR, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  else if (species.pattern === 'gradient') {
    // 侧线霓虹带：沿体侧一条发光色带，两端淡出（霓虹灯鱼的标志）
    const band = ctx.createLinearGradient(bodyLen * 0.45, 0, -bodyLen * 0.45, 0);
    band.addColorStop(0, hexToRgba(species.patternColor, 0));
    band.addColorStop(0.25, hexToRgba(species.patternColor, 0.55));
    band.addColorStop(0.75, hexToRgba(species.patternColor, 0.55));
    band.addColorStop(1, hexToRgba(species.patternColor, 0));
    ctx.fillStyle = band;
    ctx.globalAlpha = baseAlpha;
    ctx.beginPath();
    const SAMPLES = 18;
    for (let i = 0; i <= SAMPLES; i++) {
      const t = 0.06 + (i / SAMPLES) * 0.88;
      const x = bodyLen * (0.52 - t);
      const y = -bodyHeight * 0.14 * bodyHalfHeightAt(t) - bodyHeight * 0.16;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    for (let i = SAMPLES; i >= 0; i--) {
      const t = 0.06 + (i / SAMPLES) * 0.88;
      const x = bodyLen * (0.52 - t);
      const y = -bodyHeight * 0.14 * bodyHalfHeightAt(t) + bodyHeight * 0.20;
      ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
  }

  ctx.restore();
}
