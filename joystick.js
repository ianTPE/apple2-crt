// The Apple's game controls: the mouse as the paddles, or a gamepad as the joystick.
import { show } from "./status.js";

// The paddles as basic.js reads them: { paddle: [4 values], buttons: [3] }.
// grabAlt says when Alt (the buttons) shouldn't reach the browser's menus.
// glassAt(x, y): where a page position is on the screen's glass, [0-1, 0-1],
// or null off the monitor (crt.js); without it, the whole window.
export function createJoystick({ grabAlt = () => false, glassAt = (x, y) => [x / innerWidth, y / innerHeight] } = {}) {
  // The game paddles: the pointer across and down the screen gives PDL(0) and
  // PDL(1), 0-255; the mouse button or left Alt is button 0 (Open Apple),
  // right Alt button 1 (Solid Apple), for PEEK(-16287) and PEEK(-16286).
  // Off the monitor (on RESET or the drive) or out of the window, the stick
  // is let go and rests at 127, as an Apple joystick did. A game such as Math
  // Man reads the keyboard only while the stick rests: with the pointer left
  // by RESET counting as pushed right, Z chose X's game.
  const pad = { x: 127, y: 127, mouse: false, leftAlt: false, rightAlt: false };
  window.addEventListener("pointermove", (e) => {
    const at = glassAt(e.clientX, e.clientY);
    [pad.x, pad.y] = at ? [at[0] * 255, at[1] * 255] : [127, 127];
  }, { capture: true });
  document.documentElement.addEventListener("pointerleave", () => { pad.x = pad.y = 127; });
  window.addEventListener("pointerdown", (e) => { if (e.button === 0) pad.mouse = true; }, { capture: true });
  window.addEventListener("pointerup", (e) => { if (e.button === 0) pad.mouse = false; }, { capture: true });
  for (const type of ["keydown", "keyup"]) {
    window.addEventListener(type, (e) => {
      if (e.code === "AltLeft") pad.leftAlt = type === "keydown";
      else if (e.code === "AltRight") pad.rightAlt = type === "keydown";
      else return;
      if (grabAlt()) e.preventDefault(); // no menu bar while a game reads it
    }, { capture: true });
  }
  window.addEventListener("blur", () => { pad.mouse = pad.leftAlt = pad.rightAlt = false; });

  // A gamepad, when one is plugged in, is the Apple joystick instead of the
  // mouse: the left stick (or the d-pad, pushed all the way) gives PDL(0)
  // and PDL(1), centred at 127 as an Apple joystick rests; A (or the lower
  // face button) is button 0, B button 1. Browsers show a gamepad only once
  // a button on it is pressed with the page open. It is read once a frame:
  // a game reads the paddles hundreds of times in one.
  const stick = { on: false, x: 127, y: 127, b0: false, b1: false };
  // Centre 127 as PDL() reads it; full left or up 0; full right or down 337,
  // past PREAD's 255, as a real stick's timer ran (see basic.js's io).
  const FULL = 337;
  const axis = (v) => { v = Math.abs(v) < 0.15 ? 0 : v; return Math.round(v < 0 ? 127 * (1 + v) : 127 + v * (FULL - 127)); };
  function pollStick() {
    const g = [...(navigator.getGamepads?.() ?? [])].find((p) => p?.connected);
    stick.on = Boolean(g);
    if (g) {
      const held = (i) => Boolean(g.buttons[i]?.pressed);
      stick.x = Math.max(0, Math.min(FULL, held(14) ? 0 : held(15) ? FULL : axis(g.axes[0] ?? 0)));
      stick.y = Math.max(0, Math.min(FULL, held(12) ? 0 : held(13) ? FULL : axis(g.axes[1] ?? 0)));
      stick.b0 = held(0) || held(2);
      stick.b1 = held(1) || held(3);
      requestAnimationFrame(pollStick);
    }
  }
  window.addEventListener("gamepadconnected", (e) => {
    show("joystick", `${e.gamepad.id} (left stick or d-pad; A and B are buttons 0 and 1)`);
    if (!stick.on) pollStick();
  });
  window.addEventListener("gamepaddisconnected", () => {
    show("joystick", "the mouse (gamepad unplugged)");
    pollStick();
  });
  return () => (stick.on
    ? { paddle: [stick.x, stick.y, 0, 0], buttons: [stick.b0 || pad.leftAlt, stick.b1 || pad.rightAlt, false] }
    : { paddle: [pad.x, pad.y, 0, 0], buttons: [pad.mouse || pad.leftAlt, pad.rightAlt, false] });
}
