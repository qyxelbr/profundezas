// Paleta, estratos visuais e efeitos de juice (screenshake, partículas, textos flutuantes)

import Phaser from 'phaser';

export const RENDER_CONFIG = {
  width: 450,
  height: 800,
  shaftWidth: 260,
  obstacleRadius: 28,
  climaxFinalWindowMs: 5000,
  replayPlaybackRate: 0.45,
  shakePerfectDurationMs: 70,
  shakePerfectIntensity: 0.004,
  shakeDamageDurationMs: 180,
  shakeDamageIntensity: 0.014,
  shakeHeavyDurationMs: 260,
  shakeHeavyIntensity: 0.022,
} as const;

export const COLORS = {
  bgDeep: 0x0b0f17,
  shaftWall: 0x161d2b,
  shaftInner: 0x111722,
  strikeLine: 0x38bdf8,
  strikeLinePerfect: 0xfacc15,
  veinCore: 0x22d3ee,
  veinGlow: 0x0ea5e9,
  veinGold: 0xfbbf24,
  hazardCore: 0xf43f5e,
  hazardGlow: 0xbe123c,
  hazardRing: 0xfb923c,
  textPrimary: '#f8fafc',
  textMuted: '#94a3b8',
  textPerfect: '#fde047',
  textGood: '#38bdf8',
  textDanger: '#fb7185',
} as const;

export interface StratumPalette {
  name: string;
  minDepth: number;
  wallColor: number;
  accentColor: number;
}

export const STRATA: readonly StratumPalette[] = [
  { name: 'CROSTA', minDepth: 0, wallColor: 0x1a2232, accentColor: 0x334155 },
  { name: 'ARDÓSIA', minDepth: 35, wallColor: 0x1d1a33, accentColor: 0x4c1d95 },
  { name: 'MAGMA', minDepth: 75, wallColor: 0x2d1419, accentColor: 0x991b1b },
  { name: 'ABISMO', minDepth: 120, wallColor: 0x091a1c, accentColor: 0x0f766e },
];

export function getStratumForDepth(depth: number): StratumPalette {
  let current = STRATA[0]!;
  for (const stratum of STRATA) {
    if (depth >= stratum.minDepth) {
      current = stratum;
    }
  }
  return current;
}

/** Gera texturas procedurais usadas pelas partículas e ícones no Phaser */
export function ensureProceduralTextures(scene: Phaser.Scene): void {
  if (!scene.textures.exists('spark')) {
    const g = scene.add.graphics();
    g.fillStyle(0xffffff, 1);
    g.fillCircle(6, 6, 6);
    g.generateTexture('spark', 12, 12);
    g.destroy();
  }
}

export function spawnBurstParticles(
  scene: Phaser.Scene,
  x: number,
  y: number,
  tint: number,
  count: number,
  speedMax: number,
): void {
  const emitter = scene.add.particles(x, y, 'spark', {
    speed: { min: 70, max: speedMax },
    angle: { min: 0, max: 360 },
    scale: { start: 0.9, end: 0 },
    alpha: { start: 1, end: 0 },
    lifespan: { min: 220, max: 460 },
    tint,
    emitting: false,
  });
  emitter.setDepth(40);
  emitter.explode(count);
  scene.time.delayedCall(520, () => emitter.destroy());
}

/** Vibração háptica segura em celulares Android/Web */
export function triggerHaptic(pattern: number | number[]): void {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(pattern);
    } catch {
      // Ignora em navegadores que bloqueiam vibração antes de gesto
    }
  }
}

/** Onda de choque expansiva na linha de golpe para acertos perfeitos */
export function spawnShockwaveRing(
  scene: Phaser.Scene,
  x: number,
  y: number,
  color: number,
): void {
  const ring = scene.add.circle(x, y, 18).setDepth(35);
  ring.setStrokeStyle(4, color, 0.95);
  ring.setFillStyle(color, 0.14);

  scene.tweens.add({
    targets: ring,
    scale: 3.4,
    alpha: 0,
    duration: 280,
    ease: 'Cubic.easeOut',
    onComplete: () => ring.destroy(),
  });
}

/** Micro-zoom de câmera no impacto para sensação tátil explosiva */
export function triggerCameraPunch(scene: Phaser.Scene, peakZoom = 1.045): void {
  const cam = scene.cameras.main;
  scene.tweens.killTweensOf(cam);
  cam.setZoom(peakZoom);
  scene.tweens.add({
    targets: cam,
    zoom: 1,
    duration: 150,
    ease: 'Cubic.easeOut',
  });
}

export function spawnFloatingText(
  scene: Phaser.Scene,
  x: number,
  y: number,
  label: string,
  color: string,
  fontSize = 24,
): void {
  const txt = scene.add
    .text(x, y, label, {
      fontFamily: 'system-ui, -apple-system, Segoe UI, sans-serif',
      fontSize: `${fontSize}px`,
      fontStyle: 'bold',
      color,
      stroke: '#020617',
      strokeThickness: 5,
    })
    .setOrigin(0.5)
    .setDepth(50);

  scene.tweens.add({
    targets: txt,
    y: y - 56,
    alpha: 0,
    scale: 1.18,
    duration: 540,
    ease: 'Cubic.easeOut',
    onComplete: () => txt.destroy(),
  });
}
