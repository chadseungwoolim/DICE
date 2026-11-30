// [智能書架 실물 서가] 대기 화면 배경: 금색 3D 파도와 그 속에서 물고기처럼 튀어 오르는 SHELFWORLD 캐릭터.
// 파도 높이는 GPU(셰이더)와 JS가 같은 식(사인파 5개의 합)을 써서, 캐릭터가 물 밖으로 나오고 들어가는 자리에 물보라가 맞게 튄다.
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

// 방향(dx, dz), 파장, 진폭, 속도
const WAVES: [number, number, number, number, number][] = [
  [1.0, 0.25, 9.0, 0.55, 0.9],
  [0.7, -0.7, 5.5, 0.32, 1.25],
  [-0.35, 1.0, 3.6, 0.2, 1.6],
  [0.95, 0.55, 2.1, 0.1, 2.3],
  [-0.8, 0.4, 1.3, 0.05, 3.1],
];

export function waveHeight(x: number, z: number, t: number): number {
  let h = 0;
  for (const [dx, dz, L, A, S] of WAVES) {
    const len = Math.hypot(dx, dz);
    const k = (2 * Math.PI) / L;
    h += A * Math.sin(k * ((dx / len) * x + (dz / len) * z) - S * t);
  }
  return h;
}

const glsl = (() => {
  const terms = WAVES.map(([dx, dz, L, A, S]) => {
    const len = Math.hypot(dx, dz);
    const kx = ((2 * Math.PI) / L) * (dx / len), kz = ((2 * Math.PI) / L) * (dz / len);
    return { kx: kx.toFixed(5), kz: kz.toFixed(5), A: A.toFixed(5), S: S.toFixed(5) };
  });
  const h = terms.map((w) => `${w.A}*sin(${w.kx}*p.x+${w.kz}*p.y-${w.S}*t)`).join("+");
  const gx = terms.map((w) => `${w.A}*${w.kx}*cos(${w.kx}*p.x+${w.kz}*p.y-${w.S}*t)`).join("+");
  const gz = terms.map((w) => `${w.A}*${w.kz}*cos(${w.kx}*p.x+${w.kz}*p.y-${w.S}*t)`).join("+");
  return { h, gx, gz };
})();

const VERT = /* glsl */ `
uniform float t;
varying vec3 vPos;
varying vec3 vNormal;
void main() {
  vec2 p = position.xz;
  float h = ${glsl.h};
  float dhx = ${glsl.gx};
  float dhz = ${glsl.gz};
  vec3 pos = vec3(position.x, h, position.z);
  vNormal = normalize(vec3(-dhx, 1.0, -dhz));
  vec4 w = modelMatrix * vec4(pos, 1.0);
  vPos = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const FRAG = /* glsl */ `
uniform float t;
uniform vec3 camPos;
varying vec3 vPos;
varying vec3 vNormal;
void main() {
  vec3 n = normalize(vNormal);
  vec3 v = normalize(camPos - vPos);
  vec3 sun = normalize(vec3(0.0, 0.32, -1.0));
  float fres = pow(1.0 - max(dot(n, v), 0.0), 3.0);
  vec3 r = reflect(-v, n);
  float spec = pow(max(dot(r, sun), 0.0), 60.0);
  float sheen = pow(max(dot(r, sun), 0.0), 6.0);
  float crest = smoothstep(0.35, 0.9, vPos.y);
  // 가는 금빛 결: 높이 등고선
  float lines = smoothstep(0.92, 1.0, abs(sin(vPos.y * 9.0 + vPos.x * 0.15)));
  vec3 deep = vec3(0.035, 0.022, 0.01);
  vec3 gold = vec3(0.86, 0.6, 0.3);
  vec3 hot = vec3(1.0, 0.9, 0.72);
  vec3 c = mix(deep, gold * 0.55, fres * 0.9 + sheen * 0.5);
  c += gold * crest * 0.35 + hot * spec * 1.15 + gold * lines * 0.12 * (0.4 + fres);
  float dist = length(vPos.xz - camPos.xz);
  float fade = smoothstep(42.0, 12.0, dist);
  gl_FragColor = vec4(c * fade, 1.0);
}`;

function dotTexture(): THREE.Texture {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, "rgba(255,240,210,1)");
  gr.addColorStop(0.35, "rgba(255,200,120,0.6)");
  gr.addColorStop(1, "rgba(255,170,80,0)");
  g.fillStyle = gr;
  g.fillRect(0, 0, 64, 64);
  const tx = new THREE.CanvasTexture(c);
  tx.colorSpace = THREE.SRGBColorSpace;
  return tx;
}

export interface Waves {
  dispose(): void;
}

export function createWaves(canvas: HTMLCanvasElement, opts: { reduced?: boolean } = {}): Waves {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
  renderer.setClearColor(0x050505, 1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x050505, 18, 44);
  const camera = new THREE.PerspectiveCamera(48, 1, 0.1, 100);
  camera.position.set(0, 3.4, 11);
  camera.lookAt(0, 0.6, -6);

  const uniforms = { t: { value: 0 }, camPos: { value: camera.position.clone() } };
  const seaGeo = new THREE.PlaneGeometry(80, 60, 240, 180);
  seaGeo.rotateX(-Math.PI / 2);
  seaGeo.translate(0, 0, -14);
  const sea = new THREE.Mesh(seaGeo, new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader: FRAG }));
  scene.add(sea);

  scene.add(new THREE.HemisphereLight(0xffe2b8, 0x1a0e04, 1.1));
  const key = new THREE.DirectionalLight(0xffd29a, 2.2);
  key.position.set(-2, 4, -6);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xffb060, 1.4);
  rim.position.set(3, 2, 6);
  scene.add(rim);

  // 물보라: 점 파티클
  const MAXP = 600;
  const pPos = new Float32Array(MAXP * 3);
  const pVel = new Float32Array(MAXP * 3);
  const pLife = new Float32Array(MAXP);
  const pGeo = new THREE.BufferGeometry();
  pGeo.setAttribute("position", new THREE.BufferAttribute(pPos, 3));
  const tex = dotTexture();
  const pMat = new THREE.PointsMaterial({ size: 0.16, map: tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, color: 0xffd9a0 });
  const points = new THREE.Points(pGeo, pMat);
  points.frustumCulled = false;
  scene.add(points);
  let pNext = 0;
  for (let i = 0; i < MAXP; i++) pPos[i * 3 + 1] = -99;
  function splash(x: number, y: number, z: number, power: number) {
    const n = Math.round(90 * power);
    for (let k = 0; k < n; k++) {
      const i = pNext;
      pNext = (pNext + 1) % MAXP;
      const a = Math.random() * Math.PI * 2, s = (0.8 + Math.random() * 2.2) * power;
      pPos[i * 3] = x + Math.cos(a) * 0.25;
      pPos[i * 3 + 1] = y;
      pPos[i * 3 + 2] = z + Math.sin(a) * 0.25;
      pVel[i * 3] = Math.cos(a) * s * 0.6;
      pVel[i * 3 + 1] = (2.2 + Math.random() * 3.2) * power;
      pVel[i * 3 + 2] = Math.sin(a) * s * 0.6;
      pLife[i] = 1;
    }
  }

  // 캐릭터
  const jumper = new THREE.Group();
  jumper.visible = false;
  scene.add(jumper);
  let ready = false;
  const loader = new GLTFLoader();
  loader.load(
    "/models/shelfworld-character.glb",
    (g) => {
      const m = g.scene;
      m.scale.setScalar(1.75);
      // 모델 가운데를 회전 중심으로
      const box = new THREE.Box3().setFromObject(m);
      const c = box.getCenter(new THREE.Vector3());
      m.position.sub(c);
      jumper.add(m);
      ready = true;
    },
    undefined,
    () => {}
  );

  // 점프 하나: 물속에서 출발해 포물선으로 날아올라 반대편으로 다이빙
  interface Jump { start: number; dur: number; x0: number; z0: number; dir: number; dist: number; peak: number; spin: number; exited: boolean; entered: boolean }
  let jump: Jump | null = null;
  let nextAt = 1.2;
  function newJump(now: number): Jump {
    const dir = Math.random() < 0.5 ? 1 : -1;
    const dist = 3.2 + Math.random() * 2.6;
    return {
      start: now, dur: 1.5 + Math.random() * 0.5,
      x0: -dir * dist * 0.5 + (Math.random() - 0.5) * 4, z0: -2 - Math.random() * 5,
      dir, dist, peak: 2.4 + Math.random() * 1.6, spin: (Math.random() < 0.35 ? 1 : 0) * dir, exited: false, entered: false,
    };
  }

  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // 세로 화면에서도 파도가 아래쪽을 채우도록
    camera.fov = w < h ? 62 : 48;
    camera.updateProjectionMatrix();
  }
  resize();
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);

  const clock = new THREE.Clock();
  let raf = 0;
  let last = 0;
  const speed = opts.reduced ? 0.35 : 1;
  const tick = () => {
    raf = requestAnimationFrame(tick);
    const now = clock.getElapsedTime() * speed;
    const dt = Math.min(0.05, now - last);
    last = now;
    uniforms.t.value = now;
    // 카메라가 아주 천천히 흔들림
    camera.position.x = Math.sin(now * 0.11) * 0.9;
    camera.position.y = 3.4 + Math.sin(now * 0.17) * 0.25;
    camera.lookAt(0, 0.6, -6);
    uniforms.camPos.value.copy(camera.position);

    if (ready) {
      if (!jump && now > nextAt) jump = newJump(now);
      if (jump) {
        const j = jump;
        const u = (now - j.start) / j.dur; // 0..1
        const x = j.x0 + j.dir * j.dist * u;
        const z = j.z0 + Math.sin(u * Math.PI) * 0.6;
        const surf = waveHeight(x, z, now);
        const y = surf - 0.9 + (j.peak + 0.9) * 4 * u * (1 - u) * 1.12;
        jumper.position.set(x, y, z);
        // 진행 방향으로 몸을 기울임 (물고기처럼 머리부터)
        const vy = (j.peak + 0.9) * 4 * (1 - 2 * u) * 1.12;
        const vx = j.dir * j.dist;
        jumper.rotation.set(0, j.dir > 0 ? Math.PI / 2 : -Math.PI / 2, 0);
        jumper.rotateX(-Math.atan2(vy, Math.abs(vx)) * 0.9);
        if (j.spin) jumper.rotateZ(u * Math.PI * 2 * j.spin);
        jumper.visible = y > surf - 1.0;
        if (!j.exited && y > surf - 0.2) {
          j.exited = true;
          splash(x, surf, z, 1);
        }
        if (j.exited && !j.entered && u > 0.5 && y < surf + 0.1) {
          j.entered = true;
          splash(x, surf, z, 0.8);
        }
        if (u >= 1) {
          jump = null;
          jumper.visible = false;
          nextAt = now + 0.8 + Math.random() * 2.2;
        }
      }
    }
    // 물보라 움직이기
    for (let i = 0; i < MAXP; i++) {
      if (pLife[i] <= 0) continue;
      pLife[i] -= dt * 0.9;
      pVel[i * 3 + 1] -= 9.8 * dt;
      pPos[i * 3] += pVel[i * 3] * dt;
      pPos[i * 3 + 1] += pVel[i * 3 + 1] * dt;
      pPos[i * 3 + 2] += pVel[i * 3 + 2] * dt;
      if (pLife[i] <= 0 || pPos[i * 3 + 1] < waveHeight(pPos[i * 3], pPos[i * 3 + 2], now) - 0.1) {
        pLife[i] = 0;
        pPos[i * 3 + 1] = -99;
      }
    }
    pGeo.attributes.position.needsUpdate = true;
    renderer.render(scene, camera);
  };
  tick();

  return {
    dispose() {
      cancelAnimationFrame(raf);
      ro.disconnect();
      seaGeo.dispose();
      (sea.material as THREE.Material).dispose();
      pGeo.dispose();
      pMat.dispose();
      tex.dispose();
      jumper.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) {
          m.geometry.dispose();
          (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => x.dispose());
        }
      });
      renderer.dispose();
    },
  };
}
