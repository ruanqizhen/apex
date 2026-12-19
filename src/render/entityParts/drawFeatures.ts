import { FishSpecies } from '../fishSpecies';
import { EntityType } from '../../engine/types';
import { darkenColor } from './colorUtils';
import { bodyHalfHeightAt } from './drawBody';

// 眼睛位置（主线、阶段特征共用同一口径）：头前部偏上，真鱼的眼位
export function eyePosition(bodyLen: number, bodyHeight: number): { eyeX: number; eyeY: number } {
  return { eyeX: bodyLen * 0.34, eyeY: -bodyHeight * 0.28 };
}

// ══════════════════════════════════════════════
//  鳃盖：真鱼最关键的头部结构线——一条从头顶后方
//  弧形向下到喉部的盖缘，把头和身体分开。旧版完全没有，
//  鱼头和鱼身是一整块，眼睛像贴在身上的纽扣。
// ══════════════════════════════════════════════
export function drawGillCover(
  ctx: CanvasRenderingContext2D, species: FishSpecies,
  bodyLen: number, bodyHeight: number, radius: number, lvl: number
) {
  if (lvl <= 1) return;
  const gillFade = Math.max(0.05, Math.min(1, (lvl - 3.2) / 1.5)); // 幼鱼鳃盖逐关显现，4 级还很淡
  // 鳃盖缘在全长 t≈0.26 处，弧形凸向尾部
  const topT = 0.24;
  const midT = 0.30;
  const botT = 0.26;
  const topX = bodyLen * (0.52 - topT);
  const midX = bodyLen * (0.52 - midT);
  const botX = bodyLen * (0.52 - botT);
  const topY = -bodyHalfHeightAt(topT) * bodyHeight * 0.92;
  const botY = bodyHalfHeightAt(botT) * bodyHeight * 0.88;

  ctx.save();
  // 盖缘后方的柔和阴影带，鳃盖有厚度感
  ctx.strokeStyle = `rgba(0, 10, 30, ${0.20 * gillFade})`;
  ctx.lineWidth = Math.max(2, radius * 0.10);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(topX, topY);
  ctx.quadraticCurveTo(midX - bodyLen * 0.015, 0, botX, botY);
  ctx.stroke();
  // 盖缘线本身
  ctx.strokeStyle = darkenColor(species.bodyColor, 28);
  ctx.globalAlpha *= 0.65 * gillFade;
  ctx.lineWidth = Math.max(0.7, radius * 0.034);
  ctx.beginPath();
  ctx.moveTo(topX, topY);
  ctx.quadraticCurveTo(midX, 0, botX, botY);
  ctx.stroke();
  // 盖面前缘的高光，鳃盖面微微鼓起反光
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.20)';
  ctx.lineWidth = Math.max(0.5, radius * 0.022);
  ctx.beginPath();
  ctx.moveTo(topX + bodyLen * 0.028, topY * 0.9);
  ctx.quadraticCurveTo(midX + bodyLen * 0.028, 0, botX + bodyLen * 0.028, botY * 0.9);
  ctx.stroke();
  ctx.restore();
}

// ══════════════════════════════════════════════
//  鱼嘴：闭嘴是吻端一条带唇线的弧，张嘴是喉腔+牙
// ══════════════════════════════════════════════
export function drawMouth(
  ctx: CanvasRenderingContext2D, species: FishSpecies,
  bodyLen: number, bodyHeight: number, radius: number,
  mouthOpen: number, type: EntityType
) {
  const noseX = bodyLen * 0.52;

  if (mouthOpen > 0.05) {
    const gapeY = bodyHeight * 0.52 * mouthOpen;
    const throatX = noseX - bodyLen * 0.30 * Math.min(1.0, mouthOpen);
    const upperJawX = noseX - bodyLen * 0.04 * mouthOpen;
    const lowerJawX = noseX - bodyLen * 0.07 * mouthOpen;

    const mouthPath = () => {
      ctx.beginPath();
      ctx.moveTo(upperJawX, -gapeY);
      ctx.quadraticCurveTo(throatX + bodyLen * 0.08, -gapeY * 0.25, throatX, 0);
      ctx.quadraticCurveTo(throatX + bodyLen * 0.08, gapeY * 0.25, lowerJawX, gapeY);
      ctx.quadraticCurveTo(noseX + bodyLen * 0.06 * mouthOpen, 0, upperJawX, -gapeY);
      ctx.closePath();
    };

    // 喉咙空腔
    ctx.fillStyle = '#220505';
    mouthPath();
    ctx.fill();
    const radGrd = ctx.createRadialGradient(throatX, 0, 2, throatX, 0, radius * mouthOpen * 0.85);
    radGrd.addColorStop(0, '#801212');
    radGrd.addColorStop(0.4, '#440909');
    radGrd.addColorStop(1, 'rgba(34, 5, 5, 0)');
    ctx.fillStyle = radGrd;
    mouthPath();
    ctx.fill();

    // 牙齿：向口内倾斜的尖牙
    if (type === EntityType.Player || type === EntityType.Predator || mouthOpen > 0.3) {
      ctx.fillStyle = '#f5f5f5';
      ctx.strokeStyle = '#220202';
      ctx.lineWidth = Math.max(0.4, radius * 0.015);
      const teethCount = 3;
      for (let i = 0; i < teethCount; i++) {
        const ratio = i / (teethCount - 1);
        const tx = upperJawX - (upperJawX - throatX) * 0.45 * ratio;
        const ty = -gapeY + gapeY * 0.35 * ratio;
        ctx.beginPath();
        ctx.moveTo(tx, ty);
        ctx.lineTo(tx - radius * 0.10, ty + radius * 0.15);
        ctx.lineTo(tx - radius * 0.035, ty + radius * 0.06);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
      for (let i = 0; i < teethCount; i++) {
        const ratio = i / (teethCount - 1);
        const tx = lowerJawX - (lowerJawX - throatX) * 0.45 * ratio;
        const ty = gapeY - gapeY * 0.35 * ratio;
        ctx.beginPath();
        ctx.moveTo(tx, ty);
        ctx.lineTo(tx - radius * 0.10, ty - radius * 0.15);
        ctx.lineTo(tx - radius * 0.035, ty - radius * 0.06);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    }

    // 嘴唇轮廓
    ctx.strokeStyle = species.finColor || species.bodyColor;
    ctx.lineWidth = Math.max(1.6, radius * 0.06);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(upperJawX - bodyLen * 0.07, -gapeY * 0.9);
    ctx.lineTo(upperJawX, -gapeY);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(lowerJawX - bodyLen * 0.07, gapeY * 0.9);
    ctx.lineTo(lowerJawX, gapeY);
    ctx.stroke();
  } else {
    // 闭嘴：从吻端向后下方弯到嘴角的唇线，掠食者嘴角更靠后更凶
    const cornerBack = type === EntityType.Predator ? 0.16 : 0.11;
    ctx.save();
    ctx.strokeStyle = darkenColor(species.bodyColor, 32);
    ctx.globalAlpha *= 0.85;
    ctx.lineWidth = Math.max(0.7, radius * 0.036);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(noseX - bodyLen * 0.005, bodyHeight * 0.02);
    ctx.quadraticCurveTo(
      noseX - bodyLen * cornerBack * 0.55, bodyHeight * 0.10,
      noseX - bodyLen * cornerBack, bodyHeight * 0.16
    );
    ctx.stroke();
    // 上唇高光
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.lineWidth = Math.max(0.5, radius * 0.02);
    ctx.beginPath();
    ctx.moveTo(noseX - bodyLen * 0.01, -bodyHeight * 0.05);
    ctx.quadraticCurveTo(
      noseX - bodyLen * cornerBack * 0.5, bodyHeight * 0.01,
      noseX - bodyLen * cornerBack * 0.85, bodyHeight * 0.08
    );
    ctx.stroke();
    // 鼻孔：吻端上方一个小点
    ctx.fillStyle = darkenColor(species.bodyColor, 35);
    ctx.globalAlpha *= 0.8;
    ctx.beginPath();
    ctx.arc(noseX - bodyLen * 0.07, -bodyHeight * 0.30, Math.max(0.7, radius * 0.028), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

// ══════════════════════════════════════════════
//  眼睛：真鱼的眼球几乎全是虹膜（眼白不外露），
//  外圈深色眼眶环 + 虹膜放射纹 + 瞳孔 + 高光。
//  鱼宝宝保留大圆眼和多一点眼白，可爱优先。
// ══════════════════════════════════════════════
export function drawEye(
  ctx: CanvasRenderingContext2D, species: FishSpecies,
  bodyLen: number, bodyHeight: number, radius: number, lvl: number,
  clockMs: number = 0, seed: number = 0, speedFactor: number = 1
) {
  if (species.eyeSize <= 0) return;

  const { eyeX, eyeY } = eyePosition(bodyLen, bodyHeight);
  const eyeR = radius * species.eyeSize;

  // 眨眼：每条鱼周期错开，约每 4 秒闭眼 0.13 秒
  const blinkCycle = 3800 + (Math.abs(seed) % 1200);
  const blinkPhase = (clockMs + Math.abs(seed) * 97) % blinkCycle;
  if (blinkPhase < 130 && lvl > 3.5) {
    ctx.save();
    ctx.strokeStyle = darkenColor(species.bodyColor, 30);
    ctx.lineWidth = Math.max(0.5, eyeR * 0.14);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(eyeX - eyeR * 0.75, eyeY);
    ctx.quadraticCurveTo(eyeX, eyeY + eyeR * 0.4, eyeX + eyeR * 0.75, eyeY);
    ctx.stroke();
    ctx.restore();
    return;
  }

  // 瞳孔朝向：游得越快越往前方看，另加缓慢环视漂移
  const lookX = 0.14 + 0.10 * Math.min(1, speedFactor / 2);
  const lookY = Math.sin(clockMs * 0.0012 + seed) * 0.08;
  const irisX = eyeX + eyeR * lookX;
  const irisY = eyeY + eyeR * lookY;

  ctx.save();
  // 眼眶阴影：眼球坐在眼窝里，周围一圈柔和暗影
  const socket = ctx.createRadialGradient(eyeX, eyeY, eyeR * 0.6, eyeX, eyeY, eyeR * 1.45);
  socket.addColorStop(0, 'rgba(0, 10, 30, 0.28)');
  socket.addColorStop(1, 'rgba(0, 10, 30, 0)');
  ctx.fillStyle = socket;
  ctx.beginPath();
  ctx.arc(eyeX, eyeY, eyeR * 1.45, 0, Math.PI * 2);
  ctx.fill();

  // 眼球底：幼鱼多一点眼白，成鱼只露虹膜边缘一线
  ctx.fillStyle = lvl <= 3.5 ? '#ffffff' : '#e8e4da';
  ctx.beginPath();
  ctx.arc(eyeX, eyeY, eyeR, 0, Math.PI * 2);
  ctx.fill();

  // 虹膜
  const irisR = eyeR * (0.90 - 0.04 * Math.max(0, Math.min(1, (lvl - 2) / 3))); // 幼鱼苗虹膜占满如蝌蚪，成年留一点眼白
  const eyeGrad = ctx.createRadialGradient(irisX, irisY, 0, irisX, irisY, irisR);
  eyeGrad.addColorStop(0, species.eyeColor);
  eyeGrad.addColorStop(0.75, species.eyeColor);
  eyeGrad.addColorStop(1, darkenColor(species.eyeColor, 38));
  ctx.fillStyle = eyeGrad;
  ctx.beginPath();
  ctx.arc(irisX, irisY, irisR, 0, Math.PI * 2);
  ctx.fill();

  // 虹膜放射纹
  ctx.save();
  ctx.beginPath();
  ctx.arc(irisX, irisY, irisR, 0, Math.PI * 2);
  ctx.clip();
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.20)';
  ctx.lineWidth = Math.max(0.3, eyeR * 0.035);
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(irisX + Math.cos(a) * eyeR * 0.40, irisY + Math.sin(a) * eyeR * 0.40);
    ctx.lineTo(irisX + Math.cos(a) * irisR, irisY + Math.sin(a) * irisR);
    ctx.stroke();
  }
  // 虹膜下半的金色反光，真鱼眼睛的水润感
  const irisSheen = ctx.createLinearGradient(0, irisY, 0, irisY + irisR);
  irisSheen.addColorStop(0, 'rgba(255, 240, 200, 0)');
  irisSheen.addColorStop(1, 'rgba(255, 240, 200, 0.28)');
  ctx.fillStyle = irisSheen;
  ctx.fillRect(irisX - irisR, irisY, irisR * 2, irisR);
  ctx.restore();

  // 虹膜边缘深环
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.45)';
  ctx.lineWidth = Math.max(0.4, eyeR * 0.07);
  ctx.beginPath();
  ctx.arc(irisX, irisY, irisR, 0, Math.PI * 2);
  ctx.stroke();

  // 瞳孔
  ctx.fillStyle = '#0a0a12';
  ctx.beginPath();
  ctx.arc(irisX, irisY, eyeR * 0.42, 0, Math.PI * 2);
  ctx.fill();

  // 高光
  ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
  ctx.beginPath();
  ctx.arc(irisX + eyeR * 0.20, irisY - eyeR * 0.30, eyeR * 0.17, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
  ctx.beginPath();
  ctx.arc(irisX - eyeR * 0.16, irisY + eyeR * 0.30, eyeR * 0.08, 0, Math.PI * 2);
  ctx.fill();

  // 上眼睑弧线：眼球上方一条盖缘，眼睛不再是浮在表面的圆片
  ctx.strokeStyle = darkenColor(species.bodyColor, 30);
  ctx.globalAlpha *= 0.5;
  ctx.lineWidth = Math.max(0.5, eyeR * 0.10);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(eyeX, eyeY, eyeR * 1.02, Math.PI * 1.08, Math.PI * 1.92);
  ctx.stroke();

  ctx.restore();
}
