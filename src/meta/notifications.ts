// Agendador real de notificações locais (Web Notification API + ponte pronta para Capacitor LocalNotifications)

import type { NotificationIntent } from './retention.ts';

export class NotificationScheduler {
  private timers: number[] = [];

  clearAll(): void {
    for (const id of this.timers) {
      window.clearTimeout(id);
    }
    this.timers = [];
  }

  /** Agenda intenções reais no navegador (quando permitido) ou delega para plugin nativo Capacitor */
  schedule(intents: readonly NotificationIntent[], nowMs = Date.now()): void {
    if (typeof window === 'undefined') return;
    this.clearAll();

    // Se o plugin nativo do Capacitor estiver presente, agenda nele
    const capPlugins = (
      window as unknown as {
        Capacitor?: {
          Plugins?: {
            LocalNotifications?: {
              schedule: (opts: {
                notifications: Array<{
                  id: number;
                  title: string;
                  body: string;
                  schedule: { at: Date };
                }>;
              }) => Promise<void>;
            };
          };
        };
      }
    ).Capacitor?.Plugins?.LocalNotifications;

    if (capPlugins) {
      void capPlugins.schedule({
        notifications: intents.map((intent, idx) => ({
          id: idx + 1,
          title: intent.title,
          body: intent.body,
          schedule: { at: new Date(intent.fireAtMs) },
        })),
      });
      return;
    }

    // Fallback Web Notification API (dispara enquanto a aba/PWA estiver aberta)
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') {
      return;
    }

    for (const intent of intents) {
      const delayMs = Math.max(0, intent.fireAtMs - nowMs);
      // Limita setTimeout ao máximo seguro de 32-bit signed int
      if (delayMs > 2_147_483_000) continue;
      const id = window.setTimeout(() => {
        new Notification(intent.title, { body: intent.body });
      }, delayMs);
      this.timers.push(id);
    }
  }
}
