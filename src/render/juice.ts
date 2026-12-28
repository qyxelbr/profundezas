// Paleta de 6 biomas vibrantes, efeitos de juice, ondas de choque, laser e háptico mobile

import Phaser from 'phaser';

export const RENDER_CONFIG = {
  width: 450,
  height: 800,
  shaftWidth: 268,
  obstacleRadius: 28,
  climaxFinalWindowMs: 5000,
  replayPlaybackRate: 0.45,
  shakePerfectDurationMs: 85,
  shakePerfectIntensity: 0.006,
  shakeDamageDurationMs: 190,
  shakeDamageIntensity: 0.015,
  shakeHeavyDurationMs: 280,
  shakeHeavyIntensity: 0.025,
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
  subtitle: string;
  minDepth: number;
  wallColor: number;
  wallRidgeColor: number;
  shaftColor: number;
  accentColor: number;
  glowColor: number;
  particleColor: number;
  cssAccent: string;
}

/** 6 estratos visualmente distintos que mudam cor, brilho, partículas e intensidade a cada 25–45m */
export const STRATA: readonly StratumPalette[] = [
  {
    name: 'CROSTA',
    subtitle: 'SUPERFÍCIE ROCHOSA',
    minDepth: 0,
    wallColor: 0x141c2b,
    wallRidgeColor: 0x1e293b,
    shaftColor: 0x0c111c,
    accentColor: 0x38bdf8,
    glowColor: 0x0ea5e9,
    particleColor: 0x7dd3fc,
    cssAccent: '#38bdf8',
  },
  {
    name: 'CRISTAL',
    subtitle: 'CAVERNAS DE QUARTZO',
    minDepth: 25,
    wallColor: 0x0c2436,
    wallRidgeColor: 0x123a54,
    shaftColor: 0x061522,
    accentColor: 0x22d3ee,
    glowColor: 0x06b6d4,
    particleColor: 0x67e8f9,
    cssAccent: '#22d3ee',
  },
  {
    name: 'NEON',
    subtitle: 'ARDÓSIA RADIOATIVA',
    minDepth: 55,
    wallColor: 0x201138,
    wallRidgeColor: 0x361b61,
    shaftColor: 0x120822,
    accentColor: 0xc084fc,
    glowColor: 0xa855f7,
    particleColor: 0xe879f9,
    cssAccent: '#c084fc',
  },
  {
    name: 'MAGMA',
    subtitle: 'CÂMARA DE LAVA',
    minDepth: 90,
    wallColor: 0x361116,
    wallRidgeColor: 0x571920,
    shaftColor: 0x1d080b,
    accentColor: 0xf97316,
    glowColor: 0xef4444,
    particleColor: 0xfb923c,
    cssAccent: '#f97316',
  },
  {
    name: 'NÚCLEO',
    subtitle: 'FUSÃO SOLAR',
    minDepth: 135,
    wallColor: 0x332208,
    wallRidgeColor: 0x54380c,
    shaftColor: 0x1a1104,
    accentColor: 0xfacc15,
    glowColor: 0xf59e0b,
    particleColor: 0xfef08a,
    cssAccent: '#facc15',
  },
  {
    name: 'ABISMO',
    subtitle: 'ZONA QUÂNTICA',
    minDepth: 185,
    wallColor: 0x062925,
    wallRidgeColor: 0x0d4a42,
    shaftColor: 0x031412,
    accentColor: 0x2dd4bf,
    glowColor: 0x14b8a6,
    particleColor: 0x5eead4,
    cssAccent: '#2dd4bf',
  },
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

/** Gera texturas procedurais usadas pelas partículas */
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
    speed: { min: 80, max: speedMax },
    angle: { min: 0, max: 360 },
    scale: { start: 1.0, end: 0 },
    alpha: { start: 1, end: 0 },
    lifespan: { min: 240, max: 520 },
    tint,
    emitting: false,
  });
  emitter.setDepth(45);
  emitter.explode(count);
  scene.time.delayedCall(560, () => emitter.destroy());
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
  const ring = scene.add.circle(x, y, 20).setDepth(38);
  ring.setStrokeStyle(5, color, 0.95);
  ring.setFillStyle(color, 0.18);

  scene.tweens.add({
    targets: ring,
    scale: 3.8,
    alpha: 0,
    duration: 300,
    ease: 'Cubic.easeOut',
    onComplete: () => ring.destroy(),
  });
}

/** Feixe de laser horizontal explosivo ao golpear na linha */
export function spawnLaserSlash(
  scene: Phaser.Scene,
  x: number,
  y: number,
  width: number,
  color: number,
): void {
  const bar = scene.add.rectangle(x, y, width, 12, color, 0.95).setDepth(42);
  scene.tweens.add({
    targets: bar,
    scaleY: 0.05,
    scaleX: 1.35,
    alpha: 0,
    duration: 210,
    ease: 'Cubic.easeOut',
    onComplete: () => bar.destroy(),
  });
}

/** Banner animado de transição de estrato/bioma (ex: "ESTRATO: MAGMA") */
export function spawnStratumBanner(
  scene: Phaser.Scene,
  stratum: StratumPalette,
): void {
  const cx = RENDER_CONFIG.width / 2;
  const cy = RENDER_CONFIG.height * 0.34;

  const title = scene.add
    .text(cx, cy, stratum.name, {
      fontFamily: 'Space Grotesk, system-ui, sans-serif',
      fontSize: '40px',
      fontStyle: 'bold',
      color: stratum.cssAccent,
      stroke: '#020617',
      strokeThickness: 8,
    })
    .setOrigin(0.5)
    .setDepth(68)
    .setScale(0.75)
    .setAlpha(0);

  const sub = scene.add
    .text(cx, cy + 32, stratum.subtitle, {
      fontFamily: 'Inter, system-ui, sans-serif',
      fontSize: '12px',
      fontStyle: 'bold',
      color: '#f8fafc',
      stroke: '#020617',
      strokeThickness: 4,
    })
    .setOrigin(0.5)
    .setDepth(68)
    .setAlpha(0);

  scene.tweens.add({
    targets: [title, sub],
    alpha: 1,
    scale: 1.06,
    duration: 220,
    ease: 'Back.easeOut',
    onComplete: () => {
      scene.tweens.add({
        targets: [title, sub],
        alpha: 0,
        y: '-=28',
        delay: 750,
        duration: 360,
        ease: 'Cubic.easeIn',
        onComplete: () => {
          title.destroy();
          sub.destroy();
        },
      });
    },
  });
}

/** Micro-zoom de câmera no impacto para sensação tátil explosiva */
export function triggerCameraPunch(scene: Phaser.Scene, peakZoom = 1.05): void {
  const cam = scene.cameras.main;
  scene.tweens.killTweensOf(cam);
  cam.setZoom(peakZoom);
  scene.tweens.add({
    targets: cam,
    zoom: 1,
    duration: 155,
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
      fontFamily: 'Space Grotesk, system-ui, sans-serif',
      fontSize: `${fontSize}px`,
      fontStyle: 'bold',
      color,
      stroke: '#020617',
      strokeThickness: 5,
    })
    .setOrigin(0.5)
    .setDepth(55);

  scene.tweens.add({
    targets: txt,
    y: y - 62,
    alpha: 0,
    scale: 1.22,
    duration: 540,
    ease: 'Cubic.easeOut',
    onComplete: () => txt.destroy(),
  });
}
