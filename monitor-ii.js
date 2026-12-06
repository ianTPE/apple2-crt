// The monitor round the picture tube, in three.js.
import * as THREE from "three/webgpu";

// Modelled after the 1983 Apple Monitor II (A2M2010): a wide, crisp-cornered
// Apple-beige outer cabinet housing an independently tilted dark earth-brown
// inner CRT bezel, with the latching power button and green pilot light at
// the upper right and a stepped-in dark-brown rear tube cover.
export function createMonitorII() {
  // The faceplate is 4:3, like the picture tubes of the time: FACE_W × 1.
  // Everything round it (bezel, reveal, housing) is sized from it.
  const FACE_W = 4 / 3;
  const head = new THREE.Group();

  const beigePlastic = new THREE.MeshStandardMaterial({ color: 0xd9cfb9, roughness: 0.58 });
  const brownPlastic = new THREE.MeshStandardMaterial({ color: 0x3d3228, roughness: 0.68 });
  const brownReveal = new THREE.MeshStandardMaterial({ color: 0x332921, roughness: 0.74 });
  const darkRecess = new THREE.MeshStandardMaterial({ color: 0x181411, roughness: 0.92 });

  function roundedRect(path, w, h, r, cx = 0, cy = 0) {
    const x = cx - w / 2, y = cy - h / 2;
    path.moveTo(x + r, y);
    path.lineTo(x + w - r, y); path.quadraticCurveTo(x + w, y, x + w, y + r);
    path.lineTo(x + w, y + h - r); path.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    path.lineTo(x + r, y + h); path.quadraticCurveTo(x, y + h, x, y + h - r);
    path.lineTo(x, y + r); path.quadraticCurveTo(x, y, x + r, y);
    return path;
  }

  function sampleRoundedRect(w, h, r, cx = 0, cy = 0, edgeSegs = 16, cornerSegs = 10) {
    const pts = [], hx = w / 2 - r, hy = h / 2 - r;
    const corners = [
      [cx + hx, cy - hy, -Math.PI / 2, 0],
      [cx + hx, cy + hy, 0, Math.PI / 2],
      [cx - hx, cy + hy, Math.PI / 2, Math.PI],
      [cx - hx, cy - hy, Math.PI, 1.5 * Math.PI],
    ];
    for (let c = 0; c < 4; c++) {
      const [ox, oy, a0, a1] = corners[c];
      for (let j = 0; j < cornerSegs; j++) {
        const a = a0 + (a1 - a0) * (j / cornerSegs);
        pts.push({ x: ox + r * Math.cos(a), y: oy + r * Math.sin(a) });
      }
      const [nx, ny, na0] = corners[(c + 1) % 4];
      const x0 = ox + r * Math.cos(a1), y0 = oy + r * Math.sin(a1);
      const x1 = nx + r * Math.cos(na0), y1 = ny + r * Math.sin(na0);
      for (let j = 0; j < edgeSegs; j++) {
        const t = j / edgeSegs;
        pts.push({ x: x0 + (x1 - x0) * t, y: y0 + (y1 - y0) * t });
      }
    }
    return pts;
  }

  function loftLoops(loops, outward = false, edgeSegs = 16) {
    const geo = new THREE.BufferGeometry();
    const vertices = [], indices = [];
    for (const [width, height, radius, z, cy = 0] of loops) {
      const loop = sampleRoundedRect(width, height, radius, 0, cy, edgeSegs, 10);
      const start = vertices.length / 3;
      const firstIndex = indices.length;
      for (let i = 0; i < loop.length; i++) {
        const vz = typeof z === "function" ? z(loop[i].x, loop[i].y) : z;
        vertices.push(loop[i].x, loop[i].y, vz);
        if (start === 0) continue;
        const next = (i + 1) % loop.length;
        const prev = start - loop.length;
        if (outward) {
          indices.push(prev + i, start + i, prev + next, prev + next, start + i, start + next);
        } else {
          indices.push(prev + i, prev + next, start + i, prev + next, start + next, start + i);
        }
      }
      if (start) geo.addGroup(firstIndex, indices.length - firstIndex, geo.groups.length);
    }
    geo.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  // --- Outer beige cabinet (sits slightly flatter so the inner brown bezel tilts up) ---
  const outerCabinet = new THREE.Group();
  outerCabinet.rotation.x = 0.032;
  outerCabinet.position.y = 0.003;
  head.add(outerCabinet);

  // 37 × 27 cm (~1.37 : 1) outer proportions with tight moulded corners and a taller lower chin.
  const CASE_W = 1.816, CASE_H = 1.324, CASE_CY = -0.036, SHROUD_BEVEL = 0.012, SHROUD_DEPTH = 0.22;
  const shroudShape = roundedRect(new THREE.Shape(), CASE_W, CASE_H, 0.026, 0, CASE_CY);
  shroudShape.holes.push(roundedRect(new THREE.Path(), 1.630 + 2 * SHROUD_BEVEL, 1.084 + 2 * SHROUD_BEVEL, 0.020 + SHROUD_BEVEL));
  const frontShroud = new THREE.Mesh(new THREE.ExtrudeGeometry(shroudShape, {
    depth: SHROUD_DEPTH, bevelEnabled: true, bevelThickness: SHROUD_BEVEL, bevelSize: SHROUD_BEVEL, bevelSegments: 3, curveSegments: 10,
  }), beigePlastic);
  frontShroud.position.z = 0.068 - SHROUD_DEPTH - SHROUD_BEVEL;
  outerCabinet.add(frontShroud);

  // Rear half of the main beige cabinet, separated by a subtle moulded parting line.
  const rearBodyShape = roundedRect(new THREE.Shape(), CASE_W, CASE_H, 0.026, 0, CASE_CY);
  const rearShroud = new THREE.Mesh(new THREE.ExtrudeGeometry(rearBodyShape, {
    depth: 0.26, bevelEnabled: true, bevelThickness: SHROUD_BEVEL, bevelSize: SHROUD_BEVEL, bevelSegments: 3, curveSegments: 10,
  }), beigePlastic);
  rearShroud.position.z = -0.438;
  outerCabinet.add(rearShroud);

  // Dark shadow liner along the inner walls of the tilt clearance cavity.
  const linerShape = roundedRect(new THREE.Shape(), 1.636, 1.090, 0.022);
  linerShape.holes.push(roundedRect(new THREE.Path(), 1.628, 1.082, 0.019));
  const cavityLiner = new THREE.Mesh(new THREE.ExtrudeGeometry(linerShape, {
    depth: 0.212, bevelEnabled: false, curveSegments: 8,
  }), darkRecess);
  cavityLiner.position.z = -0.156;
  outerCabinet.add(cavityLiner);
  const cavityBack = new THREE.Mesh(new THREE.PlaneGeometry(1.66, 1.12), darkRecess);
  cavityBack.position.z = -0.152;
  outerCabinet.add(cavityBack);

  // Cooling louver slots flush with the top rear deck and lower side flanks of the beige shroud.
  const topSlotGeo = new THREE.BoxGeometry(0.015, 0.003, 0.14);
  for (const side of [-1, 1]) {
    for (let i = 0; i < 9; i++) {
      const slot = new THREE.Mesh(topSlotGeo, darkRecess);
      slot.position.set(side * (0.25 + i * 0.040), 0.6372, -0.29);
      outerCabinet.add(slot);
    }
  }
  const sideSlotGeo = new THREE.BoxGeometry(0.003, 0.014, 0.15);
  for (const side of [-1, 1]) {
    for (let i = 0; i < 7; i++) {
      const slot = new THREE.Mesh(sideSlotGeo, darkRecess);
      slot.position.set(side * 0.9192, -0.44 + i * 0.040, -0.29);
      outerCabinet.add(slot);
    }
  }

  // Recessed lower plinth / desk foot under the beige chin.
  const plinthShape = roundedRect(new THREE.Shape(), 1.70, 0.38, 0.022);
  const plinth = new THREE.Mesh(new THREE.ExtrudeGeometry(plinthShape, {
    depth: 0.034, bevelEnabled: false, curveSegments: 6,
  }), brownPlastic);
  plinth.rotation.x = Math.PI / 2;
  plinth.position.set(0, -0.708, -0.18);
  outerCabinet.add(plinth);

  // Left-aligned chin nameplate plaque (aligned with the left edge of the recessed bezel).
  const badgePocket = new THREE.Mesh(new THREE.BoxGeometry(0.162, 0.042, 0.008),
    new THREE.MeshStandardMaterial({ color: 0xbcae96, roughness: 0.7 }));
  badgePocket.position.set(-0.734, -0.626, 0.066);
  outerCabinet.add(badgePocket);
  const badgePlate = new THREE.Mesh(new THREE.BoxGeometry(0.152, 0.034, 0.008),
    new THREE.MeshStandardMaterial({ color: 0xeae4d3, roughness: 0.36, metalness: 0.2 }));
  badgePlate.position.set(-0.734, -0.626, 0.068);
  outerCabinet.add(badgePlate);
  const badgeTexture = new THREE.TextureLoader().load("./crt-badge.svg");
  badgeTexture.colorSpace = THREE.SRGBColorSpace;
  const badgeMark = new THREE.Mesh(new THREE.PlaneGeometry(0.144, 0.027),
    new THREE.MeshBasicMaterial({ map: badgeTexture, transparent: true }));
  badgeMark.position.set(-0.734, -0.626, 0.073);
  outerCabinet.add(badgeMark);

  // Stepped-in dark earth-brown rear CRT tube cover and electron-gun neck cap,
  // shifted slightly upward to leave the lower rear chassis apron for ports and knobs.
  const rearCover = new THREE.Mesh(loftLoops([
    [1.46, 0.98, 0.042, -0.440, 0.035],
    [1.42, 0.94, 0.042, -0.600, 0.035],
    [1.14, 0.78, 0.046, -0.772, 0.035],
  ], true), brownPlastic);
  outerCabinet.add(rearCover);
  const rearCap = new THREE.Mesh(new THREE.ExtrudeGeometry(
    roundedRect(new THREE.Shape(), 1.116, 0.756, 0.034, 0, 0.035),
    { depth: 0.020, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.012, bevelSegments: 3, curveSegments: 10 }
  ), brownPlastic);
  rearCap.position.z = -0.774;
  outerCabinet.add(rearCap);

  const neckCap = new THREE.Mesh(new THREE.ExtrudeGeometry(
    roundedRect(new THREE.Shape(), 0.45, 0.39, 0.032, 0, 0.035),
    { depth: 0.115, bevelEnabled: true, bevelThickness: 0.016, bevelSize: 0.016, bevelSegments: 3, curveSegments: 10 }
  ), brownPlastic);
  neckCap.position.z = -0.895;
  outerCabinet.add(neckCap);

  // Moulded cooling louvers flush on the top deck, rear face, and neck cap of the CRT cover.
  const rearTopSlotGeo = new THREE.BoxGeometry(0.015, 0.003, 0.11);
  for (const side of [-1, 1]) {
    for (let i = 0; i < 8; i++) {
      const slot = new THREE.Mesh(rearTopSlotGeo, darkRecess);
      slot.position.set(side * (0.14 + i * 0.040), 0.514, -0.52);
      slot.rotation.x = -0.125;
      outerCabinet.add(slot);
    }
  }
  const rearFaceSlotGeo = new THREE.BoxGeometry(0.16, 0.014, 0.004);
  for (const side of [-1, 1]) {
    for (let i = 0; i < 9; i++) {
      const slot = new THREE.Mesh(rearFaceSlotGeo, darkRecess);
      slot.position.set(side * 0.39, -0.14 + i * 0.044, -0.785);
      outerCabinet.add(slot);
    }
  }
  const neckCapSlotGeo = new THREE.BoxGeometry(0.24, 0.012, 0.004);
  for (let i = 0; i < 5; i++) {
    const slot = new THREE.Mesh(neckCapSlotGeo, darkRecess);
    slot.position.set(0, -0.045 + i * 0.040, -0.910);
    outerCabinet.add(slot);
  }

  // Four recessed case-assembly screw wells near the corners of the beige rear face.
  const screwWellGeo = new THREE.CylinderGeometry(0.018, 0.018, 0.014, 14);
  screwWellGeo.rotateX(Math.PI / 2);
  for (const sx of [-0.82, 0.82]) {
    for (const sy of [0.54, -0.60]) {
      const well = new THREE.Mesh(screwWellGeo, darkRecess);
      well.position.set(sx, sy, -0.446);
      outerCabinet.add(well);
    }
  }

  // Lower rear connector, rating-label, and picture-calibration bay (A2M2010 layout).
  const rearBay = new THREE.Mesh(new THREE.BoxGeometry(1.46, 0.165, 0.010), brownReveal);
  rearBay.position.set(0, -0.578, -0.449);
  outerCabinet.add(rearBay);

  // Recessed 3-prong AC power inlet.
  const metalMat = new THREE.MeshStandardMaterial({ color: 0xcfd3d4, roughness: 0.32, metalness: 0.72 });
  const acWell = new THREE.Mesh(new THREE.BoxGeometry(0.145, 0.098, 0.016), darkRecess);
  acWell.position.set(0.55, -0.578, -0.451);
  outerCabinet.add(acWell);
  const prongGeo = new THREE.BoxGeometry(0.008, 0.028, 0.022);
  for (const [px, py] of [[0.518, -0.586], [0.582, -0.586], [0.550, -0.562]]) {
    const prong = new THREE.Mesh(prongGeo, metalMat);
    prong.position.set(px, py, -0.456);
    outerCabinet.add(prong);
  }

  // Specification & serial rating plate in the centre of the lower rear bay.
  const specPlate = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.122, 0.008),
    new THREE.MeshStandardMaterial({ color: 0xdad5c7, roughness: 0.48, metalness: 0.12 }));
  specPlate.position.set(0.08, -0.578, -0.453);
  outerCabinet.add(specPlate);
  const specHeader = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.022, 0.006), brownPlastic);
  specHeader.position.set(0.08, -0.540, -0.456);
  outerCabinet.add(specHeader);
  for (let i = 0; i < 3; i++) {
    const lineBar = new THREE.Mesh(new THREE.BoxGeometry(0.34 - i * 0.05, 0.008, 0.006),
      new THREE.MeshStandardMaterial({ color: 0x6b6357, roughness: 0.7 }));
    lineBar.position.set(0.08 + i * 0.025, -0.568 - i * 0.022, -0.456);
    outerCabinet.add(lineBar);
  }

  // Three rear calibration knobs (V-SIZE, V-HOLD, SUB-BRIGHT).
  const knobGeo = new THREE.CylinderGeometry(0.025, 0.027, 0.032, 18);
  knobGeo.rotateX(Math.PI / 2);
  const knobSlotGeo = new THREE.BoxGeometry(0.034, 0.006, 0.008);
  for (let i = 0; i < 3; i++) {
    const kx = -0.26 - i * 0.095;
    const knob = new THREE.Mesh(knobGeo, darkRecess);
    knob.position.set(kx, -0.578, -0.464);
    outerCabinet.add(knob);
    const notch = new THREE.Mesh(knobSlotGeo, brownPlastic);
    notch.position.set(kx, -0.578, -0.479);
    notch.rotation.z = -0.35 + i * 0.45;
    outerCabinet.add(notch);
  }

  // Composite video RCA phono input jack.
  const rcaBase = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.068, 0.012), darkRecess);
  rcaBase.position.set(-0.60, -0.578, -0.452);
  outerCabinet.add(rcaBase);
  const rcaBarrelGeo = new THREE.CylinderGeometry(0.022, 0.022, 0.038, 18);
  rcaBarrelGeo.rotateX(Math.PI / 2);
  const rcaBarrel = new THREE.Mesh(rcaBarrelGeo, metalMat);
  rcaBarrel.position.set(-0.60, -0.578, -0.468);
  outerCabinet.add(rcaBarrel);
  const rcaCoreGeo = new THREE.CylinderGeometry(0.011, 0.011, 0.040, 14);
  rcaCoreGeo.rotateX(Math.PI / 2);
  const rcaCore = new THREE.Mesh(rcaCoreGeo, darkRecess);
  rcaCore.position.set(-0.60, -0.578, -0.469);
  outerCabinet.add(rcaCore);

  // --- Wide dark earth-brown tilting inner bezel (aligned with the CRT faceplate) ---
  const BROWN_BEVEL = 0.006, BROWN_DEPTH = 0.15;
  const brownOutline = roundedRect(new THREE.Shape(), 1.602, 1.052, 0.014);
  brownOutline.holes.push(roundedRect(new THREE.Path(), 1.364 + 2 * BROWN_BEVEL, 1.016 + 2 * BROWN_BEVEL, 0.058 + BROWN_BEVEL));
  const bezel = new THREE.Mesh(new THREE.ExtrudeGeometry(brownOutline, {
    depth: BROWN_DEPTH, bevelEnabled: true, bevelThickness: BROWN_BEVEL, bevelSize: BROWN_BEVEL, bevelSegments: 3, curveSegments: 10,
  }), brownPlastic);
  bezel.position.z = 0.048 - BROWN_DEPTH - BROWN_BEVEL;
  head.add(bezel);

  // Spherical 12-inch 1R CRT bulb contour: radius 2.85 (~520 mm, ~2.2 cm corner-to-center sag),
  // with the glass crown rising to z = 0.044 and the four corners receding into the bezel.
  const TUBE_R = 2.85, CRT_APEX = 0.044;
  const bulge = (x, y) => CRT_APEX - (TUBE_R - Math.sqrt(TUBE_R * TUBE_R - x * x - y * y));
  const slope = (x, y) => {
    const zs = Math.sqrt(TUBE_R * TUBE_R - x * x - y * y);
    return [-x / zs, -y / zs];
  };

  // The reveal slopes back from the flat brown inner bezel and moulds onto the spherical CRT gasket:
  // shallow at the top/bottom midpoints, deeper along the left/right sides, and deepest in the four corners.
  const reveal = loftLoops([
    [1.366, 1.018, 0.059, 0.042],
    [1.342, 1.002, 0.068, (x, y) => 0.42 * 0.042 + 0.58 * (bulge(x, y) + 0.004)],
    [FACE_W - 0.008, 0.992, 0.075, (x, y) => bulge(x, y) + 0.0035],
    [FACE_W - 0.028, 0.972, 0.074, (x, y) => bulge(x, y) + 0.0012],
  ], false, 24);
  head.add(new THREE.Mesh(reveal, [brownReveal, brownReveal, darkRecess]));

  // Upper-right latching square power push-button and green pilot light.
  const switchWell = new THREE.Mesh(new THREE.BoxGeometry(0.074, 0.090, 0.012), darkRecess);
  switchWell.position.set(0.748, 0.434, 0.044);
  head.add(switchWell);

  const powerButtonMat = new THREE.MeshStandardMaterial({ color: 0x4b3e32, roughness: 0.58 });
  const powerButtonShape = roundedRect(new THREE.Shape(), 0.054, 0.048, 0.005);
  const powerButton = new THREE.Mesh(new THREE.ExtrudeGeometry(powerButtonShape, {
    depth: 0.022, bevelEnabled: true, bevelThickness: 0.003, bevelSize: 0.003, bevelSegments: 2, curveSegments: 6,
  }), powerButtonMat);
  powerButton.position.set(0.748, 0.420, 0.034); // latched ON (depressed); 0.043 when popped out OFF
  head.add(powerButton);

  const powerLedMat = new THREE.MeshStandardMaterial({
    color: 0x45ff66, emissive: 0x35ff5a, emissiveIntensity: 1.5, roughness: 0.25,
  });
  const powerLed = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.014, 0.010), powerLedMat);
  powerLed.position.set(0.748, 0.466, 0.046);
  head.add(powerLed);

  // The power button latched in (on) or out, and the pilot light.
  function setPower(on) {
    powerButton.position.z = on ? 0.034 : 0.043;
    powerLedMat.color.setHex(on ? 0x45ff66 : 0x162919);
    powerLedMat.emissive.setHex(on ? 0x35ff5a : 0x000000);
  }
  return {
    head, FACE_W, bulge, slope, setPower,
    powerControls: new Set([powerButton, switchWell, powerLed]),
    // For the camera: the cabinet's half height and half width to fit in the
    // window (it is 1.84 x 1.38), and the point to orbit, in the head's frame.
    view: { halfHeight: 0.76, halfWidth: 0.94, centre: new THREE.Vector3(0, -0.02, -0.32) },
  };
}
