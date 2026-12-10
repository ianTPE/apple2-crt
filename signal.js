// The graphics' dots as the screen shows them, a row at a time: green, or a
// colour TV's colours. No DOM here (npm test runs it).
//
// The Monitor II shows no colour. The Apple II sends each lo-res colour as a
// 4-bit pattern repeated along the row, a bit per half dot, so on a green
// screen the 16 colours come out as 16 textures of stripes: black (0) dark,
// white (15) solid, grey (5, 10) every other half dot, the rest in between.
// Hi-res is a dot per bit, each two half dots wide, shifted half a dot right
// where the byte's high bit is set. A row here has an entry per half dot:
// 560 of them.
// On a colour TV the same half dots are a composite signal: a 4-half-dot
// pattern, in step with the colour burst, is one of the 16 lo-res colours,
// and hi-res colours are where a dot pair falls in the cycle (violet,
// green, blue, orange; two lit dots side by side are white). The colours
// are Robert Munafo's RGB for the lo-res colour numbers, from their NTSC
// phase and luma (mrob.com/pub/xapple2/colors.html).
export const NTSC_COLORS = [[0, 0, 0], [227, 30, 96], [96, 78, 189], [255, 68, 253], [0, 163, 96], [156, 156, 156],
  [20, 207, 253], [208, 195, 255], [96, 114, 3], [255, 106, 60], [156, 156, 156], [255, 160, 208],
  [20, 245, 60], [208, 221, 141], [114, 255, 208], [255, 255, 255]];
// The Monitor II's green leans yellow, as P1 does (about 525 nm), and is held
// to about the amber's brightness: at full green it glared, halo and all.
export const COLOR_GLASS = [5, 5, 5], GREEN = [0x4a, 0xd9, 0x36], GREEN_GLASS = [0x03, 0x0a, 0x02];
// An amber monochrome monitor's P3 phosphor, lit and dark, for the same dots.
export const AMBER = [0xff, 0xb0, 0x00], AMBER_GLASS = [0x0a, 0x06, 0x01];
// The monochrome tubes: [lit, glass].
export const MONO = { green: [GREEN, GREEN_GLASS], amber: [AMBER, AMBER_GLASS] };

// Dot row dy of basic.js's graphics (lo-res blocks or hi-res bytes) into
// row: 1 where a half dot is lit.
export function dotRow(graphics, dy, row) {
  const width = row.length;
  row.fill(0);
  if (graphics.mode === "lores") {
    const by = dy >> 2; // 4 dot rows a block row
    for (let x = 0; x < width; x++) row[x] = (graphics.pixels[by * 40 + Math.floor(x / 14)] >> (x & 3)) & 1;
  } else {
    for (let x = 0; x < 280; x++) {
      if (!graphics.pixels[dy * 280 + x]) continue;
      const h = 2 * x + graphics.high[dy * 40 + Math.floor(x / 7)];
      row[h] = 1;
      if (h + 1 < width) row[h + 1] = 1;
    }
  }
}

// A row's colours, R G B a half dot, by lookup: green on the Monitor II (or
// mono's [lit, glass], such as MONO.amber), or
// on a colour TV the colour at each half dot, the 4 around it, each in its
// place in the colour cycle, read as a lo-res colour number.
export function lookupColors(row, rgb, colorTV, mono = MONO.green) {
  const width = row.length;
  for (let x = 0; x < width; x++) {
    let c;
    if (colorTV) {
      let n = 0;
      for (let d = x - 1; d <= x + 2; d++) if (d >= 0 && d < width && row[d]) n |= 1 << (d & 3);
      c = n ? NTSC_COLORS[n] : COLOR_GLASS;
    } else c = row[x] ? mono[0] : mono[1];
    rgb[x * 3] = c[0]; rgb[x * 3 + 1] = c[1]; rgb[x * 3 + 2] = c[2];
  }
}

// The whole composite signal, as a colour TV decoded it (graphics.js uses it
// on desktops; a phone keeps the lookup above). The half dots are the signal sampled at
// 14.318 MHz, 4 samples to a cycle of the 3.58 MHz colour subcarrier.
// Luma: a 5-tap filter with nulls at the subcarrier and twice it (a TV's
// chroma trap). Chroma: the row times the subcarrier's cosine and sine,
// each through a 15-tap triangle, about 0.6 MHz wide, the bandwidth most
// sets gave both colour axes (they decoded R-Y and B-Y alike, not I and Q
// at 1.3 and 0.4 MHz). So colours bleed sideways and soften as on a set,
// and a dot's colour depends on its neighbours. RGB: a matrix fitted, in
// light about gamma 1.4, to Munafo's colours for the 16 steady patterns
// (within 9 of 255 on average, 33 at worst).
const LUMA_TAPS = [0.125, 0.25, 0.25, 0.25, 0.125], CHROMA_HALF = 7, CHROMA_SUM = 64;
const CYCLE_COS = [1, 0, -1, 0], CYCLE_SIN = [0, 1, 0, -1];
const YUV_RGB = [[0.998, 0.867, 0], [1.024, -0.552, -0.15], [1.024, 0, 0.733]], SIGNAL_GAMMA = 1.4;
const signalOut = new Float32Array(256);    // light (0-1) to 0-255, gamma 1/1.4, by 1/255 steps
for (let i = 0; i < 256; i++) signalOut[i] = 255 * (i / 255) ** (1 / SIGNAL_GAMMA);
export function decodeComposite(row, rgb) {
  const n = row.length;
  for (let x = 0; x < n; x++) {
    let y = 0, u = 0, v = 0;
    for (let k = -2; k <= 2; k++) { const d = x + k; if (d >= 0 && d < n && row[d]) y += LUMA_TAPS[k + 2]; }
    for (let k = -CHROMA_HALF; k <= CHROMA_HALF; k++) {
      const d = x + k;
      if (d < 0 || d >= n || !row[d]) continue;
      const w = CHROMA_HALF + 1 - Math.abs(k);
      u += w * CYCLE_COS[d & 3]; v += w * CYCLE_SIN[d & 3];
    }
    u = 2 * u / CHROMA_SUM; v = 2 * v / CHROMA_SUM;
    for (let c = 0; c < 3; c++) {
      const m = YUV_RGB[c], light = m[0] * y + m[1] * u + m[2] * v;
      rgb[x * 3 + c] = light <= 0 ? COLOR_GLASS[c] : signalOut[Math.min(255, Math.round(light * 255))];
    }
  }
}
