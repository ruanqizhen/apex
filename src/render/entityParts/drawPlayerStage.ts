// 玩家形态进化：逐级关键帧 + 级内进度连续变形。
//
// 旧版是每两级一个固定外观、到点突变：蝌蚪→鱼宝宝一步天差地别，
// 后面几段却只是换个颜色，用户反馈过渡太不均匀。
// 现在每一级一个关键帧（体型/眼睛/尾形/鳍大小/腮红/怒眉/头冠……），
// 再按当前等级内吃到的质量进度在相邻关键帧之间插值——
// 鱼在游的过程中就在一点点长大变样，升级过场只是里程碑，不再是变身。
// 蝌蚪段（Lvl 0-1）走 drawTadpole，它也按 morphLevel 提前长出鱼的特征
// （头拉长、尾膜收窄、背鳍芽），和 Lvl 2 的幼鱼苗接上。
import { FishSpecies } from '../fishSpecies';
import { Player } from '../../engine/types';
import { GAME_CONFIG, getLevelUpThreshold } from '../../config/gameConfig';
import { eyePosition } from './drawFeatures';
import { bodyHalfHeightAt } from './drawBody';

// 0 蝌蚪（Lvl 0-1）1 鱼宝宝（Lvl 2-3）2 青年鱼（Lvl 4-5）
// 3 掠食者（Lvl 6-7）4 利维坦（Lvl 8+）——称号/过场仍按两级一段
export type PlayerStage = 0 | 1 | 2 | 3 | 4;

export function getPlayerStage(lvl: number): PlayerStage {
  if (lvl <= 1) return 0;
  if (lvl <= 3) return 1;
  if (lvl <= 5) return 2;
  if (lvl <= 7) return 3;
  return 4;
}

export const PLAYER_STAGE_NAMES = [
  '小蝌蚪',
  '鱼宝宝',
  '青年鱼',
  '深海掠食者',
  '利维坦',
] as const;

// 连续变形等级：整数等级 + 本级内质量进度（0..1）。
// 冲刺掉质量时进度回退、形态略缩，是自然的，不做单调锁定。
export function getMorphLevel(player: Player): number {
  const lvl = player.evolutionLevel;
  const prev = lvl <= 0 ? GAME_CONFIG.INITIAL_MASS : getLevelUpThreshold(lvl);
  const next = getLevelUpThreshold(lvl + 1);
  const progress = next > prev
    ? Math.max(0, Math.min(1, (player.mass - prev) / (next - prev)))
    : 0;
  return lvl + progress;
}

export interface PlayerLook {
  bodyAspect: number;
  eyeSize: number;
  eyeColor: string;
  tailShape: FishSpecies['tailShape'];
  tailSize: number;
  hue: number;
  // 鳍大小倍率：幼鱼苗的鳍是小芽，逐级长大
  finScale: number;
  // 鳍膜不透明度：幼鱼苗尾鳍还是蝌蚪式的半透明膜，逐级变实
  finAlpha: number;
  blush: number;  // 腮红 0..1，逐级淡出
  brow: number;   // 怒眉 0..1，掠食者段长出、利维坦段收敛
  fang: number;   // 闭嘴獠牙 0..1
  crown: number;  // 头冠刺+副鳍 0..1，利维坦段长出
}

// 逐级关键帧。相邻两级的每项变化都刻意压到相近幅度：
// 蝌蚪→幼鱼苗（Lvl 2）是圆身大眼半透明扇尾的过渡形态，
// 不再一步变成完整小鱼；后面每级也都有看得见的变化。
const LOOK_KEYFRAMES: Record<number, PlayerLook> = {
  2: { bodyAspect: 0.74, eyeSize: 0.265, eyeColor: '#dd9900', tailShape: 'fan', tailSize: 1.4, hue: 44.5, finScale: 0.26, finAlpha: 0.32, blush: 1, brow: 0, fang: 0, crown: 0 },
  3: { bodyAspect: 0.92, eyeSize: 0.245, eyeColor: '#dd9900', tailShape: 'fan', tailSize: 1.16, hue: 46, finScale: 0.42, finAlpha: 0.42, blush: 0.95, brow: 0, fang: 0, crown: 0 },
  4: { bodyAspect: 1.20, eyeSize: 0.205, eyeColor: '#dd9900', tailShape: 'crescent', tailSize: 0.98, hue: 47.5, finScale: 0.72, finAlpha: 0.6, blush: 0.6, brow: 0, fang: 0, crown: 0 },
  5: { bodyAspect: 1.42, eyeSize: 0.185, eyeColor: '#dd9900', tailShape: 'crescent', tailSize: 1.0, hue: 45, finScale: 0.95, finAlpha: 0.72, blush: 0.15, brow: 0.1, fang: 0, crown: 0 },
  6: { bodyAspect: 1.58, eyeSize: 0.175, eyeColor: '#d84a1a', tailShape: 'forked', tailSize: 1.05, hue: 38, finScale: 1.05, finAlpha: 0.75, blush: 0, brow: 0.55, fang: 0.5, crown: 0 },
  7: { bodyAspect: 1.70, eyeSize: 0.165, eyeColor: '#c22e1f', tailShape: 'forked', tailSize: 1.12, hue: 30, finScale: 1.12, finAlpha: 0.78, blush: 0, brow: 1, fang: 1, crown: 0 },
  8: { bodyAspect: 1.80, eyeSize: 0.16, eyeColor: '#e83c08', tailShape: 'crescent', tailSize: 1.16, hue: 36, finScale: 1.18, finAlpha: 0.8, blush: 0, brow: 0.5, fang: 0.6, crown: 0.55 },
  9: { bodyAspect: 1.88, eyeSize: 0.155, eyeColor: '#ff5a00', tailShape: 'crescent', tailSize: 1.22, hue: 42, finScale: 1.25, finAlpha: 0.82, blush: 0, brow: 0.25, fang: 0.4, crown: 1 },
};

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpColor(c1: string, c2: string, t: number): string {
  const parse = (c: string) => [
    parseInt(c.slice(1, 3), 16),
    parseInt(c.slice(3, 5), 16),
    parseInt(c.slice(5, 7), 16),
  ];
  const [r1, g1, b1] = parse(c1);
  const [r2, g2, b2] = parse(c2);
  const toHex = (v: number) => Math.round(v).toString(16).padStart(2, '0');
  return `#${toHex(lerp(r1, r2, t))}${toHex(lerp(g1, g2, t))}${toHex(lerp(b1, b2, t))}`;
}

// morphLevel 处的插值外观。Lvl 2 以下返回 Lvl 2 关键帧（蝌蚪不走这条管线），
// Lvl 9 以上停在利维坦完全体。
export function getPlayerLook(morphLevel: number): PlayerLook {
  const clamped = Math.max(2, Math.min(9, morphLevel));
  const lo = Math.floor(clamped);
  const hi = Math.min(9, lo + 1);
  const t = clamped - lo;
  const a = LOOK_KEYFRAMES[lo];
  const b = LOOK_KEYFRAMES[hi];
  if (t === 0 || lo === hi) return a;
  return {
    bodyAspect: lerp(a.bodyAspect, b.bodyAspect, t),
    eyeSize: lerp(a.eyeSize, b.eyeSize, t),
    eyeColor: lerpColor(a.eyeColor, b.eyeColor, t),
    // 尾形是离散的：过半程才换形，换形前后大小连续，跳变最小
    tailShape: t < 0.5 ? a.tailShape : b.tailShape,
    tailSize: lerp(a.tailSize, b.tailSize, t),
    hue: lerp(a.hue, b.hue, t),
    finScale: lerp(a.finScale, b.finScale, t),
    finAlpha: lerp(a.finAlpha, b.finAlpha, t),
    blush: lerp(a.blush, b.blush, t),
    brow: lerp(a.brow, b.brow, t),
    fang: lerp(a.fang, b.fang, t),
    crown: lerp(a.crown, b.crown, t),
  };
}

// 返回按连续变形等级调过的玩家品种：只改外观参数，不改玩法数值。
export function getPlayerStageSpecies(base: FishSpecies, morphLevel: number): FishSpecies {
  if (morphLevel < 2) return base;
  const look = getPlayerLook(morphLevel);
  return {
    ...base,
    bodyAspect: look.bodyAspect,
    eyeSize: look.eyeSize,
    eyeColor: look.eyeColor,
    tailShape: look.tailShape,
    tailSize: look.tailSize,
    finAlpha: look.finAlpha,
    dorsalFinHeight: base.dorsalFinHeight * look.finScale,
    pectoralFinSize: base.pectoralFinSize * look.finScale,
  };
}

export function getPlayerStageHue(morphLevel: number): number {
  if (morphLevel < 2) return 50;
  return getPlayerLook(morphLevel).hue;
}

// ──────────────────────────────────────────────
// 阶段特征，强度随 morphLevel 连续变化：腮红淡出、怒眉/獠牙长出、
// 头冠刺长高。画在嘴之后、眼睛之前（炽目光晕在眼睛下层）。
// ──────────────────────────────────────────────
export function drawPlayerStageFeatures(
  ctx: CanvasRenderingContext2D,
  morphLevel: number,
  bodyLen: number,
  bodyHeight: number,
  radius: number,
  clockMs: number,
  mouthOpen: number = 0
) {
  const look = getPlayerLook(morphLevel);

  if (look.blush > 0.02) {
    ctx.save();
    ctx.fillStyle = `rgba(255, 120, 140, ${0.30 * look.blush})`;
    ctx.beginPath();
    ctx.arc(bodyLen * 0.36, -bodyHeight * 0.05, radius * 0.11, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(bodyLen * 0.36, bodyHeight * 0.45, radius * 0.11, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  if (look.brow > 0.02) {
    // 怒眉：眼睛上方一条向鼻尖下斜的粗线，凶相主要靠它
    const { eyeX, eyeY } = eyePosition(bodyLen, bodyHeight);
    const eyeR = radius * look.eyeSize;
    ctx.save();
    ctx.strokeStyle = `rgba(60, 10, 0, ${0.9 * look.brow})`;
    ctx.lineWidth = Math.max(1.6, radius * 0.085) * (0.5 + look.brow * 0.5);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(eyeX - eyeR * 1.1, eyeY - eyeR * 1.25);
    ctx.lineTo(eyeX + eyeR * 1.0, eyeY - eyeR * 0.55);
    ctx.stroke();
    ctx.restore();
  }

  if (look.fang > 0.02 && mouthOpen <= 0.05) {
    // 闭嘴獠牙：嘴角露两颗小尖牙，长度随 fang 长出；
    // 张嘴时不画，嘴内牙齿已经在 drawMouth 里了
    const noseX = bodyLen * 0.52;
    ctx.save();
    ctx.fillStyle = '#f5f5f5';
    ctx.strokeStyle = 'rgba(60, 10, 0, 0.5)';
    ctx.lineWidth = Math.max(0.4, radius * 0.015);
    const fangLen = radius * 0.14 * look.fang;
    ctx.beginPath();
    ctx.moveTo(noseX - radius * 0.02, -radius * 0.02);
    ctx.lineTo(noseX + radius * 0.06, -radius * 0.02);
    ctx.lineTo(noseX + radius * 0.02, -radius * 0.02 + fangLen);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(noseX - radius * 0.02, radius * 0.02);
    ctx.lineTo(noseX + radius * 0.06, radius * 0.02);
    ctx.lineTo(noseX + radius * 0.02, radius * 0.02 - fangLen);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  if (look.crown > 0.02) {
    // 头冠刺：头顶三根金刺，高度随 crown 长出
    ctx.save();
    ctx.fillStyle = '#e8b030';
    ctx.strokeStyle = 'rgba(122, 82, 0, 0.6)';
    ctx.lineWidth = Math.max(0.5, radius * 0.02);
    const spikeBaseX = [0.40, 0.28, 0.16];
    const spikeH = [0.72, 0.95, 0.72];
    for (let i = 0; i < 3; i++) {
      const bx = bodyLen * spikeBaseX[i];
      const baseY = -bodyHalfHeightAt(0.52 - spikeBaseX[i]) * bodyHeight * 0.94;
      const h = bodyHeight * spikeH[i] * look.crown;
      const w = radius * 0.08;
      ctx.beginPath();
      ctx.moveTo(bx - w, baseY);
      ctx.quadraticCurveTo(bx - w * 0.2, baseY - h, bx + w * 0.7, baseY - h * 0.92);
      ctx.quadraticCurveTo(bx + w * 0.5, baseY - h * 0.4, bx + w, baseY);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();

    // 炽目：眼睛周围一圈缓慢脉动的橙红光晕，强度随 crown
    const { eyeX, eyeY } = eyePosition(bodyLen, bodyHeight);
    const eyeR = radius * look.eyeSize;
    const pulse = 0.7 + 0.3 * Math.sin(clockMs * 0.006);
    const glow = ctx.createRadialGradient(eyeX, eyeY, 0, eyeX, eyeY, eyeR * 3.0);
    glow.addColorStop(0, `rgba(255, 90, 0, ${0.35 * pulse * look.crown})`);
    glow.addColorStop(1, 'rgba(255, 90, 0, 0)');
    ctx.save();
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(eyeX, eyeY, eyeR * 3.0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}
