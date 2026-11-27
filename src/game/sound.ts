// Lightweight Web Audio API synth for tactile Boggle & Bogdanoff sound effects

class SoundEngine {
  private ctx: AudioContext | null = null;
  public muted = false;

  private getCtx(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx && typeof window !== 'undefined') {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private playTone(
    freq: number,
    duration: number,
    type: OscillatorType = 'sine',
    gainVal = 0.08,
    delay = 0
  ) {
    const ctx = this.getCtx();
    if (!ctx) return;

    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(gainVal, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  tileSelect(step: number) {
    const base = 340 + Math.min(step, 10) * 42;
    this.playTone(base, 0.06, 'triangle', 0.05);
  }

  wordAccepted(points: number) {
    this.playTone(523.25, 0.09, 'triangle', 0.08, 0);
    this.playTone(659.25, 0.12, 'triangle', 0.08, 0.06);
    if (points >= 3) {
      this.playTone(783.99, 0.16, 'sine', 0.09, 0.12);
    }
  }

  wordRejected() {
    this.playTone(170, 0.12, 'sawtooth', 0.05, 0);
    this.playTone(135, 0.14, 'sawtooth', 0.04, 0.07);
  }

  surgeryUpgrade() {
    this.playTone(440, 0.12, 'sine', 0.09, 0);
    this.playTone(554.37, 0.14, 'sine', 0.09, 0.09);
    this.playTone(659.25, 0.16, 'sine', 0.1, 0.18);
    this.playTone(880, 0.28, 'triangle', 0.1, 0.27);
  }

  phoneCall() {
    // Classic retro ring-ring
    this.playTone(950, 0.07, 'square', 0.035, 0);
    this.playTone(1200, 0.07, 'square', 0.035, 0.08);
    this.playTone(950, 0.07, 'square', 0.035, 0.22);
    this.playTone(1200, 0.07, 'square', 0.035, 0.30);
  }

  victory() {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, i) => this.playTone(n, 0.25, 'triangle', 0.1, i * 0.1));
  }

  bogged() {
    const notes = [311.13, 277.18, 246.94, 185.0];
    notes.forEach((n, i) => this.playTone(n, 0.25, 'sawtooth', 0.06, i * 0.12));
  }
}

export const sound = new SoundEngine();
