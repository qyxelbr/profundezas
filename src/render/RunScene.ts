// Cena principal Phaser 3 — rápida, intuitiva, explosiva e com reinício instantâneo
// Consome exclusivamente SimEvent[] via SimBridge (nunca lê RunState)

import Phaser from 'phaser';
import {
  HAZARD_WINDOW_MS,
  INITIAL_HEALTH,
  MAX_RUN_DURATION_MS,
  OBSTACLE_LEAD_TIME_MS,
  PERFECT_WINDOW_MS,
  SIM_STEP_MS,
  STRIKE_LINE_Y_RATIO,
  VEIN_GOOD_WINDOW_MS,
} from '../sim/balance.ts';
import type { ObstacleType, RunFinishReason, SimEvent } from '../sim/events.ts';
import { SoundEngine } from './audio.ts';
import {
  COLORS,
  RENDER_CONFIG,
  ensureProceduralTextures,
  getStratumForDepth,
  spawnBurstParticles,
  spawnFloatingText,
  spawnShockwaveRing,
  triggerCameraPunch,
  triggerHaptic,
} from './juice.ts';
import {
  ReplayBuffer,
  computeObstacleY,
  deltaMsToErrorPx,
  type ReplayFrame,
} from './replay.ts';
import { createSimBridge, type SimBridge } from './simBridge.ts';

interface VisualObstacle {
  id: number;
  type: ObstacleType;
  hitAtMs: number;
  resolved: boolean;
}

type SceneMode = 'idle' | 'playing' | 'replaying' | 'finished';

export interface RunSceneHooks {
  onRunFinished?: (payload: {
    depthMeters: number;
    rawOre: number;
    maxCombo: number;
    reason: RunFinishReason;
    errorPx: number | null;
    errorDir: 'tarde' | 'cedo' | null;
  }) => void;
}

export class RunScene extends Phaser.Scene {
  private bridge: SimBridge = createSimBridge();
  private sfx = new SoundEngine();
  private replay = new ReplayBuffer();
  private hooks: RunSceneHooks;

  // Estado puramente visual reconstruído dos eventos
  private mode: SceneMode = 'idle';
  private simElapsedMs = 0;
  private accumulatorMs = 0;
  private visualDepth = 0;
  private visualOre = 0;
  private visualCombo = 0;
  private visualMaxCombo = 0;
  private visualHealth = INITIAL_HEALTH;
  private visualPb = 45;
  private currentSeed = 1;
  private finishReason: RunFinishReason | null = null;
  private obstacles = new Map<number, VisualObstacle>();
  private scrollOffset = 0;
  private climaxTimerMs = 0;
  private strikePulse = 0;
  private drillSwing = 0;
  private hitstopMs = 0;
  private damageFlashAlpha = 0;
  private lastFlashColor: number | null = null;
  private deathFreezeMs = 0;

  // Replay sob demanda
  private replayCursor = 0;
  private replayHoldMs = 0;

  // Camadas Phaser
  private bgGraphics!: Phaser.GameObjects.Graphics;
  private worldGraphics!: Phaser.GameObjects.Graphics;
  private overlayGraphics!: Phaser.GameObjects.Graphics;
  private depthText!: Phaser.GameObjects.Text;
  private stratumText!: Phaser.GameObjects.Text;
  private oreText!: Phaser.GameObjects.Text;
  private comboText!: Phaser.GameObjects.Text;
  private calloutText!: Phaser.GameObjects.Text;
  private replayBanner!: Phaser.GameObjects.Text;

  constructor(hooks: RunSceneHooks = {}) {
    super({ key: 'RunScene' });
    this.hooks = hooks;
  }

  create(): void {
    ensureProceduralTextures(this);

    const { width, height } = RENDER_CONFIG;
    this.cameras.main.setBackgroundColor(COLORS.bgDeep);

    this.bgGraphics = this.add.graphics().setDepth(0);
    this.worldGraphics = this.add.graphics().setDepth(10);
    this.overlayGraphics = this.add.graphics().setDepth(30);

    // HUD limpo e gigante de fácil leitura no celular
    this.depthText = this.add
      .text(width / 2, 36, '0.0 m', {
        fontFamily: 'system-ui, -apple-system, Segoe UI, sans-serif',
        fontSize: '42px',
        fontStyle: 'bold',
        color: COLORS.textPrimary,
        stroke: '#020617',
        strokeThickness: 6,
      })
      .setOrigin(0.5)
      .setDepth(60);

    this.stratumText = this.add
      .text(width / 2, 74, 'RECORDE 45m', {
        fontFamily: 'system-ui, -apple-system, Segoe UI, sans-serif',
        fontSize: '13px',
        fontStyle: 'bold',
        color: COLORS.textMuted,
      })
      .setOrigin(0.5)
      .setDepth(60);

    this.oreText = this.add
      .text(18, 24, '◆ 0', {
        fontFamily: 'system-ui, -apple-system, Segoe UI, sans-serif',
        fontSize: '22px',
        fontStyle: 'bold',
        color: COLORS.textPerfect,
      })
      .setDepth(60);

    this.comboText = this.add
      .text(width - 18, 22, '', {
        fontFamily: 'system-ui, -apple-system, Segoe UI, sans-serif',
        fontSize: '28px',
        fontStyle: 'bold',
        color: COLORS.textPerfect,
        stroke: '#020617',
        strokeThickness: 5,
      })
      .setOrigin(1, 0)
      .setDepth(60);

    // Dica visual direta no alvo (desaparece depois do primeiro acerto)
    this.calloutText = this.add
      .text(width / 2, height * STRIKE_LINE_Y_RATIO + 62, 'TOQUE QUANDO ENTRAR NA ZONA!', {
        fontFamily: 'system-ui, -apple-system, Segoe UI, sans-serif',
        fontSize: '14px',
        fontStyle: 'bold',
        color: COLORS.textPerfect,
        stroke: '#020617',
        strokeThickness: 4,
      })
      .setOrigin(0.5)
      .setDepth(60);

    this.replayBanner = this.add
      .text(width / 2, 118, '● REPLAY DO ERRO (TOQUE P/ SAIR)', {
        fontFamily: 'system-ui, -apple-system, Segoe UI, sans-serif',
        fontSize: '14px',
        fontStyle: 'bold',
        color: COLORS.textDanger,
        backgroundColor: '#1e1b2e',
        padding: { x: 12, y: 6 },
      })
      .setOrigin(0.5)
      .setDepth(70)
      .setVisible(false);

    // Controles responsivos: toque em qualquer lugar ou teclado
    this.input.on('pointerdown', () => this.handlePrimaryInput());
    this.input.keyboard?.on('keydown-SPACE', () => this.handlePrimaryInput());
    this.input.keyboard?.on('keydown-ENTER', () => this.handlePrimaryInput());
    this.input.keyboard?.on('keydown-DOWN', () => this.handlePrimaryInput());

    this.mode = 'idle';
    this.setPlayHudVisible(false);
    this.calloutText.setVisible(false);
    this.drawPlayingFrame();
  }

  private setPlayHudVisible(visible: boolean): void {
    this.depthText.setVisible(visible);
    this.stratumText.setVisible(visible);
    this.oreText.setVisible(visible);
    this.comboText.setVisible(visible);
  }

  public beginExternalRun(seed: number, pbMeters: number): void {
    this.currentSeed = seed;
    this.visualPb = pbMeters;
    this.startNewRun();
  }

  public reviveCurrentRun(): void {
    const events = this.bridge.revive();
    this.consumeEvents(events);
    this.mode = 'playing';
    this.deathFreezeMs = 0;
    this.replayBanner.setVisible(false);
    this.calloutText.setVisible(false);
    this.updateHud();
  }

  public playDeathReplay(): void {
    this.startReplayPlayback();
  }

  private startNewRun(): void {
    this.mode = 'playing';
    this.simElapsedMs = 0;
    this.accumulatorMs = 0;
    this.visualDepth = 0;
    this.visualOre = 0;
    this.visualCombo = 0;
    this.visualMaxCombo = 0;
    this.visualHealth = INITIAL_HEALTH;
    this.finishReason = null;
    this.obstacles.clear();
    this.replay.clear();
    this.climaxTimerMs = 0;
    this.strikePulse = 0;
    this.drillSwing = 0;
    this.hitstopMs = 0;
    this.damageFlashAlpha = 0;
    this.deathFreezeMs = 0;
    this.lastFlashColor = null;

    this.replayBanner.setVisible(false);
    this.setPlayHudVisible(true);
    this.calloutText.setVisible(true);

    const events = this.bridge.start(this.currentSeed, this.visualPb);
    this.consumeEvents(events);
    this.updateHud();
  }

  private handlePrimaryInput(): void {
    this.sfx.unlock();

    if (this.mode === 'idle') return;

    if (this.mode === 'playing') {
      if (this.deathFreezeMs > 0) return;
      this.strikePulse = 1;
      this.drillSwing = 1;
      const events = this.bridge.strike();
      this.consumeEvents(events);
      this.updateHud();
      return;
    }

    if (this.mode === 'replaying') {
      this.enterFinishedScreen();
    }
  }

  override update(_time: number, deltaMs: number): void {
    const clampedDelta = Math.min(deltaMs, 64);
    this.strikePulse = Math.max(0, this.strikePulse - clampedDelta / 150);
    this.drillSwing = Math.max(0, this.drillSwing - clampedDelta / 130);
    this.damageFlashAlpha = Math.max(0, this.damageFlashAlpha - clampedDelta / 220);

    // Breve impacto de morte (320ms) antes de abrir o resultado — zero lentidão!
    if (this.deathFreezeMs > 0) {
      this.deathFreezeMs = Math.max(0, this.deathFreezeMs - clampedDelta);
      const frames = this.replay.getFrames();
      const lastFrame = frames[frames.length - 1];
      if (lastFrame) this.drawReplayFrame(lastFrame, true);
      if (this.deathFreezeMs === 0) {
        this.enterFinishedScreen();
      }
      return;
    }

    if (this.hitstopMs > 0 && this.mode === 'playing') {
      this.hitstopMs = Math.max(0, this.hitstopMs - clampedDelta);
      this.drawPlayingFrame();
      return;
    }

    if (this.mode === 'idle') {
      this.scrollOffset += clampedDelta * 0.16;
      this.drawPlayingFrame();
      return;
    }

    if (this.mode === 'playing') {
      this.accumulatorMs += clampedDelta;
      const speedBoost = 1 + Math.min(this.visualCombo, 15) * 0.08;
      while (this.accumulatorMs >= SIM_STEP_MS && this.mode === 'playing' && this.deathFreezeMs === 0) {
        this.accumulatorMs -= SIM_STEP_MS;
        this.simElapsedMs += SIM_STEP_MS;
        this.scrollOffset += 5.2 * speedBoost;
        const events = this.bridge.step();
        this.consumeEvents(events);
        this.recordReplaySnapshot();
      }

      this.updateClimaxFeedback(clampedDelta);
      this.updateHud();
      this.drawPlayingFrame();
      return;
    }

    if (this.mode === 'replaying') {
      this.updateReplayPlayback(clampedDelta);
      return;
    }

    const frames = this.replay.getFrames();
    const lastFrame = frames[frames.length - 1];
    if (lastFrame) {
      this.drawReplayFrame(lastFrame, true);
    }
  }

  private consumeEvents(events: SimEvent[]): void {
    const { width, height } = RENDER_CONFIG;
    const strikeLineY = height * STRIKE_LINE_Y_RATIO;
    const centerX = width / 2;

    for (const event of events) {
      switch (event.type) {
        case 'run_started': {
          this.visualHealth = event.health;
          this.visualPb = event.pb;
          break;
        }
        case 'obstacle_spawned': {
          this.visualDepth = event.depth;
          this.obstacles.set(event.obstacleId, {
            id: event.obstacleId,
            type: event.obstacleType,
            hitAtMs: event.hitAtMs,
            resolved: false,
          });
          break;
        }
        case 'strike_resolved': {
          this.visualDepth = event.depth;
          this.visualCombo = event.combo;
          if (event.combo > this.visualMaxCombo) {
            this.visualMaxCombo = event.combo;
          }
          this.visualHealth = event.health;
          this.visualOre += event.oreGained;

          if (event.obstacleId !== null) {
            const obs = this.obstacles.get(event.obstacleId);
            if (obs) obs.resolved = true;
          }

          if (event.quality === 'perfect') {
            this.calloutText.setVisible(false);
            this.sfx.playPerfect(event.combo);
            triggerHaptic(18);
            this.hitstopMs = 28;
            triggerCameraPunch(this, event.combo >= 5 ? 1.06 : 1.04);
            this.cameras.main.shake(
              RENDER_CONFIG.shakePerfectDurationMs,
              RENDER_CONFIG.shakePerfectIntensity,
            );
            this.lastFlashColor = COLORS.strikeLinePerfect;
            spawnShockwaveRing(this, centerX, strikeLineY, COLORS.veinGold);
            spawnBurstParticles(this, centerX, strikeLineY, COLORS.veinGold, 28, 320);
            spawnFloatingText(
              this,
              centerX,
              strikeLineY - 26,
              `CRIT! +${event.oreGained}`,
              COLORS.textPerfect,
              28,
            );
            if (event.combo === 5 || event.combo === 10 || event.combo === 15) {
              this.sfx.playFever();
              triggerHaptic([20, 20, 40]);
              const feverLabel =
                event.combo >= 15
                  ? 'HIPERBROCA!'
                  : event.combo >= 10
                    ? 'OVERDRIVE!'
                    : 'EM CHAMAS!';
              spawnFloatingText(this, centerX, strikeLineY - 72, feverLabel, COLORS.textPerfect, 24);
            }
          } else if (event.quality === 'good') {
            this.calloutText.setVisible(false);
            this.sfx.playGood(event.combo);
            triggerHaptic(10);
            this.lastFlashColor = COLORS.strikeLine;
            spawnBurstParticles(this, centerX, strikeLineY, COLORS.veinCore, 14, 200);
            spawnFloatingText(
              this,
              centerX,
              strikeLineY - 22,
              `+${event.oreGained}`,
              COLORS.textGood,
              22,
            );
          } else {
            const heavy = event.damageTaken >= 2;
            this.sfx.playMiss(heavy);
            triggerHaptic(heavy ? [40, 25, 65] : [30, 20, 30]);
            this.damageFlashAlpha = heavy ? 0.55 : 0.34;
            this.cameras.main.shake(
              heavy ? RENDER_CONFIG.shakeHeavyDurationMs : RENDER_CONFIG.shakeDamageDurationMs,
              heavy ? RENDER_CONFIG.shakeHeavyIntensity : RENDER_CONFIG.shakeDamageIntensity,
            );
            this.lastFlashColor = COLORS.hazardCore;
            spawnShockwaveRing(this, centerX, strikeLineY, COLORS.hazardCore);
            spawnBurstParticles(this, centerX, strikeLineY, COLORS.hazardCore, heavy ? 28 : 16, 260);

            const errorPx =
              event.deltaMs !== null ? deltaMsToErrorPx(event.deltaMs, height) : null;
            const nearLabel =
              errorPx !== null && Math.abs(errorPx) <= 28
                ? `POR ${Math.max(1, Math.abs(errorPx))} px!`
                : heavy
                  ? `BOMBA! -${event.damageTaken}`
                  : `ERROU! -${event.damageTaken}`;

            spawnFloatingText(this, centerX, strikeLineY - 26, nearLabel, COLORS.textDanger, 24);

            if (event.health <= 0) {
              this.replay.setFatalMarker({
                errorPx: errorPx ?? 0,
                deltaMs: event.deltaMs,
                obstacleType: event.obstacleType,
                strikeLineY,
                obstacleY: strikeLineY + (errorPx ?? 0),
              });
            }
          }
          break;
        }
        case 'obstacle_missed': {
          this.visualDepth = event.depth;
          this.visualHealth = event.health;
          this.visualCombo = 0;

          const obs = this.obstacles.get(event.obstacleId);
          if (obs) obs.resolved = true;

          const heavy = event.damageTaken >= 2;
          this.sfx.playMiss(heavy);
          triggerHaptic(heavy ? [40, 25, 65] : [25, 20, 25]);
          this.damageFlashAlpha = heavy ? 0.55 : 0.32;
          this.cameras.main.shake(
            heavy ? RENDER_CONFIG.shakeHeavyDurationMs : RENDER_CONFIG.shakeDamageDurationMs,
            heavy ? RENDER_CONFIG.shakeHeavyIntensity : RENDER_CONFIG.shakeDamageIntensity,
          );
          this.lastFlashColor = COLORS.hazardCore;
          spawnBurstParticles(this, centerX, strikeLineY, COLORS.hazardCore, heavy ? 24 : 14, 240);
          spawnFloatingText(
            this,
            centerX,
            strikeLineY - 22,
            heavy ? `EXPLODIU! -${event.damageTaken}` : `PASSOU! -${event.damageTaken}`,
            COLORS.textDanger,
            22,
          );

          if (event.health <= 0) {
            const missOffsetMs =
              event.obstacleType === 'hazard' ? HAZARD_WINDOW_MS : VEIN_GOOD_WINDOW_MS;
            const errorPx = deltaMsToErrorPx(missOffsetMs, height);
            this.replay.setFatalMarker({
              errorPx,
              deltaMs: missOffsetMs,
              obstacleType: event.obstacleType,
              strikeLineY,
              obstacleY: strikeLineY + errorPx,
            });
          }
          break;
        }
        case 'run_revived': {
          this.visualHealth = event.health;
          this.visualDepth = event.depth;
          this.visualCombo = 0;
          this.finishReason = null;
          for (const [id, obs] of this.obstacles) {
            if (obs.hitAtMs <= event.elapsed + 750) {
              this.obstacles.delete(id);
            }
          }
          this.sfx.playFever();
          spawnShockwaveRing(this, centerX, strikeLineY, COLORS.strikeLinePerfect);
          spawnBurstParticles(this, centerX, strikeLineY, COLORS.strikeLinePerfect, 28, 280);
          spawnFloatingText(this, centerX, strikeLineY - 30, 'REVIVIDO!', COLORS.textPerfect, 28);
          break;
        }
        case 'run_finished': {
          this.visualDepth = event.depth;
          this.visualOre = event.ore;
          this.visualMaxCombo = event.maxCombo;
          this.visualHealth = event.health;
          this.finishReason = event.reason;

          if (event.depth > this.visualPb) {
            this.visualPb = Math.round(event.depth);
          }

          if (event.reason === 'death') {
            this.sfx.playDeath();
            this.recordReplaySnapshot();
            // Impacto rápido de 320ms mostrando o pixel do erro — depois abre resultado na hora (replay fica no botão!)
            this.deathFreezeMs = 320;
          } else {
            this.enterFinishedScreen();
          }
          break;
        }
      }
    }

    for (const [id, obs] of this.obstacles) {
      if (obs.resolved && this.simElapsedMs - obs.hitAtMs > 500) {
        this.obstacles.delete(id);
      }
    }
  }

  private recordReplaySnapshot(): void {
    const { height } = RENDER_CONFIG;
    const snapshots = [];
    for (const obs of this.obstacles.values()) {
      const y = computeObstacleY(this.simElapsedMs, obs.hitAtMs, height);
      if (y >= -60 && y <= height + 80) {
        snapshots.push({
          id: obs.id,
          type: obs.type,
          y,
          resolved: obs.resolved,
        });
      }
    }

    this.replay.record({
      elapsedMs: this.simElapsedMs,
      depth: this.visualDepth,
      obstacles: snapshots,
      flashColor: this.lastFlashColor,
    });
    this.lastFlashColor = null;
  }

  private startReplayPlayback(): void {
    const frames = this.replay.getFrames();
    if (frames.length === 0) {
      this.enterFinishedScreen();
      return;
    }
    this.mode = 'replaying';
    this.replayCursor = 0;
    this.replayHoldMs = 0;
    this.calloutText.setVisible(false);
    this.replayBanner.setVisible(true);
  }

  private updateReplayPlayback(deltaMs: number): void {
    const frames = this.replay.getFrames();
    if (frames.length === 0) {
      this.enterFinishedScreen();
      return;
    }

    if (this.replayCursor < frames.length - 1) {
      const stepAdvance = (deltaMs / SIM_STEP_MS) * RENDER_CONFIG.replayPlaybackRate;
      this.replayCursor = Math.min(frames.length - 1, this.replayCursor + stepAdvance);
      const frame = frames[Math.floor(this.replayCursor)]!;
      this.drawReplayFrame(frame, false);
      return;
    }

    const finalFrame = frames[frames.length - 1]!;
    this.drawReplayFrame(finalFrame, true);
    this.replayHoldMs += deltaMs;
    if (this.replayHoldMs >= 750) {
      this.enterFinishedScreen();
    }
  }

  private enterFinishedScreen(): void {
    this.mode = 'finished';
    this.replayBanner.setVisible(false);
    this.calloutText.setVisible(false);
    this.setPlayHudVisible(false);

    const marker = this.replay.getFatalMarker();
    if (this.hooks.onRunFinished) {
      this.hooks.onRunFinished({
        depthMeters: this.visualDepth,
        rawOre: this.visualOre,
        maxCombo: this.visualMaxCombo,
        reason: this.finishReason ?? 'death',
        errorPx: marker ? marker.errorPx : null,
        errorDir: marker ? (marker.errorPx >= 0 ? 'tarde' : 'cedo') : null,
      });
    }
  }

  private updateClimaxFeedback(deltaMs: number): void {
    const inFinalFiveSeconds =
      this.simElapsedMs >= MAX_RUN_DURATION_MS - RENDER_CONFIG.climaxFinalWindowMs;
    const inLastHealth = this.visualHealth === 1;

    if (!inFinalFiveSeconds && !inLastHealth) {
      this.climaxTimerMs = 0;
      return;
    }

    this.climaxTimerMs += deltaMs;
    if (this.climaxTimerMs >= 380) {
      this.climaxTimerMs = 0;
      this.sfx.playClimaxPulse();
      spawnBurstParticles(
        this,
        RENDER_CONFIG.width / 2,
        RENDER_CONFIG.height * STRIKE_LINE_Y_RATIO,
        inFinalFiveSeconds ? COLORS.veinGold : COLORS.hazardCore,
        10,
        190,
      );
    }
  }

  private updateHud(): void {
    const stratum = getStratumForDepth(this.visualDepth);
    this.depthText.setText(`${this.visualDepth.toFixed(1)}m`);
    const gap = this.visualPb - this.visualDepth;
    this.stratumText.setText(
      gap > 0
        ? `${stratum.name} • FALTAM ${gap.toFixed(1)}m P/ RECORDE`
        : `${stratum.name} • NOVO RECORDE`,
    );
    this.oreText.setText(`◆ ${this.visualOre}`);
    this.comboText.setText(this.visualCombo > 1 ? `${this.visualCombo}x` : '');
  }

  private drawPlayingFrame(): void {
    const { height } = RENDER_CONFIG;
    const activeObstacles = [];
    for (const obs of this.obstacles.values()) {
      const y = computeObstacleY(this.simElapsedMs, obs.hitAtMs, height);
      if (y >= -50 && y <= height + 70) {
        activeObstacles.push({
          id: obs.id,
          type: obs.type,
          y,
          resolved: obs.resolved,
        });
      }
    }

    this.renderSceneGeometry(
      {
        elapsedMs: this.simElapsedMs,
        depth: this.visualDepth,
        obstacles: activeObstacles,
        flashColor: null,
      },
      false,
    );
  }

  private drawReplayFrame(frame: ReplayFrame, showFatalAnnotation: boolean): void {
    this.renderSceneGeometry(frame, showFatalAnnotation);
  }

  private renderSceneGeometry(frame: ReplayFrame, showFatalAnnotation: boolean): void {
    const { width, height, shaftWidth, obstacleRadius } = RENDER_CONFIG;
    const centerX = width / 2;
    const shaftLeft = centerX - shaftWidth / 2;
    const shaftRight = centerX + shaftWidth / 2;
    const strikeLineY = height * STRIKE_LINE_Y_RATIO;
    const stratum = getStratumForDepth(frame.depth);
    const feverMode = this.visualCombo >= 5;

    // 1. Paredes em paralaxe rápida + linhas de velocidade (speed lines)
    this.bgGraphics.clear();
    this.bgGraphics.fillStyle(stratum.wallColor, 1);
    this.bgGraphics.fillRect(0, 0, width, height);

    this.bgGraphics.fillStyle(feverMode ? 0x161224 : COLORS.shaftInner, 1);
    this.bgGraphics.fillRect(shaftLeft, 0, shaftWidth, height);

    const bandSpacing = 56;
    const offset = this.scrollOffset % bandSpacing;
    this.bgGraphics.lineStyle(2, feverMode ? COLORS.veinGold : stratum.accentColor, feverMode ? 0.35 : 0.4);
    for (let y = -bandSpacing; y < height + bandSpacing; y += bandSpacing) {
      const drawY = y - offset;
      this.bgGraphics.beginPath();
      this.bgGraphics.moveTo(0, drawY);
      this.bgGraphics.lineTo(shaftLeft, drawY);
      this.bgGraphics.moveTo(shaftRight, drawY);
      this.bgGraphics.lineTo(width, drawY);
      this.bgGraphics.strokePath();
    }

    // Linhas de velocidade verticais dentro do poço para sensação de descida rápida
    const speedLineOffset = (this.scrollOffset * 2.2) % 140;
    this.bgGraphics.lineStyle(2, feverMode ? COLORS.veinGold : COLORS.strikeLine, feverMode ? 0.22 : 0.1);
    for (const lx of [shaftLeft + 26, shaftLeft + 62, shaftRight - 62, shaftRight - 26]) {
      for (let ly = -140; ly < height + 140; ly += 140) {
        const y0 = ly - speedLineOffset;
        this.bgGraphics.lineBetween(lx, y0, lx, y0 + 46);
      }
    }

    this.bgGraphics.lineStyle(4, feverMode ? COLORS.veinGold : stratum.accentColor, 0.85);
    this.bgGraphics.lineBetween(shaftLeft, 0, shaftLeft, height);
    this.bgGraphics.lineBetween(shaftRight, 0, shaftRight, height);

    // 2. Zona de impacto luminosa + Broca animada na linha de golpe
    this.worldGraphics.clear();
    const goodBandHalfPx = (VEIN_GOOD_WINDOW_MS / OBSTACLE_LEAD_TIME_MS) * strikeLineY;
    const perfectBandHalfPx = (PERFECT_WINDOW_MS / OBSTACLE_LEAD_TIME_MS) * strikeLineY;

    this.worldGraphics.fillStyle(COLORS.strikeLine, 0.08 + this.strikePulse * 0.16);
    this.worldGraphics.fillRect(
      shaftLeft + 4,
      strikeLineY - goodBandHalfPx,
      shaftWidth - 8,
      goodBandHalfPx * 2,
    );

    this.worldGraphics.fillStyle(COLORS.strikeLinePerfect, 0.14 + this.strikePulse * 0.28);
    this.worldGraphics.fillRect(
      shaftLeft + 10,
      strikeLineY - perfectBandHalfPx,
      shaftWidth - 20,
      perfectBandHalfPx * 2,
    );

    this.worldGraphics.lineStyle(4 + this.strikePulse * 4, feverMode ? COLORS.veinGold : COLORS.strikeLine, 0.98);
    this.worldGraphics.lineBetween(shaftLeft - 10, strikeLineY, shaftRight + 10, strikeLineY);

    // Lâminas / pinças da broca que fecham no centro a cada golpe
    const pinchOffset = this.drillSwing * 32;
    this.worldGraphics.fillStyle(COLORS.strikeLinePerfect, 0.95);
    this.worldGraphics.fillTriangle(
      shaftLeft - 18 + pinchOffset,
      strikeLineY - 14,
      shaftLeft - 18 + pinchOffset,
      strikeLineY + 14,
      shaftLeft + 10 + pinchOffset,
      strikeLineY,
    );
    this.worldGraphics.fillTriangle(
      shaftRight + 18 - pinchOffset,
      strikeLineY - 14,
      shaftRight + 18 - pinchOffset,
      strikeLineY + 14,
      shaftRight - 10 - pinchOffset,
      strikeLineY,
    );

    // 3. Obstáculos com ANEL DE TIMING que fecha no alvo (100% intuitivo no primeiro segundo!)
    for (const obs of frame.obstacles) {
      if (obs.resolved) continue;
      const distPx = Math.abs(strikeLineY - obs.y);
      const inZone = distPx <= goodBandHalfPx;
      const ringRadius = obstacleRadius + Math.min(48, distPx * 0.26);

      if (obs.type === 'vein') {
        // Anel guia externo que converge pro cristal na hora exata de tocar
        this.worldGraphics.lineStyle(
          inZone ? 4 : 2,
          inZone ? COLORS.veinGold : COLORS.veinCore,
          inZone ? 0.95 : 0.45,
        );
        this.worldGraphics.strokeCircle(centerX, obs.y, ringRadius);

        this.worldGraphics.fillStyle(COLORS.veinGlow, 0.32);
        this.worldGraphics.fillCircle(centerX, obs.y, obstacleRadius + 10);
        this.worldGraphics.fillStyle(inZone ? COLORS.veinGold : COLORS.veinCore, 1);
        this.worldGraphics.fillPoints(
          [
            new Phaser.Geom.Point(centerX, obs.y - obstacleRadius - 2),
            new Phaser.Geom.Point(centerX + obstacleRadius + 2, obs.y),
            new Phaser.Geom.Point(centerX, obs.y + obstacleRadius + 2),
            new Phaser.Geom.Point(centerX - obstacleRadius - 2, obs.y),
          ],
          true,
        );
        this.worldGraphics.fillStyle(0xffffff, 0.85);
        this.worldGraphics.fillCircle(centerX, obs.y, 9);
      } else {
        // Rocha explosiva: precisa ser quebrada na janela exata (anel laranja-ouro quando entra na mira)
        const inHazardZone = distPx <= (HAZARD_WINDOW_MS / OBSTACLE_LEAD_TIME_MS) * strikeLineY;
        this.worldGraphics.lineStyle(
          inHazardZone ? 5 : 3,
          inHazardZone ? COLORS.veinGold : COLORS.hazardRing,
          0.95,
        );
        this.worldGraphics.strokeCircle(centerX, obs.y, ringRadius);
        this.worldGraphics.fillStyle(COLORS.hazardGlow, 0.35);
        this.worldGraphics.fillCircle(centerX, obs.y, obstacleRadius + 6);
        this.worldGraphics.fillStyle(COLORS.hazardCore, 1);
        this.worldGraphics.fillCircle(centerX, obs.y, obstacleRadius);
        this.worldGraphics.lineStyle(4, 0xfef08a, 0.95);
        this.worldGraphics.lineBetween(centerX - 10, obs.y - 10, centerX + 10, obs.y + 10);
        this.worldGraphics.lineBetween(centerX + 10, obs.y - 10, centerX - 10, obs.y + 10);
      }
    }

    // 4. Overlay: barra de vida (somente durante a partida), clímax, flash de dano e marcador de erro
    this.overlayGraphics.clear();
    if (this.mode === 'playing' || this.mode === 'replaying') {
      const healthStartX = centerX - 42;
      const healthY = 96;
      for (let i = 0; i < INITIAL_HEALTH; i++) {
        const alive = i < this.visualHealth;
        this.overlayGraphics.fillStyle(alive ? COLORS.hazardCore : 0x334155, alive ? 1 : 0.4);
        this.overlayGraphics.fillRoundedRect(healthStartX + i * 30, healthY, 24, 9, 4);
      }
    }

    const inClimax =
      this.mode === 'playing' &&
      (this.visualHealth === 1 ||
        this.simElapsedMs >= MAX_RUN_DURATION_MS - RENDER_CONFIG.climaxFinalWindowMs);
    if (inClimax) {
      const pulseAlpha = 0.25 + 0.22 * Math.sin(this.time.now / 110);
      this.overlayGraphics.lineStyle(10, COLORS.hazardCore, pulseAlpha);
      this.overlayGraphics.strokeRect(5, 5, width - 10, height - 10);
    }

    if (this.damageFlashAlpha > 0.01) {
      this.overlayGraphics.fillStyle(COLORS.hazardCore, this.damageFlashAlpha);
      this.overlayGraphics.fillRect(0, 0, width, height);
    }

    if (showFatalAnnotation) {
      const marker = this.replay.getFatalMarker();
      if (marker) {
        this.overlayGraphics.lineStyle(4, COLORS.hazardCore, 1);
        this.overlayGraphics.strokeCircle(centerX, marker.obstacleY, obstacleRadius + 12);
        this.overlayGraphics.lineBetween(
          centerX + obstacleRadius + 16,
          marker.strikeLineY,
          centerX + obstacleRadius + 16,
          marker.obstacleY,
        );
        this.overlayGraphics.fillStyle(COLORS.hazardCore, 1);
        this.overlayGraphics.fillCircle(centerX + obstacleRadius + 16, marker.obstacleY, 5);
        this.overlayGraphics.fillCircle(centerX + obstacleRadius + 16, marker.strikeLineY, 5);
      }
    }
  }
}
