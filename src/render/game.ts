// Inicialização da instância Phaser 3 com escala responsiva mobile-first

import Phaser from 'phaser';
import { COLORS, RENDER_CONFIG } from './juice.ts';
import { RunScene, type RunSceneHooks } from './RunScene.ts';

export interface MountedGame {
  game: Phaser.Game;
  scene: RunScene;
}

export function mountGame(parent: string | HTMLElement, hooks: RunSceneHooks = {}): MountedGame {
  const scene = new RunScene(hooks);
  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent,
    width: RENDER_CONFIG.width,
    height: RENDER_CONFIG.height,
    backgroundColor: COLORS.bgDeep,
    scale: {
      mode: Phaser.Scale.FIT,
      autoCenter: Phaser.Scale.CENTER_BOTH,
    },
    scene: [scene],
  });
  return { game, scene };
}
