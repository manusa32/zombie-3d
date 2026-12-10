// Sounds made in code with Web Audio, so there is nothing to load. The audio
// context is created and resumed on a press, the one moment iOS allows sound.

let context = null;
let noise = null;
let ambience = null;

export function unlockAudio() {
  if (!context) {
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return;
    context = new Ctor();
    noise = context.createBuffer(1, context.sampleRate * 0.5, context.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }
  if (context.state === 'suspended') context.resume();
}

function burst(seconds, type, frequency, gain) {
  if (!context) return;
  const now = context.currentTime;
  const source = context.createBufferSource();
  source.buffer = noise;
  const filter = context.createBiquadFilter();
  filter.type = type;
  filter.frequency.value = frequency;
  const amp = context.createGain();
  amp.gain.setValueAtTime(gain, now);
  amp.gain.exponentialRampToValueAtTime(0.001, now + seconds);
  source.connect(filter).connect(amp).connect(context.destination);
  source.start(now, Math.random() * 0.3, seconds);
}

function tone(type, from, to, seconds, gain) {
  if (!context) return;
  const now = context.currentTime;
  const osc = context.createOscillator();
  osc.type = type;
  osc.frequency.setValueAtTime(from, now);
  osc.frequency.exponentialRampToValueAtTime(to, now + seconds);
  const amp = context.createGain();
  amp.gain.setValueAtTime(gain, now);
  amp.gain.exponentialRampToValueAtTime(0.001, now + seconds);
  osc.connect(amp).connect(context.destination);
  osc.start(now);
  osc.stop(now + seconds);
}

// One low thump of a heartbeat, starting at `at` on the audio clock.
function thud(at, gain, frequency) {
  const osc = context.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(frequency, at);
  osc.frequency.exponentialRampToValueAtTime(40, at + 0.14);
  const amp = context.createGain();
  amp.gain.setValueAtTime(0.0001, at);
  amp.gain.exponentialRampToValueAtTime(gain, at + 0.01);
  amp.gain.exponentialRampToValueAtTime(0.001, at + 0.16);
  osc.connect(amp).connect(context.destination);
  osc.start(at);
  osc.stop(at + 0.17);
}

/// A quiet, low wind that swells and fades, kept going for the whole game.
export function startAmbience() {
  if (!context || ambience) return;
  const source = context.createBufferSource();
  source.buffer = noise;
  source.loop = true;
  const filter = context.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 260;
  const gain = context.createGain();
  gain.gain.value = 0.05;
  const swell = context.createOscillator();
  swell.frequency.value = 0.09;
  const depth = context.createGain();
  depth.gain.value = 0.035;
  swell.connect(depth).connect(gain.gain);
  source.connect(filter).connect(gain).connect(context.destination);
  source.start();
  swell.start();
  ambience = { source, swell };
}

export function stopAmbience() {
  if (!ambience) return;
  ambience.source.stop();
  ambience.swell.stop();
  ambience = null;
}

// A short echo from the walls of the town: a feedback delay, quieter each repeat.
let echo = null;
function ensureEcho() {
  if (echo || !context) return echo;
  const delay = context.createDelay(1);
  delay.delayTime.value = 0.23;
  const feedback = context.createGain();
  feedback.gain.value = 0.38;
  const filter = context.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 1400;
  const out = context.createGain();
  out.gain.value = 0.5;
  delay.connect(filter).connect(feedback).connect(delay);
  filter.connect(out).connect(context.destination);
  echo = delay;
  return echo;
}

// A gunshot: a sharp crack, a low body of boom, a whip of air, then the echo.
function gunshot(gain) {
  burst(0.05, 'highpass', 2800, gain * 0.9);
  burst(0.35, 'lowpass', 900, gain);
  tone('sine', 120, 38, 0.3, gain * 0.7);
  const send = ensureEcho();
  if (send) {
    const now = context.currentTime;
    const source = context.createBufferSource();
    source.buffer = noise;
    const amp = context.createGain();
    amp.gain.setValueAtTime(gain * 0.5, now);
    amp.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    source.connect(amp).connect(send);
    source.start(now, Math.random() * 0.3, 0.22);
  }
}

export const sfx = {
  shoot() {
    gunshot(0.9);
  },
  // The machine gun: a hard, short crack with a heavy body behind it, made to be
  // heard a dozen times a second without turning into one long roar.
  mg() {
    burst(0.05, 'highpass', 2400, 0.7);
    burst(0.18, 'lowpass', 700, 0.55);
    tone('sine', 110, 45, 0.12, 0.35);
  },
  // The shotgun: a wider, heavier blast than the machine gun's, and the pump after it.
  shotgun() {
    gunshot(1.1);
    burst(0.4, 'lowpass', 500, 1.1);
    tone('sine', 95, 28, 0.35, 0.9);
  },
  pump() {
    burst(0.05, 'bandpass', 1500, 0.4);
    tone('square', 360, 200, 0.07, 0.09);
  },
  // A card taken between the waves, and the goggles coming on.
  upgrade() {
    tone('triangle', 440, 880, 0.22, 0.2);
    tone('sine', 660, 1320, 0.3, 0.12);
  },
  goggles() {
    tone('sine', 280, 1240, 0.5, 0.18);
    burst(0.25, 'highpass', 2200, 0.18);
  },
  // The thing that comes every fifth wave, heard all over the town.
  boss() {
    tone('sawtooth', 72, 38, 1.2, 0.45);
    burst(0.7, 'lowpass', 260, 0.5);
  },
  // The bolt: the metal click after a shot as the next round is chambered.
  bolt() {
    burst(0.02, 'highpass', 4500, 0.35);
    tone('square', 1500, 900, 0.03, 0.05);
  },
  // A dry bolt-catch click, the sound of an empty magazine.
  dry() {
    burst(0.03, 'highpass', 3500, 0.3);
    tone('square', 900, 600, 0.04, 0.06);
  },
  // A mag coming out, then a mag going in and the bolt running home.
  magOut() {
    burst(0.06, 'bandpass', 1800, 0.35);
    tone('square', 700, 400, 0.08, 0.06);
  },
  magIn() {
    burst(0.05, 'bandpass', 1200, 0.45);
    tone('square', 500, 300, 0.07, 0.07);
  },
  // A body hit in flesh, not the air: a wet slap with a low thud behind it.
  flesh() {
    burst(0.09, 'bandpass', 700, 0.55);
    tone('sine', 180, 60, 0.12, 0.25);
  },
  // Cloth and skin taking a grab: a rustle, then a heavy hand landing.
  grab() {
    burst(0.18, 'bandpass', 2200, 0.25);
    tone('triangle', 140, 70, 0.18, 0.28);
  },
  // A sharp breath in, when the survivor is hit.
  gasp() {
    burst(0.35, 'bandpass', 1600, 0.2);
  },
  empty() {
    sfx.dry();
  },
  hit() {
    sfx.flesh();
  },
  kill() {
    tone('sawtooth', 220, 50, 0.25, 0.25);
    burst(0.1, 'lowpass', 700, 0.4);
  },
  hurt() {
    tone('sawtooth', 140, 55, 0.35, 0.3);
  },
  bite() {
    burst(0.12, 'bandpass', 600, 0.6);
    tone('sawtooth', 180, 90, 0.2, 0.2);
  },
  step() {
    burst(0.08, 'lowpass', 400, 0.35);
  },
  heartbeat() {
    if (!context) return;
    const now = context.currentTime;
    thud(now, 0.6, 90);
    thud(now + 0.24, 0.4, 80);
  },
  scream() {
    tone('sawtooth', 520, 880, 0.6, 0.12);
    tone('triangle', 780, 420, 0.7, 0.06);
  },
  groan() {
    tone('sawtooth', 110 + Math.random() * 40, 60, 1.1, 0.1);
  },
  pickup() {
    tone('sine', 660, 990, 0.2, 0.2);
  },
  wave() {
    tone('triangle', 330, 495, 0.45, 0.2);
  }
};
