// Lantern Deep — tiny synthesized sound effects.
// No audio files: every sound is a short WebAudio tone shaped with a
// gain envelope. The context is created lazily on the first user gesture
// so browsers never block it, and everything fails silent if audio is
// unavailable.

class SoundBank {
  constructor() {
    this.context = null;
    this.muted = false;
    this.lastStepAt = 0;
  }

  ensureContext() {
    if (this.context) {
      if (this.context.state === "suspended") this.context.resume();
      return this.context;
    }
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return null;
    this.context = new AudioCtor();
    return this.context;
  }

  setMuted(muted) {
    this.muted = muted;
    return this.muted;
  }

  toggleMuted() {
    return this.setMuted(!this.muted);
  }

  // One soft tone. `slideTo` bends the pitch, which is most of the charm.
  tone({ frequency, slideTo = null, duration = 0.14, type = "sine", volume = 0.12, delay = 0 }) {
    if (this.muted) return;
    const context = this.ensureContext();
    if (!context) return;

    const startAt = context.currentTime + delay;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, startAt);
    if (slideTo) {
      oscillator.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), startAt + duration);
    }
    gain.gain.setValueAtTime(0.0001, startAt);
    gain.gain.exponentialRampToValueAtTime(volume, startAt + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start(startAt);
    oscillator.stop(startAt + duration + 0.02);
  }

  step() {
    // Footsteps are frequent; keep them quiet and rate-limited.
    const now = performance.now();
    if (now - this.lastStepAt < 90) return;
    this.lastStepAt = now;
    this.tone({ frequency: 210, slideTo: 150, duration: 0.07, type: "triangle", volume: 0.035 });
  }

  bump() {
    this.tone({ frequency: 120, slideTo: 80, duration: 0.1, type: "triangle", volume: 0.07 });
  }

  lockedGate() {
    this.tone({ frequency: 196, duration: 0.16, type: "square", volume: 0.045 });
    this.tone({ frequency: 147, duration: 0.2, type: "square", volume: 0.045, delay: 0.11 });
  }

  shard(collected = 1) {
    const base = 740 + collected * 90;
    this.tone({ frequency: base, slideTo: base * 1.5, duration: 0.22, volume: 0.11 });
    this.tone({ frequency: base * 2, duration: 0.18, volume: 0.05, delay: 0.05 });
  }

  unlock() {
    [523, 659, 784, 1047].forEach((frequency, index) => {
      this.tone({ frequency, duration: 0.26, volume: 0.1, delay: index * 0.09 });
    });
  }

  hint() {
    this.tone({ frequency: 988, slideTo: 1319, duration: 0.18, volume: 0.07 });
  }

  click() {
    this.tone({ frequency: 620, slideTo: 520, duration: 0.06, type: "triangle", volume: 0.05 });
  }

  win() {
    [392, 523, 659, 784, 1047].forEach((frequency, index) => {
      this.tone({ frequency, duration: 0.34, volume: 0.11, delay: index * 0.11 });
    });
    this.tone({ frequency: 1319, duration: 0.5, volume: 0.08, delay: 0.58 });
  }
}

export const sound = new SoundBank();
