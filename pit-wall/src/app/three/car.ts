import * as THREE from 'three';

// A generic open-wheel race car, built from code: an original design (no real car or livery),
// painted in a team colour. Units are metres; +Z is the front of the car, +Y is up.

export type CompoundName = 'SOFT' | 'MEDIUM' | 'HARD' | 'INTERMEDIATE' | 'WET';

export const COMPOUND_COLOR: Record<CompoundName, string> = {
  SOFT: '#ff3b3b',
  MEDIUM: '#ffd23f',
  HARD: '#f2f2f2',
  INTERMEDIATE: '#3ccf5a',
  WET: '#2f8cff',
};

export interface CarLook {
  color: string;
  /** Second livery colour (stripe, nose tip, wing endplates). */
  accent?: string;
  compound?: CompoundName;
  number?: number | string;
}

interface Section {
  z: number;
  w: number;
  h: number;
  y: number;
  x?: number;
}

/**
 * Loft superellipse cross-sections along Z into one smooth surface. `paint` picks a colour for
 * every vertex (from its height and position), which is how the livery is drawn.
 */
function loft(sections: Section[], paint: (p: THREE.Vector3, top: number) => THREE.Color, segs = 36, exp = 2.6, bottomExp = 6): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const v = new THREE.Vector3();
  for (const s of sections) {
    for (let i = 0; i <= segs; i++) {
      const t = (i / segs) * Math.PI * 2;
      const c = Math.cos(t);
      const sn = Math.sin(t);
      const e = sn < 0 ? bottomExp : exp;
      const x = (s.x ?? 0) + (s.w / 2) * Math.sign(c) * Math.abs(c) ** (2 / e);
      const y = s.y + (s.h / 2) * Math.sign(sn) * Math.abs(sn) ** (2 / e);
      v.set(x, y, s.z);
      pos.push(x, y, s.z);
      const k = paint(v, sn);
      col.push(k.r, k.g, k.b);
    }
  }
  const ring = segs + 1;
  for (let j = 0; j < sections.length - 1; j++)
    for (let i = 0; i < segs; i++) {
      const a = j * ring + i;
      const b = a + ring;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  // Close both ends with a fan to the section centre.
  for (const [j, flip] of [
    [0, true],
    [sections.length - 1, false],
  ] as const) {
    const s = sections[j];
    const centre = pos.length / 3;
    pos.push(s.x ?? 0, s.y, s.z);
    col.push(col[j * ring * 3], col[j * ring * 3 + 1], col[j * ring * 3 + 2]);
    for (let i = 0; i < segs; i++) {
      const a = j * ring + i;
      if (flip) idx.push(centre, a + 1, a);
      else idx.push(centre, a, a + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** A thin wing element with an airfoil-ish section, spanning X. */
function wingElement(span: number, chord: number, thick: number, mat: THREE.Material): THREE.Mesh {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.bezierCurveTo(chord * 0.15, thick, chord * 0.6, thick * 0.9, chord, thick * 0.15);
  shape.lineTo(chord, 0);
  shape.bezierCurveTo(chord * 0.6, -thick * 0.15, chord * 0.2, -thick * 0.3, 0, 0);
  const g = new THREE.ExtrudeGeometry(shape, { depth: span, bevelEnabled: false, curveSegments: 10 });
  g.translate(-chord / 2, 0, -span / 2);
  g.rotateY(Math.PI / 2); // span along X, chord along Z (leading edge toward +Z after the flip below)
  g.rotateY(Math.PI);
  return new THREE.Mesh(g, mat);
}

function numberTexture(n: string, fg: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const x = c.getContext('2d')!;
  x.clearRect(0, 0, 256, 256);
  x.fillStyle = fg;
  x.font = '800 150px "Inter Variable", system-ui, sans-serif';
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.fillText(n, 128, 136);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function luminance(c: THREE.Color): number {
  return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
}

export interface BuiltCar {
  group: THREE.Group;
  setCompound(c: CompoundName): void;
  wheels: THREE.Object3D[];
  dispose(): void;
}

export function buildCar(look: CarLook): BuiltCar {
  const group = new THREE.Group();
  const disposables: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(x: T) => (disposables.push(x), x);

  const main = new THREE.Color(look.color);
  // Near-black team colours read as a hole: lift them a little so the shape shows.
  if (luminance(main) < 0.03) main.lerp(new THREE.Color('#2a2f38'), 0.6);
  const accent = new THREE.Color(look.accent ?? (luminance(main) > 0.45 ? '#111418' : '#f4f6f8'));
  const carbon = new THREE.Color('#15181d');

  const paint = keep(new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.32, metalness: 0.15, clearcoat: 1, clearcoatRoughness: 0.08 }));
  const carbonMat = keep(new THREE.MeshPhysicalMaterial({ color: carbon, roughness: 0.45, metalness: 0.3, clearcoat: 0.6, clearcoatRoughness: 0.25 }));
  const accentMat = keep(new THREE.MeshPhysicalMaterial({ color: accent, roughness: 0.3, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.1 }));
  const mainMat = keep(new THREE.MeshPhysicalMaterial({ color: main, roughness: 0.32, metalness: 0.15, clearcoat: 1, clearcoatRoughness: 0.08 }));
  const rubber = keep(new THREE.MeshStandardMaterial({ color: '#141414', roughness: 0.92, metalness: 0 }));
  const rimMat = keep(new THREE.MeshStandardMaterial({ color: '#2b2e33', roughness: 0.35, metalness: 0.85 }));
  const bandMat = keep(new THREE.MeshStandardMaterial({ color: COMPOUND_COLOR[look.compound ?? 'MEDIUM'], roughness: 0.6, emissive: COMPOUND_COLOR[look.compound ?? 'MEDIUM'], emissiveIntensity: 0.15 }));
  const visor = keep(new THREE.MeshPhysicalMaterial({ color: '#0a0c10', roughness: 0.05, metalness: 0.6, clearcoat: 1 }));

  const add = (m: THREE.Mesh) => {
    m.castShadow = true;
    m.receiveShadow = true;
    keep(m.geometry);
    group.add(m);
    return m;
  };

  // Livery: team colour on top, carbon below the waist, an accent flash along the sides and nose.
  const liveryBody = (p: THREE.Vector3, top: number) => {
    if (p.y < 0.3 + 0.05 * Math.sin(p.z * 1.3)) return carbon;
    if (p.z > 2.45) return accent; // nose tip
    if (top < 0.25 && top > -0.1 && p.z > -1.6 && p.z < 1.2) return accent; // side flash
    return main;
  };
  const liveryPod = (p: THREE.Vector3, top: number) => (p.y < 0.3 ? carbon : top > 0.55 && p.z > -0.8 ? accent : main);

  // Chassis: nose, cockpit, engine cover, tail.
  add(
    new THREE.Mesh(
      loft(
        [
          { z: 2.78, w: 0.08, h: 0.06, y: 0.21 },
          { z: 2.7, w: 0.16, h: 0.11, y: 0.22 },
          { z: 2.4, w: 0.24, h: 0.16, y: 0.26 },
          { z: 1.9, w: 0.32, h: 0.26, y: 0.32 },
          { z: 1.4, w: 0.44, h: 0.38, y: 0.4 },
          { z: 0.9, w: 0.62, h: 0.5, y: 0.45 },
          { z: 0.4, w: 0.78, h: 0.54, y: 0.45 },
          { z: -0.1, w: 0.82, h: 0.56, y: 0.46 },
          { z: -0.6, w: 0.74, h: 0.62, y: 0.5 },
          { z: -1.2, w: 0.5, h: 0.54, y: 0.48 },
          { z: -1.8, w: 0.3, h: 0.38, y: 0.42 },
          { z: -2.3, w: 0.16, h: 0.22, y: 0.36 },
          { z: -2.42, w: 0.06, h: 0.08, y: 0.34 },
        ],
        liveryBody,
      ),
      paint,
    ),
  );

  // Airbox / roll hoop over the driver, then the engine cover spine and fin.
  add(
    new THREE.Mesh(
      loft(
        [
          { z: -0.12, w: 0.2, h: 0.2, y: 0.78 },
          { z: -0.2, w: 0.3, h: 0.34, y: 0.82 },
          { z: -0.5, w: 0.28, h: 0.36, y: 0.8 },
          { z: -1.0, w: 0.2, h: 0.26, y: 0.72 },
          { z: -1.6, w: 0.1, h: 0.12, y: 0.6 },
          { z: -1.9, w: 0.04, h: 0.04, y: 0.54 },
        ],
        (p) => (p.z > -0.35 && p.y > 0.86 ? carbon : main),
        24,
        2.4,
        2.4,
      ),
      paint,
    ),
  );
  const fin = new THREE.Shape();
  fin.moveTo(-0.45, 0.92);
  fin.lineTo(-1.9, 0.62);
  fin.lineTo(-1.9, 0.56);
  fin.lineTo(-0.45, 0.8);
  const finG = new THREE.ExtrudeGeometry(fin, { depth: 0.012, bevelEnabled: false });
  finG.translate(0, 0, -0.006);
  finG.rotateY(-Math.PI / 2);
  add(new THREE.Mesh(finG, mainMat)).position.x = 0;

  // Sidepods with dark inlets, mirrored.
  for (const s of [-1, 1]) {
    add(
      new THREE.Mesh(
        loft(
          [
            { z: 0.62, w: 0.3, h: 0.3, y: 0.42, x: s * 0.56 },
            { z: 0.5, w: 0.44, h: 0.38, y: 0.42, x: s * 0.6 },
            { z: 0.1, w: 0.5, h: 0.4, y: 0.41, x: s * 0.6 },
            { z: -0.5, w: 0.4, h: 0.34, y: 0.38, x: s * 0.55 },
            { z: -1.1, w: 0.24, h: 0.22, y: 0.3, x: s * 0.45 },
            { z: -1.5, w: 0.1, h: 0.1, y: 0.26, x: s * 0.36 },
          ],
          liveryPod,
          28,
          3,
          6,
        ),
        paint,
      ),
    );
    const inlet = add(new THREE.Mesh(new THREE.CircleGeometry(0.17, 24), carbonMat));
    inlet.scale.set(1, 0.85, 1);
    inlet.position.set(s * 0.58, 0.43, 0.625);
    // Mirror on a stalk.
    const mirror = add(new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.06, 0.05), mainMat));
    mirror.position.set(s * 0.52, 0.76, 0.55);
    const stalk = add(new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.22), carbonMat));
    stalk.rotation.z = (s * Math.PI) / 2.6;
    stalk.position.set(s * 0.43, 0.7, 0.55);
  }

  // Cockpit opening, driver's helmet and the halo.
  const opening = add(new THREE.Mesh(new THREE.CircleGeometry(0.5, 32), carbonMat));
  opening.rotation.x = -Math.PI / 2;
  opening.scale.set(0.58, 1, 1);
  opening.position.set(0, 0.735, 0.22);
  const helmet = add(new THREE.Mesh(new THREE.SphereGeometry(0.15, 32, 24), accentMat));
  helmet.position.set(0, 0.8, 0.12);
  helmet.scale.set(1, 1, 1.12);
  const vis = add(new THREE.Mesh(new THREE.SphereGeometry(0.152, 32, 16, -Math.PI * 0.32, Math.PI * 0.64, Math.PI * 0.36, Math.PI * 0.18), visor));
  vis.position.copy(helmet.position);
  vis.scale.copy(helmet.scale);
  const haloCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.36, 0.66, -0.22),
    new THREE.Vector3(-0.36, 0.84, 0.14),
    new THREE.Vector3(-0.18, 0.9, 0.46),
    new THREE.Vector3(0, 0.91, 0.54),
    new THREE.Vector3(0.18, 0.9, 0.46),
    new THREE.Vector3(0.36, 0.84, 0.14),
    new THREE.Vector3(0.36, 0.66, -0.22),
  ]);
  add(new THREE.Mesh(new THREE.TubeGeometry(haloCurve, 48, 0.034, 12, false), carbonMat));
  const strut = new THREE.CatmullRomCurve3([new THREE.Vector3(0, 0.91, 0.54), new THREE.Vector3(0, 0.82, 0.72), new THREE.Vector3(0, 0.68, 0.84)]);
  add(new THREE.Mesh(new THREE.TubeGeometry(strut, 16, 0.03, 10, false), carbonMat));

  // Floor and plank.
  const plan = new THREE.Shape();
  plan.moveTo(-0.3, 1.25);
  plan.lineTo(0.3, 1.25);
  plan.lineTo(0.78, 0.7);
  plan.lineTo(0.8, -1.3);
  plan.lineTo(0.55, -1.75);
  plan.lineTo(-0.55, -1.75);
  plan.lineTo(-0.8, -1.3);
  plan.lineTo(-0.78, 0.7);
  plan.closePath();
  const floorG = new THREE.ExtrudeGeometry(plan, { depth: 0.025, bevelEnabled: true, bevelSize: 0.01, bevelThickness: 0.01, bevelSegments: 2 });
  floorG.rotateX(Math.PI / 2);
  add(new THREE.Mesh(floorG, carbonMat)).position.y = 0.11;

  // Front wing: three elements rising rearward, endplates, and the nose pylons.
  const fwY = 0.1;
  [
    { z: 2.62, y: fwY, chord: 0.34, a: 0.06 },
    { z: 2.44, y: fwY + 0.06, chord: 0.2, a: 0.32 },
    { z: 2.32, y: fwY + 0.13, chord: 0.15, a: 0.55 },
  ].forEach((e, i) => {
    const m = add(wingElement(1.86, e.chord, 0.035, i === 2 ? accentMat : carbonMat));
    m.position.set(0, e.y, e.z);
    m.rotation.x = -e.a;
  });
  for (const s of [-1, 1]) {
    const ep = add(new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.2, 0.52), mainMat));
    ep.position.set(s * 0.93, fwY + 0.07, 2.47);
    const pylon = add(new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.14, 0.2), carbonMat));
    pylon.position.set(s * 0.07, 0.17, 2.5);
  }

  // Rear wing: mainplane, flap, endplates, swan-neck pillar and beam wing.
  const rwZ = -2.32;
  const rmain = add(wingElement(0.98, 0.34, 0.05, carbonMat));
  rmain.position.set(0, 0.86, rwZ);
  rmain.rotation.x = -0.12;
  const rflap = add(wingElement(0.98, 0.2, 0.035, mainMat));
  rflap.position.set(0, 0.95, rwZ - 0.2);
  rflap.rotation.x = -0.55;
  const beam = add(wingElement(0.7, 0.18, 0.03, carbonMat));
  beam.position.set(0, 0.42, rwZ + 0.06);
  for (const s of [-1, 1]) {
    const ep = add(new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.62, 0.62), accentMat));
    ep.position.set(s * 0.5, 0.72, rwZ - 0.05);
  }
  const pillar = add(new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.5, 0.12), carbonMat));
  pillar.position.set(0, 0.62, rwZ + 0.02);

  // Wheels: a lathed tyre with rounded shoulders, a rim, and the compound band on each sidewall.
  const wheels: THREE.Object3D[] = [];
  const tyreGeo = (r: number, w: number) => {
    const pts: THREE.Vector2[] = [];
    const inner = r * 0.63;
    const sh = 0.06;
    pts.push(new THREE.Vector2(inner, -w / 2));
    for (let i = 0; i <= 8; i++) {
      const a = -Math.PI / 2 + (i / 8) * (Math.PI / 2);
      pts.push(new THREE.Vector2(r - sh + Math.cos(a) * sh, -w / 2 + sh + Math.sin(a) * sh));
    }
    for (let i = 0; i <= 8; i++) {
      const a = (i / 8) * (Math.PI / 2);
      pts.push(new THREE.Vector2(r - sh + Math.cos(a) * sh, w / 2 - sh + Math.sin(a) * sh));
    }
    pts.push(new THREE.Vector2(inner, w / 2));
    const g = new THREE.LatheGeometry(pts, 48);
    g.rotateZ(Math.PI / 2);
    return g;
  };
  const wheelAt = (x: number, z: number, r: number, w: number) => {
    const wg = new THREE.Group();
    const tyre = new THREE.Mesh(tyreGeo(r, w), rubber);
    tyre.castShadow = true;
    wg.add(tyre);
    keep(tyre.geometry);
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.64, r * 0.64, w * 0.86, 40), rimMat);
    rim.rotation.z = Math.PI / 2;
    wg.add(rim);
    keep(rim.geometry);
    const coverG = keep(new THREE.CylinderGeometry(r * 0.5, r * 0.5, 0.01, 40));
    for (const s of [-1, 1]) {
      const band = new THREE.Mesh(new THREE.TorusGeometry(r * 0.83, 0.012, 8, 64), bandMat);
      band.rotation.y = Math.PI / 2;
      band.position.x = (s * w) / 2;
      wg.add(band);
      keep(band.geometry);
      const cover = new THREE.Mesh(coverG, carbonMat);
      cover.rotation.z = Math.PI / 2;
      cover.position.x = s * (w * 0.43 + 0.006);
      wg.add(cover);
    }
    wg.position.set(x, r, z);
    group.add(wg);
    wheels.push(wg);
    // Wishbones from the chassis to the hub.
    for (const [hy, by] of [
      [r + 0.08, 0.5],
      [r - 0.06, 0.3],
    ]) {
      const from = new THREE.Vector3(Math.sign(x) * 0.25, by, z + 0.08);
      const to = new THREE.Vector3(x - Math.sign(x) * (w / 2), hy, z);
      const len = from.distanceTo(to);
      const arm = add(new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, len, 6), carbonMat));
      arm.position.copy(from).add(to).multiplyScalar(0.5);
      arm.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.clone().sub(from).normalize());
    }
  };
  const fr = 0.36;
  for (const s of [-1, 1]) {
    wheelAt(s * 0.8, 1.75, fr, 0.34);
    wheelAt(s * 0.78, -1.82, fr, 0.42);
  }

  // Race number on the nose.
  if (look.number != null) {
    const tex = keep(numberTexture(String(look.number), luminance(main) > 0.5 ? '#111' : '#fff'));
    const decalMat = keep(new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 }));
    const decal = add(new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.24), decalMat));
    decal.position.set(0, 0.47, 1.62);
    decal.rotation.x = -Math.PI / 2 + 0.24;
    decal.castShadow = false;
  }

  return {
    group,
    wheels,
    setCompound(c) {
      bandMat.color.set(COMPOUND_COLOR[c]);
      bandMat.emissive.set(COMPOUND_COLOR[c]);
    },
    dispose() {
      for (const d of disposables) d.dispose();
    },
  };
}
