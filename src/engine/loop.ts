// src/engine/loop.ts

import { gameStore } from './store';
import { GAME_CONFIG } from '../config/gameConfig';
import { CanvasRenderer } from '../render/CanvasRenderer';

const TICK_MS = GAME_CONFIG.TICK_MS;
let accumulator = 0;
let lastFrameTime = performance.now();
const MAX_FRAME_DT = GAME_CONFIG.MAX_FRAME_DT;
let frameId: number | null = null;

// 非游玩状态下逻辑时钟冻结、画面静止，之前仍 60fps 全量重绘
// （开始屏/暂停/结算/选卡时白白烧电）。记录上一帧渲染时的
// 状态与画布尺寸：静止状态下两者都没变就跳过 render；
// resize（尺寸变化）或状态切换必然重绘。选卡 UI 是 DOM，
// canvas 静止跳过无碍；upgrade/death 动画状态照常渲染。
const STATIC_STATUSES = new Set(['start_screen', 'paused', 'game_over', 'paused_evolution']);
let lastRenderedStatus: string | null = null;
let lastRenderedWidth = -1;
let lastRenderedHeight = -1;

function rafLoop(now: number) {
  const frameDt = Math.min(now - lastFrameTime, MAX_FRAME_DT);
  lastFrameTime = now;

  const currentState = gameStore.getState();
  
  if (
    currentState.status === 'playing' ||
    currentState.status === 'upgrade_animation' ||
    currentState.status === 'death_animation'
  ) {
    accumulator += frameDt;
    while (accumulator >= TICK_MS) {
      const currentStatus = gameStore.getState().status;
      if (
        currentStatus === 'playing' ||
        currentStatus === 'upgrade_animation' ||
        currentStatus === 'death_animation'
      ) {
        gameStore.getState().actions.runFixedTick(TICK_MS);
      } else {
        accumulator = 0;
        break;
      }
      accumulator -= TICK_MS;
    }
  } else {
    // 暂停/非游玩状态下清空累加器，避免解冻时瞬间跳跃
    accumulator = 0;
  }

  // 渲染当前快照（静止状态且状态/尺寸未变时跳过，见上方注释）
  const renderState = gameStore.getState();
  const isStatic = STATIC_STATUSES.has(renderState.status);
  const unchanged =
    renderState.status === lastRenderedStatus &&
    renderState.canvasWidth === lastRenderedWidth &&
    renderState.canvasHeight === lastRenderedHeight;
  if (!isStatic || !unchanged) {
    CanvasRenderer.render(renderState);
    lastRenderedStatus = renderState.status;
    lastRenderedWidth = renderState.canvasWidth;
    lastRenderedHeight = renderState.canvasHeight;
  }

  frameId = requestAnimationFrame(rafLoop);
}

export const GameLoop = {
  start: () => {
    lastFrameTime = performance.now();
    accumulator = 0;
    if (frameId === null) {
      frameId = requestAnimationFrame(rafLoop);
    }
  },
  stop: () => {
    if (frameId !== null) {
      cancelAnimationFrame(frameId);
      frameId = null;
    }
  }
};
export default GameLoop;
