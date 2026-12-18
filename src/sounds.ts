// Squeak and snore, synthesized with Web Audio: no sound files to ship or license.

let audio: AudioContext | null = null;
let sleepTimer = 0;

function context() {
  audio ??= new AudioContext();
  if (audio.state === "suspended") audio.resume();
  // A running context keeps the audio thread busy even in silence; suspend once the sound is over.
  clearTimeout(sleepTimer);
  sleepTimer = setTimeout(() => audio?.suspend(), 3000);
  return audio;
}

/** Envelope: rise to `peak` over `attack` s, fall to silence by `end` s. */
function envelope(ac: AudioContext, t: number, peak: number, attack: number, end: number) {
  const gain = ac.createGain();
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(peak, t + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + end);
  gain.connect(ac.destination);
  return gain;
}

/** A short rubber-toy squeak, a little different each time. */
export function squeak() {
  const ac = context();
  const t = ac.currentTime;
  const base = 900 + Math.random() * 300;
  const osc = ac.createOscillator();
  osc.type = "triangle";
  osc.frequency.setValueAtTime(base, t);
  osc.frequency.exponentialRampToValueAtTime(base * 1.8, t + 0.05);
  osc.frequency.exponentialRampToValueAtTime(base * 1.2, t + 0.16);
  osc.connect(envelope(ac, t, 0.12, 0.015, 0.18));
  osc.start(t);
  osc.stop(t + 0.2);
}

/** One soft snore: a low, breathy in-breath that swells and fades. */
export function snore() {
  const ac = context();
  const t = ac.currentTime;
  const seconds = 1.4;
  const noise = ac.createBuffer(1, ac.sampleRate * seconds, ac.sampleRate);
  const data = noise.getChannelData(0);
  let brown = 0; // brown noise: deeper and softer than white
  for (let i = 0; i < data.length; i++) {
    brown = (brown + 0.02 * (Math.random() * 2 - 1)) / 1.02;
    data[i] = brown * 3.5;
  }
  const breath = ac.createBufferSource();
  breath.buffer = noise;
  const filter = ac.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.value = 500;
  breath.connect(filter).connect(envelope(ac, t, 0.25, 0.7, seconds));

  const rumble = ac.createOscillator(); // the throaty part
  rumble.type = "sawtooth";
  rumble.frequency.value = 55;
  const muffle = ac.createBiquadFilter();
  muffle.type = "lowpass";
  muffle.frequency.value = 180;
  rumble.connect(muffle).connect(envelope(ac, t, 0.05, 0.7, seconds));

  breath.start(t);
  rumble.start(t);
  rumble.stop(t + seconds);
}
