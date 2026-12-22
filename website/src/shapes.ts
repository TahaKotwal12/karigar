/** Every object in the workshop, built from code. No model files to download. */
import * as THREE from 'three';

const TAU = Math.PI * 2;
export const PETALS = 8;

/** The outline of the finished piece: an eight-petal flower from block printing. */
function flower(angle: number): number {
  return 0.86 + 0.15 * Math.pow(Math.abs(Math.cos((angle * PETALS) / 2)), 0.7);
}

/** The pitted skin of metal fresh from a sand mould. */
export function castSkin(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d');
  if (g) {
    g.fillStyle = '#808080';
    g.fillRect(0, 0, size, size);
    for (let i = 0; i < 5200; i++) {
      const r = 1 + Math.random() * Math.random() * 7;
      const light = Math.random() > 0.5 ? 255 : 0;
      g.fillStyle = `rgba(${light},${light},${light},${0.05 + Math.random() * 0.12})`;
      g.beginPath();
      g.arc(Math.random() * size, Math.random() * size, r, 0, TAU);
      g.fill();
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 8;
  return texture;
}

/** The outline of the raw block: a rounded square. */
function block(angle: number): number {
  const c = Math.abs(Math.cos(angle));
  const s = Math.abs(Math.sin(angle));
  return 0.86 / Math.pow(Math.pow(c, 7) + Math.pow(s, 7), 1 / 7);
}

const SEG = 256;
/** [share of the radius, height, how much of the outline it keeps] from the front centre to the back. */
const FRONT: [number, number, number][] = [
  [0, 0.27, 0],
  [0.2, 0.27, 0],
  [0.26, 0.2, 0],
  [0.36, 0.17, 0.2],
  [0.7, 0.17, 0.9],
  [0.76, 0.27, 1],
  [0.93, 0.27, 1],
  [1, 0.2, 1],
];
const RINGS: [number, number, number][] = [
  ...FRONT,
  ...FRONT.map(([r, h, k]): [number, number, number] => [r, -h, k]).reverse(),
];

const noise = (a: number, h: number) =>
  Math.sin(a * 3 + h * 5) * 0.012 +
  Math.sin(a * 7 - h * 9) * 0.008 +
  Math.sin(a * 13 + h * 5) * 0.004;

/** A piece of brass that can be anything between a raw block (0) and a finished seal (1). */
export class Piece {
  readonly geometry = new THREE.BufferGeometry();
  private readonly position: THREE.BufferAttribute;
  private readonly uv = new THREE.BufferAttribute(
    new Float32Array(RINGS.length * (SEG + 1) * 2),
    2,
  );
  private shape = -1;

  constructor() {
    const count = RINGS.length * (SEG + 1);
    this.position = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
    this.geometry.setAttribute('position', this.position);
    const index: number[] = [];
    for (let ring = 0; ring < RINGS.length - 1; ring++) {
      for (let i = 0; i < SEG; i++) {
        const a = ring * (SEG + 1) + i;
        const b = a + SEG + 1;
        index.push(a, b, a + 1, b, b + 1, a + 1);
      }
    }
    this.geometry.setIndex(index);
    this.geometry.setAttribute('uv', this.uv);
    this.set(0);
  }

  set(amount: number): void {
    const m = Math.min(1, Math.max(0, amount));
    if (Math.abs(m - this.shape) < 0.002) return;
    this.shape = m;
    let v = 0;
    for (const [share, height, keep] of RINGS) {
      for (let i = 0; i <= SEG; i++) {
        const angle = (i / SEG) * TAU;
        const shaped = THREE.MathUtils.lerp(0.86, flower(angle), keep);
        const rough = block(angle) * (1 + noise(angle, height) * 1.6);
        const r = share * THREE.MathUtils.lerp(rough, shaped, m);
        const flat = Math.sign(height) * 0.4;
        const x = Math.cos(angle) * r;
        const y = Math.sin(angle) * r;
        // The side wall runs its grain upwards; the faces are seen flat.
        const wall = share > 0.95 ? height * 2 : 0;
        this.uv.setXY(v, x * 0.5 + wall, y * 0.5 + wall);
        const bump = share > 0.95 ? 0.84 : 1;
        this.position.setXYZ(v++, x, y, THREE.MathUtils.lerp(flat * bump, height, m));
      }
    }
    this.position.needsUpdate = this.uv.needsUpdate = true;
    this.geometry.computeVertexNormals();
  }
}

function outline(scale: number): THREE.Vector2[] {
  return Array.from({ length: 200 }, (_, i) => {
    const angle = (i / 200) * TAU;
    const r = flower(angle) * scale;
    return new THREE.Vector2(Math.cos(angle) * r, Math.sin(angle) * r);
  });
}

/** The gauge: a steel plate with a hole only a correct piece can pass. It stands for the tests. */
export function gauge(material: THREE.Material): THREE.Group {
  const plate = new THREE.Shape();
  const w = 1.45;
  const c = 0.22;
  plate.moveTo(-w + c, -w);
  plate.lineTo(w - c, -w);
  plate.lineTo(w, -w + c);
  plate.lineTo(w, w - c);
  plate.lineTo(w - c, w);
  plate.lineTo(-w + c, w);
  plate.lineTo(-w, w - c);
  plate.lineTo(-w, -w + c);
  plate.holes.push(new THREE.Path(outline(1.035).reverse()));
  for (const [x, y] of [
    [-1.2, -1.2],
    [1.2, -1.2],
    [1.2, 1.2],
    [-1.2, 1.2],
  ] as const) {
    const bolt = new THREE.Path();
    bolt.absarc(x, y, 0.08, 0, TAU, true);
    plate.holes.push(bolt);
  }
  const mesh = new THREE.Mesh(
    new THREE.ExtrudeGeometry(plate, {
      depth: 0.16,
      bevelEnabled: true,
      bevelSize: 0.025,
      bevelThickness: 0.025,
      bevelSegments: 3,
      curveSegments: 24,
    }),
    material,
  );
  mesh.position.z = -0.08;
  mesh.castShadow = mesh.receiveShadow = true;
  return new THREE.Group().add(mesh);
}

/** The architect's drawing: the finished outline and its measuring lines. */
export function blueprint(material: THREE.LineBasicMaterial): THREE.Group {
  const group = new THREE.Group();
  const line = (points: THREE.Vector2[], z: number, closed = true) => {
    const geometry = new THREE.BufferGeometry().setFromPoints(
      (closed ? [...points, points[0] as THREE.Vector2] : points).map(
        (p) => new THREE.Vector3(p.x, p.y, z),
      ),
    );
    group.add(new THREE.Line(geometry, material));
  };
  const circle = (r: number) =>
    Array.from(
      { length: 96 },
      (_, i) =>
        new THREE.Vector2(Math.cos((i / 96) * TAU) * r, Math.sin((i / 96) * TAU) * r),
    );
  for (const z of [0.42, -0.42]) {
    line(outline(1), z);
    line(outline(0.74), z);
    line(circle(0.22), z);
  }
  line(circle(1.18), 0.42);
  for (let i = 0; i < PETALS * 2; i++) {
    const a = (i / (PETALS * 2)) * TAU;
    const at = (r: number) => new THREE.Vector2(Math.cos(a) * r, Math.sin(a) * r);
    line([at(1.12), at(i % 2 ? 1.24 : 1.4)], 0.42, false);
  }
  const v = (x: number, y: number) => new THREE.Vector2(x, y);
  line([v(-1, -1.55), v(1, -1.55)], 0.42, false);
  line([v(-1, -1.65), v(-1, -1.45)], 0.42, false);
  line([v(1, -1.65), v(1, -1.45)], 0.42, false);
  line([v(-1.6, 0), v(1.6, 0)], 0.42, false);
  line([v(0, -1.35), v(0, 1.6)], 0.42, false);
  return group;
}

function woodTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 256;
  const g = canvas.getContext('2d');
  if (g) {
    g.fillStyle = '#a9703f';
    g.fillRect(0, 0, 1024, 256);
    for (let i = 0; i < 170; i++) {
      const y = (i * 97.3) % 256;
      const dark = i % 3 === 0;
      g.strokeStyle = dark ? 'rgba(74,38,16,.30)' : 'rgba(226,170,112,.22)';
      g.lineWidth = 0.6 + (i % 5) * 0.6;
      g.beginPath();
      for (let x = 0; x <= 1024; x += 32) {
        g.lineTo(x, y + Math.sin(x * 0.006 + i) * 7 + Math.sin(x * 0.017 + i * 2) * 2);
      }
      g.stroke();
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

export const HANDLE = 4.1;

/** A brass hammer. It turns about the end of its handle; the head sits at x = -HANDLE. */
export function hammer(brass: THREE.Material): THREE.Group {
  const group = new THREE.Group();
  const side = new THREE.Shape();
  const right: [number, number][] = [
    [0.44, -0.92],
    [0.5, -0.86],
    [0.5, -0.6],
    [0.38, -0.46],
    [0.38, 0.34],
    [0.12, 1.06],
    [0.05, 1.12],
  ];
  side.moveTo(-0.44, -0.92);
  for (const [x, y] of right) side.lineTo(x, y);
  for (const [x, y] of [...right].reverse()) side.lineTo(-x, y);
  const headGeometry = new THREE.ExtrudeGeometry(side, {
    depth: 0.66,
    bevelEnabled: true,
    bevelSize: 0.07,
    bevelThickness: 0.07,
    bevelSegments: 5,
  });
  headGeometry.translate(0, 0, -0.33);
  const head = new THREE.Mesh(headGeometry, brass);
  head.position.x = -HANDLE;

  const profile: THREE.Vector2[] = [];
  const length = HANDLE + 0.5;
  for (let i = 0; i <= 60; i++) {
    const t = i / 60;
    const swell = 0.055 * Math.exp(-Math.pow((t - 0.16) / 0.16, 2));
    const end = Math.min(1, Math.sqrt(Math.min(1, t / 0.025)));
    profile.push(
      new THREE.Vector2((0.155 + swell - 0.025 * Math.sin(t * 3)) * end, t * length),
    );
  }
  profile.push(new THREE.Vector2(0, length));
  const handleGeometry = new THREE.LatheGeometry(profile, 40);
  handleGeometry.scale(1.25, 1, 0.85);
  const map = woodTexture();
  map.rotation = Math.PI / 2;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  const handle = new THREE.Mesh(
    handleGeometry,
    new THREE.MeshPhysicalMaterial({
      map,
      roughness: 0.42,
      clearcoat: 0.5,
      clearcoatRoughness: 0.35,
    }),
  );
  handle.rotation.z = Math.PI / 2;
  group.add(head, handle);
  group.traverse((o) => {
    o.castShadow = true;
    o.receiveShadow = true;
  });
  return group;
}

/** The anvil block the work rests on. Its top is at y = 0. */
export function anvil(material: THREE.Material): THREE.Mesh {
  const s = 1.25;
  const shape = new THREE.Shape();
  shape.moveTo(-s, -s + 0.2);
  shape.absarc(-s + 0.2, -s + 0.2, 0.2, Math.PI, Math.PI * 1.5);
  shape.absarc(s - 0.2, -s + 0.2, 0.2, Math.PI * 1.5, TAU);
  shape.absarc(s - 0.2, s - 0.2, 0.2, 0, Math.PI / 2);
  shape.absarc(-s + 0.2, s - 0.2, 0.2, Math.PI / 2, Math.PI);
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: 0.62,
    bevelEnabled: true,
    bevelSize: 0.07,
    bevelThickness: 0.07,
    bevelSegments: 5,
  });
  geometry.rotateX(Math.PI / 2);
  geometry.translate(0, -0.07, 0);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

/** A photo studio for the metal to reflect. */
export function studio(): THREE.Scene {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#54483c');
  const panel = (
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    power: number,
    tint = '#fff4e2',
  ) => {
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(tint).multiplyScalar(power),
        side: THREE.DoubleSide,
      }),
    );
    mesh.position.set(x, y, z);
    mesh.lookAt(0, 0, 0);
    scene.add(mesh);
  };
  panel(0, 9, 2, 11, 5, 5);
  panel(-9, 3, 4, 3, 10, 6);
  panel(9, 2, 5, 2, 9, 4);
  panel(3, 1, 11, 7, 2, 1.6);
  panel(0, -8, 0, 14, 14, 0.55, '#e0a878');
  panel(6, 4, -9, 8, 5, 2, '#ffd9b0');
  panel(-4, 2, 11, 5, 9, 1.3, '#ffe9c8');
  // One dark strip: metal needs something dark to reflect, or it looks like plastic.
  panel(1.5, 0, 12, 1.6, 12, 0.03);
  panel(-7, -3, 8, 6, 3, 0.03);
  return scene;
}
