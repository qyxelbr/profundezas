// Ponto de entrada ultrarrápido — renderiza o Hub em < 20 KB e carrega Phaser 3 em segundo plano

import './ui/styles.css';
import { initWebAdsSdk } from './meta/ads.ts';
import type { MountedGame } from './render/game.ts';
import { createProfileStore } from './store/db.ts';
import { OverlayManager } from './ui/OverlayManager.ts';

// Inicializa SDK de Web Ads se VITE_ADSENSE_CLIENT estiver definido
initWebAdsSdk();

// Registra Service Worker para abertura instantânea em celulares (PWA)
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

const gameContainer = document.getElementById('app');
const uiRoot = document.getElementById('ui-root');

if (gameContainer && uiRoot) {
  const store = createProfileStore();
  let overlay!: OverlayManager;
  let mountedPromise: Promise<MountedGame> | null = null;

  const ensureGameMounted = (): Promise<MountedGame> => {
    if (!mountedPromise) {
      mountedPromise = import('./render/game.ts').then(({ mountGame }) =>
        mountGame(gameContainer, {
          onRunFinished(payload) {
            overlay.onRunFinished(payload);
          },
        }),
      );
    }
    return mountedPromise;
  };

  overlay = new OverlayManager(uiRoot, store, {
    onStartRun(seed, pbMeters) {
      void ensureGameMounted().then(({ scene }) => {
        scene.beginExternalRun(seed, pbMeters);
      });
    },
    onReviveRun() {
      void ensureGameMounted().then(({ scene }) => {
        scene.reviveCurrentRun();
      });
    },
    onPlayReplay() {
      void ensureGameMounted().then(({ scene }) => {
        scene.playDeathReplay();
      });
    },
  });

  // Renderiza o Hub imediatamente (~25 KB) e só depois baixa o chunk do Phaser em segundo plano
  void overlay.init().then(() => {
    const startPreload = () => {
      void ensureGameMounted();
    };
    const ric = (globalThis as { requestIdleCallback?: (cb: () => void) => void })
      .requestIdleCallback;
    if (typeof ric === 'function') {
      ric(startPreload);
    } else {
      globalThis.setTimeout(startPreload, 120);
    }
  });
}
