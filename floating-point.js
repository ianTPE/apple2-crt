// Applesoft's floating point, for machine code that calls the ROM's own
// routines ($E2F2-$EFF1) the way Robotwar does: the same results as the ROM,
// bit for bit, in FAC ($9D-$A2), ARG ($A5-$AA), the rounding byte ($AC), the
// rest of page zero the ROM touches, the registers and the flags. Every entry
// here was checked against the IIe's ROM in the 6502 core, thousands of random
// and edge inputs each, with no difference (test/floating-point.test.mjs keeps
// known answers; the comparison itself needs the ROM, which isn't here).
//
// A number is five bytes in memory: an exponent (128 + the power of two, 0 for
// zero), then four bytes of mantissa, top bit first, whose top bit (always 1)
// is replaced by the sign. FAC and ARG hold it unpacked: exponent, the four
// mantissa bytes with the top bit back, and a sign byte ($00 or $FF).
//
// Errors go to Applesoft's error handler at $D412 with its code in X:
// $35 ILLEGAL QUANTITY, $45 OVERFLOW, $85 DIVISION BY ZERO.

// The ROM's numbers that its routines use (and Robotwar loads 1, √2/2 and
// 0.25 itself), as their exact values: each is a 32-bit mantissa times a power
// of two, so these decimals are those numbers exactly. They are Microsoft's
// choices (the polynomials' coefficients aren't the textbook series'), as the
// published Applesoft listings give them.
const CONSTANTS = [
  [0xe913, 1],
  [0xe92d, 0.7071067811921239],         // √2/2
  [0xe932, 1.4142135623842478],         // √2
  [0xe937, -0.5],
  [0xe93c, 0.6931471806019545],         // ln 2
  [0xea50, 10],
  [0xed0a, 99999999.90625],             // printing: below this, multiply by 10
  [0xed0f, 999999999.25],               // above this, divide by 10
  [0xed14, 1000000000],
  [0xee64, 0.5],
  [0xeedb, 1.4426950407214463],         // 1/ln 2
  // RND's multiplier and addend: four bytes apart, so each one's last byte is
  // the next one's first (the ROM's own overlap), and the addend's last byte
  // is the $20 of RND's first instruction.
  [0xefa6, 11879546.40625],
  [0xefaa, 3.927677783011063e-8],
  [0xf066, 1.5707963267341256],         // π/2
  [0xf06b, 6.2831853069365025],         // 2π
  [0xf070, 0.25],
];
// Polynomials: a count byte (terms - 1), then the coefficients, highest power first.
const POLYNOMIALS = [
  [0xe918, [0.43425594188738614, 0.5765845412388444, 0.9618007591925561, 2.8853900730609894]], // LOG
  [0xeee0, [0.00002149876370083348, 0.0001435231403661419, 0.0013422634824564739, 0.009614017013518605,
    0.05550512686022557, 0.24022638460155576, 0.6931471861898899, 1]],                          // EXP
  [0xf075, [-14.381390672177076, 42.00779712200165, -76.7041702568531, 81.605223685503,
    -41.34170210361481, 6.2831853069365025]],                                                    // SIN
];

// A number's five bytes (exact for these: no rounding is needed).
export function packFloat(v) {
  if (v === 0) return [0, 0, 0, 0, 0];
  let e = Math.floor(Math.log2(Math.abs(v))) + 1;
  let m = Math.abs(v) / 2 ** e;                         // 0.5 <= m < 1
  if (m >= 1) { m /= 2; e++; } else if (m < 0.5) { m *= 2; e--; }
  const n = Math.round(m * 2 ** 32);
  if (n !== m * 2 ** 32) throw new Error(`${v} isn't five bytes exactly`);
  return [e + 128, ((n >>> 24) & 0x7f) | (v < 0 ? 0x80 : 0), (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
}
// A number as FAC holds it ($9D-$A2): the exponent, the four mantissa bytes
// (top bit 1), the sign byte; rounded to 32 bits of mantissa. null if it's
// too big for Applesoft (OVERFLOW).
export function facBytes(v) {
  if (!Number.isFinite(v)) return null;
  if (v === 0) return [0, 0, 0, 0, 0, 0];
  let e = Math.floor(Math.log2(Math.abs(v))) + 1;
  let m = Math.abs(v) / 2 ** e;
  if (m >= 1) { m /= 2; e++; } else if (m < 0.5) { m *= 2; e--; }
  let n = Math.round(m * 2 ** 32);
  if (n === 2 ** 32) { n = 2 ** 31; e++; }
  if (e + 128 > 255) return null;
  if (e + 128 < 1) return [0, 0, 0, 0, 0, 0];
  return [e + 128, n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255, v < 0 ? 0xff : 0];
}
export const ROM_NUMBERS = new Map();
for (const [at, v] of CONSTANTS) packFloat(v).forEach((b, i) => ROM_NUMBERS.set(at + i, b));
for (const [at, terms] of POLYNOMIALS) {
  ROM_NUMBERS.set(at, terms.length - 1);
  terms.forEach((v, k) => packFloat(v).forEach((b, i) => ROM_NUMBERS.set(at + 1 + 5 * k + i, b)));
}

// The routines, by entry address, for a 6502 `c` over memory `m` (page zero
// and the stack are read there directly). `read` and `write` reach the rest
// of memory; the ROM's numbers come from the table above. `emit(ch)` prints
// a character (with its top bit set) the way COUT would; without it, the
// printing routines hand the text to STROUT ($DB3A) as the ROM does.
// A handler returns "jump" when it left the 6502 somewhere else ($D412, $DB3A).
export function floatingPoint(c, m, read = (a) => m[a], write = (a, v) => { m[a] = v; }, emit = null) {
  const f = 0x9d, g = 0xa5, guard = 0xac;       // FAC, ARG, the rounding byte
  const peek = (a) => ROM_NUMBERS.get(a) ?? read(a);

  // --- flags and 8-bit arithmetic, as the ROM's instructions leave them ---
  const set = (mask, on) => { c.p = on ? c.p | mask : c.p & ~mask; };
  const nz = (v) => { v &= 255; c.p = (c.p & ~130) | (v & 128) | (v === 0 ? 2 : 0); return v; };
  const acc = (v) => (c.a = nz(v));
  const add = (a, b, carry) => { const v = a + b + carry; set(1, v > 255); set(64, ~(a ^ b) & (a ^ v) & 128); return nz(v); };
  const sub = (a, b, carry = 1) => add(a, 255 - b, carry);
  const cmp = (a, b) => { set(1, a >= b); return nz(a - b); };
  const ptr = (lo, hi) => lo + 256 * hi;
  const mant = (base) => m[base + 1] * 0x1000000 + m[base + 2] * 65536 + m[base + 3] * 256 + m[base + 4];
  function put(base, n) { for (let i = 4; i >= 1; i--) { m[base + i] = n & 255; n = Math.floor(n / 256); } }

  const errorExit = {};
  function fault(code, depth = 0) { c.x = nz(code); c.s = (c.s - depth * 2) & 255; c.pc = 0xd412; throw errorExit; }

  // --- moving numbers ---
  // MOVFM ($EAF9) into FAC, CONUPK ($E9E3) into ARG: the number at (A,Y).
  function load(base) {
    const at = ptr(c.a, c.y); m[0x5e] = c.a; m[0x5f] = c.y;
    for (let i = 4; i >= 1; i--) m[base + i] = peek((at + i) & 65535);
    m[base + 5] = m[base + 1]; m[base + 1] |= 128; m[base] = peek(at); c.y = 0;
    if (base === f) m[guard] = 0; else m[0xab] = m[f + 5] ^ m[g + 5];
    acc(m[f]);
  }
  function zero() { m[f] = m[f + 5] = acc(0); }
  // ROUND ($EB72): the rounding byte into FAC.
  function rounding(depth = 0) {
    acc(m[f]); if (!c.a) return;
    const v = m[guard]; set(1, v & 128); m[guard] = nz(v << 1); if (!(v & 128)) return;
    for (let i = 4; i >= 1; i--) { m[f + i] = nz(m[f + i] + 1); if (m[f + i]) return; }
    m[f] = nz(m[f] + 1); if (!m[f]) fault(0x45, depth);
    m[f + 1] = 128; set(1, m[guard] & 1); m[guard] = nz(m[guard] >> 1);
  }
  // MOVMF ($EB2B): FAC, rounded, to (X,Y).
  function store() {
    rounding(1);
    const at = ptr(c.x, c.y); m[0x5e] = c.x; m[0x5f] = c.y;
    for (let i = 4; i >= 2; i--) write((at + i) & 65535, m[f + i]);
    write((at + 1) & 65535, (m[f + 5] | 127) & m[f + 1]); c.y = 0;
    acc(m[f]); write(at, c.a); m[guard] = 0;
  }
  function facToArg() { rounding(1); for (let i = 0; i < 6; i++) m[g + i] = m[f + i]; c.a = m[f]; c.x = nz(0); m[guard] = 0; } // MOVAF $EB63
  function argToFac() { for (let i = 0; i < 6; i++) m[f + i] = m[g + i]; c.a = m[g]; c.x = nz(0); m[guard] = 0; }     // MOVFA $EB53

  // --- signs and comparing ---
  function signByte(v) { set(1, v & 128); acc(v & 128 ? 255 : 1); }
  function sign() { if (!acc(m[f])) return; signByte(m[f + 5]); }          // SIGN $EB82: A = $FF, 0 or 1
  // FCOMP ($EBB2): FAC against (A,Y), A = $FF, 0 or 1 as FAC is less, equal or more.
  function compare() {
    const at = ptr(c.a, c.y); m[0x60] = c.a; m[0x61] = c.y; c.y = 1; c.x = peek(at);
    if (!c.x) { sign(); return; }
    let byte = peek((at + 1) & 65535);
    if ((byte ^ m[f + 5]) & 128) { signByte(m[f + 5]); return; }
    let match = cmp(c.x, m[f]) === 0;
    for (let i = 1; match && i <= 4; i++) {
      c.y = i; byte = peek((at + i) & 65535);
      if (i === 1) byte |= 128;
      if (i === 4) { cmp(127, m[guard]); if (!acc(sub(byte, m[f + i], c.p & 1))) return; }
      else match = cmp(byte, m[f + i]) === 0;
    }
    signByte(m[f + 5] ^ ((c.p & 1) ? 255 : 0));
  }
  function opposite() { if (acc(m[f])) m[f + 5] = acc(m[f + 5] ^ 255); }  // NEGOP $EED0

  // --- the mantissa ---
  function negateMant() {
    const n = mant(f) * 256 + m[guard], neg = (2 ** 40 - n) % 2 ** 40;
    put(f, Math.floor(neg / 256)); m[guard] = neg & 255;
  }
  // NORMALIZE: shift the top bit up, the exponent down; whole bytes first.
  function normalize() {
    c.y = 0; set(1, false);
    let n = mant(f) * 256 + m[guard], shift = 0;
    // The ROM stops after four whole-byte shifts, before shifting any bits.
    while (shift < 32 && n < 2 ** 32) { n *= 256; shift += 8; cmp(shift, 32); set(64, false); }
    put(f, Math.floor(n / 256)); m[guard] = n & 255;
    if (shift === 32) { c.x = 0; zero(); return; }
    c.x = m[f + 1];
    while (n < 2 ** 39) { n *= 2; shift++; set(64, false); }
    put(f, Math.floor(n / 256)); m[guard] = n & 255;
    const exp = m[f]; sub(shift, exp); if (shift >= exp) { zero(); return; }
    m[f] = acc(add((shift - exp) ^ 255, 1, 0));
  }
  // A 16-bit integer (hi, lo) into FAC, signed or not.
  function int16(hi, lo, signed = true) {
    m[f + 1] = hi; m[f + 2] = lo; m[f + 3] = m[f + 4] = m[guard] = m[f + 5] = 0; m[f] = 0x90;
    if (signed && hi >= 128) { m[f + 5] = 255; negateMant(); }
    normalize();
  }
  // FLOAT ($EB93): A, signed, into FAC.
  function float8(v) {
    m[f + 1] = v; m[f + 2] = m[f + 3] = m[f + 4] = m[guard] = m[f + 5] = 0; m[f] = 136;
    if (v >= 128) { m[f + 5] = 255; negateMant(); }
    normalize();
  }
  // SHIFT.RIGHT: the mantissa at base down by -delta bits, into the rounding
  // byte; the count and carry as the caller's CMP #$F9 left them.
  function shiftRight(base, delta) {
    let a = delta & 255;
    const large = !!(cmp(a, 249) & 128), fill = m[0xa4];
    if (large) {
      for (;;) {
        a = add(a, 8, c.p & 1); if (a !== 0 && !(a & 128)) break;
        m[guard] = m[base + 4];
        for (let i = 4; i >= 2; i--) m[base + i] = m[base + i - 1];
        m[base + 1] = fill;
      }
      a = sub(a, 8, c.p & 1);
      let y = a, low = m[guard];
      if (!(c.p & 1)) {
        do {
          const high = mant(base);
          put(base, (high >>> 1) + (high >= 0x80000000 ? 0x80000000 : 0));
          low = (low >> 1) | ((high & 1) << 7); y = (y + 1) & 255;
        } while (y);
      }
      c.y = y; set(1, false); return acc(low);
    }
    let y = a, low = m[guard], first = true;
    do {
      const high = mant(base);
      put(base, (high >>> 1) + (!first && high >= 0x80000000 ? 0x80000000 : 0));
      low = (low >> 1) | ((high & 1) << 7); first = false; y = (y + 1) & 255;
    } while (y);
    c.y = 0; set(1, false); return acc(low);
  }

  // --- arithmetic ---
  // FADD ($E7BE): (A,Y) + FAC; FSUB ($E7A7): (A,Y) - FAC. Without unpack, ARG is already there.
  function sum(minus = false, unpack = true, argExp = m[g]) {
    if (unpack) { load(g); argExp = m[g]; }
    if (minus) { m[f + 5] ^= 255; m[0xab] = m[f + 5] ^ m[g + 5]; }
    if (!m[f]) { argToFac(); return; }
    m[0x92] = m[guard]; c.x = g; c.y = argExp; acc(c.y); if (!c.y) return;
    let delta = sub(c.y, m[f]), low = delta;
    if (delta) {
      if (c.p & 1) { m[f] = argExp; m[f + 5] = m[g + 5]; delta = add(delta ^ 255, 0, 1); m[0x92] = 0; c.x = f; }
      else m[guard] = 0;
      low = shiftRight(c.x, delta);
    }
    set(64, m[0xab] & 64);
    if (m[0xab] & 128) {
      // Different signs: subtract the smaller; the rounding byte in ones' complement.
      c.y = c.x === g ? f : g;
      acc(add(low ^ 255, m[0x92], 1)); m[guard] = c.a;
      for (let i = 4; i >= 1; i--) m[f + i] = acc(sub(m[c.y + i], m[c.x + i], c.p & 1));
      if (!(c.p & 1)) { m[f + 5] ^= 255; negateMant(); }
      normalize();
    } else {
      m[guard] = acc(add(low, m[0x92], c.p & 1));
      for (let i = 4; i >= 1; i--) m[f + i] = acc(add(m[f + i], m[g + i], c.p & 1));
      if (c.p & 1) {
        m[f] = nz(m[f] + 1); if (!m[f]) fault(0x45);
        const n = mant(f) * 256 + m[guard];
        put(f, 0x80000000 + Math.floor(n / 512)); m[guard] = nz(Math.floor(n / 2) & 255); set(1, n % 2);
      }
    }
  }
  // The product's or quotient's exponent and sign; false if it's zero.
  function calcExp(depth) {
    if (!m[g]) { zero(); return false; }
    const ex = m[g] + m[f]; acc(add(m[g], m[f], 0));
    if (ex >= 384) fault(0x45, depth);
    if (ex < 128) { zero(); return false; }
    m[f] = acc(add(ex & 255, 128, 0));
    if (!m[f]) m[f + 5] = acc(0); else m[f + 5] = acc(m[0xab]);
    return true;
  }
  // FMULT ($E97F): (A,Y) * FAC.
  function multiply() {
    load(g); if (!m[f] || !calcExp(1)) return;
    // A zero multiplier byte is skipped whole, with carry cleared: so runs of
    // them come out as the ROM's do, not as a wide product would.
    let high = 0, low = m[guard], carry = c.p & 1;
    for (const [i, byte] of [low, m[f + 4], m[f + 3], m[f + 2], m[f + 1]].entries()) {
      if (!byte && i !== 4) {
        low = high & 255; high = (high >>> 8) + m[0xa4] * 0x1000000;
        if (!carry) { low = (low >> 1) | ((high & 1) << 7); high = (high >>> 1) + (high >= 0x80000000 ? 0x80000000 : 0); }
        carry = 0; continue;
      }
      for (let bit = 0; bit < 8; bit++) {
        if (byte & (1 << bit)) high += mant(g);
        low = (low >> 1) | ((high & 1) << 7); high = Math.floor(high / 2);
      }
      carry = 1;
    }
    put(0x61, high); put(f, high); m[guard] = low; normalize();
  }
  // FDIV ($EA66): (A,Y) / FAC; FDIVT ($EA69): ARG / FAC.
  function divide(unpack) {
    if (unpack) load(g);
    if (c.p & 2) fault(0x85);
    rounding(1); m[f] = acc(sub(0, m[f])); if (!calcExp(1)) return;
    m[f] = nz(m[f] + 1); if (!m[f]) fault(0x45);
    const denom = mant(f);
    let rem = mant(g), q = 0n;
    for (let i = 0; i < 34; i++) {
      const bit = rem >= denom; q = q * 2n + BigInt(bit);
      if (i !== 33) rem = (rem - (bit ? denom : 0)) * 2;
    }
    m[0x66] = Number(q & 3n); put(g, rem % 0x100000000);
    put(0x61, Number(q >> 2n)); put(f, Number(q >> 2n)); m[guard] = Number(q & 3n) << 6;
    normalize();
  }
  // QINT ($EBF2): FAC to a 32-bit integer in $9E-$A1.
  function qint() {
    if (!acc(m[f])) { put(f, 0); c.y = 0; return; }
    const delta = sub(m[f], 160); set(64, m[f + 5] & 64);
    if (m[f + 5] & 128) { m[0xa4] = 255; negateMant(); }
    c.x = f;
    const large = !!(cmp(delta, 249) & 128);
    if (large) shiftRight(f, delta);
    else {
      let n = mant(f), lo = (m[f + 5] & 128) | (m[f + 1] >> 1), y = delta;
      do {
        const carry = n & 1;
        n = (n >>> 1) + ((m[f + 5] & 128) ? 0x80000000 : 0); lo = (lo >> 1) | (carry << 7); y = (y + 1) & 255;
      } while (y);
      put(f, n); acc(lo); c.y = 0; set(1, false);
    }
    // The shift's last INY sets Z and clears N, whatever A is.
    if (delta % 8 || !large) nz(c.y); else nz(c.a);
    m[0xa4] = c.y;
  }
  // INT ($EC23): FAC rounded down to a whole number.
  function floor() {
    acc(m[f]); cmp(c.a, 160); if (c.p & 1) return;
    qint(); m[guard] = 0;
    const neg = m[f + 5] & 128; m[f + 5] = 0;
    if (neg) { m[f + 5] = 255; negateMant(); }
    m[f] = 160; m[0x0d] = neg ? (-m[f + 4]) & 255 : m[f + 4]; normalize();
  }

  // --- the functions, from those ---
  const withPtr = (at, fn) => { c.a = at & 255; c.y = at >> 8; fn(); };
  const temp = (addr) => { c.x = addr; c.y = 0; store(); };
  const plus = (addr) => withPtr(addr, () => sum());
  const minus = (addr) => withPtr(addr, () => sum(true));
  const times = (addr) => withPtr(addr, multiply);
  const dividedByFac = (addr) => withPtr(addr, () => divide(true));
  const difference = () => sum(true, false);
  // RND ($EFAE): FAC < 0 reseeds from it, 0 repeats the last, > 0 the next;
  // the seed at $C9-$CD.
  function rnd() {
    sign(); c.x = c.a;
    if (c.a !== 255) {
      withPtr(0xc9, () => load(f)); acc(c.x); if (!c.a) return;
      withPtr(0xefa6, multiply); withPtr(0xefaa, sum);
    }
    const hi = m[f + 1]; m[f + 1] = m[f + 4]; m[f + 4] = hi; m[f + 5] = 0; m[guard] = m[f]; m[f] = 128;
    normalize(); c.x = 0xc9; c.y = 0; store();
  }
  // POLYNOMIAL_ODD and POLYNOMIAL: the table at addr in FAC (in FAC² times FAC when odd).
  function polynomial(addr, odd) {
    m[0xad] = addr & 255; m[0xae] = addr >> 8;
    if (odd) { temp(0x93); times(0x93); }
    temp(0x98);
    const count = peek(addr); m[0xa3] = count; addr++;
    for (let i = 0; i < count; i++) {
      times(i === 0 ? addr : 0x98); add(addr & 255, 5, 0); addr += 5; m[0xad] = addr & 255; m[0xae] = addr >> 8;
      plus(addr); m[0xa3] = nz(count - i - 1); c.a = 0x98; c.y = 0;
    }
    if (odd) times(0x93);
  }
  // SIN ($EFF1) and COS ($EFEA, SIN of FAC + π/2).
  function sine(cosine) {
    if (cosine) plus(0xf066);
    c.s -= 2; facToArg(); c.s += 2;
    m[0xab] = m[g + 5]; withPtr(0xf06b, () => load(f)); divide(false);
    facToArg(); floor(); m[0xab] = 0; difference(); minus(0xf070);
    const neg = !!(m[f + 5] & 128);
    if (neg) { plus(0xee64); if (!(m[f + 5] & 128)) m[0x16] ^= 255; }
    if (!neg || !(m[f + 5] & 128)) opposite();
    plus(0xf070); if (neg) opposite();
    polynomial(0xf075, true);
  }
  // LOG, for SQR.
  function logarithm() {
    sign(); if (c.a !== 1) fault(0x35, 1);
    const bias = sub(m[f], 127, c.p & 1); m[f] = 128;
    plus(0xe92d); dividedByFac(0xe932); minus(0xe913); polynomial(0xe918, true); plus(0xe937);
    facToArg(); float8(bias); m[0xab] = m[g + 5] ^ m[f + 5]; sum(false, false); times(0xe93c);
  }
  // EXP, for SQR.
  function exponential() {
    times(0xeedb);
    const ext = add(m[guard], 80, c.p & 1);
    if (c.p & 1) { const old = m[guard]; m[guard] = 128; rounding(); m[guard] = old; }
    m[0x92] = ext; for (let i = 0; i < 6; i++) m[g + i] = m[f + i]; m[guard] = 0;
    if (m[f] >= 136) { if (!(m[f + 5] & 128)) fault(0x45); zero(); return; }
    floor();
    const scale = (m[0xd] + 128) & 255;
    for (let i = 0; i < 6; i++) { const v = m[g + i]; m[g + i] = m[f + i]; m[f + i] = v; }
    m[guard] = m[0x92]; difference(); opposite(); polynomial(0xeee0, false); m[0xab] = 0;
    // The power of two: the exponent alone, ARG left as it was.
    const saved = m[g]; m[g] = scale; calcExp(1); m[g] = saved;
  }
  // SQR ($EE8D): FAC ^ 0.5, by LOG and EXP as the ROM does it.
  function sqrt() {
    c.s -= 2; facToArg(); c.s += 2; withPtr(0xee64, () => load(f));
    if (!m[g]) { zero(); return; }
    temp(0x8a);
    let chosenSign = m[g + 5];
    if (chosenSign & 128) { floor(); withPtr(0x8a, compare); chosenSign = c.a; }
    argToFac(); m[f + 5] = chosenSign;
    c.s--; logarithm(); c.s++;
    times(0x8a); exponential();
    acc(0); set(1, false);
  }

  // --- printing ---
  function tenTimes() {
    facToArg(); if (!m[f]) return;
    const exp = add(m[f], 2, 0); if (c.p & 1) fault(0x45);     // ADC #2: BCS OVERFLOW
    m[0xab] = 0; sum(false, false, exp); m[f] = nz(m[f] + 1); if (!m[f]) fault(0x45); // INC FAC: BEQ OVERFLOW
  }
  // FOUT: FAC as text at $100, ended by a 0; then on to STROUT, as the ROM goes.
  function decimalText() {
    let pos = 0;
    if (m[f + 5] & 128) m[0x100 + pos++] = 45;
    set(64, m[f + 5] & 64); m[f + 5] = 45; m[0xad] = pos; c.x = nz(m[f]);
    if (!c.x) { m[0x100 + pos++] = 48; m[0x100 + pos] = 0; }
    else {
      let scale = 0;
      if (m[f] <= 128) { times(0xed14); scale = 247; }
      m[0x99] = scale;
      // Into 999999999.25 > FAC >= 99999999.90625, counting the tens.
      for (;;) {
        withPtr(0xed0f, compare); if (!c.a) break;
        if (c.a === 1) { c.s -= 6; facToArg(); c.s += 6; m[0xab] = 0; withPtr(0xea50, () => load(f)); divide(false); m[0x99]++; continue; }
        withPtr(0xed0a, compare); if (c.a === 1) { plus(0xee64); break; }
        tenTimes(); m[0x99]--;
      }
      qint();
      let k = add(m[0x99], 10, 0), digitsBefore = 1;
      if (k <= 10) { digitsBefore = (k - 1) & 255; k = 2; }
      m[0x9a] = (k - 2) & 255; m[0x99] = digitsBefore;
      const out = (ch) => { m[0x100 + pos++] = ch; };
      if (!digitsBefore || digitsBefore >= 128) { out(46); if (digitsBefore) out(48); }
      // Nine digits, by adding and subtracting powers of ten in turn.
      let step = -100000000, indicator = 128;
      for (let i = 0; i < 9; i++) {
        let x = indicator;
        for (;;) {
          const w = step >>> 0;
          let cy = 0;
          for (let j = 4; j >= 1; j--) { m[f + j] = add(m[f + j], (w >>> ((4 - j) * 8)) & 255, cy); cy = c.p & 1; }
          x = (x + 1) & 255; if (!!(c.p & 1) !== !!(x & 128)) break;
        }
        if (c.p & 1) x = add(x ^ 255, 10, 1);
        x = add(x, 47, c.p & 1); out(x & 127);
        m[0x99]--; if (!m[0x99]) out(46);
        m[0xad] = pos; m[0x83] = (i + 1) * 4;
        indicator = (x ^ 255) & 128; step = -step / 10;
      }
      // Trailing zeros and a bare point go; then E+nn or E-nn.
      while (m[0xff + pos] === 48) pos--;
      if (m[0xff + pos] === 46) pos--;
      let exponent = m[0x9a]; c.x = exponent;
      if (exponent) {
        if (exponent & 128) exponent = sub(0, exponent);
        out(69); out(m[0x9a] & 128 ? 45 : 43);
        out(48 + Math.floor(exponent / 10)); out(48 + exponent % 10);
        c.x = m[0xfe + pos]; add((exponent % 10 - 10) & 255, 58, 0);
      } else cmp(m[0xff + pos], 46);
      m[0x100 + pos] = 0;
    }
    c.a = 0; c.y = nz(1); c.pc = 0xdb3a; return "jump";
  }
  // PRNTFAC ($ED2E): FAC printed. The ROM makes it a temporary string (in the
  // descriptor stack at $52) and prints that; this does the same, through emit.
  function printNumber() {
    decimalText(); if (!emit) return "jump";
    let n = 0; while (n < 255 && m[0x100 + n]) n++;
    const descriptor = m[0x52];
    m[0x0d] = m[0x0e] = 34; m[0xab] = m[f + 1] = 0; m[0xac] = m[f + 2] = 1;
    m[f] = m[0xad] = n; m[0xae] = 1;
    if (descriptor === 0x5e) { c.a = 1; c.x = nz(0xbf); c.y = n; c.pc = 0xd412; return "jump"; }  // FORMULA TOO COMPLEX
    m[descriptor] = n; m[descriptor + 1] = 0; m[descriptor + 2] = 1;
    m[f + 3] = descriptor; m[f + 4] = 0; m[0x11] = 255; m[0x52] = (descriptor + 3) & 255; m[0x53] = descriptor;
    if (m[0x54] === 0) {
      m[0x52] = descriptor; m[0x53] = (descriptor - 3) & 255;
      if (m[0x70] === 1 && !m[0x6f]) m[0x6f] = n;
    }
    m[0x5e] = 0; m[0x5f] = 1; c.a = 0;
    for (let i = 0; i < n; i++) { const ch = (m[0x100 + i] | m[0xf3] | 128) & 255; emit(ch); c.a = ch & 127; }
    c.y = n; c.x = nz(0); set(64, false); set(1, c.a >= 13);
  }
  // LINPRT ($ED24): the unsigned number A (high), X (low), printed.
  function printInt() { int16(c.a, c.x, false); return printNumber(); }

  const handlers = {
    0xe2f2: () => { m[0x11] = 0; int16(c.a, c.y); },     // GIVAYF: A (high), Y signed
    0xe301: () => { m[0x11] = 0; int16(0, c.y); },       // SNGFLT: Y
    0xe7a7: () => sum(true), 0xe7be: () => sum(),        // FSUB, FADD
    0xe97f: multiply, 0xe9e3: () => load(g),             // FMULT, CONUPK
    0xea39: tenTimes, 0xea55: () => { facToArg(); m[0xab] = 0; withPtr(0xea50, () => load(f)); divide(false); }, // MUL10, DIV10
    0xea66: () => divide(true), 0xea69: () => divide(false), // FDIV, FDIVT
    0xeaf9: () => load(f), 0xeb2b: store,                // MOVFM, MOVMF
    0xeb53: argToFac, 0xeb63: facToArg, 0xeb72: rounding, // MOVFA, MOVAF, ROUND
    0xeb82: sign, 0xeb93: () => float8(c.a),             // SIGN, FLOAT
    0xebaf: () => { set(1, m[f + 5] & 1); m[f + 5] = nz(m[f + 5] >> 1); }, // ABS
    0xebb2: compare, 0xebf2: qint, 0xec23: floor,        // FCOMP, QINT, INT
    0xed24: printInt, 0xed2e: printNumber,               // LINPRT, PRNTFAC
    0xee8d: sqrt, 0xeed0: opposite, 0xefae: rnd,         // SQR, NEGOP, RND
    0xefea: () => sine(true), 0xeff1: () => sine(false), // COS, SIN
  };
  return new Map(Object.entries(handlers).map(([at, fn]) => [Number(at), () => {
    try { return fn(); } catch (e) { if (e !== errorExit) throw e; return "jump"; }
  }]));
}
