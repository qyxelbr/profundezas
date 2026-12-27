// Cena principal Phaser 3 — consome exclusivamente SimEvent[] via SimBridge (nunca lê RunState)

import Phaser from 'phaser';
import {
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

  // Estado puramente visual reconstruído a partir dos SimEvent[]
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
  private hitstopMs = 0;
  private damageFlashAlpha = 0;
  private lastFlashColor: number | null = null;

  // Controle de reprodução do replay de 1,2s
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
  private hintText!: Phaser.GameObjects.Text;
  private replayBanner!: Phaser.GameObjects.Text;
  private finishGroup!: Phaser.GameObjects.Container;
  private finishTitle!: Phaser.GameObjects.Text;
  private finishStats!: Phaser.GameObjects.Text;
  private finishErrorNote!: Phaser.GameObjects.Text;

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

    // HUD superior minimalista (máximo 2 contadores: profundidade e minério)
    this.depthText = this.add
      .text(width / 2, 34, '0.0 m', {
        fontFamily: 'system-ui, -apple-system, Segoe UI, sans-serif',
        fontSize: '36px',
        fontStyle: 'bold',
        color: COLORS.textPrimary,
      })
      .setOrigin(0.5)
      .setDepth(60);

    this.stratumText = this.add
      .text(width / 2, 68, 'CROSTA • PB 45m', {
        fontFamily: 'system-ui, -apple-system, Segoe UI, sans-serif',
        fontSize: '13px',
        fontStyle: 'bold',
        color: COLORS.textMuted,
      })
      .setOrigin(0.5)
      .setDepth(60);

    this.oreText = this.add
      .text(20, 26, '◆ 0', {
        fontFamily: 'system-ui, -apple-system, Segoe UI, sans-serif',
        fontSize: '20px',
        fontStyle: 'bold',
        color: COLORS.textPerfect,
      })
      .setDepth(60);

    this.comboText = this.add
      .text(width - 20, 26, '', {
        fontFamily: 'system-ui, -apple-system, Segoe UI, sans-serif',
        fontSize: '20px',
        fontStyle: 'bold',
        color: COLORS.textGood,
      })
      .setOrigin(1, 0)
      .setDepth(60);

    this.hintText = this.add
      .text(width / 2, height - 38, 'TOQUE OU ESPAÇO PARA GOLPEAR NA LINHA', {
        fontFamily: 'system-ui, -apple-system, Segoe UI, sans-serif',
        fontSize: '12px',
        fontStyle: 'bold',
        color: COLORS.textMuted,
      })
      .setOrigin(0.5)
      .setDepth(60);

    this.replayBanner = this.add
      .text(width / 2, 118, '● REPLAY DO ERRO (0.45x)', {
        fontFamily: 'system-ui, -apple-system, Segoe UI, sans-serif',
        fontSize: '15px',
        fontStyle: 'bold',
        color: COLORS.textDanger,
        backgroundColor: '#1e1b2e',
        padding: { x: 12, y: 6 },
      })
      .setOrigin(0.5)
      .setDepth(70)
      .setVisible(false);

    this.buildFinishOverlay();

    // Inputs: toque/clique ou teclado (Espaço / Enter / Seta Baixo)
    this.input.on('pointerdown', () => this.handlePrimaryInput());
    this.input.keyboard?.on('keydown-SPACE', () => this.handlePrimaryInput());
    this.input.keyboard?.on('keydown-ENTER', () => this.handlePrimaryInput());
    this.input.keyboard?.on('keydown-DOWN', () => this.handlePrimaryInput());
    this.input.keyboard?.on('keydown-R', () => {
      if (this.mode === 'finished') this.playDeathReplay();
    });

    // Inicia aguardando o Hub disparar a primeira run (mantém cenário subterrâneo vivo atrás)
    this.mode = 'idle';
    this.hintText.setVisible(false);
    this.drawPlayingFrame();
  }

  /** Inicia uma nova run controlada pela UI/Meta com seed e PB externos */
  public beginExternalRun(seed: number, pbMeters: number): void {
    this.currentSeed = seed;
    this.visualPb = pbMeters;
    this.startNewRun();
  }

  /** Retoma a run atual após anúncio recompensado ou gasto de gemas */
  public reviveCurrentRun(): void {
    const events = this.bridge.revive();
    this.consumeEvents(events);
    this.mode = 'playing';
    this.finishGroup.setVisible(false);
    this.replayBanner.setVisible(false);
    this.hintText.setVisible(true);
    this.updateHud();
  }

  /** Reproduz novamente o replay de 1,2s do erro fatal */
  public playDeathReplay(): void {
    this.startReplayPlayback();
  }

  private buildFinishOverlay(): void {
    const { width, height } = RENDER_CONFIG;
    this.finishGroup = this.add.container(0, 0).setDepth(80).setVisible(false);

    const card = this.add.graphics();
    card.fillStyle(0x0f172a, 0.92);
    card.lineStyle(2, COLORS.strikeLine, 0.7);
    card.fillRoundedRect(36, 175, width - 72, 300, 18);
    card.strokeRoundedRect(36, 175, width - 72, 300, 18);

    this.finishTitle = this.add
      .text(width / 2, 214, 'RUN ENCERRADA', {
        fontFamily: 'system-ui, -apple-system, Segoe UI, sans-serif',
        fontSize: '26px',
        fontStyle: 'bold',
        color: COLORS.textPrimary,
      })
      .setOrigin(0.5);

    this.finishErrorNote = this.add
      .text(width / 2, 254, '', {
        fontFamily: 'system-ui, -apple-system, Segoe UI, sans-serif',
        fontSize: '16px',
        fontStyle: 'bold',
        color: COLORS.textDanger,
      })
      .setOrigin(0.5);

    this.finishStats = this.add
      .text(width / 2, 326, '', {
        fontFamily: 'system-ui, -apple-system, Segoe UI, sans-serif',
        fontSize: '18px',
        color: COLORS.textPrimary,
        align: 'center',
        lineSpacing: 8,
      })
      .setOrigin(0.5);

    const replayBtn = this.add
      .text(width / 2, 412, '[R] VER REPLAY DO ERRO', {
        fontFamily: 'system-ui, -apple-system, Segoe UI, sans-serif',
        fontSize: '14px',
        fontStyle: 'bold',
        color: COLORS.textGood,
        backgroundColor: '#1e293b',
        padding: { x: 14, y: 8 },
      })
      .setOrigin(0.5)
      .setInteractive({ useHandCursor: true });

    replayBtn.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
      pointer.event.stopPropagation();
      this.startReplayPlayback();
    });

    const retryHint = this.add
      .text(width / 2, 452, 'TOQUE OU ESPAÇO PARA NOVA DESCIDA', {
        fontFamily: 'system-ui, -apple-system, Segoe UI, sans-serif',
        fontSize: '13px',
        fontStyle: 'bold',
        color: COLORS.textPerfect,
      })
      .setOrigin(0.5);

    // Mantém o card acima da linha de golpe para o erro em pixels continuar visível abaixo
    this.finishGroup.add([
      card,
      this.finishTitle,
      this.finishErrorNote,
      this.finishStats,
      replayBtn,
      retryHint,
    ]);
    void height;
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
    this.hitstopMs = 0;
    this.damageFlashAlpha = 0;
    this.lastFlashColor = null;

    this.replayBanner.setVisible(false);
    this.finishGroup.setVisible(false);
    this.hintText.setVisible(true);

    // Seed recebida externamente pelo perfil/Run Diária
    const events = this.bridge.start(this.currentSeed, this.visualPb);
    this.consumeEvents(events);
    this.updateHud();
  }

  private handlePrimaryInput(): void {
    this.sfx.unlock();

    if (this.mode === 'idle') {
      return;
    }

    if (this.mode === 'playing') {
      this.strikePulse = 1;
      const events = this.bridge.strike();
      this.consumeEvents(events);
      this.updateHud();
      return;
    }

    if (this.mode === 'replaying') {
      // Permite pular o replay direto para o resumo
      this.enterFinishedScreen();
      return;
    }

    if (this.mode === 'finished') {
      // Quando há UI externa (OverlayManager), ela controla a tela de resultado
      if (!this.hooks.onRunFinished) {
        this.startNewRun();
      }
    }
  }

  override update(_time: number, deltaMs: number): void {
    const clampedDelta = Math.min(deltaMs, 64);
    this.strikePulse = Math.max(0, this.strikePulse - clampedDelta / 160);
    this.damageFlashAlpha = Math.max(0, this.damageFlashAlpha - clampedDelta / 220);

    // Hitstop tátil (congela frame brevemente em acertos perfeitos para sensação de impacto)
    if (this.hitstopMs > 0 && this.mode === 'playing') {
      this.hitstopMs = Math.max(0, this.hitstopMs - clampedDelta);
      this.drawPlayingFrame();
      return;
    }

    if (this.mode === 'idle') {
      this.scrollOffset += clampedDelta * 0.04;
      this.drawPlayingFrame();
      return;
    }

    if (this.mode === 'playing') {
      this.accumulatorMs += clampedDelta;
      while (this.accumulatorMs >= SIM_STEP_MS && this.mode === 'playing') {
        this.accumulatorMs -= SIM_STEP_MS;
        this.simElapsedMs += SIM_STEP_MS;

        // Aproxima scroll visual usando a variação de profundidade recebida por eventos
        this.scrollOffset += 2.6;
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

    // Modo 'finished': mantém o frame final congelado com o marcador do pixel do erro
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
            this.sfx.playPerfect(event.combo);
            triggerHaptic(18);
            this.hitstopMs = 32;
            triggerCameraPunch(this, event.combo >= 5 ? 1.06 : 1.04);
            this.cameras.main.shake(
              RENDER_CONFIG.shakePerfectDurationMs,
              RENDER_CONFIG.shakePerfectIntensity,
            );
            this.lastFlashColor = COLORS.strikeLinePerfect;
            spawnShockwaveRing(this, centerX, strikeLineY, COLORS.veinGold);
            spawnBurstParticles(this, centerX, strikeLineY, COLORS.veinGold, 26, 300);
            spawnFloatingText(
              this,
              centerX,
              strikeLineY - 24,
              `PERFEITO! +${event.oreGained}`,
              COLORS.textPerfect,
              26,
            );
            if (event.combo === 5 || event.combo === 10 || event.combo === 15) {
              const feverLabel =
                event.combo >= 15
                  ? '🔥 DEUS DA BROCA!'
                  : event.combo >= 10
                    ? '⚡ IMPARÁVEL!'
                    : '🔥 EM CHAMAS!';
              triggerHaptic([20, 25, 35]);
              spawnFloatingText(this, centerX, strikeLineY - 68, feverLabel, COLORS.textPerfect, 22);
            }
          } else if (event.quality === 'good') {
            this.sfx.playGood(event.combo);
            triggerHaptic(10);
            this.lastFlashColor = COLORS.strikeLine;
            spawnBurstParticles(this, centerX, strikeLineY, COLORS.veinCore, 12, 180);
            spawnFloatingText(
              this,
              centerX,
              strikeLineY - 20,
              `BOM +${event.oreGained}`,
              COLORS.textGood,
              20,
            );
          } else {
            const heavy = event.damageTaken >= 2;
            this.sfx.playMiss(heavy);
            triggerHaptic(heavy ? [40, 25, 65] : [30, 20, 30]);
            this.damageFlashAlpha = heavy ? 0.52 : 0.32;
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
              errorPx !== null && Math.abs(errorPx) <= 24
                ? `POR ${Math.max(1, Math.abs(errorPx))} px! -${event.damageTaken}`
                : heavy
                  ? `GÁS! -${event.damageTaken}`
                  : `ERROU! -${event.damageTaken}`;

            spawnFloatingText(this, centerX, strikeLineY - 26, nearLabel, COLORS.textDanger, 22);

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
            heavy ? `GÁS PASSOU! -${event.damageTaken}` : `PASSOU! -${event.damageTaken}`,
            COLORS.textDanger,
            21,
          );

          if (event.health <= 0) {
            const missOffsetMs =
              event.obstacleType === 'hazard' ? 120 : VEIN_GOOD_WINDOW_MS;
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
          // Limpa obstáculos visuais que já ficaram para trás na janela de graça
          for (const [id, obs] of this.obstacles) {
            if (obs.hitAtMs <= event.elapsed + 750) {
              this.obstacles.delete(id);
            }
          }
          spawnBurstParticles(this, centerX, strikeLineY, COLORS.strikeLinePerfect, 24, 240);
          spawnFloatingText(this, centerX, strikeLineY - 30, 'REVIVIDO!', COLORS.textPerfect, 26);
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
            this.startReplayPlayback();
          } else {
            this.enterFinishedScreen();
          }
          break;
        }
      }
    }

    // Limpa obstáculos muito antigos que já saíram da tela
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
    this.finishGroup.setVisible(false);
    this.hintText.setVisible(false);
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

    // Congela no instante fatal exibindo a medição exata em pixels
    const finalFrame = frames[frames.length - 1]!;
    this.drawReplayFrame(finalFrame, true);
    this.replayHoldMs += deltaMs;
    if (this.replayHoldMs >= 950) {
      this.enterFinishedScreen();
    }
  }

  private enterFinishedScreen(): void {
    this.mode = 'finished';
    this.replayBanner.setVisible(false);
    this.hintText.setVisible(false);

    const marker = this.replay.getFatalMarker();
    if (this.hooks.onRunFinished) {
      // Mantém o canvas congelado no frame fatal com o marcador de pixels e entrega o controle ao OverlayManager
      this.finishGroup.setVisible(false);
      this.hooks.onRunFinished({
        depthMeters: this.visualDepth,
        rawOre: this.visualOre,
        maxCombo: this.visualMaxCombo,
        reason: this.finishReason ?? 'death',
        errorPx: marker ? marker.errorPx : null,
        errorDir: marker ? (marker.errorPx >= 0 ? 'tarde' : 'cedo') : null,
      });
      return;
    }

    this.finishGroup.setVisible(true);
    const isNearPb = this.visualPb - this.visualDepth > 0 && this.visualPb - this.visualDepth < 15;

    this.finishTitle.setText(
      this.finishReason === 'timeout' ? 'ESTRATO CONCLUÍDO!' : 'PERFURAÇÃO INTERROMPIDA',
    );

    if (marker && this.finishReason === 'death') {
      const px = Math.max(1, Math.abs(marker.errorPx));
      const dir = marker.errorPx >= 0 ? 'tarde' : 'cedo';
      const pbNote = isNearPb
        ? ` • Faltaram ${(this.visualPb - this.visualDepth).toFixed(1)}m p/ PB!`
        : '';
      this.finishErrorNote.setText(`ERRO POR ${px} px (${dir})${pbNote}`);
    } else {
      this.finishErrorNote.setText('SOBREVIVEU ATÉ O LIMITE DE 120s!');
    }

    this.finishStats.setText(
      [
        `Profundidade: ${this.visualDepth.toFixed(1)} m   (PB: ${this.visualPb} m)`,
        `Minério coletado: ◆ ${this.visualOre}`,
        `Combo máximo: ${this.visualMaxCombo}x`,
      ].join('\n'),
    );
  }

  private updateClimaxFeedback(deltaMs: number): void {
    // Pico garantido nos últimos 5s da run ou com 1 de vida (SPEC-psych #5)
    const inFinalFiveSeconds =
      this.simElapsedMs >= MAX_RUN_DURATION_MS - RENDER_CONFIG.climaxFinalWindowMs;
    const inLastHealth = this.visualHealth === 1;

    if (!inFinalFiveSeconds && !inLastHealth) {
      this.climaxTimerMs = 0;
      return;
    }

    this.climaxTimerMs += deltaMs;
    if (this.climaxTimerMs >= 420) {
      this.climaxTimerMs = 0;
      this.sfx.playClimaxPulse();
      spawnBurstParticles(
        this,
        RENDER_CONFIG.width / 2,
        RENDER_CONFIG.height * STRIKE_LINE_Y_RATIO,
        inFinalFiveSeconds ? COLORS.veinGold : COLORS.hazardCore,
        8,
        160,
      );
    }
  }

  private updateHud(): void {
    const stratum = getStratumForDepth(this.visualDepth);
    this.depthText.setText(`${this.visualDepth.toFixed(1)} m`);
    this.stratumText.setText(`${stratum.name} • PB ${this.visualPb} m`);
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

    // 1. Fundo e paredes de estratos em paralaxe
    this.bgGraphics.clear();
    this.bgGraphics.fillStyle(stratum.wallColor, 1);
    this.bgGraphics.fillRect(0, 0, width, height);

    this.bgGraphics.fillStyle(COLORS.shaftInner, 1);
    this.bgGraphics.fillRect(shaftLeft, 0, shaftWidth, height);

    // Faixas horizontais de rocha subindo conforme a broca desce
    const bandSpacing = 64;
    const offset = this.scrollOffset % bandSpacing;
    this.bgGraphics.lineStyle(2, stratum.accentColor, 0.35);
    for (let y = -bandSpacing; y < height + bandSpacing; y += bandSpacing) {
      const drawY = y - offset;
      this.bgGraphics.beginPath();
      this.bgGraphics.moveTo(0, drawY);
      this.bgGraphics.lineTo(shaftLeft, drawY);
      this.bgGraphics.moveTo(shaftRight, drawY);
      this.bgGraphics.lineTo(width, drawY);
      this.bgGraphics.strokePath();
    }

    // Trilhos laterais do poço
    this.bgGraphics.lineStyle(3, stratum.accentColor, 0.75);
    this.bgGraphics.lineBetween(shaftLeft, 0, shaftLeft, height);
    this.bgGraphics.lineBetween(shaftRight, 0, shaftRight, height);

    // 2. Linha de golpe e janelas visuais (perfeito / bom)
    this.worldGraphics.clear();
    const goodBandHalfPx = (VEIN_GOOD_WINDOW_MS / OBSTACLE_LEAD_TIME_MS) * strikeLineY;
    const perfectBandHalfPx = (PERFECT_WINDOW_MS / OBSTACLE_LEAD_TIME_MS) * strikeLineY;

    this.worldGraphics.fillStyle(COLORS.strikeLine, 0.06 + this.strikePulse * 0.14);
    this.worldGraphics.fillRect(
      shaftLeft + 4,
      strikeLineY - goodBandHalfPx,
      shaftWidth - 8,
      goodBandHalfPx * 2,
    );

    this.worldGraphics.fillStyle(COLORS.strikeLinePerfect, 0.1 + this.strikePulse * 0.22);
    this.worldGraphics.fillRect(
      shaftLeft + 10,
      strikeLineY - perfectBandHalfPx,
      shaftWidth - 20,
      perfectBandHalfPx * 2,
    );

    this.worldGraphics.lineStyle(3 + this.strikePulse * 3, COLORS.strikeLine, 0.95);
    this.worldGraphics.lineBetween(shaftLeft - 8, strikeLineY, shaftRight + 8, strikeLineY);

    // Broca / marcador central na linha de golpe
    this.worldGraphics.fillStyle(COLORS.strikeLinePerfect, 0.9);
    this.worldGraphics.fillTriangle(
      shaftLeft - 14,
      strikeLineY - 8,
      shaftLeft - 14,
      strikeLineY + 8,
      shaftLeft - 2,
      strikeLineY,
    );
    this.worldGraphics.fillTriangle(
      shaftRight + 14,
      strikeLineY - 8,
      shaftRight + 14,
      strikeLineY + 8,
      shaftRight + 2,
      strikeLineY,
    );

    // 3. Obstáculos (vein = cristal azul/dourado, hazard = bolsão de gás/rocha vermelho)
    for (const obs of frame.obstacles) {
      if (obs.resolved) continue;

      if (obs.type === 'vein') {
        this.worldGraphics.fillStyle(COLORS.veinGlow, 0.25);
        this.worldGraphics.fillCircle(centerX, obs.y, obstacleRadius + 10);
        this.worldGraphics.fillStyle(COLORS.veinCore, 1);
        this.worldGraphics.fillPoints(
          [
            new Phaser.Geom.Point(centerX, obs.y - obstacleRadius),
            new Phaser.Geom.Point(centerX + obstacleRadius, obs.y),
            new Phaser.Geom.Point(centerX, obs.y + obstacleRadius),
            new Phaser.Geom.Point(centerX - obstacleRadius, obs.y),
          ],
          true,
        );
        this.worldGraphics.fillStyle(COLORS.veinGold, 0.9);
        this.worldGraphics.fillCircle(centerX, obs.y, 9);
      } else {
        this.worldGraphics.lineStyle(3, COLORS.hazardRing, 0.9);
        this.worldGraphics.strokeCircle(centerX, obs.y, obstacleRadius + 7);
        this.worldGraphics.fillStyle(COLORS.hazardGlow, 0.3);
        this.worldGraphics.fillCircle(centerX, obs.y, obstacleRadius + 4);
        this.worldGraphics.fillStyle(COLORS.hazardCore, 1);
        this.worldGraphics.fillCircle(centerX, obs.y, obstacleRadius - 2);
        // Símbolo de alerta "X" interno
        this.worldGraphics.lineStyle(4, 0x0f172a, 0.95);
        this.worldGraphics.lineBetween(centerX - 9, obs.y - 9, centerX + 9, obs.y + 9);
        this.worldGraphics.lineBetween(centerX + 9, obs.y - 9, centerX - 9, obs.y + 9);
      }
    }

    // 4. Overlay: barra de vida (3 núcleos), borda de clímax e marcador do erro em pixels
    this.overlayGraphics.clear();
    const healthStartX = centerX - 36;
    const healthY = 92;
    for (let i = 0; i < INITIAL_HEALTH; i++) {
      const alive = i < this.visualHealth;
      this.overlayGraphics.fillStyle(alive ? COLORS.hazardCore : 0x334155, alive ? 1 : 0.45);
      this.overlayGraphics.fillRoundedRect(healthStartX + i * 26, healthY, 20, 8, 4);
    }

    const inClimax =
      this.mode === 'playing' &&
      (this.visualHealth === 1 ||
        this.simElapsedMs >= MAX_RUN_DURATION_MS - RENDER_CONFIG.climaxFinalWindowMs);
    if (inClimax) {
      const pulseAlpha = 0.25 + 0.2 * Math.sin(this.time.now / 120);
      this.overlayGraphics.lineStyle(8, COLORS.hazardCore, pulseAlpha);
      this.overlayGraphics.strokeRect(4, 4, width - 8, height - 8);
    }

    if (this.damageFlashAlpha > 0.01) {
      this.overlayGraphics.fillStyle(COLORS.hazardCore, this.damageFlashAlpha);
      this.overlayGraphics.fillRect(0, 0, width, height);
    }

    if (showFatalAnnotation) {
      const marker = this.replay.getFatalMarker();
      if (marker) {
        this.overlayGraphics.lineStyle(3, COLORS.hazardCore, 1);
        this.overlayGraphics.strokeCircle(centerX, marker.obstacleY, obstacleRadius + 10);
        this.overlayGraphics.lineBetween(
          centerX + obstacleRadius + 16,
          marker.strikeLineY,
          centerX + obstacleRadius + 16,
          marker.obstacleY,
        );
        this.overlayGraphics.fillStyle(COLORS.hazardCore, 1);
        this.overlayGraphics.fillCircle(centerX + obstacleRadius + 16, marker.obstacleY, 4);
        this.overlayGraphics.fillCircle(centerX + obstacleRadius + 16, marker.strikeLineY, 4);
      }
    }
  }
}
