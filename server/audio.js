// Cleans up generated speech so voice notes sound like a person, not a radio:
// trims silence and any stray noise burst at the end, resamples properly (with a
// low-pass filter, so no tinny aliasing), and fades in and out so there's no click.

const FRAME_MS = 20;

/** 16-bit little-endian PCM → Float32 samples in [-1, 1]. */
export function pcmToFloat(buf) {
  const n = Math.floor(buf.length / 2);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = buf.readInt16LE(i * 2) / 32768;
  return out;
}

export function floatToPcm(samples) {
  const out = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]));
    out.writeInt16LE(Math.round(v < 0 ? v * 32768 : v * 32767), i * 2);
  }
  return out;
}

export function wavFromPcm(pcm, rate) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write('WAVE', 8);
  h.write('fmt ', 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

/** Per-frame loudness (RMS) and zero-crossing rate (noise is buzzy: lots of crossings). */
function frames(x, rate) {
  const size = Math.max(1, Math.round((rate * FRAME_MS) / 1000));
  const out = [];
  for (let s = 0; s < x.length; s += size) {
    const e = Math.min(x.length, s + size);
    let sum = 0;
    let zc = 0;
    for (let i = s; i < e; i++) {
      sum += x[i] * x[i];
      if (i > s && (x[i] >= 0) !== (x[i - 1] >= 0)) zc++;
    }
    out.push({ rms: Math.sqrt(sum / (e - s)), zcr: zc / (e - s), start: s, end: e });
  }
  return out;
}

/**
 * Where the speech is. Drops leading/trailing silence and a short, buzzy burst after the
 * last words (the "radio" crackle text-to-speech sometimes leaves at the end).
 */
export function speechBounds(x, rate) {
  const f = frames(x, rate);
  if (!f.length) return [0, x.length];
  const peak = Math.max(...f.map((q) => q.rms));
  if (peak < 1e-4) return [0, x.length];
  const thr = Math.max(0.008, peak * 0.06);
  const loud = f.map((q) => q.rms >= thr);
  let first = loud.indexOf(true);
  let last = loud.lastIndexOf(true);
  if (first < 0) return [0, x.length];

  // Group loud frames into segments (gaps under 120 ms belong to the same segment).
  const segs = [];
  const gapFrames = Math.round(120 / FRAME_MS);
  for (let i = first; i <= last; i++) {
    if (!loud[i]) continue;
    const prev = segs.at(-1);
    if (prev && i - prev.b <= gapFrames) prev.b = i;
    else segs.push({ a: i, b: i });
  }
  // A short, noisy last segment after a pause is an artifact, not a word.
  while (segs.length > 1) {
    const s = segs.at(-1);
    const prev = segs.at(-2);
    const lenMs = (s.b - s.a + 1) * FRAME_MS;
    const gapMs = (s.a - prev.b - 1) * FRAME_MS;
    let zcr = 0;
    for (let i = s.a; i <= s.b; i++) zcr += f[i].zcr;
    zcr /= s.b - s.a + 1;
    if (lenMs <= 400 && gapMs >= 200 && zcr > 0.25) segs.pop();
    else break;
  }
  first = segs[0].a;
  last = segs.at(-1).b;
  const lead = Math.round((rate * 60) / 1000);
  const tail = Math.round((rate * 220) / 1000);
  return [Math.max(0, f[first].start - lead), Math.min(x.length, f[last].end + tail)];
}

/** Band-limited resampling (windowed sinc), so downsampling doesn't sound tinny. */
export function resample(x, from, to) {
  if (from === to) return x;
  const ratio = from / to;
  const n = Math.floor(x.length / ratio);
  const out = new Float32Array(n);
  const cutoff = Math.min(1, to / from) * 0.92;
  const taps = 16;
  for (let j = 0; j < n; j++) {
    const t = j * ratio;
    const c = Math.floor(t);
    let acc = 0;
    let norm = 0;
    for (let k = c - taps + 1; k <= c + taps; k++) {
      if (k < 0 || k >= x.length) continue;
      const d = t - k;
      const arg = Math.PI * d * cutoff;
      const sinc = d === 0 ? 1 : Math.sin(arg) / arg;
      const w = 0.5 + 0.5 * Math.cos((Math.PI * d) / (taps + 1)); // Hann window
      const h = sinc * w;
      acc += x[k] * h;
      norm += h;
    }
    out[j] = norm ? acc / norm : 0;
  }
  return out;
}

/** Gentle fade-in and a longer, natural fade-out. */
export function fade(x, rate, inMs = 15, outMs = 160) {
  const a = Math.min(x.length, Math.round((rate * inMs) / 1000));
  const b = Math.min(x.length, Math.round((rate * outMs) / 1000));
  for (let i = 0; i < a; i++) x[i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / a);
  for (let i = 0; i < b; i++) x[x.length - 1 - i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / b);
  return x;
}

/** Raw TTS PCM in, a clean WAV voice note out. */
export function cleanSpeech(pcm, rate, outRate = 16000) {
  let x = pcmToFloat(pcm);
  const [s, e] = speechBounds(x, rate);
  x = x.slice(s, e);
  x = resample(x, rate, Math.min(rate, outRate));
  const r = Math.min(rate, outRate);
  // Even out quiet clips a little (never louder than -1 dBFS).
  let peak = 0;
  for (const v of x) peak = Math.max(peak, Math.abs(v));
  if (peak > 0 && peak < 0.89) {
    const g = Math.min(2, 0.89 / peak);
    for (let i = 0; i < x.length; i++) x[i] *= g;
  }
  fade(x, r);
  const out = floatToPcm(x);
  return { wav: wavFromPcm(out, r), seconds: Math.max(1, Math.round(x.length / r)) };
}
