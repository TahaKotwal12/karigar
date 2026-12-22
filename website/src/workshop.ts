/**
 * The 3D story. One number, `p`, says where the reader is:
 * 0 is the opening, 1 to 7 are the steps of Pipeline. Everything is placed from it.
 */
import * as THREE from 'three';
import {
  anvil,
  blueprint,
  castSkin,
  gauge,
  hammer,
  HANDLE,
  Piece,
  studio,
} from './shapes';

type V3 = readonly [number, number, number];
const ease = (t: number) => t * t * (3 - 2 * t);

/** The value for `p` from a list with one entry per station, resting at each station. */
function at(list: readonly number[], p: number): number {
  const i = Math.min(list.length - 1, Math.max(0, Math.floor(p)));
  const next = Math.min(list.length - 1, i + 1);
  const t = ease(THREE.MathUtils.clamp((p - i - 0.22) / 0.56, 0, 1));
  return THREE.MathUtils.lerp(list[i] ?? 0, list[next] ?? 0, t);
}
const place = (o: THREE.Object3D, list: readonly V3[], p: number) =>
  o.position.set(
    at(
      list.map((v) => v[0]),
      p,
    ),
    at(
      list.map((v) => v[1]),
      p,
    ),
    at(
      list.map((v) => v[2]),
      p,
    ),
  );

const FLAT = -Math.PI / 2;
const SPARKS = 90;

export interface Workshop {
  /** Where the reader is, 0 to 7. */
  p: number;
  pointer: { x: number; y: number };
  /** The loader is gone: strike the first blow. */
  open(): void;
  strike(): void;
  resize(): void;
  render(seconds: number): void;
}

export function createWorkshop(
  canvas: HTMLCanvasElement,
  still: boolean,
  onHit: () => void,
): Workshop {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(studio(), 0.03).texture;
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 60);

  const sun = new THREE.DirectionalLight('#fff1dc', 2.2);
  sun.position.set(-3.5, 8, 5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.radius = 7;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  Object.assign(sun.shadow.camera, {
    left: -6,
    right: 6,
    top: 6,
    bottom: -6,
    near: 1,
    far: 22,
  });
  scene.add(sun);

  const brass = new THREE.MeshPhysicalMaterial({
    color: '#ffc451',
    metalness: 1,
    roughness: 0.22,
    clearcoat: 0.3,
    clearcoatRoughness: 0.2,
  });
  const skin = castSkin();
  const raw = () =>
    new THREE.MeshPhysicalMaterial({
      color: '#f7b944',
      metalness: 1,
      roughness: 0.4,
      bumpMap: skin,
    });
  const steel = new THREE.MeshStandardMaterial({
    color: '#c3c8cf',
    metalness: 1,
    roughness: 0.3,
  });
  const iron = new THREE.MeshStandardMaterial({
    color: '#858792',
    metalness: 1,
    roughness: 0.38,
  });

  const stage = new THREE.Group();
  scene.add(stage);

  const pieces = [0, 1, 2].map(() => {
    const shape = new Piece();
    const material = raw();
    const mesh = new THREE.Mesh(shape.geometry, material);
    mesh.castShadow = mesh.receiveShadow = true;
    const holder = new THREE.Group().add(mesh);
    stage.add(holder);
    return { shape, material, mesh, holder };
  });
  const [main, second, third] = pieces as [
    (typeof pieces)[0],
    (typeof pieces)[0],
    (typeof pieces)[0],
  ];

  const tool = hammer(brass);
  const bench = anvil(iron);
  const plate = gauge(steel);
  const ink = new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true });
  const drawing = blueprint(ink);
  const lens = new THREE.Group();
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.06, 20, 80), brass);
  const grip = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.9, 8, 20), iron);
  grip.position.y = -1.2;
  const glass = new THREE.Mesh(
    new THREE.CircleGeometry(0.6, 60),
    new THREE.MeshPhysicalMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.12,
      roughness: 0.02,
      metalness: 0,
      clearcoat: 1,
    }),
  );
  rim.castShadow = grip.castShadow = true;
  lens.add(rim, grip, glass);
  lens.rotation.z = 0.6;
  stage.add(tool, bench, plate, drawing, lens);

  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(40, 40),
    new THREE.ShadowMaterial({ opacity: 0.3 }),
  );
  floor.rotation.x = FLAT;
  floor.position.y = -0.78;
  floor.receiveShadow = true;
  stage.add(floor);

  // Sparks: thin streaks that fly from the blow.
  const sparks = new THREE.InstancedMesh(
    new THREE.CapsuleGeometry(0.014, 0.16, 3, 6),
    new THREE.MeshBasicMaterial({
      color: new THREE.Color('#ffe9b0').multiplyScalar(1.6),
      toneMapped: false,
    }),
    SPARKS,
  );
  sparks.frustumCulled = false;
  stage.add(sparks);
  const speed = Array.from({ length: SPARKS }, () => new THREE.Vector3());
  const life = new Float32Array(SPARKS);
  const spot = Array.from({ length: SPARKS }, () => new THREE.Vector3());
  const up = new THREE.Vector3(0, 1, 0);
  const matrix = new THREE.Matrix4();
  const turn = new THREE.Quaternion();
  const size = new THREE.Vector3();

  function burst(): void {
    for (let i = 0; i < SPARKS; i++) {
      const a = Math.random() * Math.PI * 2;
      const force = 2.2 + Math.random() * 6;
      spot[i]?.set(Math.cos(a) * 0.5, 0.62, Math.sin(a) * 0.5);
      speed[i]?.set(Math.cos(a) * force, 1 + Math.random() * 4.2, Math.sin(a) * force);
      life[i] = 0.35 + Math.random() * 0.6;
    }
  }

  let swing = still ? 9 : -Infinity; // seconds since the swing began; waits for open()
  let hit = still;
  let shake = 0;
  const LIFT = 0.2;
  const BLOW = 0.5;

  /** The angle of the hammer, from rest, up, down, bounce, rest. */
  function angle(t: number): number {
    if (t <= 0) return LIFT;
    if (t < 0.32) return LIFT + 0.55 * ease(t / 0.32);
    if (t < BLOW) return (LIFT + 0.55) * (1 - Math.pow((t - 0.32) / (BLOW - 0.32), 2.4));
    if (t < 1.5) return LIFT * (1 - Math.pow(1 - (t - BLOW) / (1.5 - BLOW), 3));
    return LIFT;
  }

  const self: Workshop = {
    p: 0,
    pointer: { x: 0, y: 0 },
    open() {
      if (!still) swing = -0.25;
    },
    strike() {
      if (still || swing < 0.9) return;
      swing = 0;
      hit = false;
    },
    resize() {
      const { innerWidth: w, innerHeight: h } = window;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    },
    render(seconds) {
      const dt = Math.min(seconds, 0.05);
      const { p } = self;
      const time = still ? 0 : performance.now() / 1000;
      const wide = camera.aspect > 1;

      // The hammer keeps working while the Developer builds.
      const building = p > 3.62 && p < 4.42;
      if (swing < 9) swing += dt;
      if (building && swing > 1.15) self.strike();
      if (!hit && swing >= BLOW) {
        hit = true;
        shake = 1;
        burst();
        onHit();
      }
      shake *= Math.exp(-dt * 9);

      // Camera: above the bench for forging, level for everything else.
      const high = at([1, 0, 0, 0, 1, 0, 0, 0, 0], p);
      const far =
        (wide ? 1 : at([1.7, 2, 1.8, 1.85, 1.7, 1.8, 1.8, 1.9, 1.9], p)) *
        THREE.MathUtils.lerp(9, at([14.2, 12.6, 12.6, 12.6, 12.6], p), high);
      camera.position.set(
        self.pointer.x * 0.7,
        THREE.MathUtils.lerp(0.5, 4.9, high) - self.pointer.y * 0.5,
        far,
      );
      camera.position.y += Math.sin(time * 70) * shake * 0.07;
      camera.lookAt(0, at([0.75, 0, 0, 0, 1.15, 0, 0, 0, 0], p), 0);
      const shift = at([0, 1, 1, 1, 1, 1, 1, 1, 1], p);
      const { innerWidth: w, innerHeight: h } = window;
      camera.setViewOffset(
        w,
        h,
        wide ? -w * (0.2 * shift + 0.032 * (1 - shift)) : 0,
        wide
          ? -h * 0.075 * (1 - shift)
          : h * at([0.03, 0.19, 0.19, 0.17, 0.1, 0.17, 0.19, 0.17, 0.17], p),
        w,
        h,
      );

      // The three pieces. Step 1 splits one block into three tasks.
      place(
        main.holder,
        [
          [0, 0.36, 0],
          [-1.5, -0.35, 0],
          [0, 0, 0],
          [0.55, 0.1, -3.2],
          [0, 0.3, 0],
          [0, 0, 0],
          [0, 0, 0],
          [0, 0.72, 0.3],
          [0, 0.72, 0.3],
        ],
        p,
      );
      place(
        second.holder,
        [
          [0, 0.36, 0],
          [0, 0.35, 0],
          [1.9, 1.75, -3],
          [6, 5, -4],
          [6, 5, -4],
          [2.4, 1.9, -4],
          [2.2, 1.7, -3.4],
          [-1.02, -0.92, -0.4],
          [-1.02, -0.92, -0.4],
        ],
        p,
      );
      place(
        third.holder,
        [
          [0, 0.36, 0],
          [1.5, -0.25, 0],
          [2, -1.75, -3],
          [6, -5, -4],
          [6, -5, -4],
          [2.4, -1.9, -4],
          [2.2, -1.7, -3.4],
          [1.02, -0.92, -0.4],
          [1.02, -0.92, -0.4],
        ],
        p,
      );
      main.holder.scale.setScalar(at([1.08, 0.64, 1.1, 1, 1.05, 1, 1.25, 0.95, 0.95], p));
      const small = at([0.01, 0.64, 0.6, 0.6, 0.5, 0.6, 0.65, 0.86, 0.86], p);
      second.holder.scale.setScalar(small);
      third.holder.scale.setScalar(small);
      second.holder.visible = third.holder.visible = p > 0.2;

      const flat = at([1, 0, 0, 0, 1, 0, 0, 0, 0], p) * FLAT;
      const sway = Math.sin(time * 0.7) * 0.16;
      main.holder.rotation.set(
        flat + at([0, 0.5, 0.12, 0.5, 0, 0, 0.1, 0, 0], p),
        at([0, 0.5, -0.42, 0.6, 0, 0.62, -0.3, 0, 0], p) + (flat > -0.1 ? sway : 0),
        0,
      );
      const loose = at([1, 1, 1, 1, 1, 1, 1, 0, 0], p);
      second.holder.rotation.set(
        (0.4 + sway) * loose,
        0.35 * loose + 0.12 - sway + self.pointer.x * 0.3,
        0.2 * at([0, 1, 1, 1, 1, 1, 1, 0, 0], p),
      );
      third.holder.rotation.set(
        (0.3 - sway) * loose,
        -0.35 * loose - 0.12 + sway + self.pointer.x * 0.3,
        -0.25 * at([0, 1, 1, 1, 1, 1, 1, 0, 0], p),
      );

      const made = still
        ? Number(p > 3.5)
        : ease(THREE.MathUtils.clamp((p - 3.72) / 0.72, 0, 1));
      main.shape.set(made);
      const rest = ease(THREE.MathUtils.clamp((p - 5.6) / 1, 0, 1));
      second.shape.set(rest);
      third.shape.set(rest);
      main.material.roughness = 0.42 - made * 0.22;
      main.material.bumpScale = 1.6 * (1 - made);
      second.material.roughness = third.material.roughness = 0.42 - rest * 0.22;
      second.material.bumpScale = third.material.bumpScale = 1.6 * (1 - rest);

      // The bench and the hammer.
      const forge = at([1, 0, 0, 0, 1, 0, 0, 0, 0], p);
      bench.visible = floor.visible = tool.visible = forge > 0.01;
      // On a phone the words are below, so the bench leaves upwards.
      bench.position.y = (1 - forge) * (wide ? -5 : 9);
      (floor.material as THREE.ShadowMaterial).opacity = 0.3 * Math.max(0, forge * 2 - 1);
      const blow = angle(swing);
      tool.position.set(HANDLE - 0.05 + (1 - forge) * 3, 1.72 + (1 - forge) * 6, 0);
      tool.rotation.set(0, 0.16, -blow - (1 - forge) * 0.8);
      main.mesh.scale.z = 1 - shake * 0.16;
      main.mesh.scale.x = main.mesh.scale.y = 1 + shake * 0.06;

      // The architect's drawing.
      const drawn = at([0, 0, 1, 0, 0, 0, 0, 0, 0], p);
      drawing.visible = drawn > 0.01;
      ink.opacity = drawn;
      drawing.scale.setScalar(1.18 + (1 - drawn) * 0.5);
      drawing.rotation.set(0.12, -0.42 + sway, (1 - drawn) * 0.8);

      // The gauge: made in step 3, before the piece. In step 5 the piece must pass through it.
      const shown = at([0, 0, 0, 1, 1, 1, 0, 0, 0], p);
      plate.visible = shown > 0.01;
      place(
        plate,
        [
          [0, 6, 0],
          [0, 6, 0],
          [0, 6, 0],
          [0.1, 0.15, 0],
          [3, 7, -5],
          [0, 0, 0],
          [-6, 0, -2],
          [-6, 0, -2],
          [-6, 0, -2],
        ],
        p,
      );
      plate.rotation.set(
        0.08,
        at([0, 0, 0, -0.5, -0.35, 0.62, 0.62, 0.62, 0.62], p) +
          sway * 0.6 * at([0, 0, 0, 1, 1, 0, 0, 0, 0], p),
        0,
      );
      plate.scale.setScalar(at([1, 1, 1, 1.12, 0.9, 1, 1, 1, 1], p));
      const testing = THREE.MathUtils.clamp((p - 4.7) / 0.6, 0, 1);
      if (p > 4.5 && p < 5.75) {
        const near =
          Math.min(1, (p - 4.5) / 0.25) *
          (1 - ease(THREE.MathUtils.clamp((p - 5.4) / 0.35, 0, 1)));
        const along = THREE.MathUtils.lerp(2.1, -1.7, ease(testing));
        main.holder.position.lerp(
          new THREE.Vector3(Math.sin(0.62) * along, 0.02, Math.cos(0.62) * along),
          near,
        );
        main.holder.rotation.x = THREE.MathUtils.lerp(main.holder.rotation.x, 0.08, near);
        main.holder.rotation.y = THREE.MathUtils.lerp(main.holder.rotation.y, 0.62, near);
      }

      // The reviewer's lens.
      const seen = at([0, 0, 0, 0, 0, 0, 1, 0, 0], p);
      lens.visible = seen > 0.01;
      lens.scale.setScalar(0.4 + seen * 0.9);
      lens.position.set(
        Math.sin(time * 0.8) * 0.7 + 0.2 + (1 - seen) * 4,
        Math.cos(time * 1.1) * 0.45 + 0.1,
        1.5,
      );

      for (let i = 0; i < SPARKS; i++) {
        const left = (life[i] = Math.max(0, (life[i] ?? 0) - dt));
        const v = speed[i] as THREE.Vector3;
        const s = spot[i] as THREE.Vector3;
        v.y -= 11 * dt;
        s.addScaledVector(v, dt);
        turn.setFromUnitVectors(up, size.copy(v).normalize());
        size.setScalar(left > 0 && forge > 0.5 ? Math.min(1, left * 4) : 0);
        sparks.setMatrixAt(i, matrix.compose(s, turn, size));
      }
      sparks.instanceMatrix.needsUpdate = true;
      renderer.render(scene, camera);
    },
  };
  self.resize();
  return self;
}
