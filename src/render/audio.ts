// Sintetizador arcade Web Audio — resposta instantânea, batida crescente por combo e fanfarras

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private muted = false;

  unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  isMuted(): boolean {
    return this.muted;
  }

  playPerfect(combo: number): void {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    // Escala pentatônica ascendente que cria sensação viciante de ritmo
    const pentatonic = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.5];
    const baseFreq = pentatonic[Math.min(combo, pentatonic.length - 1)]!;
    // Grave de impacto + brilho metálico
    this.playTone(130, 'sine', 0.07, 0.22, now);
    this.playTone(baseFreq, 'triangle', 0.09, 0.2, now);
    this.playTone(baseFreq * 1.5, 'sine', 0.14, 0.14, now + 0.025);
  }

  playGood(combo: number): void {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    const baseFreq = 330 + Math.min(combo, 12) * 18;
    this.playTone(110, 'sine', 0.06, 0.16, now);
    this.playTone(baseFreq, 'triangle', 0.08, 0.14, now);
  }

  playFever(): void {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    this.playTone(523.25, 'triangle', 0.1, 0.18, now);
    this.playTone(659.25, 'triangle', 0.1, 0.18, now + 0.06);
    this.playTone(1046.5, 'sine', 0.22, 0.22, now + 0.12);
  }

  /** Acorde épico de transição quando o jogador desce para um novo estrato/bioma */
  playStratumUp(): void {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    this.playTone(220, 'triangle', 0.18, 0.16, now);
    this.playTone(329.63, 'triangle', 0.2, 0.16, now + 0.06);
    this.playTone(440, 'sine', 0.26, 0.18, now + 0.12);
    this.playTone(659.25, 'sine', 0.34, 0.16, now + 0.18);
  }

  playMiss(heavy: boolean): void {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(heavy ? 150 : 195, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + (heavy ? 0.24 : 0.15));

    gain.gain.setValueAtTime(heavy ? 0.26 : 0.18, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + (heavy ? 0.26 : 0.17));

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + (heavy ? 0.27 : 0.18));
  }

  playClimaxPulse(): void {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    this.playTone(95, 'sine', 0.12, 0.14, now);
    this.playTone(920, 'sine', 0.05, 0.07, now + 0.03);
  }

  playDeath(): void {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    this.playMiss(true);
    this.playTone(68, 'sawtooth', 0.34, 0.2, now + 0.04);
  }

  private playTone(
    freq: number,
    type: OscillatorType,
    durationSec: number,
    volume: number,
    startTime: number,
  ): void {
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, startTime);
    gain.gain.setValueAtTime(volume, startTime);
    gain.gain.exponentialRampToValueAtTime(0.001, startTime + durationSec);

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(startTime);
    osc.stop(startTime + durationSec + 0.01);
  }
}
