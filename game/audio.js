// Lantern Bay Kart Rally — every sound is synthesised with WebAudio.
// No audio files, no network: an engine hum that follows your speed,
// countdown beeps, item jingles, a boost whoosh and a finish fanfare.
"use strict";

const KartAudio = (() => {
  let ctx = null;
  let master = null;
  let engineOsc = null;
  let engineOsc2 = null;
  let engineGain = null;
  let muted = false;

  function ensure() {
    if (ctx) {
      if (ctx.state === "suspended") ctx.resume();
      return true;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.55;
    master.connect(ctx.destination);
    return true;
  }

  function tone(freq, dur, type, vol, when, slideTo) {
    if (!ctx) return;
    const t0 = ctx.currentTime + (when || 0);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type || "sine";
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(vol || 0.2, t0 + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain).connect(master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
  }

  function noise(dur, vol, filterFreq, slideTo) {
    if (!ctx) return;
    const t0 = ctx.currentTime;
    const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.Q.value = 0.9;
    filter.frequency.setValueAtTime(filterFreq || 800, t0);
    if (slideTo) filter.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(vol || 0.2, t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(filter).connect(gain).connect(master);
    src.start(t0);
  }

  return {
    unlock() { ensure(); },
    get muted() { return muted; },
    toggleMute() {
      muted = !muted;
      if (master) master.gain.value = muted ? 0 : 0.55;
      return muted;
    },

    // A two-oscillator putt-putt engine; pitch and volume follow speed.
    engineStart() {
      if (!ensure() || engineOsc) return;
      engineGain = ctx.createGain();
      engineGain.gain.value = 0.0;
      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 900;
      engineOsc = ctx.createOscillator();
      engineOsc.type = "sawtooth";
      engineOsc.frequency.value = 55;
      engineOsc2 = ctx.createOscillator();
      engineOsc2.type = "square";
      engineOsc2.frequency.value = 28;
      const g2 = ctx.createGain();
      g2.gain.value = 0.5;
      engineOsc.connect(filter);
      engineOsc2.connect(g2).connect(filter);
      filter.connect(engineGain).connect(master);
      engineOsc.start();
      engineOsc2.start();
    },
    engine(speedRatio, boosting) {
      if (!ctx || !engineOsc) return;
      const t = ctx.currentTime;
      const base = 55 + Math.abs(speedRatio) * 165 + (boosting ? 45 : 0);
      engineOsc.frequency.setTargetAtTime(base, t, 0.06);
      engineOsc2.frequency.setTargetAtTime(base / 2, t, 0.06);
      engineGain.gain.setTargetAtTime(0.028 + Math.abs(speedRatio) * 0.05, t, 0.09);
    },
    engineStop() {
      if (!ctx || !engineOsc) return;
      engineGain.gain.setTargetAtTime(0.0, ctx.currentTime, 0.08);
    },

    countBeep(final) {
      if (!ensure()) return;
      if (final) { tone(880, 0.5, "square", 0.16); tone(1320, 0.5, "sine", 0.12); }
      else tone(440, 0.22, "square", 0.13);
    },
    pickup() {
      if (!ensure()) return;
      tone(784, 0.12, "triangle", 0.2);
      tone(1047, 0.12, "triangle", 0.2, 0.09);
      tone(1568, 0.22, "triangle", 0.18, 0.18);
    },
    boost() {
      if (!ensure()) return;
      noise(0.7, 0.3, 500, 2600);
      tone(220, 0.65, "sawtooth", 0.07, 0, 660);
    },
    shield() {
      if (!ensure()) return;
      tone(520, 0.35, "sine", 0.18, 0, 1040);
      tone(780, 0.3, "sine", 0.12, 0.08, 1560);
    },
    drop() {
      if (!ensure()) return;
      tone(600, 0.28, "sine", 0.16, 0, 180);
    },
    spin() {
      if (!ensure()) return;
      tone(900, 0.55, "square", 0.1, 0, 240);
      noise(0.4, 0.14, 1400, 400);
    },
    bump() {
      if (!ensure()) return;
      noise(0.12, 0.22, 300, 140);
      tone(120, 0.14, "sine", 0.22, 0, 70);
    },
    lap(finalLap) {
      if (!ensure()) return;
      tone(659, 0.14, "triangle", 0.2);
      tone(988, 0.2, "triangle", 0.2, 0.12);
      if (finalLap) tone(1319, 0.3, "triangle", 0.2, 0.26);
    },
    fanfare(win) {
      if (!ensure()) return;
      const notes = win ? [523, 659, 784, 1047, 784, 1047]
                        : [392, 440, 523, 659];
      notes.forEach((f, i) => {
        tone(f, 0.34, "triangle", 0.22, i * 0.16);
        tone(f / 2, 0.34, "sine", 0.1, i * 0.16);
      });
    },
    click() {
      if (!ensure()) return;
      tone(700, 0.07, "triangle", 0.14);
    },
  };
})();
