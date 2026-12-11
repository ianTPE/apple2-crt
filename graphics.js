// Lo-res and hi-res graphics on the screen: the dots, coloured by signal.js,
// to the GPU (crt.js lays them over the form's snapshot), or else as a
// picture in the form's <img>.
import { COLOR_GLASS, MONO, dotRow, lookupColors, decodeComposite } from "./signal.js";

// form, lores (the <img> that keeps the graphics' place), transcript (the
// text, cut to 4 rows in mixed mode), crt: createCrt(), tube: () => the
// screen, "green", "amber" or "color" (a colour TV). Returns showGraphics(graphics, rows of text below the cursor).
export function createGraphics({ form, lores, transcript, crt, tube }) {
  const loresCanvas = document.createElement("canvas"); // drawn here, shown in the <img>
  loresCanvas.width = 560;
  // The whole composite signal on a desktop; the lookup on a phone (?signal=1/0 to choose).
  const fullSignal = new URLSearchParams(location.search).get("signal") === "1" ||
    (new URLSearchParams(location.search).get("signal") !== "0" && !matchMedia("(pointer: coarse)").matches);
  const signalRows = [];    // each dot row's last bits and decoded colours
  let graphicsDrawn = "";
  function showGraphics(graphics, belowRows = 0) {
    lores.hidden = !graphics;
    form.classList.toggle("full-graphics", Boolean(graphics && !graphics.mixed));
    if (crt.dotsOnGpu) {
      if (!lores.classList.contains("on-gpu")) lores.classList.add("on-gpu");
      crt.showDots(Boolean(graphics), graphics?.mixed ? 160 : 192);
    }
    // Mixed mode: 4 rows of text, the cursor's row and any below it included.
    transcript.style.maxHeight = graphics?.mixed ? `calc(${Math.max(0, 3 - belowRows)} * 1lh)` : "";
    if (!graphics) {
      // Back to text: a picture still waiting isn't drawn, and the next one is.
      if (graphicsFrame) { cancelAnimationFrame(graphicsFrame); graphicsFrame = 0; graphicsDrawn = ""; }
      return;
    }
    const height = (graphics.mixed ? 160 : 192) * 4;
    lores.style.height = `${height}px`;
    const drawn = `${graphics.version} ${graphics.mode} ${height} ${tube()}`;
    if (drawn === graphicsDrawn) return;
    graphicsDrawn = drawn;
    // At most one picture a frame, however often a program plots.
    pendingGraphics = graphics; pendingHeight = height;
    graphicsFrame ||= requestAnimationFrame(() => {
      graphicsFrame = 0;
      drawGraphics(pendingGraphics, pendingHeight);
    });
  }
  let pendingGraphics = null, pendingHeight = 0, graphicsFrame = 0;
  // Draw what is waiting now, not at the next frame: the display loop calls
  // this after running the machine, so the picture goes out with this frame.
  showGraphics.flush = () => {
    if (!graphicsFrame) return;
    cancelAnimationFrame(graphicsFrame);
    graphicsFrame = 0;
    drawGraphics(pendingGraphics, pendingHeight);
  };
  // On the GPU: a texel a half dot and a dot row; the pass draws the 4 CSS rows.
  const pixels = crt.dotsOnGpu ? new Uint8Array(560 * 192 * 4) : null;
  function drawGraphics(graphics, height) {
    const onGpu = crt.dotsOnGpu, screen = tube(), colorTV = screen === "color", mono = MONO[screen] ?? MONO.green;
    const ctx = onGpu ? null : loresCanvas.getContext("2d");
    if (!onGpu && loresCanvas.height !== height) loresCanvas.height = height;
    const image = ctx?.createImageData(loresCanvas.width, height);
    const data = image?.data, width = loresCanvas.width, row = new Uint8Array(width);
    const rgb = new Uint8ClampedArray(width * 3), signal = colorTV && fullSignal;
    const glass = colorTV ? COLOR_GLASS : mono[1];
    // A row of dots at a time, 4 CSS px tall: 3 lit, the 4th the scanline gap.
    for (let dy = 0; dy < height / 4; dy++) {
      dotRow(graphics, dy, row);
      if (signal) {
        // A row whose dots haven't changed keeps its colours from last time.
        const cached = signalRows[dy];
        if (cached && cached.bits.every((b, i) => b === row[i])) rgb.set(cached.rgb);
        else { decodeComposite(row, rgb); signalRows[dy] = { bits: row.slice(), rgb: rgb.slice() }; }
      } else lookupColors(row, rgb, colorTV, mono);
      if (onGpu) {
        const base = dy * width * 4;
        for (let x = 0; x < width; x++) {
          pixels[base + x * 4] = rgb[x * 3]; pixels[base + x * 4 + 1] = rgb[x * 3 + 1];
          pixels[base + x * 4 + 2] = rgb[x * 3 + 2]; pixels[base + x * 4 + 3] = 255;
        }
        continue;
      }
      // The <img>: a column per half dot and a row per CSS px, 4 to a dot row,
      // the last left dark as the font's gap.
      for (let sub = 0; sub < 4; sub++) {
        const base = (dy * 4 + sub) * width * 4;
        for (let x = 0; x < width; x++) {
          const k = base + x * 4;
          if (sub === 3) { data[k] = glass[0]; data[k + 1] = glass[1]; data[k + 2] = glass[2]; }
          else { data[k] = rgb[x * 3]; data[k + 1] = rgb[x * 3 + 1]; data[k + 2] = rgb[x * 3 + 2]; }
          data[k + 3] = 255;
        }
      }
    }
    if (onGpu) { crt.drawDots(pixels, height / 4, glass); return; }
    ctx.putImageData(image, 0, 0);
    lores.src = loresCanvas.toDataURL();
  }
  return showGraphics;
}
