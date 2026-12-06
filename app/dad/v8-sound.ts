import { CLK_ENGINE } from "./clk-spec";

// M113 V8 blip, rendered sample by sample into a buffer: one short combustion pulse per firing event
// (every 90 degrees of crank, firing order 1-5-4-2-6-3-7-8). Each pulse goes to its bank, so each bank
// hears uneven gaps between its own pulses: that is the cross-plane burble. Nothing is fetched.
const DURATION = 2;
const RPM_CURVE: readonly (readonly [number, number])[] = [
  [0, CLK_ENGINE.idleRpm], [0.18, CLK_ENGINE.idleRpm], [0.55, CLK_ENGINE.revPeakRpm],
  [0.68, CLK_ENGINE.revPeakRpm * 0.98], [1.25, 1100], [1.7, 720], [DURATION, CLK_ENGINE.idleRpm],
];
// Throttle (load) opens the exhaust filter and fattens the pulses; closed on the overrun.
const LOAD_CURVE: readonly (readonly [number, number])[] = [
  [0, 0.12], [0.18, 0.12], [0.24, 1], [0.66, 1], [0.72, 0.05], [1.7, 0.08], [DURATION, 0.12],
];

function sample(curve: readonly (readonly [number, number])[], t: number) {
  for (let i = 1; i < curve.length; i += 1) {
    const [t1, v1] = curve[i];
    const [t0, v0] = curve[i - 1];
    if (t <= t1) {
      const k = (t - t0) / (t1 - t0);
      return v0 + (v1 - v0) * (0.5 - 0.5 * Math.cos(Math.PI * k));
    }
  }
  return curve[curve.length - 1][1];
}

function renderRev(rate: number) {
  const length = Math.ceil(DURATION * rate);
  const banks = [new Float32Array(length), new Float32Array(length)];
  const bankTone = [{ hz: 150, decay: 0.009 }, { hz: 172, decay: 0.0075 }];
  let seed = 7;
  const noise = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 1073741823.5 - 1;
  };

  // Walk the crank angle and drop a pulse into the right bank at every 90 degrees.
  let crank = 0;
  let event = 0;
  for (let i = 0; i < length; i += 1) {
    const t = i / rate;
    crank += (sample(RPM_CURVE, t) / 60) * 360 / rate;
    if (crank < 90) continue;
    crank -= 90;
    const cylinder = CLK_ENGINE.firingOrder[event % CLK_ENGINE.firingOrder.length];
    event += 1;
    const bank = CLK_ENGINE.bankOf(cylinder);
    const load = sample(LOAD_CURVE, t);
    const amplitude = 0.35 + 0.65 * load;
    const { hz, decay } = bankTone[bank];
    const span = Math.min(length - i, Math.ceil(rate * 0.045));
    const out = banks[bank];
    for (let j = 0; j < span; j += 1) {
      const dt = j / rate;
      const body = Math.exp(-dt / decay) * Math.sin(2 * Math.PI * hz * dt);
      const crack = Math.exp(-dt / 0.0015) * noise() * (0.25 + 0.5 * load);
      out[i + j] += amplitude * (body + crack);
    }
  }

  // Per-bank exhaust filtering, a quiet mechanical tick layer, then a soft limiter.
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  const state = [0, 0];
  let tick = 0;
  let peak = 0;
  for (let i = 0; i < length; i += 1) {
    const t = i / rate;
    const load = sample(LOAD_CURVE, t);
    const cutoff = 380 + 2600 * load;
    const alpha = 1 - Math.exp((-2 * Math.PI * cutoff) / rate);
    for (const bank of [0, 1]) {
      const bankAlpha = bank === 0 ? alpha : alpha * 0.85;
      state[bank] += bankAlpha * (banks[bank][i] - state[bank]);
    }
    tick = 0.6 * tick + 0.4 * noise();
    const mechanical = (noise() - tick) * 0.03 * (1 - load);
    const fade = Math.min(1, t / 0.03, (DURATION - t) / 0.25);
    left[i] = (state[0] * 0.75 + state[1] * 0.45 + mechanical) * fade;
    right[i] = (state[1] * 0.75 + state[0] * 0.45 + mechanical) * fade;
    peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  }
  const gain = peak > 0 ? 1.6 / peak : 1;
  for (const channel of [left, right]) {
    for (let i = 0; i < length; i += 1) channel[i] = Math.tanh(channel[i] * gain) * 0.7;
  }
  return [left, right];
}

export function createRevPlayer() {
  let context: AudioContext | null = null;
  let buffer: AudioBuffer | null = null;

  /** Call directly from a click/tap handler. Returns false when Web Audio is unavailable. */
  function play(): boolean {
    if (!context) {
      const Context = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Context) return false;
      context = new Context();
    }
    // iOS only unlocks audio when resume() runs synchronously inside the tap.
    if (context.state === "suspended") void context.resume();
    if (!buffer) {
      buffer = context.createBuffer(2, Math.ceil(DURATION * context.sampleRate), context.sampleRate);
      const [left, right] = renderRev(context.sampleRate);
      buffer.copyToChannel(left, 0);
      buffer.copyToChannel(right, 1);
    }
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    source.start();
    return true;
  }

  function close() {
    void context?.close();
    context = null;
    buffer = null;
  }

  return { play, close, duration: DURATION };
}
