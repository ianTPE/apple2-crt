// The machine's sounds, made with Web Audio: the boot (the Autostart ROM's
// beep and the Disk II), the speaker clicks a program makes with
// PEEK(-16336), and the bell, CHR$(7).
let audioCtx = null, bootAudioNodes = [];

export function stopBootAudio() {
  for (const node of bootAudioNodes) { try { node.stop(); } catch {} }
  bootAudioNodes = [];
}

// Synthesise the 1 kHz Autostart ROM beep, 300 RPM floppy spindle hum,
// SA-390 Track-0 head recalibrate chatter, and DOS / HELLO track-seek steps.
export function playBootAudio({ cold = true } = {}) {
  stopBootAudio();
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    audioCtx ??= new Ctx();
    if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
    const t0 = audioCtx.currentTime;
    const track = (node) => (bootAudioNodes.push(node), node);
    const stepClick = (when, strength = 0.05, pitch = 195) => {
      const osc = track(audioCtx.createOscillator());
      const gain = audioCtx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(pitch, when);
      osc.frequency.exponentialRampToValueAtTime(75, when + 0.004);
      gain.gain.setValueAtTime(strength, when);
      gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.0045);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(when);
      osc.stop(when + 0.005);
    };
    let driveStart = t0 + 0.06;
    const driveDuration = 5.80;
    if (cold) {
      const beepAt = t0 + 0.30;
      const osc = track(audioCtx.createOscillator());
      const filter = audioCtx.createBiquadFilter();
      const gain = audioCtx.createGain();
      osc.type = "square";
      osc.frequency.setValueAtTime(1000, beepAt);
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(2600, beepAt);
      gain.gain.setValueAtTime(0.055, beepAt);
      gain.gain.setValueAtTime(0.055, beepAt + 0.095);
      gain.gain.exponentialRampToValueAtTime(0.0001, beepAt + 0.105);
      osc.connect(filter).connect(gain).connect(audioCtx.destination);
      osc.start(beepAt);
      osc.stop(beepAt + 0.11);
      driveStart = beepAt + 0.15;
    }
    // Subtle 300 RPM Disk II spindle motor hum while the red IN USE lamp would be lit.
    const spindle = track(audioCtx.createOscillator());
    const spindleFilter = audioCtx.createBiquadFilter();
    const spindleGain = audioCtx.createGain();
    spindle.type = "sawtooth";
    spindle.frequency.setValueAtTime(98, driveStart);
    spindleFilter.type = "lowpass";
    spindleFilter.frequency.setValueAtTime(240, driveStart);
    spindleGain.gain.setValueAtTime(0.0001, driveStart);
    spindleGain.gain.linearRampToValueAtTime(0.011, driveStart + 0.12);
    spindleGain.gain.setValueAtTime(0.011, driveStart + driveDuration - 0.08);
    spindleGain.gain.exponentialRampToValueAtTime(0.0001, driveStart + driveDuration);
    spindle.connect(spindleFilter).connect(spindleGain).connect(audioCtx.destination);
    spindle.start(driveStart);
    spindle.stop(driveStart + driveDuration + 0.02);

    // Track-0 recalibrate chatter (~36 rapid stepper pulses against the stop).
    for (let i = 0; i < 36; i++) stepClick(driveStart + i * 0.0048, 0.052, 185 + (i % 4) * 18);
    // Tracks 0 -> 1 -> 2 reading DOS 3.3 into high RAM.
    for (const dt of [0.62, 1.15, 1.68]) stepClick(driveStart + dt, 0.042, 210);
    // Seek across to Track 17 (VTOC / catalog) and locate HELLO.
    for (let i = 0; i < 14; i++) stepClick(driveStart + 2.20 + i * 0.016, 0.036, 205 + (i % 2) * 20);
    stepClick(driveStart + 2.82, 0.040, 215);
    // BLOAD LOADER.OBJ0, then step across tracks reading INTBASIC into upper RAM.
    for (let i = 0; i < 5; i++) stepClick(driveStart + 3.30 + i * 0.018, 0.036, 210);
    for (const dt of [3.95, 4.35, 4.75, 5.15, 5.52]) stepClick(driveStart + dt, 0.040, 218);
  } catch {}
}

// PEEK(-16336) clicks the speaker. The BASIC times each click in the
// machine's milliseconds; here they become a square wave, scheduled from a
// base time so the pitch holds, and the BASIC waits while the sound is
// more than 0.1 s ahead, so a program with sound runs at the old pace.
// The BASIC hands the clicks over every 50 ms or so; the cone stays where the
// last click left it until the next (the next batch's first buffer cuts the
// last one's tail where it starts), and lets go 50 ms after the last click.
let speakerBase = null, speakerNodes = [];
let speakerLevel = -0.06, speakerLast = null, speakerLastMs = -Infinity;
// resync: the machine's clock jumped against the wall clock (fast disk ran
// ahead), so the clicks start over from now, not seconds ahead.
export function speakerClicks(times, resync = false) {
  // Before anything can return: a resync must not be lost while the sound is
  // not yet allowed to play.
  if (resync) { speakerBase = null; speakerLast = null; }
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return 0;
  audioCtx ??= new Ctx();
  if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
  // Not allowed to play yet (no click or key so far): no sound, and no waiting.
  if (audioCtx.state !== "running") return 0;
  const now = audioCtx.currentTime, rate = audioCtx.sampleRate;
  // Behind (the machine stalled), or far ahead (its clock got ahead of the
  // sound's, with nothing now waiting on the sound to hold it back): start
  // over from here.
  if (speakerBase === null || speakerBase + times[0] / 1000 < now + 0.02 || speakerBase + times[0] / 1000 > now + 0.25) {
    speakerBase = now + 0.05 - times[0] / 1000;
    speakerLast = null;                    // fell behind: start over from here
  }
  // A gap of over 50 ms ends a run of clicks; each run is one buffer.
  let first = 0;
  for (let k = 1; k <= times.length; k++) {
    if (k < times.length && times[k] - times[k - 1] <= 50) continue;
    const run = times.slice(first, k);
    first = k;
    const start = speakerBase + run[0] / 1000;
    if (speakerLast && run[0] - speakerLastMs <= 50) { try { speakerLast.stop(start); } catch {} }
    // Each click moves the cone; held 50 ms past the last, then let go over 10 ms.
    const length = Math.ceil(((run.at(-1) - run[0]) / 1000 + 0.06) * rate);
    const buffer = audioCtx.createBuffer(1, length, rate);
    const samples = buffer.getChannelData(0);
    let next = 0;
    for (let i = 0; i < length; i++) {
      const t = run[0] + (i / rate) * 1000;
      while (next < run.length && run[next] <= t) { speakerLevel = -speakerLevel; next++; }
      const idle = t - run.at(-1);
      samples[i] = speakerLevel * (idle > 50 ? Math.max(0, 1 - (idle - 50) / 10) : 1);
    }
    const source = audioCtx.createBufferSource();
    source.buffer = buffer;
    source.connect(audioCtx.destination);
    source.start(start);
    speakerLast = source; speakerLastMs = run.at(-1);
    source.onended = () => { speakerNodes = speakerNodes.filter((n) => n !== source); };
    speakerNodes.push(source);
  }
  const ahead = speakerBase + times.at(-1) / 1000 - now;
  return Math.max(0, Math.round((ahead - 0.1) * 1000));
}
export function silenceSpeaker() {
  for (const node of speakerNodes) { try { node.stop(); } catch {} }
  speakerNodes = [];
  speakerBase = null; speakerLast = null; speakerLastMs = -Infinity; speakerLevel = -0.06;
}

// CHR$(7) / CALL -198: the Apple II speaker's ~1 kHz, 0.1 s beep.
export function speakerBeep() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    audioCtx ??= new Ctx();
    if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
    const t = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = "square";
    osc.frequency.setValueAtTime(1000, t);
    gain.gain.setValueAtTime(0.05, t);
    gain.gain.setValueAtTime(0.05, t + 0.095);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.105);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(t);
    osc.stop(t + 0.11);
  } catch {}
}

// The modem's speaker, on until the call is through: the dial tone, the
// number in touch tones, the ring back, and the answering modem's carrier.
// All of it through a telephone line's band, about 300-3400 Hz.
// The North American tones: dial tone 350 + 440 Hz, ring back 440 + 480 Hz
// (2 s on, 4 s off), the touch-tone pairs, and Bell 212A's answer tone,
// 2225 Hz, then the two modems' scrambled carriers before CONNECT.
let modemNodes = [];
const DTMF = { 1: [697, 1209], 2: [697, 1336], 3: [697, 1477], 4: [770, 1209], 5: [770, 1336], 6: [770, 1477],
  7: [852, 1209], 8: [852, 1336], 9: [852, 1477], "*": [941, 1209], 0: [941, 1336], "#": [941, 1477] };
function modemLine() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  audioCtx ??= new Ctx();
  if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
  const low = audioCtx.createBiquadFilter(), high = audioCtx.createBiquadFilter();
  high.type = "highpass"; high.frequency.value = 300;
  low.type = "lowpass"; low.frequency.value = 3400;
  high.connect(low).connect(audioCtx.destination);
  return high;
}
// Tones from start for length seconds (from now), at a quiet level.
function tones(line, freqs, start, length, level = 0.03) {
  const t = audioCtx.currentTime + start;
  const gain = audioCtx.createGain();
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.linearRampToValueAtTime(level, t + 0.008);
  gain.gain.setValueAtTime(level, t + length - 0.008);
  gain.gain.linearRampToValueAtTime(0.0001, t + length);
  gain.connect(line);
  for (const f of freqs) {
    const osc = audioCtx.createOscillator();
    osc.frequency.value = f;
    osc.connect(gain);
    osc.start(t);
    osc.stop(t + length + 0.01);
    modemNodes.push(osc);
  }
}
const DIAL_TONE = 1.0, DIGIT = 0.07, GAP = 0.07, BEFORE_RING = 1.2, RING = 2, AFTER_RING = 4;
// Dial: returns the milliseconds until the far end would answer (one ring).
export function modemDial(digits) {
  const ms = (DIAL_TONE + digits.length * (DIGIT + GAP) + BEFORE_RING + RING + 1) * 1000;
  try {
    const line = modemLine();
    if (!line) return ms;
    tones(line, [350, 440], 0, DIAL_TONE);
    let at = DIAL_TONE + 0.1;
    for (const d of digits) { if (DTMF[d]) tones(line, DTMF[d], at, DIGIT, 0.04); at += DIGIT + GAP; }
    tones(line, [440, 480], at + BEFORE_RING, RING, 0.02);
  } catch {}
  return ms;
}
// One more ring back, for a number nobody answers.
export function modemRing() {
  try { const line = modemLine(); if (line) tones(line, [440, 480], AFTER_RING, RING, 0.02); } catch {}
  return (AFTER_RING + RING) * 1000;
}
// The answering modem's 2225 Hz, then both carriers' hiss: returns its milliseconds.
export function modemHandshake() {
  try {
    const line = modemLine();
    if (!line) return 2000;
    tones(line, [2225], 0, 0.7, 0.03);
    // Scrambled data on the two carriers: noise in each modem's band.
    const t = audioCtx.currentTime + 0.75, length = 1.2;
    const buffer = audioCtx.createBuffer(1, Math.ceil(length * audioCtx.sampleRate), audioCtx.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    for (const [f, q] of [[1200, 2.5], [2400, 2.5]]) {
      const source = audioCtx.createBufferSource(), band = audioCtx.createBiquadFilter(), gain = audioCtx.createGain();
      source.buffer = buffer;
      band.type = "bandpass"; band.frequency.value = f; band.Q.value = q;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.09, t + 0.03);
      gain.gain.setValueAtTime(0.09, t + length - 0.03);
      gain.gain.linearRampToValueAtTime(0.0001, t + length);
      source.connect(band).connect(gain).connect(line);
      source.start(t);
      source.stop(t + length + 0.01);
      modemNodes.push(source);
    }
  } catch {}
  return 2000;
}
export function stopModemAudio() {
  for (const node of modemNodes) { try { node.stop(); } catch {} }
  modemNodes = [];
}

// The Disk II's front lever and 5.25" jacket when swapping disks:
// opening the plastic latch, the sleeve sliding in or popping out, and the
// lever clamping the hub cone down as it shuts.
export function diskSwapSound(phase) {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    audioCtx ??= new Ctx();
    if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
    if (audioCtx.state !== "running") return;
    const t = audioCtx.currentTime;
    const click = (at, fromHz, toHz, dur, peak) => {
      const osc = audioCtx.createOscillator(), gain = audioCtx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(fromHz, at);
      osc.frequency.exponentialRampToValueAtTime(toHz, at + dur);
      gain.gain.setValueAtTime(peak, at);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + dur);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(at);
      osc.stop(at + dur + 0.004);
    };
    const rustle = (at, dur, freq, q, peak) => {
      const len = Math.max(1, Math.ceil(dur * audioCtx.sampleRate));
      const buf = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      const src = audioCtx.createBufferSource(), band = audioCtx.createBiquadFilter(), gain = audioCtx.createGain();
      src.buffer = buf;
      band.type = "bandpass"; band.frequency.value = freq; band.Q.value = q;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.linearRampToValueAtTime(peak, at + Math.min(0.012, dur * 0.25));
      gain.gain.exponentialRampToValueAtTime(0.0001, at + dur);
      src.connect(band).connect(gain).connect(audioCtx.destination);
      src.start(at);
      src.stop(at + dur + 0.005);
    };
    if (phase === "open") {
      click(t, 460, 175, 0.015, 0.030);
      rustle(t, 0.010, 2000, 3.0, 0.015);
    } else if (phase === "eject") {
      click(t, 230, 110, 0.018, 0.018);
      rustle(t + 0.01, 0.09, 1150, 1.8, 0.010);
    } else if (phase === "insert") {
      rustle(t, 0.11, 980, 1.8, 0.009);
      click(t + 0.13, 155, 62, 0.022, 0.026);   // jacket seats against the SA-390 back stop
    } else if (phase === "close") {
      click(t, 205, 76, 0.024, 0.036);          // hub cone clamp
      click(t + 0.014, 590, 185, 0.013, 0.030); // lever catch
      rustle(t + 0.012, 0.010, 1700, 3.2, 0.018);
    }
  } catch {}
}
