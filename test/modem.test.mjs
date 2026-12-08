// modem.js: a Hayes 1200 baud modem, and the BBS it can call, here a pretend socket.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createModem, BBS_NUMBER, CHARS_PER_SECOND } from "../modem.js";
import { createBasic } from "../basic.js";

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const QUICK = { dial: () => 30, handshake: () => 30, ring: () => 30 };

// A BBS that says hello when the call opens and keeps what it is sent.
class FakeBbs {
  constructor(hello = "HELLO\r\n") { this.got = ""; setTimeout(() => { this.onopen?.(); this.onmessage?.({ data: hello }); }, 5); }
  send(ch) { this.got += ch; }
  close() { this.closed = true; }
  hangUp() { this.onclose?.(); }
}

function setup({ hello, connect } = {}) {
  let heard = "", socket = null, connects = 0;
  const modem = createModem({
    connect: connect ?? (() => { connects++; return (socket = new FakeBbs(hello)); }),
    receive: (ch) => { heard += ch; }, sound: QUICK,
  });
  const type = (text) => { for (const ch of text) modem.write(ch); };
  return { modem, type, heard: () => heard, socket: () => socket, connects: () => connects };
}

test("in command state the modem echoes, and AT answers OK", () => {
  const { type, heard } = setup();
  type("AT\r");
  assert.equal(heard(), "AT\r\r\nOK\r\n");
});

test("dialling the BBS: CONNECT 1200, then what it sends, and keys go to it", async () => {
  const { modem, type, heard, socket } = setup();
  type(`ATDT ${BBS_NUMBER.slice(0, 3)}-${BBS_NUMBER.slice(3)}\r`);
  assert.equal(modem.state, "dialing");
  await wait(250);
  assert.equal(modem.state, "online");
  assert.match(heard(), /\r\nCONNECT 1200\r\nHELLO\r\n$/);
  type("G\r");
  assert.equal(socket().got, "G\r");
});

test("what the BBS sends comes out at 1200 baud, 120 characters a second", async () => {
  const { type, heard } = setup({ hello: "X".repeat(240) });
  type(`ATDT${BBS_NUMBER}\r`);
  await wait(100);
  const start = heard().length;
  await wait(1000);
  const got = heard().length - start;
  assert.ok(got > CHARS_PER_SECOND * 0.7 && got < CHARS_PER_SECOND * 1.3, `${got} characters in a second`);
});

test("the BBS hanging up is NO CARRIER, and the modem is back in command state", async () => {
  const { modem, type, heard, socket } = setup();
  type(`ATDT${BBS_NUMBER}\r`);
  await wait(150);
  socket().hangUp();
  await wait(50);
  assert.equal(modem.state, "command");
  assert.match(heard(), /HELLO\r\n\r\nNO CARRIER\r\n$/);
});

test("another number rings unanswered: NO CARRIER, and nothing is connected", async () => {
  const { modem, type, heard, connects } = setup();
  type("ATDT 555-1234\r");
  await wait(250);
  assert.equal(connects(), 0);
  assert.equal(modem.state, "command");
  assert.match(heard(), /NO CARRIER\r\n$/);
});

test("the BBS out of reach: NO CARRIER", async () => {
  const { modem, type, heard } = setup({ connect: () => { throw new Error("offline"); } });
  type(`ATDT${BBS_NUMBER}\r`);
  await wait(100);
  assert.equal(modem.state, "command");
  assert.match(heard(), /NO CARRIER\r\n$/);
});

test("a key while dialling gives up the call", async () => {
  const { modem, type, heard, socket } = setup();
  type(`ATDT${BBS_NUMBER}\r`);
  type("X");
  assert.equal(modem.state, "command");
  assert.ok(socket().closed);
  assert.match(heard(), /NO CARRIER\r\n$/);
});

test("+++ between a second's quiet holds the call; ATH hangs up", async () => {
  const { modem, type, heard, socket } = setup();
  type(`ATDT${BBS_NUMBER}\r`);
  await wait(1100);
  type("+++");
  await wait(1100);
  assert.equal(modem.state, "held");
  assert.match(heard(), /\r\nOK\r\n$/);
  type("ATH\r");
  assert.equal(modem.state, "command");
  assert.ok(socket().closed);
});

test("RUN BBS: the card's commands from PRINT, the call, and back after CTRL-A Q", async () => {
  let socket = null;
  const modem = createModem({ connect: () => (socket = new FakeBbs("WELCOME\r\n")), receive: (ch) => b.receive(ch), sound: QUICK });
  const b = createBasic({ serial: (ch) => modem.write(ch), pace: true });
  b.submit("RUN BBS");
  await wait(400);
  assert.equal(b.mode, "terminal");
  assert.equal(modem.state, "online");
  assert.match(b.screen().text, /DIALING 555-1983\.\.\.\n\nCONNECT 1200\nWELCOME$/);
  for (const ch of "G\r") b.type(ch);
  assert.equal(socket.got, "G\r");
  for (const ch of "\x01Q\r") b.type(ch);        // the call still up: the program hangs it up
  assert.equal(socket.got, "G\r");               // Ctrl-A Q goes to the card, not down the line
  for (let i = 0; i < 60 && b.mode !== "ready"; i++) await wait(100);
  assert.equal(b.mode, "ready");
  assert.equal(modem.state, "command");
  assert.ok(socket.closed);
  assert.match(b.screen().text, /BYE\.\n$/);
});

test("IN#2 and CTRL-A at the prompt: APPLE SSC:, and T is Terminal Mode", () => {
  const sent = [];
  const b = createBasic({ serial: (ch) => sent.push(ch) });
  assert.equal(b.commandChar(), false);          // no IN#2: Ctrl-A is nothing to the card
  b.submit("IN#2");
  assert.doesNotMatch(b.screen().text, /ERROR/);
  assert.ok(b.commandChar());
  assert.equal(b.screen().prompt, "APPLE SSC:");
  b.submit("T");
  assert.equal(b.mode, "terminal");
  for (const ch of "AT\r") b.type(ch);
  assert.equal(sent.join(""), "AT\r");
  for (const ch of "\r\nOK\r\n") b.receive(ch);
  assert.match(b.screen().text, /\nOK$/);
  for (const ch of "\x01E E\r") b.type(ch);       // half duplex: the keys are shown here too
  b.type("Z");
  assert.match(b.screen().prompt, /Z$/);
  for (const ch of "\x01Q\r") b.type(ch);
  assert.equal(b.mode, "ready");
  b.submit("IN#0");
  assert.equal(b.commandChar(), false);
});

test("RUN BBS: the BBS hanging up brings the caller back to ] without CTRL-A Q", async () => {
  let socket = null;
  const modem = createModem({ connect: () => (socket = new FakeBbs("WELCOME\r\n")), receive: (ch) => b.receive(ch),
    onHangUp: () => b.carrierLost(), sound: QUICK });
  const b = createBasic({ serial: (ch) => modem.write(ch), pace: true });
  b.submit("RUN BBS");
  await wait(400);
  assert.equal(b.mode, "terminal");
  socket.hangUp();                               // H at the BBS menu: it says goodbye and hangs up
  for (let i = 0; i < 60 && b.mode !== "ready"; i++) await wait(100);
  assert.equal(b.mode, "ready");
  assert.match(b.screen().text, /NO CARRIER\n\nBYE\.\n$/);
});

test("Terminal Mode begun by hand stays after NO CARRIER, to dial again", async () => {
  const modem = createModem({ connect: () => new FakeBbs(), receive: (ch) => b.receive(ch),
    onHangUp: () => b.carrierLost(), sound: QUICK });
  const b = createBasic({ serial: (ch) => modem.write(ch) });
  b.submit("IN#2"); b.commandChar(); b.submit("T");
  for (const ch of "ATDT 555-0000\r") b.type(ch);
  await wait(250);
  assert.match(b.screen().text, /NO CARRIER$/);
  assert.equal(b.mode, "terminal");
});
