// Ponto de entrada completo — integra Phaser 3 (render) + OverlayManager (meta/UI) + IndexedDB

import './ui/styles.css';
import { initWebAdsSdk } from './meta/ads.ts';
import { mountGame } from './render/game.ts';
import { createProfileStore } from './store/db.ts';
import { OverlayManager } from './ui/OverlayManager.ts';

// Inicializa SDK de Web Ads (Google H5 Games) se VITE_ADSENSE_CLIENT estiver definido
initWebAdsSdk();

// Registra Service Worker para experiência PWA instantânea em celulares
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

  const { scene } = mountGame(gameContainer, {
    onRunFinished(payload) {
      overlay.onRunFinished(payload);
    },
  });

  overlay = new OverlayManager(uiRoot, store, {
    onStartRun(seed, pbMeters) {
      scene.beginExternalRun(seed, pbMeters);
    },
    onReviveRun() {
      scene.reviveCurrentRun();
    },
    onPlayReplay() {
      scene.playDeathReplay();
    },
  });

  void overlay.init();
}
