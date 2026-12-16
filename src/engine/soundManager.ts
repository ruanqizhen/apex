// src/engine/soundManager.ts

// ── 背景音乐 ──
// 旧版是两台 50Hz 正弦振荡器满幅叠加（峰值约 0.56）加 0.4Hz 拍频的
// 次低音嗡鸣：笔记本喇叭放不出 50Hz 只会震，耳机里则是压耳的嗡嗡声，
// 听久了非常闹心。新版换成真正的环境音乐：慢速和弦垫（Am–F–C–G，
// 每和弦 8 秒交叉淡化）+ 稀疏的五声音阶水滴音带回声 + 很轻的海浪声，
// 整体音量压到旧版的约 1/7，垫在音效下面。
export const BGM_CHORDS: number[][] = [
  [110.0, 164.81, 261.63], // Am: A2 E3 C4
  [87.31, 130.81, 220.0], // F:  F2 C3 A3
  [130.81, 196.0, 329.63], // C:  C3 G3 E4
  [98.0, 146.83, 246.94], // G:  G2 D3 B3
];
export const BGM_CHORD_SECONDS = 8;

// A 小调五声音阶，和上面的和弦进行同调，怎么落都不刺耳
export const BGM_MELODY_SCALE = [440.0, 523.25, 587.33, 659.25, 783.99, 880.0];

// 旋律在音阶上随机游走：以走一格为主，偶尔跳两格，碰到边界反弹回来，
// 这样旋律不重复、也不乱跳。rand 为 [0,1) 的随机数，纯函数方便测试。
export function nextMelodyIndex(prev: number, rand: number): number {
  const step = rand < 0.15 ? -2 : rand < 0.45 ? -1 : rand < 0.55 ? 0 : rand < 0.85 ? 1 : 2;
  const last = BGM_MELODY_SCALE.length - 1;
  let idx = prev + step;
  if (idx < 0) idx = -idx;
  if (idx > last) idx = 2 * last - idx;
  return Math.max(0, Math.min(last, idx));
}

class SoundManagerClass {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private bgmGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private dashGain: GainNode | null = null;

  // Background music state (chord pad + sparse melody scheduler)
  private padFilter: BiquadFilterNode | null = null;
  private melodyDelaySend: GainNode | null = null;
  private bgmTimer: ReturnType<typeof setInterval> | null = null;
  private chordIndex = 0;
  private nextChordAt = 0;
  private melodyIndex = 2;
  private nextMelodyAt = 0;

  // Dash rumble noise source
  private dashNoiseSource: AudioBufferSourceNode | null = null;
  private isDashing: boolean = false;
  private isMuted: boolean = false;

  // 切后台挂起/回前台恢复：只恢复「切走时正在响」的那种，
  // 本来就被自动播放策略挂起或静音的不要自作主张出声
  private wasRunningBeforeHidden: boolean = false;
  private visibilityListenerRegistered: boolean = false;

  private init() {
    if (this.ctx) return;
    
    // Create AudioContext with fallback
    const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioContextClass) return;
    
    try {
      this.ctx = new AudioContextClass();
      
      // Master Gain -> limiter -> destination. Without the compressor,
      // stacked SFX (devoured sub+crunch alone peaks ~0.92, plus dash
      // rumble and BGM) clip past 1.0.
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.setValueAtTime(this.isMuted ? 0 : 0.8, this.ctx.currentTime);
      const limiter = this.ctx.createDynamicsCompressor();
      limiter.threshold.setValueAtTime(-12, this.ctx.currentTime);
      limiter.knee.setValueAtTime(20, this.ctx.currentTime);
      limiter.ratio.setValueAtTime(12, this.ctx.currentTime);
      limiter.attack.setValueAtTime(0.003, this.ctx.currentTime);
      limiter.release.setValueAtTime(0.25, this.ctx.currentTime);
      this.masterGain.connect(limiter);
      limiter.connect(this.ctx.destination);

      // BGM Gain (for ambient hum)
      this.bgmGain = this.ctx.createGain();
      this.bgmGain.gain.setValueAtTime(0.35, this.ctx.currentTime); // keep BGM soft
      this.bgmGain.connect(this.masterGain);

      // SFX Gain (for general sounds)
      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.setValueAtTime(0.7, this.ctx.currentTime);
      this.sfxGain.connect(this.masterGain);

      // Dash Gain (loopable rumble)
      this.dashGain = this.ctx.createGain();
      this.dashGain.gain.setValueAtTime(0, this.ctx.currentTime); // starts silent
      this.dashGain.connect(this.masterGain);

      this.setupDashRumble();
      this.setupAmbientBgm();
      this.registerVisibilityListener();
    } catch (e) {
      console.warn("Failed to initialize AudioContext", e);
      // Reset everything so a later call can retry from scratch;
      // leaving a half-built ctx behind would silence the game forever.
      if (this.bgmTimer) {
        clearInterval(this.bgmTimer);
        this.bgmTimer = null;
      }
      this.ctx = null;
      this.masterGain = null;
      this.bgmGain = null;
      this.sfxGain = null;
      this.dashGain = null;
      this.padFilter = null;
      this.melodyDelaySend = null;
      this.dashNoiseSource = null;
    }
  }

  private registerVisibilityListener() {
    if (this.visibilityListenerRegistered || typeof document === 'undefined') return;
    this.visibilityListenerRegistered = true;
    document.addEventListener('visibilitychange', () => {
      if (!this.ctx) return;
      if (document.hidden) {
        this.wasRunningBeforeHidden = this.ctx.state === 'running';
        if (this.wasRunningBeforeHidden) {
          this.ctx.suspend().catch(() => {});
        }
      } else if (this.wasRunningBeforeHidden) {
        this.wasRunningBeforeHidden = false;
        if (!this.isMuted) {
          this.ctx.resume().catch(() => {});
        }
      }
    });
  }

  // Ensure AudioContext is running (needed due to browser autoplay policy).
  // While muted this is a no-op: playing a sound effect must not be what
  // initializes audio (and starts the BGM scheduler) behind the mute.
  public resumeContext() {
    if (this.isMuted) return;
    // Never (re)start audio in a hidden tab; the visibility handler
    // resumes it when the tab comes back if it was running before.
    if (typeof document !== 'undefined' && document.hidden) return;
    this.init();
    // Not just 'suspended': iOS Safari parks the context in 'interrupted'
    // after calls/backgrounding, and only resume() brings sound back.
    if (this.ctx && this.ctx.state !== 'running') {
      this.ctx.resume().catch(() => {});
    }
  }

  public setMuted(muted: boolean) {
    this.isMuted = muted;
    // Muting before audio was ever initialized must not initialize it
    // (tapping mute on the start screen used to start the BGM scheduler).
    if (muted && !this.ctx) return;
    if (!muted) this.resumeContext();
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setValueAtTime(muted ? 0 : 0.8, this.ctx.currentTime);
    }
    // Unmuting: schedule BGM right away instead of waiting for the
    // next 1s scheduler tick (bgmTick resyncs its stale timestamps).
    if (!muted) this.bgmTick();
  }

  // Helper to generate white noise buffer
  private createNoiseBuffer(): AudioBuffer | null {
    if (!this.ctx) return null;
    const bufferSize = this.ctx.sampleRate * 2; // 2 seconds
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  // Setup loopable white noise filtered rumble for dash
  private setupDashRumble() {
    if (!this.ctx || !this.dashGain) return;
    const noiseBuffer = this.createNoiseBuffer();
    if (!noiseBuffer) return;

    this.dashNoiseSource = this.ctx.createBufferSource();
    this.dashNoiseSource.buffer = noiseBuffer;
    this.dashNoiseSource.loop = true;

    // Filter white noise to make it sound like low-pitched bubbling/rumble
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(140, this.ctx.currentTime); // low rumble
    filter.Q.setValueAtTime(3, this.ctx.currentTime);

    this.dashNoiseSource.connect(filter);
    filter.connect(this.dashGain);
    
    try {
      this.dashNoiseSource.start(0);
    } catch (e) {
      // already started or failed
    }
  }

  // Deep sea ambient BGM: slow chord pad + sparse pentatonic plucks + soft waves.
  // Replaces the old twin 50Hz full-amplitude drone (peak ~0.56 with 0.4Hz
  // beating), which rattled laptop speakers and throbbed in headphones.
  private setupAmbientBgm() {
    if (!this.ctx || !this.bgmGain) return;
    const now = this.ctx.currentTime;

    // Pad bus: gentle lowpass keeps the chords warm and underwater
    this.padFilter = this.ctx.createBiquadFilter();
    this.padFilter.type = 'lowpass';
    this.padFilter.frequency.setValueAtTime(900, now);
    this.padFilter.connect(this.bgmGain);

    // Melody echo: feedback delay with a lowpass in the loop, so repeats
    // get darker like sound travelling through water
    const delay = this.ctx.createDelay(1.0);
    delay.delayTime.setValueAtTime(0.42, now);
    const feedback = this.ctx.createGain();
    feedback.gain.setValueAtTime(0.35, now);
    const feedbackFilter = this.ctx.createBiquadFilter();
    feedbackFilter.type = 'lowpass';
    feedbackFilter.frequency.setValueAtTime(1200, now);
    const wet = this.ctx.createGain();
    wet.gain.setValueAtTime(0.5, now);
    this.melodyDelaySend = this.ctx.createGain();
    this.melodyDelaySend.gain.setValueAtTime(1, now);
    this.melodyDelaySend.connect(delay);
    delay.connect(feedbackFilter);
    feedbackFilter.connect(feedback);
    feedback.connect(delay);
    delay.connect(wet);
    wet.connect(this.bgmGain);

    // Soft ocean wash: lowpassed noise whose volume slowly swells and
    // recedes. Much quieter and lower than the old 180Hz bandpass hiss.
    const noiseBuffer = this.createNoiseBuffer();
    if (noiseBuffer) {
      const waveSource = this.ctx.createBufferSource();
      waveSource.buffer = noiseBuffer;
      waveSource.loop = true;
      const waveFilter = this.ctx.createBiquadFilter();
      waveFilter.type = 'lowpass';
      waveFilter.frequency.setValueAtTime(420, now);
      const waveGain = this.ctx.createGain();
      waveGain.gain.setValueAtTime(0.04, now);
      const swell = this.ctx.createOscillator();
      swell.type = 'sine';
      swell.frequency.setValueAtTime(0.06, now); // ~16s per swell
      const swellDepth = this.ctx.createGain();
      swellDepth.gain.setValueAtTime(0.025, now);
      swell.connect(swellDepth);
      swellDepth.connect(waveGain.gain);
      waveSource.connect(waveFilter);
      waveFilter.connect(waveGain);
      waveGain.connect(this.bgmGain);
      try {
        waveSource.start(0);
        swell.start(0);
      } catch { /* intentional: AudioContext may already be closed */ }
    }

    // Scheduler: keep one chord scheduled ahead, drop in a melody note
    // every few seconds. Runs on a timer but schedules against
    // ctx.currentTime, and skips while the context is suspended
    // (autoplay policy) so nothing piles up in the past.
    this.nextChordAt = now + 0.1;
    this.nextMelodyAt = now + 3;
    if (!this.bgmTimer) {
      this.bgmTimer = setInterval(() => this.bgmTick(), 1000);
    }
    this.bgmTick();
  }

  private bgmTick() {
    if (this.isMuted) return; // don't schedule new chords/melody while muted
    if (!this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    // Fell behind (tab hidden, timers throttled): restart from now
    // instead of burst-scheduling every missed chord.
    if (this.nextChordAt < now - 1) {
      this.nextChordAt = now + 0.05;
      this.nextMelodyAt = Math.max(this.nextMelodyAt, now + 2);
    }
    while (this.nextChordAt < now + BGM_CHORD_SECONDS + 4) {
      this.scheduleChord(BGM_CHORDS[this.chordIndex], this.nextChordAt);
      this.chordIndex = (this.chordIndex + 1) % BGM_CHORDS.length;
      this.nextChordAt += BGM_CHORD_SECONDS;
    }
    if (now >= this.nextMelodyAt) {
      if (Math.random() < 0.75) this.playMelodyNote(now + 0.05);
      this.nextMelodyAt = now + 2.8 + Math.random() * 4.2;
    }
  }

  // One chord of the pad: each note is a warm triangle plus a quiet
  // octave-up sine shimmer, swelling in and out over ~11s so consecutive
  // chords crossfade instead of switching.
  private scheduleChord(freqs: number[], startAt: number) {
    if (!this.ctx || !this.padFilter) return;
    const dur = BGM_CHORD_SECONDS + 3.5;
    for (const freq of freqs) {
      const voices: Array<[OscillatorType, number, number]> = [
        ['triangle', freq, 0.09],
        ['sine', freq * 2, 0.022],
      ];
      for (const [type, f, peak] of voices) {
        const osc = this.ctx.createOscillator();
        osc.type = type;
        osc.frequency.setValueAtTime(f, startAt);
        const gain = this.ctx.createGain();
        gain.gain.setValueAtTime(0, startAt);
        gain.gain.linearRampToValueAtTime(peak, startAt + 3.5);
        gain.gain.setValueAtTime(peak, startAt + dur - 3.5);
        gain.gain.linearRampToValueAtTime(0, startAt + dur);
        osc.connect(gain);
        gain.connect(this.padFilter);
        osc.start(startAt);
        osc.stop(startAt + dur + 0.1);
      }
    }
  }

  // A single soft "water drop" note from the pentatonic scale, sent to
  // both the dry bus and the echo.
  private playMelodyNote(at: number) {
    if (!this.ctx || !this.bgmGain || !this.melodyDelaySend) return;
    this.melodyIndex = nextMelodyIndex(this.melodyIndex, Math.random());
    const freq = BGM_MELODY_SCALE[this.melodyIndex];
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, at);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(0.16, at + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, at + 2.2);
    osc.connect(gain);
    gain.connect(this.bgmGain);
    gain.connect(this.melodyDelaySend);
    osc.start(at);
    osc.stop(at + 2.3);
  }

  // --- Sound Effects Synthesis ---

  // Eat Plankton (Quick short pop)
  public playBitePlankton() {
    if (this.isMuted) return;
    this.resumeContext();
    if (!this.ctx || !this.sfxGain) return;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(450, this.ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(150, this.ctx.currentTime + 0.08);

    gain.gain.setValueAtTime(0.4, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.08);

    osc.connect(gain);
    gain.connect(this.sfxGain);

    osc.start();
    osc.stop(this.ctx.currentTime + 0.09);
  }

  // Eat Prey / Competitor (Deeper organic gulp)
  public playGulp() {
    if (this.isMuted) return;
    this.resumeContext();
    if (!this.ctx || !this.sfxGain) return;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const filter = this.ctx.createBiquadFilter();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(260, this.ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(70, this.ctx.currentTime + 0.16);

    gain.gain.setValueAtTime(0.65, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.16);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(300, this.ctx.currentTime);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);

    osc.start();
    osc.stop(this.ctx.currentTime + 0.17);
  }

  // Devoured by Predator (Heavy bone crunch, jaw clamp & deep throat swallowing gulp)
  public playDevoured() {
    if (this.isMuted) return;
    this.resumeContext();
    if (!this.ctx || !this.sfxGain) return;

    const now = this.ctx.currentTime;

    // 1. Heavy low frequency sub impact
    const subOsc = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(140, now);
    subOsc.frequency.exponentialRampToValueAtTime(30, now + 0.45);
    subGain.gain.setValueAtTime(0.9, now);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
    subOsc.connect(subGain);
    subGain.connect(this.sfxGain);
    subOsc.start(now);
    subOsc.stop(now + 0.46);

    // 2. Bone crunch & jaw clamp (distorted frequency sweep)
    const crunchOsc = this.ctx.createOscillator();
    const crunchGain = this.ctx.createGain();
    const crunchFilter = this.ctx.createBiquadFilter();
    crunchOsc.type = 'sawtooth';
    crunchOsc.frequency.setValueAtTime(450, now);
    crunchOsc.frequency.exponentialRampToValueAtTime(60, now + 0.28);
    crunchFilter.type = 'lowpass';
    crunchFilter.frequency.setValueAtTime(800, now);
    crunchFilter.frequency.exponentialRampToValueAtTime(120, now + 0.28);
    crunchGain.gain.setValueAtTime(0.75, now);
    crunchGain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
    crunchOsc.connect(crunchFilter);
    crunchFilter.connect(crunchGain);
    crunchGain.connect(this.sfxGain);
    crunchOsc.start(now);
    crunchOsc.stop(now + 0.31);

    // 3. Deep watery gulp (delayed at 0.35s when jaws close)
    const gulpTime = now + 0.35;
    const gulpOsc = this.ctx.createOscillator();
    const gulpGain = this.ctx.createGain();
    const gulpFilter = this.ctx.createBiquadFilter();
    gulpOsc.type = 'triangle';
    gulpOsc.frequency.setValueAtTime(200, gulpTime);
    gulpOsc.frequency.exponentialRampToValueAtTime(50, gulpTime + 0.3);
    gulpGain.gain.setValueAtTime(0.8, gulpTime);
    gulpGain.gain.exponentialRampToValueAtTime(0.001, gulpTime + 0.3);
    gulpFilter.type = 'lowpass';
    gulpFilter.frequency.setValueAtTime(250, gulpTime);
    gulpOsc.connect(gulpFilter);
    gulpFilter.connect(gulpGain);
    gulpGain.connect(this.sfxGain);
    gulpOsc.start(gulpTime);
    gulpOsc.stop(gulpTime + 0.32);
  }
  public playShieldDeflect() {
    if (this.isMuted) return;
    this.resumeContext();
    if (!this.ctx || !this.sfxGain) return;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(950, this.ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(320, this.ctx.currentTime + 0.22);

    gain.gain.setValueAtTime(0.55, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.22);

    osc.connect(gain);
    gain.connect(this.sfxGain);

    osc.start();
    osc.stop(this.ctx.currentTime + 0.23);
  }

  // Item Pickup (Magnet, Freeze, Shield) - Ascending Chime
  public playItemPickup() {
    if (this.isMuted) return;
    this.resumeContext();
    if (!this.ctx || !this.sfxGain) return;

    const now = this.ctx.currentTime;
    const notes = [523.25, 659.25, 783.99]; // C5, E5, G5 (Major triad)

    notes.forEach((freq, idx) => {
      const osc = this.ctx!.createOscillator();
      const gain = this.ctx!.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.06);

      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(0.3, now + idx * 0.06 + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.06 + 0.18);

      osc.connect(gain);
      gain.connect(this.sfxGain!);

      osc.start(now + idx * 0.06);
      osc.stop(now + idx * 0.06 + 0.20);
    });
  }

  // Ink Skill Deploy (Low squelch / bubble burst)
  public playInkSkill() {
    if (this.isMuted) return;
    this.resumeContext();
    if (!this.ctx || !this.sfxGain) return;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const filter = this.ctx.createBiquadFilter();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(300, this.ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(50, this.ctx.currentTime + 0.35);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(600, this.ctx.currentTime);
    filter.frequency.exponentialRampToValueAtTime(100, this.ctx.currentTime + 0.35);

    gain.gain.setValueAtTime(0.5, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.35);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);

    osc.start();
    osc.stop(this.ctx.currentTime + 0.36);
  }

  // Frenzy Mode Spark (Rising siren riser with tremolo)
  public playFrenzyTrigger() {
    if (this.isMuted) return;
    this.resumeContext();
    if (!this.ctx || !this.sfxGain) return;

    const now = this.ctx.currentTime;
    const duration = 0.55;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const tremolo = this.ctx.createOscillator();
    const tremoloGain = this.ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(180, now);
    osc.frequency.exponentialRampToValueAtTime(750, now + duration);

    gain.gain.setValueAtTime(0.5, now);
    gain.gain.linearRampToValueAtTime(0.5, now + duration - 0.1);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    // Tremolo modulation (vibrating volume effect)
    tremolo.frequency.setValueAtTime(25, now); // 25Hz vibration
    tremoloGain.gain.setValueAtTime(0.35, now);

    tremolo.connect(tremoloGain);
    tremoloGain.connect(gain.gain); // modulate volume

    osc.connect(gain);
    gain.connect(this.sfxGain);

    osc.start(now);
    tremolo.start(now);
    osc.stop(now + duration);
    tremolo.stop(now + duration);
  }

  // Level Up Breakthrough (Celebratory major arpeggio sweep)
  public playLevelUp() {
    if (this.isMuted) return;
    this.resumeContext();
    if (!this.ctx || !this.sfxGain) return;

    const now = this.ctx.currentTime;
    const notes = [261.63, 329.63, 392.00, 523.25, 659.25, 783.99, 1046.50]; // C4, E4, G4, C5, E5, G5, C6 (Ascending sweep)

    notes.forEach((freq, idx) => {
      const osc = this.ctx!.createOscillator();
      const gain = this.ctx!.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.05);

      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(0.25, now + idx * 0.05 + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.05 + 0.25);

      osc.connect(gain);
      gain.connect(this.sfxGain!);

      osc.start(now + idx * 0.05);
      osc.stop(now + idx * 0.05 + 0.30);
    });
  }

  // Game Over Devoured (Deep pitch drop explosion)
  public playGameOver() {
    if (this.isMuted) return;
    this.resumeContext();
    if (!this.ctx || !this.sfxGain) return;

    const now = this.ctx.currentTime;
    const duration = 0.85;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(110, now);
    osc.frequency.exponentialRampToValueAtTime(15, now + duration);

    gain.gain.setValueAtTime(0.7, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    osc.connect(gain);
    gain.connect(this.sfxGain);

    osc.start(now);
    osc.stop(now + duration);

    // Add a secondary noise burst for crunchiness
    const noiseBuffer = this.createNoiseBuffer();
    if (noiseBuffer) {
      const noiseSource = this.ctx.createBufferSource();
      noiseSource.buffer = noiseBuffer;

      const noiseFilter = this.ctx.createBiquadFilter();
      noiseFilter.type = 'lowpass';
      noiseFilter.frequency.setValueAtTime(150, now);

      const noiseGain = this.ctx.createGain();
      noiseGain.gain.setValueAtTime(0.5, now);
      noiseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.4);

      noiseSource.connect(noiseFilter);
      noiseFilter.connect(noiseGain);
      noiseGain.connect(this.sfxGain);

      noiseSource.start(now);
      noiseSource.stop(now + 0.45);
    }
  }

  // UI Button Click feedback
  public playClick() {
    if (this.isMuted) return;
    this.resumeContext();
    if (!this.ctx || !this.sfxGain) return;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(600, this.ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(300, this.ctx.currentTime + 0.05);

    gain.gain.setValueAtTime(0.2, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.05);

    osc.connect(gain);
    gain.connect(this.sfxGain);

    osc.start();
    osc.stop(this.ctx.currentTime + 0.06);
  }

  // Thud bump sound (when colliding with competitors)
  public playBump() {
    if (this.isMuted) return;
    this.resumeContext();
    if (!this.ctx || !this.sfxGain) return;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const filter = this.ctx.createBiquadFilter();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(120, this.ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(40, this.ctx.currentTime + 0.12);

    gain.gain.setValueAtTime(0.45, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.12);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(160, this.ctx.currentTime);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);

    osc.start();
    osc.stop(this.ctx.currentTime + 0.13);
  }

  // Handle loopable dash rumble start/stop
  public updateDashSound(dashing: boolean) {
    if (this.isMuted) {
      // Stay silent and reset state, but don't initialize audio for it.
      // Ramping the gain down here means unmuting later can't resurrect
      // a rumble from a dash that already ended.
      this.isDashing = false;
      if (this.ctx && this.dashGain) {
        this.dashGain.gain.setValueAtTime(this.dashGain.gain.value, this.ctx.currentTime);
        this.dashGain.gain.linearRampToValueAtTime(0, this.ctx.currentTime + 0.1);
      }
      return;
    }
    this.resumeContext();
    if (!this.ctx || !this.dashGain) return;
    
    if (dashing && !this.isDashing) {
      this.isDashing = true;
      this.dashGain.gain.setValueAtTime(this.dashGain.gain.value, this.ctx.currentTime);
      this.dashGain.gain.linearRampToValueAtTime(0.35, this.ctx.currentTime + 0.2); // fade in rumble
    } else if (!dashing && this.isDashing) {
      this.isDashing = false;
      this.dashGain.gain.setValueAtTime(this.dashGain.gain.value, this.ctx.currentTime);
      this.dashGain.gain.linearRampToValueAtTime(0, this.ctx.currentTime + 0.15); // fade out rumble
    }
  }
}

export const SoundManager = new SoundManagerClass();
