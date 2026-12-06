// A Hayes-compatible 1200 baud modem on the Super Serial Card's cable. It
// takes the characters the card sends and gives back what the modem says,
// and, once a call is through, what the far end sends.
//
// Command state: the modem echoes what it is sent, and a line starting AT is a
// command when Return ends it:
//   ATDT 555-1983  dial (T tone, P pulse; spaces, dashes and brackets ignored)
//   ATH            hang up            ATO   back on line after +++
//   ATZ            reset              anything else: OK
// It answers with the Smartmodem's words, each on a line of its own:
// OK, CONNECT 1200, NO CARRIER, ERROR. Any key while it dials gives up the call.
// On line, a second's quiet, +++, and another second's quiet bring it back to
// command state with the call held.
//
// The one number that answers is the BBS's (BBS_NUMBER): the call is a
// WebSocket (connect()), and what the BBS sends comes out at 1200 bits a
// second, ten bits a character: 120 characters a second. Any other number
// rings and is never answered.
//
// sound: { dial(digits) -> ms to dial and ring, handshake() -> ms of carrier
// tones, ring() -> ms of a ring, stop() } plays the modem's speaker; without
// it the calls are silent but take the same time. onHangUp() is called after
// each NO CARRIER: the call over, or never made.
export const BBS_NUMBER = "5551983";
export const CHARS_PER_SECOND = 120;
const GUARD_MS = 1000;
const UNANSWERED_RINGS = 3;

export function createModem({
  connect, receive, onHangUp = () => {}, sound = {}, setTimer = setTimeout, clearTimer = clearTimeout,
  now = () => performance.now(),
} = {}) {
  let state = "command";         // command | dialing | online | held (command state, call up)
  let line = "";                 // the command being typed
  let socket = null;
  let timers = [];
  let incoming = [];             // characters from the far end still to go out at 1200 baud
  let drainTimer = null, drainFrom = 0;
  let lastWrite = -Infinity, pluses = 0, guardTimer = null;

  const later = (ms, fn) => { const id = setTimer(() => { timers = timers.filter((t) => t !== id); fn(); }, ms); timers.push(id); return id; };
  const cancelTimers = () => { for (const id of timers) clearTimer(id); timers = []; };
  const say = (text) => { for (const ch of text) receive(ch); };
  const result = (word) => say(`\r\n${word}\r\n`);

  function drain() {
    drainTimer = null;
    if (state !== "online") return;
    // Each character's time is counted from the last one's, so a late timer
    // sends the ones it owes and the rate holds.
    let due = Math.floor(((now() - drainFrom) * CHARS_PER_SECOND) / 1000);
    while (due-- > 0 && incoming.length) { receive(incoming.shift()); drainFrom += 1000 / CHARS_PER_SECOND; }
    if (incoming.length) drainTimer = setTimer(drain, 1000 / CHARS_PER_SECOND);
  }
  function fromFarEnd(text) {
    if (state !== "online" && state !== "dialing") return;    // held: lost, as the line had it
    incoming.push(...String(text));
    if (state === "online" && !drainTimer) { drainFrom = now(); drainTimer = setTimer(drain, 1000 / CHARS_PER_SECOND); }
  }
  function dropSocket() {
    const s = socket;
    socket = null;
    if (s) { s.onopen = s.onmessage = s.onclose = s.onerror = null; try { s.close(); } catch {} }
  }
  // The call ends: the far end hung up, or never answered.
  function noCarrier() {
    const wasOnline = state === "online" || state === "held";
    cancelTimers();
    dropSocket();
    sound.stop?.();
    const flushAndSay = () => {
      if (incoming.length && state === "online") { drainTimer ??= setTimer(drain, 10); later(20, flushAndSay); return; }
      incoming = [];
      state = "command";
      line = "";
      result("NO CARRIER");
      onHangUp();
    };
    if (wasOnline) flushAndSay(); else { incoming = []; state = "command"; line = ""; result("NO CARRIER"); onHangUp(); }
  }

  function dial(number) {
    const digits = number.replace(/[^0-9*#]/g, "");
    state = "dialing";
    incoming = [];
    const dialMs = sound.dial?.(digits) ?? 2000 + digits.length * 140;
    if (digits !== BBS_NUMBER) {
      // It rings, and nobody picks up.
      let rings = 0;
      const ring = () => {
        if (rings++ >= UNANSWERED_RINGS) { noCarrier(); return; }
        later(sound.ring?.() ?? 6000, ring);
      };
      later(dialMs, ring);
      return;
    }
    let open = false, toned = false;
    const through = () => {
      if (!open || !toned || state !== "dialing") return;
      sound.stop?.();
      state = "online";
      result("CONNECT 1200");
      drainFrom = now();
      if (incoming.length && !drainTimer) drainTimer = setTimer(drain, 1000 / CHARS_PER_SECOND);
    };
    try {
      socket = connect();
    } catch {
      socket = null;
    }
    if (socket) {
      socket.onopen = () => { open = true; through(); };
      socket.onmessage = (event) => fromFarEnd(event.data);
      socket.onclose = socket.onerror = () => { if (state === "dialing") { open = false; socket = null; } else noCarrier(); };
    }
    later(dialMs, () => {
      // Answered only if the line is up by the time it has rung: else no carrier.
      if (!socket) { noCarrier(); return; }
      later(sound.handshake?.() ?? 1800, () => { toned = true; if (!open) later(4000, () => { if (state === "dialing") noCarrier(); }); through(); });
    });
  }

  function command(text) {
    const at = text.trim().toUpperCase();
    if (!at.startsWith("AT")) return;                    // not for the modem
    let rest = at.slice(2).replace(/\s+/g, "");
    if (rest.startsWith("D")) { dial(rest.slice(1).replace(/^[TP]/, "")); return; }
    while (rest) {
      const m = /^([A-Z&])(\d*)/.exec(rest);
      if (!m) { result("ERROR"); return; }
      rest = rest.slice(m[0].length);
      if (m[1] === "D") { dial(rest.replace(/^[TP]/, "")); return; }
      if (m[1] === "H") { if (socket) { dropSocket(); incoming = []; } state = "command"; }
      if (m[1] === "Z") { hangup(); }
      if (m[1] === "O") {
        if (state !== "held") { result("NO CARRIER"); return; }
        state = "online";
        result("CONNECT 1200");
        return;
      }
    }
    result("OK");
  }

  // A character from the card.
  function write(ch) {
    const t = now();
    if (state === "dialing") { noCarrier(); return; }   // a key gives up the call
    if (state === "online") {
      // +++ after a second's quiet, then another second's quiet: command state.
      if (ch === "+" && (pluses > 0 || t - lastWrite >= GUARD_MS) && pluses < 3) {
        pluses++;
        clearTimer(guardTimer);
        if (pluses === 3) guardTimer = setTimer(() => { if (state === "online" && pluses === 3) { state = "held"; line = ""; result("OK"); } pluses = 0; }, GUARD_MS);
      } else {
        pluses = 0;
        clearTimer(guardTimer);
      }
      lastWrite = t;
      try { socket?.send(ch); } catch {}
      return;
    }
    lastWrite = t;
    // Command state: echo, and Return ends the command.
    if (ch === "\r" || ch === "\n") { receive("\r"); const text = line; line = ""; command(text); return; }
    if (ch === "\b" || ch === "\x7f") { if (line) { line = line.slice(0, -1); receive("\b"); } return; }
    if (ch < " ") return;
    line += ch;
    receive(ch);
  }

  // Off the line at once, without a word (the machine was reset).
  function hangup() {
    cancelTimers();
    clearTimer(drainTimer); drainTimer = null;
    clearTimer(guardTimer); pluses = 0;
    dropSocket();
    sound.stop?.();
    incoming = [];
    line = "";
    state = "command";
  }

  return { write, hangup, get state() { return state; } };
}
