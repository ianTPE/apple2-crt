// The picture tube: the page's form drawn into WebGPU (html-in-canvas) on a
// curved faceplate in the monitor of monitor-ii.js, with the phosphor's
// glow, persistence and scanlines, the glass, the power switch, and the
// hit testing that sends clicks and taps on the glass to the form.
import * as THREE from "three/webgpu";
import {
  uniform, positionLocal, color, smoothstep, mix, texture as sample, uv, vec2, vec3, float,
  cos, pow, abs, max, min, length, dot, fwidth, normalView, positionViewDirection, reflectVector,
} from "three/tsl";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { show, notify } from "./status.js";

// canvas: the WebGPU canvas; form: the screen's HTML; dots: the <img> whose
// place the graphics take; monitor: createMonitorII(); tube: the
// screen, "green", "amber" or "color" (a colour TV); onLost: the GPU device was lost; onFocusable: the form
// takes clicks again (the tube is on and seen from the front).
export async function createCrt({ canvas, form, dots: lores, monitor, tube = "green", onLost = () => {}, onFocusable = () => {} }) {
  const { head, FACE_W, bulge, slope } = monitor;
  let colorTV = tube === "color";
  const HX = FACE_W / 2;
  const supported = "requestPaint" in HTMLCanvasElement.prototype &&
    typeof GPUQueue !== "undefined" && "drawElementImageToTexture" in GPUQueue.prototype;
  show("drawElementImageToTexture", supported ? "yes" : "no (needs Chrome 158+ or the latest Edge with WebGPU)", !supported);

  // Ask for the GPUDevice ourselves and hand it to three.js (a constructor
  // option), so the page owns the device it uploads with instead of reading
  // it back from the renderer's backend.
  const adapter = await navigator.gpu?.requestAdapter();
  const device = await adapter?.requestDevice();
  // A lost device (a phone's GPU short of memory, a driver reset) leaves the
  // canvas blank with no error anywhere: say so, and show any GPU error that
  // nothing else caught.
  device?.lost.then((info) => {
    show("GPU device lost", `${info.reason ?? ""} ${info.message}`.trim());
    if (info.reason !== "destroyed") onLost();
  });
  device?.addEventListener("uncapturederror", (event) => show("GPU error", event.error.message));

  // Without html-in-canvas or WebGPU the screen stays blank: say why, before
  // the renderer starts, since its WebGL 2 fallback may not start at all.
  if (!supported || !device) {
    notify(supported
      ? "This page needs <b>WebGPU</b>, which isn't available in this browser, so the screen is blank here."
      : "This page needs <b>html-in-canvas</b> with WebGPU (Chrome 158+ or the latest Edge), so the screen is blank here.");
  }

  const renderer = new THREE.WebGPURenderer({ canvas, antialias: true, ...(device && { device }) });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight, false);
  await renderer.init();
  show("backend", renderer.backend.isWebGPUBackend ? "WebGPU" : "WebGL 2 fallback (no html-in-canvas upload)", !renderer.backend.isWebGPUBackend);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xdfe7e3);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x88998f, 2.2));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(3, 5, 4);
  scene.add(sun);
  const backLight = new THREE.DirectionalLight(0xf6f2e8, 0.85);
  backLight.position.set(-3, 3, -5);
  scene.add(backLight);

  const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.1, 100);
  // Fit the monitor's cabinet with a narrow margin.
  function fitDistance(aspect) {
    const halfHeight = Math.max(monitor.view.halfHeight, monitor.view.halfWidth / aspect);
    return 0.08 + halfHeight / (0.96 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
  }
  camera.position.z = fitDistance(camera.aspect);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.target.set(0, 0, 0);
  // Full 360° horizontal orbit so the rear CRT housing, adjustment knobs, and
  // ports can be inspected; updateHitTest disables the form when seen from behind.
  controls.minPolarAngle = 0.25;
  controls.maxPolarAngle = 2.75;
  controls.minDistance = 1.25;
  controls.maxDistance = 6;

  head.rotation.set(-0.20, -0.25, 0);
  scene.add(head);
  const dial = document.getElementById("view-dial");
  let roll = 0, dragId = null, lastAngle = null;
  function setRoll(angle) {
    roll = angle % (2 * Math.PI);
    dial.style.setProperty("--roll", roll + "rad");
  }
  function pointerAngle(event) {
    const box = dial.getBoundingClientRect();
    const x = event.clientX - box.left - box.width / 2;
    const y = event.clientY - box.top - box.height / 2;
    return Math.hypot(x, y) < 5 ? null : Math.atan2(y, x);
  }
  const orbitOffset = monitor.view.centre;
  function orbitDistance(aspect) { return fitDistance(aspect) - orbitOffset.z; }
  function straighten() {
    const distance = camera.position.distanceTo(controls.target) || orbitDistance(camera.aspect);
    // Consume any remaining orbit damping before placing the camera.
    controls.enableDamping = false;
    controls.update();
    controls.enableDamping = true;
    setRoll(0);
    controls.target.copy(orbitOffset).applyMatrix4(head.matrixWorld);
    head.getWorldDirection(camera.position).multiplyScalar(distance).add(controls.target);
    camera.up.set(0, 1, 0).transformDirection(head.matrixWorld);
    controls.update();
  }
  head.updateMatrixWorld();
  controls.target.copy(orbitOffset).applyMatrix4(head.matrixWorld);
  camera.position.copy(controls.target).z += orbitDistance(camera.aspect);
  straighten();
  dial.querySelector("button").addEventListener("click", straighten);
  dial.addEventListener("pointerdown", event => {
    if (event.target.closest("button")) return;
    if (event.button !== 0 || dragId !== null) return;
    dragId = event.pointerId;
    lastAngle = pointerAngle(event);
    dial.setPointerCapture(dragId);
  });
  dial.addEventListener("pointermove", event => {
    if (dragId !== event.pointerId) return;
    const angle = pointerAngle(event);
    if (angle !== null && lastAngle !== null) setRoll(roll + angle - lastAngle);
    lastAngle = angle;
  });
  dial.addEventListener("lostpointercapture", () => { dragId = null; });
  dial.addEventListener("keydown", event => {
    if (event.key === "Home") straighten();
    else if (event.key === "ArrowLeft") setRoll(roll - Math.PI / 180);
    else if (event.key === "ArrowRight") setRoll(roll + Math.PI / 180);
    else return;
    event.preventDefault();
  });

  // --- html-in-canvas on WebGPU -------------------------------------------
  // The form becomes a drawable child of the WebGPU canvas. three.js r187's
  // own HTMLTexture still targets the older API (copyElementImageToTexture),
  // so this page creates its own GPUTexture, fills it with
  // GPUQueue.drawElementImageToTexture() on each paint event, and hands it to
  // three.js as an ExternalTexture. Only public three.js API is used: no
  // private handles that a three.js release could rename.
  canvas.setAttribute("content", "drawable");
  form.setAttribute("drawable", "");
  canvas.appendChild(form);

  // --- Phosphor persistence ------------------------------------------------------
  // A green (or amber) phosphor doesn't go dark when the beam leaves it. Each frame a small
  // pass of our own, on the same device, follows the snapshot (live, in linear
  // light) per channel with the frame's real dt, at half the snapshot's size
  // (the light it keeps is soft, and a quarter of the pixels is a quarter of
  // the memory traffic: on a phone a full-size feedback buffer is what costs):
  //   tail  = max(live * TAIL, tail * exp(-dt / SLOW))
  //   state = max(live, state * exp(-dt / FAST), tail)
  // Lit dots are at full brightness at once. When they go out they drop fast
  // (FAST, so new text over old stays sharp) to a dim afterglow of TAIL of
  // their brightness, which sinks into the black in about two-thirds of a
  // second (SLOW). TAIL is in linear light: 0.09 shows on the sRGB screen as
  // about a third of the dot's brightness (0.28 would look over half as
  // bright, and crowd new text while scrolling). Below 0.002 a fading value is
  // cut to 0, so the picture comes to rest exactly, and after IDLE ms without
  // an upload or a change of power the pass stops. The textures are
  // rgba16float: in 8 bits the dark end of the fade would stick on 1/255 or step.
  // The tube doesn't take the lit dots from here: it samples the full-size
  // snapshot for them, sharp, and from this pass only what has gone out
  // (state's fade and tail less what is lit now, `shown`), so text that stays
  // lit never goes through the half-size buffer.
  // HOT: a dot that has just lit is drawn whiter for a moment (about HOT ms),
  // the beam striking dark phosphor, so a key that was just typed lands
  // brighter than text that has sat there. The rise is found against last
  // pass's brightness, kept in tail's alpha; the heat is kept in state's
  // alpha and given to the tube in shown's.
  // If the pipeline can't be made, the tube shows the snapshot alone.
  // ?hot=ms sets how long a new dot stays hot (?hot=0: not at all).
  const hotParam = new URLSearchParams(location.search).get("hot");
  const PERSIST = { FAST: 30, SLOW: 210, TAIL: 0.09, IDLE: 2000, HOT: hotParam !== null && isFinite(hotParam) ? Number(hotParam) : 60 };
  const toSrgb = (v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
  const GLOW_WGSL = /* wgsl */ `
    struct Glow { fast: f32, slow: f32, tail: f32, power: f32, hot: f32, strike: f32, pad0: f32, pad1: f32 };
    @group(0) @binding(0) var<uniform> glow: Glow;
    @group(0) @binding(1) var live: texture_2d<f32>;
    @group(0) @binding(2) var liveSampler: sampler;
    @group(0) @binding(3) var stateIn: texture_2d<f32>;
    @group(0) @binding(4) var tailIn: texture_2d<f32>;
    struct Out { @location(0) shown: vec4f, @location(1) state: vec4f, @location(2) tail: vec4f };
    @vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
      let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));     // one triangle over the target
      return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
    }
    @fragment fn fs(@builtin(position) at: vec4f) -> Out {
      let xy = vec2i(at.xy);
      // The middle of a half-size texel is the corner of four full-size ones:
      // a linear sample there averages them.
      let size = vec2f(textureDimensions(stateIn));
      let lit = textureSampleLevel(live, liveSampler, at.xy / size, 0.0).rgb * glow.power; // linear light
      let bright = dot(lit, vec3f(0.2126, 0.7152, 0.0722));
      let state = textureLoad(stateIn, xy, 0);
      let last = textureLoad(tailIn, xy, 0);
      var tail = max(lit * glow.tail, last.rgb * glow.slow);
      tail = select(tail, vec3f(0.0), tail < vec3f(0.002));
      var fade = state.rgb * glow.fast;
      fade = select(fade, vec3f(0.0), fade < vec3f(0.002));
      var hot = max(state.a * glow.hot, max(bright - last.a, 0.0) * glow.strike);
      hot = select(hot, 0.0, hot < 0.002);
      let gone = max(max(fade, tail) - lit, vec3f(0.0));
      return Out(vec4f(gone, hot), vec4f(max(lit, max(fade, tail)), hot), vec4f(tail, bright));
    }`;
  async function createGlow() {
    if (!supported || !device || !renderer.backend.isWebGPUBackend) return null;
    if (new URLSearchParams(location.search).get("glow") === "0") return null;   // ?glow=0: without persistence
    try {
      const module = device.createShaderModule({ code: GLOW_WGSL });
      const format = "rgba16float";
      const pipeline = await device.createRenderPipelineAsync({
        layout: "auto",
        vertex: { module, entryPoint: "vs" },
        fragment: { module, entryPoint: "fs", targets: [{ format }, { format }, { format }] },
        primitive: { topology: "triangle-list" },
      });
      const uniforms = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      const sampler = device.createSampler({ magFilter: "linear", minFilter: "linear" });
      return { pipeline, uniforms, sampler, size: [0, 0], shown: null, states: [], tails: [], groups: [], flip: 0,
        last: performance.now(), changedAt: -Infinity };
    } catch (error) {
      show("persistence", `off (${error.message})`);
      return null;
    }
  }
  const glow = await createGlow();
  const showPersistence = () => show("persistence", !glow ? "off" : colorTV
    ? `on, colour TV (P22: fast ${PERSIST.FAST} ms, no long afterglow; new dots hot for ${PERSIST.HOT} ms)`
    : `on (fast ${PERSIST.FAST} ms, afterglow ${Math.round(PERSIST.TAIL * 100)}% linear, ${Math.round(toSrgb(PERSIST.TAIL) * 100)}% as seen, over ${PERSIST.SLOW} ms; new dots hot for ${PERSIST.HOT} ms)`);
  showPersistence();
  const wakeGlow = () => { if (glow) glow.changedAt = performance.now(); };

  // Graphics on the GPU. The form's snapshot is a 1280 x 960 upload, and the
  // graphics as an <img> meant a PNG to encode and that upload for every
  // change: a game's every frame. So the dots go straight to a 560 x 192
  // texture, and a small pass lays them over the snapshot where the <img>
  // stands (kept, invisible, for the layout), with the scanline gaps. The
  // tube and the afterglow read the result as they read the snapshot.
  const COMPOSE_WGSL = /* wgsl */ `
    struct Gfx { rect: vec4f, form: vec2f, rows: f32, visible: f32, glass: vec4f };
    @group(0) @binding(0) var<uniform> gfx: Gfx;
    @group(0) @binding(1) var snap: texture_2d<f32>;
    @group(0) @binding(2) var dots: texture_2d<f32>;
    @vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
      let xy = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
      return vec4f(xy * 2.0 - 1.0, 0.0, 1.0);
    }
    @fragment fn fs(@builtin(position) at: vec4f) -> @location(0) vec4f {
      let size = vec2f(textureDimensions(snap));
      let shot = textureLoad(snap, vec2i(at.xy), 0);
      if (gfx.visible < 0.5) { return shot; }
      // Where this texel is on the form, in CSS px, from the dots' top left.
      let local = at.xy / size * gfx.form - gfx.rect.xy;
      if (any(local < vec2f(0.0)) || local.x >= gfx.rect.z || local.y >= gfx.rows * 4.0) { return shot; }
      let row = floor(local.y / 4.0);
      if (local.y - row * 4.0 >= 3.0) { return gfx.glass; }
      let col = min(floor(local.x / (gfx.rect.z / 560.0)), 559.0);
      return textureLoad(dots, vec2i(i32(col), i32(row)), 0);
    }`;
  const compose = await (async () => {
    if (!supported || !device || !renderer.backend.isWebGPUBackend) return null;
    if (new URLSearchParams(location.search).get("gpugfx") === "0") return null;   // ?gpugfx=0: the <img> way
    try {
      const module = device.createShaderModule({ code: COMPOSE_WGSL });
      const pipeline = await device.createRenderPipelineAsync({
        layout: "auto",
        vertex: { module, entryPoint: "vs" },
        fragment: { module, entryPoint: "fs", targets: [{ format: "rgba8unorm-srgb" }] },
        primitive: { topology: "triangle-list" },
      });
      const uniforms = device.createBuffer({ size: 48, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      const dots = device.createTexture({ size: [560, 192], format: "rgba8unorm-srgb",
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
      return { pipeline, uniforms, dots, group: null, pixels: new Uint8Array(560 * 192 * 4),
        state: { visible: false, rows: 192, glass: [0, 0, 0] } };
    } catch (error) {
      show("graphics", `as an <img> (${error.message})`);
      return null;
    }
  })();
  if (compose) show("graphics", "on the GPU (560 × 192 dots, laid over the snapshot)");
  // The graphics' uniforms: where the <img> stands on the form, in CSS px.
  function composeUniforms() {
    const { visible, rows, glass } = compose.state;
    const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    device.queue.writeBuffer(compose.uniforms, 0, new Float32Array([
      lores.offsetLeft, lores.offsetTop, lores.offsetWidth, 0,
      form.offsetWidth, form.offsetHeight, rows, visible ? 1 : 0,
      lin(glass[0]), lin(glass[1]), lin(glass[2]), 1,
    ]));
  }
  // Snapshot and dots into the texture the tube and the afterglow read.
  function composite() {
    if (!compose?.group) return;
    composeUniforms();
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({ colorAttachments: [{ view: gpuTexture.createView(), loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 1] }] });
    pass.setPipeline(compose.pipeline);
    pass.setBindGroup(0, compose.group);
    pass.draw(3);
    pass.end();
    device.queue.submit([encoder.finish()]);
    wakeGlow();
  }

  // The tube samples the snapshot, rgba8unorm-srgb, so sampling already decodes
  // sRGB (the color space only tells three.js what the texels are); with
  // persistence, also the half-size `shown`, rgba16float in linear light.
  function externalTexture(colorSpace) {
    const t = new THREE.ExternalTexture();
    t.colorSpace = colorSpace;
    t.generateMipmaps = false;
    t.minFilter = THREE.LinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.flipY = false; // uploaded as-is; the plane's UVs flip it
    return t;
  }
  const texture = externalTexture(THREE.SRGBColorSpace);
  const glowTexture = glow ? externalTexture(THREE.LinearSRGBColorSpace) : null;

  // --- The faceplate ------------------------------------------------------------
  // A spherical cap z = CRT_APEX - (R - sqrt(R² - x² - y²)) matching an early-1980s
  // 1R 12-inch tube, with the inner bezel reveal moulded around its receding rim and
  // corners. Only z moves: x, y and the UVs stay on the FACE_W × 1 grid so hit testing
  // maps the form cleanly onto the glass.
  // Displaced on the CPU, not with a positionNode: the Raycaster (touch ripple,
  // hit testing) and the bounding sphere only see the geometry's own positions.
  const geometry = new THREE.PlaneGeometry(FACE_W, 1, 56, 42);
  const position = geometry.attributes.position, normal = geometry.attributes.normal;
  const n = new THREE.Vector3();
  let sumZ = 0;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i), z = bulge(x, y), [gx, gy] = slope(x, y);
    position.setZ(i, z);
    sumZ += z;
    n.set(-gx, -gy, 1).normalize();
    normal.setXYZ(i, n.x, n.y, n.z);
  }
  const avgZ = sumZ / position.count;
  // WebGPU texture rows run top-down, like the DOM, so flip V on the plane.
  const uvs = geometry.attributes.uv;
  for (let i = 0; i < uvs.count; i++) uvs.setY(i, 1 - uvs.getY(i));
  geometry.computeBoundingSphere();

  // --- The CRT look ---------------------------------------------------------------
  // All in the faceplate's own material, measured in the form's CSS pixels
  // (not texels, so it doesn't change with the pixel ratio). Nothing here
  // changes the HTML, so none of it causes uploads. No barrel distortion or
  // other UV warp: the browser hit-tests the form where the plane's UVs put
  // it, and the curve already comes from the geometry.
  const pxSize = uniform(new THREE.Vector2(form.offsetWidth, form.offsetHeight));
  const st = uv();
  const p = st.mul(pxSize);
  const onePx = vec2(1).div(pxSize);
  // The beam: the tube's power (with persistence, cut at once on switching off,
  // and the afterglow fades the picture), and what is lit at a point, plus
  // what has gone out but still glows, and the extra white of dots just lit.
  const beam = uniform(1);
  // A green dot just lit goes toward white-green, an amber one toward pale
  // amber; on a colour tube, toward white.
  const HOT = { green: new THREE.Vector3(0.18, 0.34, 0.10), amber: new THREE.Vector3(0.36, 0.28, 0.12),
    color: new THREE.Vector3(0.22, 0.22, 0.22) };
  const hotTint = uniform((HOT[tube] ?? HOT.green).clone());
  const glowAt = (offset, lit) => {
    if (!glowTexture) return lit;
    const g = sample(glowTexture, st.add(offset));
    return max(lit, g.rgb).add(hotTint.mul(g.a).mul(max(lit.r, max(lit.g, lit.b))));
  };
  const at = (offset) => glowAt(offset, sample(texture, st.add(offset)).rgb.mul(beam));
  // The beam's spot on the glass isn't a sharp square: the middle of the
  // picture is four taps about a third of a texel round each point.
  const texel = uniform(new THREE.Vector2(1, 1));
  const SPOT = 0.3;
  const spotAt = (offset) => {
    const s = texel.mul(SPOT), t = vec2(s.x, s.y.negate());
    const lit = sample(texture, st.add(offset).add(s)).rgb.add(sample(texture, st.add(offset).sub(s)).rgb)
      .add(sample(texture, st.add(offset).add(t)).rgb).add(sample(texture, st.add(offset).sub(t)).rgb).mul(0.25);
    return glowAt(offset, lit.mul(beam));
  };
  // The green tube has one phosphor, no shadow mask or aperture grille, and no
  // convergence fringes. The colour TV is drawn the same way: its colours come
  // from the signal (drawGraphics), and its mask isn't modelled.
  let picture = spotAt(vec2(0));
  // Phosphor bloom without a bloom pass: three rings of 8 taps, from under one
  // dot to about three dots out (close enough that they blur rather than show
  // as ghost copies), so lit dots bleed into each other and
  // the text has a soft halo on the black glass.
  function halo(radius) {
    const r = onePx.mul(radius), d = r.mul(0.7071);
    return at(vec2(r.x, 0)).add(at(vec2(r.x.negate(), 0))).add(at(vec2(0, r.y))).add(at(vec2(0, r.y.negate())))
      .add(at(d)).add(at(d.negate())).add(at(vec2(d.x, d.y.negate()))).add(at(vec2(d.x.negate(), d.y)))
      .mul(1 / 8);
  }
  picture = picture.add(halo(2.5).mul(0.3)).add(halo(6).mul(0.2)).add(halo(11).mul(0.12));
  // Scanlines on the dot rows (one row = 4 CSS px, lit for the top 3). The
  // text already has its gaps; this darkens the halo between rows as well.
  // It fades out as its period nears two screen pixels, where it would only
  // make moiré (the texture has no mipmaps).
  const line = p.y.div(4).sub(0.375);
  const scanFade = smoothstep(0.25, 0.5, fwidth(line)).oneMinus();
  picture = picture.mul(mix(float(1), cos(line.mul(2 * Math.PI)).mul(0.25).add(0.85), scanFade));
  // Vignette, and the picture's rounded corners matching the moulded CRT gasket.
  picture = picture.mul(pow(st.x.mul(st.y).mul(st.x.oneMinus()).mul(st.y.oneMinus()).mul(16), 0.12));
  const CORNER = 0.085 * form.offsetHeight;
  const q = abs(p.sub(pxSize.mul(0.5))).sub(pxSize.mul(0.5).sub(CORNER));
  const corner = length(max(q, vec2(0))).add(min(max(q.x, q.y), 0)).sub(CORNER);
  const edge = max(fwidth(corner), 0.01);
  picture = picture.mul(smoothstep(edge.negate(), edge, corner).oneMinus());

  // Glass: a Fresnel sheen toward grazing angles and a soft highlight from a
  // fixed light in the room. Both follow the bulge's normals, which is what
  // makes the faceplate read as curved.
  // The light is up and to the left, where the default view reflects it
  // into the upper left of the glass.
  const lightDir = uniform(new THREE.Vector3(-0.65, 0.45, 0.6).normalize()); // world space
  const facing = dot(normalView, positionViewDirection).clamp(0, 1);
  const toLight = dot(reflectVector, lightDir);
  // Kept faint: on a black screen any reflection is the brightest thing on
  // the glass, and the text should be.
  const glare = pow(facing.oneMinus(), 4).mul(0.12)
    .add(smoothstep(0.9, 0.985, toLight).mul(0.012))
    .add(smoothstep(0.99, 0.999, toLight).mul(0.04));
  // The moving reflection stripe and the touch ripple, in screen-local units.
  // The stripe bends with the bulge (z), as a reflection in curved glass does.
  const xy = positionLocal.xy;
  const reflectionX = uniform(0);
  const touchPoint = uniform(new THREE.Vector2());
  const touchAge = uniform(1);
  const stripe = xy.x.add(xy.y.mul(0.42)).sub(positionLocal.z.mul(2.6)).sub(reflectionX).abs();
  const reflection = smoothstep(0.015, 0.18, stripe).oneMinus().mul(0.035);
  const radius = xy.distance(touchPoint);
  const ring = smoothstep(0.002, 0.016, radius.sub(touchAge.mul(0.31)).abs())
    .oneMinus().mul(touchAge.oneMinus()).mul(0.75);
  const crt = new THREE.MeshBasicNodeMaterial();
  crt.colorNode = mix(picture.add(glare), mix(color(0xe9ffff), color(0x76ffce), ring), reflection.add(ring).clamp());
  const screen = new THREE.Mesh(geometry, crt);
  head.add(screen);

  const ray = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const eye = new THREE.Vector3();
  let touchedAt = -Infinity, poweredOn = true, powerDownAt = null, power = 1;
  canvas.addEventListener("pointerdown", event => {
    if (event.button !== 0) return;
    const bounds = canvas.getBoundingClientRect();
    pointer.set(2 * (event.clientX - bounds.left) / bounds.width - 1,
      1 - 2 * (event.clientY - bounds.top) / bounds.height);
    ray.setFromCamera(pointer, camera);
    const firstHit = ray.intersectObject(head, true)[0];
    powerDownAt = firstHit && monitor.powerControls.has(firstHit.object)
      ? [event.clientX, event.clientY] : null;
  });
  canvas.addEventListener("pointerup", event => {
    if (!powerDownAt || Math.hypot(event.clientX - powerDownAt[0], event.clientY - powerDownAt[1]) > 6) return;
    powerDownAt = null;
    poweredOn = !poweredOn;
    monitor.setPower(poweredOn);
    // The monitor has its own power: the Apple II keeps running (and booting)
    // in the dark, and the tube just warms up on whatever is on the screen.
  });
  form.addEventListener("pointerdown", event => {
    // Only presses on the controls; a drag from the board's text or background orbits.
    if (!event.target.closest("label")) return;
    const bounds = canvas.getBoundingClientRect();
    pointer.set(2 * (event.clientX - bounds.left) / bounds.width - 1,
      1 - 2 * (event.clientY - bounds.top) / bounds.height);
    ray.setFromCamera(pointer, camera);
    const hit = ray.intersectObject(screen)[0];
    if (!hit) return;
    const point = screen.worldToLocal(hit.point);
    touchPoint.value.set(point.x, point.y);
    touchedAt = performance.now();
  });

  // gpuTexture: what the tube and the afterglow read. With graphics on the GPU
  // the snapshot goes to snapTexture and composite() makes gpuTexture from it.
  let allocated = [0, 0], uploads = 0, failures = 0, gpuTexture = null, snapTexture = null;

  // The browser's default size for the snapshot follows the form's transform
  // on the canvas, and on a phone it came out at 8058 × 5629: with persistence's
  // rgba16float textures that is a 363 MB upload buffer, past the device's
  // 256 MB limit, and the device was lost (a blank scene). No more than the
  // form's CSS size × the pixel ratio is ever seen, so it is scaled down to
  // that, keeping its shape, and kept within the device's texture limit.
  let defaultSize = [0, 0];
  function snapshotSize() {
    let w, h;
    try {
      const s = canvas.getElementImageDefaultSize(form);
      [w, h] = [s.width, s.height];
    } catch {
      const r = form.getBoundingClientRect();
      const scale = canvas.width / canvas.clientWidth;
      [w, h] = [r.width * scale, r.height * scale];
    }
    defaultSize = [Math.ceil(w), Math.ceil(h)];
    const ratio = renderer.getPixelRatio(), most = device.limits.maxTextureDimension2D;
    const fit = Math.min(1, (form.offsetWidth * ratio) / w, (form.offsetHeight * ratio) / h, most / w, most / h);
    return [Math.max(1, Math.ceil(w * fit)), Math.max(1, Math.ceil(h * fit))];
  }

  function allocate() {
    const [w, h] = snapshotSize();
    if (allocated[0] === w && allocated[1] === h) return;
    const old = gpuTexture, oldSnap = snapTexture;
    const target = () => device.createTexture({
      size: [w, h],
      format: "rgba8unorm-srgb",
      // RENDER_ATTACHMENT: drawElementImageToTexture renders into it.
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
    });
    gpuTexture = target();
    snapTexture = compose ? target() : gpuTexture;
    if (compose) compose.group = device.createBindGroup({
      layout: compose.pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: compose.uniforms } },
        { binding: 1, resource: snapTexture.createView() },
        { binding: 2, resource: compose.dots.createView() },
      ],
    });
    const oldGlow = glow ? [glow.shown, ...glow.states, ...glow.tails] : [];
    // dispose() drops three.js's binding (it never destroys an external
    // texture); needsUpdate makes it pick up the new one on the next render.
    const hand = (t, source, size) => {
      t.dispose();
      t.sourceTexture = source;
      t.image = { width: size[0], height: size[1] };
      t.needsUpdate = true;
    };
    if (glow) {
      // Half size, rounded up. New textures start at zero: the afterglow
      // begins again at this size.
      const size = [Math.ceil(w / 2), Math.ceil(h / 2)];
      const make = () => device.createTexture({ size, format: "rgba16float",
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
      glow.size = size;
      glow.shown = make();
      glow.states = [make(), make()];
      glow.tails = [make(), make()];
      // Two bind groups, one for each way round the ping-pong.
      glow.groups = [0, 1].map((k) => device.createBindGroup({
        layout: glow.pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: glow.uniforms } },
          { binding: 1, resource: gpuTexture.createView() },
          { binding: 2, resource: glow.sampler },
          { binding: 3, resource: glow.states[k].createView() },
          { binding: 4, resource: glow.tails[k].createView() },
        ],
      }));
      glow.flip = 0;
      hand(glowTexture, glow.shown, size);
      wakeGlow();
    }
    hand(texture, gpuTexture, [w, h]);
    texel.value.set(1 / w, 1 / h);
    old?.destroy();
    if (oldSnap !== old) oldSnap?.destroy();
    for (const t of oldGlow) t?.destroy();
    allocated = [w, h];
    show("texture", `${w} × ${h} (CSS ${form.offsetWidth} × ${form.offsetHeight}, DPR ${renderer.getPixelRatio()}` +
      `${defaultSize[0] > w ? `, browser's size ${defaultSize[0]} × ${defaultSize[1]}` : ""})` +
      (glow ? `; afterglow ${glow.size[0]} × ${glow.size[1]}` : ""));
  }

  function upload() {
    if (!supported || !device || !renderer.backend.isWebGPUBackend) return;
    allocate();
    device.pushErrorScope("validation");
    try {
      device.queue.drawElementImageToTexture(
        { source: form },
        { texture: snapTexture, size: { width: allocated[0], height: allocated[1] } }
      );
      failures = 0;
      composite();
      wakeGlow();
      show("uploads", ++uploads);
    } catch (error) {
      // Seen with software rendering (SwiftShader): the browser can't copy
      // the form's paint, and the tube would go on showing an old frame
      // while BASIC carries on. Try again on the next frame a few times;
      // if it never works, say so instead of looking frozen.
      failures++;
      show("upload error", `${error.message} (${failures} in a row)`);
      if (failures < 5) requestAnimationFrame(() => canvas.requestPaint());
      else notify("This browser couldn't copy the page into the GPU texture (software rendering, or hardware acceleration turned off?), so the screen can't update here.");
    } finally {
      device.popErrorScope()
        .then((e) => { if (e) show("upload error", e.message); })
        .catch(() => {});                                  // the device is gone: nothing to report to
    }
  }

  // three.js samples the texture from the first frame, so give it one now,
  // sized from the canvas scale; the first paint event resizes it if needed.
  if (device) allocate();

  // One step of the persistence pass, before three.js draws the frame.
  function stepGlow(now, power) {
    if (!glow || !glow.shown) return;
    const dt = Math.min(1000, Math.max(0, now - glow.last));
    glow.last = now;
    if (now - glow.changedAt > PERSIST.IDLE) return;     // at rest: nothing would change
    device.queue.writeBuffer(glow.uniforms, 0, new Float32Array([
      Math.exp(-dt / PERSIST.FAST), Math.exp(-dt / PERSIST.SLOW), colorTV ? 0 : PERSIST.TAIL, power,
      PERSIST.HOT > 0 ? Math.exp(-dt / PERSIST.HOT) : 0, PERSIST.HOT > 0 ? 1 : 0, 0, 0,
    ]));
    const encoder = device.createCommandEncoder();
    const target = (t) => ({ view: t.createView(), loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 0] });
    const pass = encoder.beginRenderPass({
      colorAttachments: [target(glow.shown), target(glow.states[1 - glow.flip]), target(glow.tails[1 - glow.flip])],
    });
    pass.setPipeline(glow.pipeline);
    pass.setBindGroup(0, glow.groups[glow.flip]);
    pass.draw(3);
    pass.end();
    device.queue.submit([encoder.finish()]);
    glow.flip = 1 - glow.flip;
  }

  canvas.addEventListener("paint", (event) => {
    if (event.changedElements.includes(form)) upload();
  });
  if (supported) canvas.requestPaint();

  // --- Hit testing -----------------------------------------------------------
  // Same mapping as lib/html-texture.js: element px -> faceplate -> clip -> canvas
  // CSS px. updateElementGeometry takes one projective matrix, i.e. one plane,
  // and the faceplate is curved, so no matrix fits all of it. The browser only
  // hit-tests where the pointer is, though, so for a mouse or pen the plane is
  // the faceplate's tangent plane under the pointer: exact there, and still
  // well under a pixel off one pointer event later. A finger has no hover, so
  // a tap lands on the plane at the faceplate's average depth (avgZ),
  // and its click and focus follow that first hit: measured in Chrome 158,
  // up to ~16 form px off from the default view and ~35 px from the steepest
  // allowed angle. The fields and button are big enough for that; once the
  // finger is down (dragging a text selection, say) the tangent plane is back.
  const local = new THREE.Matrix4(), toCss = new THREE.Matrix4(), m = new THREE.Matrix4();
  const screenFront = new THREE.Vector3(), toEye = new THREE.Vector3();
  let aim = null; // [clientX, clientY] of the pointer, while there is one
  function track(event) {
    aim = [event.clientX, event.clientY];
    updateHitTest(); // before the next event is hit-tested, not just on the next frame
  }
  // Capture phase: the form stops some events from bubbling up to the canvas.
  canvas.addEventListener("pointerdown", track, { capture: true });
  canvas.addEventListener("pointermove", track, { capture: true });
  // Fires when a mouse leaves the canvas, and after every pointerup of a finger.
  canvas.addEventListener("pointerleave", () => { aim = null; });

  function updateHitTest() {
    if (!canvas.updateElementGeometry) return;
    // The layout size, not getBoundingClientRect(): once a canvas transform is
    // set, the bounding rect is the projected quad.
    const width = form.offsetWidth, height = form.offsetHeight;
    let x0 = 0, y0 = 0, z0 = avgZ, gx = 0, gy = 0;
    if (aim) {
      const bounds = canvas.getBoundingClientRect();
      pointer.set(2 * (aim[0] - bounds.left) / bounds.width - 1, 1 - 2 * (aim[1] - bounds.top) / bounds.height);
      ray.setFromCamera(pointer, camera);
      const hit = ray.intersectObject(screen)[0];
      if (hit) {
        ({ x: x0, y: y0 } = screen.worldToLocal(hit.point));
        z0 = bulge(x0, y0);
        [gx, gy] = slope(x0, y0);
      }
    }
    // Element px (ex, ey) -> x = a·ex - HX, y = c·ey + 0.5 on the faceplate, and
    // z on the plane z0 + gx (x - x0) + gy (y - y0). With gx = gy = z0 = 0
    // this is the flat plane's mapping.
    const a = FACE_W / width, c = -1 / height;
    local.set(
      a, 0, 0, -HX,
      0, c, 0, 0.5,
      gx * a, gy * c, 1, z0 + gx * (-HX - x0) + gy * (0.5 - y0),
      0, 0, 0, 1);
    const cw = canvas.clientWidth, ch = canvas.clientHeight;
    toCss.set(cw / 2, 0, 0, cw / 2, 0, -ch / 2, 0, ch / 2, 0, 0, 1, 0, 0, 0, 0, 1);
    m.multiplyMatrices(toCss, camera.projectionMatrix)
      .multiply(camera.matrixWorldInverse).multiply(screen.matrixWorld).multiply(local);
    const e = m.elements;
    e[2] = e[6] = e[14] = 0; e[10] = 1;
    // Seen from behind, the projection is mirrored but still valid, so the
    // form would take clicks on the back of the housing.
    screen.getWorldDirection(screenFront);
    const behind = screenFront.dot(toEye.subVectors(camera.position, screen.getWorldPosition(toEye))) <= 0;
    const wasInert = form.inert;
    form.inert = !poweredOn || behind;
    if (wasInert && !form.inert) onFocusable();
    canvas.updateElementGeometry(form, { canvasTransform: DOMMatrix.fromFloat64Array(Float64Array.from(e)) });
  }

  addEventListener("resize", () => {
    const previousOrbit = orbitDistance(camera.aspect);
    camera.aspect = innerWidth / innerHeight;
    camera.position.sub(controls.target).multiplyScalar(orbitDistance(camera.aspect) / previousOrbit).add(controls.target);
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight, false);
  });

  let frameHook = null;   // run before each frame is drawn (the machine's frame)
  renderer.setAnimationLoop((time) => {
    try { frameHook?.(time); } catch (error) { console.error(error); }
    controls.update(); // Rebuild the orbit orientation before applying screen-space roll.
    camera.rotateZ(roll);
    head.worldToLocal(eye.copy(camera.position)).normalize();
    reflectionX.value = 0.97 - eye.x * 1.65 - eye.y * 0.30;
    const now = performance.now();
    touchAge.value = Math.min(1, (now - touchedAt) / 420);
    // The tube warms up over a few frames. With persistence, switching off
    // cuts the beam at once and the phosphor's afterglow does the fading.
    power += ((poweredOn ? 1 : 0) - power) * 0.22;
    if (Math.abs((poweredOn ? 1 : 0) - power) > 0.001) wakeGlow();
    beam.value = glow ? (poweredOn ? power : 0) : power;
    stepGlow(now, beam.value);
    renderer.render(scene, camera);
    updateHitTest();
  });

  return {
    renderer, camera, controls, screen, texture, glowTexture, bulge,
    get uploads() { return uploads; },
    get poweredOn() { return poweredOn; },
    // Where a pointer at (x, y) on the page is on the glass: [across, down],
    // 0 to 1, held at the glass's edges while it is on the monitor's bezel or
    // case; null when it isn't on the monitor at all.
    glassAt(x, y) {
      const bounds = canvas.getBoundingClientRect();
      pointer.set(2 * (x - bounds.left) / bounds.width - 1, 1 - 2 * (y - bounds.top) / bounds.height);
      ray.setFromCamera(pointer, camera);
      const hit = ray.intersectObject(head, true)[0];
      if (!hit) return null;
      if (!screen.geometry.boundingBox) screen.geometry.computeBoundingBox();
      const box = screen.geometry.boundingBox, at = screen.worldToLocal(hit.point.clone());
      const unit = (v) => Math.max(0, Math.min(1, v));
      return [unit((at.x - box.min.x) / (box.max.x - box.min.x)), unit((box.max.y - at.y) / (box.max.y - box.min.y))];
    },
    powerOn() { poweredOn = true; monitor.setPower(true); },
    // fn(time) runs at the start of every frame, before the picture is drawn;
    // time is the frame's own (requestAnimationFrame's), on performance.now()'s clock.
    onFrame(fn) { frameHook = fn; },
    setTube(screen) {
      tube = screen;
      colorTV = tube === "color";
      hotTint.value.copy(HOT[tube] ?? HOT.green);
      showPersistence();
    },
    // Graphics on the GPU: 560 x 192 half dots, a row per dot row.
    dotsOnGpu: Boolean(compose),
    showDots(visible, rows) {
      if (compose.state.visible === visible && compose.state.rows === rows) return;
      compose.state.visible = visible; compose.state.rows = rows;
      requestAnimationFrame(composite);    // after the layout puts the <img> in place
    },
    drawDots(pixels, rows, glass) {
      compose.state.glass = glass;
      device.queue.writeTexture({ texture: compose.dots }, pixels, { bytesPerRow: 560 * 4 }, [560, rows]);
      composite();
    },
  };
}
