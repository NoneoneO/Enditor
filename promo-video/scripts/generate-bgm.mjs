// Synthesizes a 30-second minimalist electronic BGM (120 BPM, 48kHz stereo WAV)
// tailored to Enditor's 30s promo video timeline, then converts to public/bgm.mp3.
import fs from "node:fs";
import path from "node:path";

const SAMPLE_RATE = 48000;
const DURATION_SEC = 30.0;
const TOTAL_SAMPLES = Math.floor(SAMPLE_RATE * DURATION_SEC);
const BPM = 120;
const BEAT_SEC = 60 / BPM; // 0.5s
const STEP_SEC = BEAT_SEC / 4; // 0.125s (16th note)

const left = new Float32Array(TOTAL_SAMPLES);
const right = new Float32Array(TOTAL_SAMPLES);
const revL = new Float32Array(TOTAL_SAMPLES);
const revR = new Float32Array(TOTAL_SAMPLES);

// Deterministic PRNG for clean, repeatable hi-hats & risers
let seed = 0x51a7f3c9;
function rand() {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return (seed / 0xffffffff) * 2 - 1;
}

function midiToHz(m) {
  return 440 * Math.pow(2, (m - 69) / 12);
}

// 4-bar chord cycle in D minor / F major9: Bbmaj9 -> C6/9 -> Dm9 -> Am7
const CHORDS = [
  { bass: 46, notes: [58, 62, 65, 69, 72] }, // Bbmaj9
  { bass: 48, notes: [60, 64, 67, 69, 74] }, // C6/9
  { bass: 50, notes: [62, 65, 69, 72, 76] }, // Dm9
  { bass: 45, notes: [57, 60, 64, 67, 72] }, // Am7
];

function addStereo(idx, l, r, reverbSend = 0) {
  if (idx < 0 || idx >= TOTAL_SAMPLES) return;
  left[idx] += l;
  right[idx] += r;
  if (reverbSend > 0) {
    revL[idx] += l * reverbSend;
    revR[idx] += r * reverbSend;
  }
}

// Soft warm electric piano / Rhodes-like voice
function synthEpNote(startSec, durSec, midi, gain, pan = 0, revSend = 0.32) {
  const start = Math.floor(startSec * SAMPLE_RATE);
  const len = Math.floor((durSec + 0.6) * SAMPLE_RATE);
  const hz = midiToHz(midi);
  const panL = Math.cos(((pan + 1) * Math.PI) / 4);
  const panR = Math.sin(((pan + 1) * Math.PI) / 4);
  const w1 = 2 * Math.PI * hz;
  const w2 = 2 * Math.PI * (hz * 2);
  const w3 = 2 * Math.PI * (hz * 3);
  const wDetune = 2 * Math.PI * (hz * 1.0018);

  for (let i = 0; i < len; i++) {
    const t = i / SAMPLE_RATE;
    const attack = Math.min(1, t / 0.012);
    const decay = Math.exp(-t * 1.35);
    const rel = t > durSec ? Math.exp(-(t - durSec) * 7.5) : 1;
    const env = attack * decay * rel;
    if (env < 0.0002) break;

    const tine = Math.sin(w3 * t) * Math.exp(-t * 14) * 0.14;
    const body =
      Math.sin(w1 * t) * 0.62 +
      Math.sin(wDetune * t) * 0.24 +
      Math.sin(w2 * t) * 0.14 * Math.exp(-t * 3.5);
    const sample = (body + tine) * env * gain;
    addStereo(start + i, sample * panL, sample * panR, revSend);
  }
}

// Crisp minimal pluck (for gentle arpeggio)
function synthPluck(startSec, midi, gain, pan = 0) {
  const start = Math.floor(startSec * SAMPLE_RATE);
  const len = Math.floor(0.45 * SAMPLE_RATE);
  const hz = midiToHz(midi);
  const panL = Math.cos(((pan + 1) * Math.PI) / 4);
  const panR = Math.sin(((pan + 1) * Math.PI) / 4);
  const w = 2 * Math.PI * hz;

  for (let i = 0; i < len; i++) {
    const t = i / SAMPLE_RATE;
    const attack = Math.min(1, t / 0.003);
    const env = attack * Math.exp(-t * 9.5);
    if (env < 0.0002) break;
    const fm = Math.sin(w * 2 * t) * Math.exp(-t * 22) * 0.7;
    const s = Math.sin(w * t + fm) * env * gain;
    addStereo(start + i, s * panL, s * panR, 0.45);
  }
}

// Warm rounded sub-bass
function synthBass(startSec, durSec, midi, gain) {
  const start = Math.floor(startSec * SAMPLE_RATE);
  const len = Math.floor((durSec + 0.08) * SAMPLE_RATE);
  const hz = midiToHz(midi);
  const w = 2 * Math.PI * hz;

  for (let i = 0; i < len; i++) {
    const t = i / SAMPLE_RATE;
    const attack = Math.min(1, t / 0.01);
    const rel = t > durSec ? Math.exp(-(t - durSec) * 28) : 1;
    const env = attack * (0.7 + 0.3 * Math.exp(-t * 4)) * rel;
    if (env < 0.0002) break;
    const s = (Math.sin(w * t) * 0.8 + Math.sin(w * 2 * t) * 0.2) * env * gain;
    addStereo(start + i, s, s, 0.04);
  }
}

// Soft punchy minimal kick
function synthKick(startSec, gain = 0.52) {
  const start = Math.floor(startSec * SAMPLE_RATE);
  const len = Math.floor(0.28 * SAMPLE_RATE);
  let phase = 0;
  for (let i = 0; i < len; i++) {
    const t = i / SAMPLE_RATE;
    const freq = 44 + 105 * Math.exp(-t * 36);
    phase += (2 * Math.PI * freq) / SAMPLE_RATE;
    const env = Math.min(1, t / 0.002) * Math.exp(-t * 14);
    const click = Math.exp(-t * 180) * 0.2;
    const s = (Math.sin(phase) * env + click) * gain;
    addStereo(start + i, s, s, 0.02);
  }
}

// Minimal crisp rimshot / soft snare
function synthRim(startSec, gain = 0.22) {
  const start = Math.floor(startSec * SAMPLE_RATE);
  const len = Math.floor(0.11 * SAMPLE_RATE);
  let lp = 0;
  for (let i = 0; i < len; i++) {
    const t = i / SAMPLE_RATE;
    const env = Math.exp(-t * 42);
    const tone = Math.sin(2 * Math.PI * 820 * t) * Math.exp(-t * 70) * 0.55;
    const n = rand();
    lp = lp * 0.55 + n * 0.45;
    const hpNoise = (n - lp) * Math.exp(-t * 34) * 0.7;
    const s = (tone + hpNoise) * env * gain;
    addStereo(start + i, s * 0.95, s * 1.05, 0.18);
  }
}

// Soft airy hi-hat
function synthHat(startSec, gain = 0.08, open = false, pan = 0.15) {
  const start = Math.floor(startSec * SAMPLE_RATE);
  const dur = open ? 0.16 : 0.045;
  const len = Math.floor(dur * SAMPLE_RATE);
  const decay = open ? 20 : 85;
  const panL = Math.cos(((pan + 1) * Math.PI) / 4);
  const panR = Math.sin(((pan + 1) * Math.PI) / 4);
  let prev = 0;
  for (let i = 0; i < len; i++) {
    const t = i / SAMPLE_RATE;
    const n = rand();
    const hp = n - prev * 0.88;
    prev = n;
    const s = hp * Math.exp(-t * decay) * gain;
    addStereo(start + i, s * panL, s * panR, 0.1);
  }
}

// Filtered noise riser for clean transitions
function synthRiser(startSec, durSec, gain = 0.12) {
  const start = Math.floor(startSec * SAMPLE_RATE);
  const len = Math.floor(durSec * SAMPLE_RATE);
  let lp = 0;
  for (let i = 0; i < len; i++) {
    const p = i / len;
    const cutoff = 0.02 + Math.pow(p, 2.2) * 0.35;
    lp += (rand() - lp) * cutoff;
    const env = Math.pow(p, 1.8) * (1 - Math.pow(Math.max(0, (p - 0.94) / 0.06), 2));
    const s = lp * env * gain;
    addStereo(start + i, s, s, 0.35);
  }
}

// ============================================================================
// ARRANGEMENT (30.0s = 15 bars @ 120 BPM, 2.0s per bar)
//   Bar 0 (0..2s):   Intro kinetic title — warm pad swell + tick riser
//   Bar 1..2 (2..6s): Overview — beat drops in cleanly
//   Bar 3..5 (6..12s): Dark Focus — full groove + delicate pluck arp
//   Bar 6..7.5 (12..17s): YAML — tight crisp groove
//   Bar 8.5..12 (17..26s): Notification recording — energetic focus groove
//   Bar 13..14 (26..30s): Outro — percussion drops, warm Dm9 resolve + fade
// ============================================================================

// Bar 0 (0.0s - 2.0s): Intro Title Pickup
CHORDS[2].notes.forEach((n, i) => {
  synthEpNote(0.05 + i * 0.05, 1.85, n, 0.065, (i - 2) * 0.22, 0.5);
});
synthRiser(0.35, 1.65, 0.11);
synthHat(1.5, 0.06, false, -0.2);
synthHat(1.75, 0.08, false, 0.2);
synthRim(1.875, 0.13);

// Main Groove: Bars 1 through 12 (2.0s to 26.0s -> 12 bars = 3 full 4-bar cycles!)
const totalGrooveBars = 12;
for (let b = 0; b < totalGrooveBars; b++) {
  const barStart = 2.0 + b * 2.0; // exact bar start in seconds
  const chord = CHORDS[b % 4];
  const isEnergetic = b >= 2; // Bars 3+ (6.0s onward) bring in arpeggio
  const isPreOutro = b === totalGrooveBars - 1;

  // Electric piano chord hits (beat 1 + subtle syncopated push on beat 3.5)
  chord.notes.forEach((n, idx) => {
    const pan = (idx - 2) * 0.24;
    synthEpNote(barStart + idx * 0.014, 1.55, n, 0.062, pan, 0.36);
    if (!isPreOutro) {
      synthEpNote(barStart + 1.25 + idx * 0.01, 0.65, n, 0.036, -pan * 0.7, 0.34);
    }
  });

  // Bassline (syncopated clean sub groove)
  synthBass(barStart, 0.62, chord.bass, 0.27);
  synthBass(barStart + 0.75, 0.38, chord.bass, 0.2);
  synthBass(barStart + 1.25, 0.35, chord.bass + 7, 0.17);
  if (!isPreOutro) {
    synthBass(barStart + 1.75, 0.2, chord.bass + 5, 0.16);
  }

  // Drums (16 steps per bar)
  const kickSteps = [0, 6, 8];
  const rimSteps = [4, 12];
  for (let s = 0; s < 16; s++) {
    const t = barStart + s * STEP_SEC;
    if (isPreOutro && s >= 12) continue; // clean breath before outro!

    if (kickSteps.includes(s)) {
      synthKick(t, s === 0 ? 0.46 : 0.38);
    }
    if (rimSteps.includes(s)) {
      synthRim(t, 0.2);
    }
    if (s % 2 === 0) {
      const open = s === 14;
      synthHat(t, s % 4 === 2 ? 0.075 : 0.042, open, s % 4 === 0 ? -0.18 : 0.22);
    } else if (isEnergetic && (s === 3 || s === 11)) {
      synthHat(t, 0.035, false, 0.3);
    }
  }

  // Delicate minimal pluck arpeggio (from 6.0s onward, gives sleek kinetic drive)
  if (isEnergetic && !isPreOutro) {
    const arpPattern = [0, 2, 4, 2, 1, 3, 4, 2];
    for (let i = 0; i < 8; i++) {
      if (i === 3 || i === 7) continue; // breathing space
      const note = chord.notes[arpPattern[i] % chord.notes.length] + 12;
      const pan = i % 2 === 0 ? -0.35 : 0.35;
      synthPluck(barStart + i * 0.25, note, 0.052, pan);
    }
  }
}

// Micro riser before Dark Focus (6.0s) and before Notification recording (17.0s)
synthRiser(5.2, 0.8, 0.065);
synthRiser(16.2, 0.8, 0.065);

// Outro (26.0s - 30.0s): Warm Dm9 resolving chord + bass root, zero drums
[62, 65, 69, 72, 76, 81].forEach((n, i) => {
  synthEpNote(26.0 + i * 0.045, 3.2, n, 0.062, (i - 2.5) * 0.2, 0.55);
});
synthBass(26.0, 2.8, 50, 0.22);

// ============================================================================
// STEREO DELAY + LIGHTWEIGHT SCHROEDER REVERB + MASTERING
// ============================================================================
// Dotted-eighth stereo ping-pong echo on reverb bus (0.375s / 0.5s)
const delayL = Math.floor(0.375 * SAMPLE_RATE);
const delayR = Math.floor(0.5 * SAMPLE_RATE);
for (let i = 0; i < TOTAL_SAMPLES; i++) {
  if (i >= delayL) revL[i] += revR[i - delayL] * 0.32;
  if (i >= delayR) revR[i] += revL[i - delayR] * 0.28;
}

// Multi-tap stereo diffusion reverb
const tapsL = [
  [1487, 0.32],
  [2719, 0.25],
  [4127, 0.19],
  [5801, 0.14],
  [7919, 0.09],
];
const tapsR = [
  [1601, 0.32],
  [2903, 0.24],
  [4421, 0.18],
  [6133, 0.13],
  [8237, 0.09],
];

const wetL = new Float32Array(TOTAL_SAMPLES);
const wetR = new Float32Array(TOTAL_SAMPLES);
for (const [d, g] of tapsL) {
  for (let i = d; i < TOTAL_SAMPLES; i++) wetL[i] += revL[i - d] * g;
}
for (const [d, g] of tapsR) {
  for (let i = d; i < TOTAL_SAMPLES; i++) wetR[i] += revR[i - d] * g;
}

// Mix dry + smoothed wet + gentle fade in/out + soft limiter
let lpWetL = 0;
let lpWetR = 0;
let peak = 0;
for (let i = 0; i < TOTAL_SAMPLES; i++) {
  lpWetL = lpWetL * 0.65 + wetL[i] * 0.35;
  lpWetR = lpWetR * 0.65 + wetR[i] * 0.35;

  const t = i / SAMPLE_RATE;
  const fadeIn = Math.min(1, t / 0.15);
  const fadeOut = t > 28.0 ? Math.max(0, 1 - (t - 28.0) / 1.85) : 1;
  const env = fadeIn * fadeOut * fadeOut;

  let sL = (left[i] + lpWetL * 0.55) * env;
  let sR = (right[i] + lpWetR * 0.55) * env;

  // Soft saturation warmth
  sL = Math.tanh(sL * 1.15);
  sR = Math.tanh(sR * 1.15);

  left[i] = sL;
  right[i] = sR;
  peak = Math.max(peak, Math.abs(sL), Math.abs(sR));
}

// Normalize to -1.8 dBFS (~0.81)
const norm = peak > 0 ? 0.81 / peak : 1;

// Write 16-bit PCM WAV
const numChannels = 2;
const bytesPerSample = 2;
const dataSize = TOTAL_SAMPLES * numChannels * bytesPerSample;
const buf = Buffer.alloc(44 + dataSize);

buf.write("RIFF", 0);
buf.writeUInt32LE(36 + dataSize, 4);
buf.write("WAVE", 8);
buf.write("fmt ", 12);
buf.writeUInt32LE(16, 16);
buf.writeUInt16LE(1, 20); // PCM
buf.writeUInt16LE(numChannels, 22);
buf.writeUInt32LE(SAMPLE_RATE, 24);
buf.writeUInt32LE(SAMPLE_RATE * numChannels * bytesPerSample, 28);
buf.writeUInt16LE(numChannels * bytesPerSample, 32);
buf.writeUInt16LE(16, 34);
buf.write("data", 36);
buf.writeUInt32LE(dataSize, 40);

let offset = 44;
for (let i = 0; i < TOTAL_SAMPLES; i++) {
  const l16 = Math.max(-32768, Math.min(32767, Math.round(left[i] * norm * 32767)));
  const r16 = Math.max(-32768, Math.min(32767, Math.round(right[i] * norm * 32767)));
  buf.writeInt16LE(l16, offset);
  buf.writeInt16LE(r16, offset + 2);
  offset += 4;
}

const outDir = path.resolve("D:/SRC/Enditor/promo-video/public");
fs.mkdirSync(outDir, { recursive: true });
const wavPath = path.join(outDir, "bgm.wav");
fs.writeFileSync(wavPath, buf);
console.log(`Wrote ${wavPath} (${(buf.length / 1024 / 1024).toFixed(2)} MB, peak=${peak.toFixed(3)})`);
