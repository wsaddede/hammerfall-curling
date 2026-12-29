// audio.js — Procedural WebAudio sound for Hammerfall Curling.
// Responsibility: synthesize every sound in the game (sliding granite,
// sweeping brush, stone collisions, scoring chimes, crowd swell) with
// oscillators and filtered noise. Zero audio files, zero network.
// The M key toggles mute; the context resumes on first user gesture.

export class CurlingAudioEngine {
  constructor() {
    this.context = null;
    this.masterGain = null;
    this.muted = false;
    this.slideSource = null;
    this.slideGain = null;
    this.slideFilter = null;
    this.sweepSource = null;
    this.sweepGain = null;
    this.noiseBuffer = null;
  }

  ensureAudioContext() {
    if (this.context) {
      if (this.context.state === 'suspended') this.context.resume();
      return true;
    }
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return false;
    this.context = new AudioCtor();
    this.masterGain = this.context.createGain();
    this.masterGain.gain.value = this.muted ? 0 : 0.85;
    this.masterGain.connect(this.context.destination);
    this.noiseBuffer = this.buildNoiseBuffer();
    this.startSlideLoop();
    this.startSweepLoop();
    return true;
  }

  buildNoiseBuffer() {
    const length = this.context.sampleRate * 2;
    const buffer = this.context.createBuffer(1, length, this.context.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < length; i += 1) {
      const white = Math.random() * 2 - 1;
      // Slight brown tilt so ice noise rumbles instead of hissing.
      last = last * 0.72 + white * 0.28;
      data[i] = last * 1.6;
    }
    return buffer;
  }

  startSlideLoop() {
    const source = this.context.createBufferSource();
    source.buffer = this.noiseBuffer;
    source.loop = true;
    this.slideFilter = this.context.createBiquadFilter();
    this.slideFilter.type = 'lowpass';
    this.slideFilter.frequency.value = 420;
    this.slideGain = this.context.createGain();
    this.slideGain.gain.value = 0;
    source.connect(this.slideFilter).connect(this.slideGain).connect(this.masterGain);
    source.start();
    this.slideSource = source;
  }

  startSweepLoop() {
    const source = this.context.createBufferSource();
    source.buffer = this.noiseBuffer;
    source.loop = true;
    source.playbackRate.value = 1.7;
    const filter = this.context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 2600;
    filter.Q.value = 0.7;
    this.sweepGain = this.context.createGain();
    this.sweepGain.gain.value = 0;
    source.connect(filter).connect(this.sweepGain).connect(this.masterGain);
    source.start();
    this.sweepSource = source;
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.masterGain) {
      this.masterGain.gain.setTargetAtTime(
        this.muted ? 0 : 0.85,
        this.context.currentTime,
        0.03,
      );
    }
    return this.muted;
  }

  // Called every frame with the fastest sliding stone's speed; the ice
  // rumble tracks speed in both volume and brightness.
  updateSlideSound(fastestStoneSpeed, sweepingActive) {
    if (!this.context || !this.slideGain) return;
    const now = this.context.currentTime;
    const speedFraction = Math.min(1, fastestStoneSpeed / 520);
    const targetGain = fastestStoneSpeed > 6 ? 0.02 + speedFraction * 0.16 : 0;
    this.slideGain.gain.setTargetAtTime(targetGain, now, 0.08);
    this.slideFilter.frequency.setTargetAtTime(
      300 + speedFraction * 900,
      now,
      0.1,
    );
    if (this.sweepGain) {
      const sweepTarget = sweepingActive && fastestStoneSpeed > 20 ? 0.11 : 0;
      this.sweepGain.gain.setTargetAtTime(sweepTarget, now, 0.05);
    }
  }

  playCollisionClack(impactSpeed) {
    if (!this.ensureAudioContext()) return;
    const now = this.context.currentTime;
    const strength = Math.min(1, impactSpeed / 320);
    // Granite clack: short filtered noise burst plus a woody knock tone.
    const burst = this.context.createBufferSource();
    burst.buffer = this.noiseBuffer;
    burst.playbackRate.value = 2.4;
    const burstFilter = this.context.createBiquadFilter();
    burstFilter.type = 'highpass';
    burstFilter.frequency.value = 1500;
    const burstGain = this.context.createGain();
    burstGain.gain.setValueAtTime(0.25 + strength * 0.55, now);
    burstGain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    burst.connect(burstFilter).connect(burstGain).connect(this.masterGain);
    burst.start(now, Math.random());
    burst.stop(now + 0.12);

    const knock = this.context.createOscillator();
    knock.type = 'sine';
    knock.frequency.setValueAtTime(210 + strength * 140, now);
    knock.frequency.exponentialRampToValueAtTime(90, now + 0.11);
    const knockGain = this.context.createGain();
    knockGain.gain.setValueAtTime(0.12 + strength * 0.3, now);
    knockGain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
    knock.connect(knockGain).connect(this.masterGain);
    knock.start(now);
    knock.stop(now + 0.15);
  }

  playDeliveryWhoosh() {
    if (!this.ensureAudioContext()) return;
    const now = this.context.currentTime;
    const source = this.context.createBufferSource();
    source.buffer = this.noiseBuffer;
    const filter = this.context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 1.1;
    filter.frequency.setValueAtTime(500, now);
    filter.frequency.exponentialRampToValueAtTime(1600, now + 0.28);
    const gain = this.context.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.16, now + 0.1);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
    source.connect(filter).connect(gain).connect(this.masterGain);
    source.start(now, Math.random());
    source.stop(now + 0.45);
  }

  playToneSequence(notes, noteSeconds, waveType, volume) {
    if (!this.ensureAudioContext()) return;
    const start = this.context.currentTime;
    notes.forEach((frequency, index) => {
      const oscillator = this.context.createOscillator();
      oscillator.type = waveType;
      oscillator.frequency.value = frequency;
      const gain = this.context.createGain();
      const noteStart = start + index * noteSeconds;
      gain.gain.setValueAtTime(0.001, noteStart);
      gain.gain.exponentialRampToValueAtTime(volume, noteStart + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, noteStart + noteSeconds * 1.7);
      oscillator.connect(gain).connect(this.masterGain);
      oscillator.start(noteStart);
      oscillator.stop(noteStart + noteSeconds * 1.8);
    });
  }

  playScoreChime(points, scoredByPlayer) {
    if (points <= 0) {
      this.playToneSequence([330, 262], 0.16, 'triangle', 0.12);
      return;
    }
    const base = scoredByPlayer ? [523, 659, 784] : [392, 330, 262];
    const notes = points >= 3 ? [...base, 1046] : base;
    this.playToneSequence(notes, 0.14, 'triangle', 0.16);
  }

  playButtonClick() {
    this.playToneSequence([740], 0.05, 'sine', 0.08);
  }

  playHogLineBuzz() {
    this.playToneSequence([185, 185], 0.12, 'square', 0.05);
  }

  playCrowdSwell(excitement) {
    if (!this.ensureAudioContext()) return;
    const now = this.context.currentTime;
    const source = this.context.createBufferSource();
    source.buffer = this.noiseBuffer;
    source.playbackRate.value = 0.6;
    const filter = this.context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 900;
    filter.Q.value = 0.45;
    const gain = this.context.createGain();
    const peak = 0.04 + Math.min(1, excitement) * 0.13;
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(peak, now + 0.35);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 1.7);
    source.connect(filter).connect(gain).connect(this.masterGain);
    source.start(now, Math.random());
    source.stop(now + 1.8);
  }

  playMatchWinFanfare(playerWon) {
    if (playerWon) {
      this.playToneSequence([523, 659, 784, 1046, 784, 1046], 0.17, 'triangle', 0.17);
    } else {
      this.playToneSequence([440, 415, 392, 330], 0.2, 'triangle', 0.13);
    }
  }
}

export function createAudioEngine() {
  return new CurlingAudioEngine();
}
