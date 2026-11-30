// [智能書架 실물 서가] 대기 불빛 모양. 펌웨어 idleAt()과 같은 식이라 폰 화면의 점 줄과 책장 LED가 같은 모양으로 움직인다.
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const ease = (x: number) => {
  x = clamp01(x);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
};
const gauss = (d: number, w: number) => Math.exp(-(d * d) / (2 * w * w));

export const IDLE_CYCLE = 10;

export function idleAt(u: number, tSec: number): number {
  const t = ((tSec % IDLE_CYCLE) + IDLE_CYCLE) % IDLE_CYCLE;
  const d = Math.abs(u - 0.5);
  const BASE = 0.16;
  if (t < 1.8) {
    const r = ease(t / 1.8) * 0.52;
    return (d < r ? BASE : 0) + 0.85 * gauss(d - r, 0.035) * (1 - (0.3 * t) / 1.8);
  }
  if (t < 3.2) {
    const s = -0.1 + 1.2 * ease((t - 1.8) / 1.4);
    return BASE + 0.6 * gauss(u - s, 0.07);
  }
  if (t < 6.6) {
    const k = (t - 3.2) / 3.4;
    const env = Math.sin(Math.PI * k);
    const wave = 0.1 * env * (0.5 + 0.5 * Math.sin(2 * Math.PI * (u * 1.3 - k * 1.5)));
    return BASE + 0.2 * env * env + wave;
  }
  if (t < 8) {
    const r = (1 - ease((t - 6.6) / 1.4)) * 0.52;
    return (d < r ? BASE : 0) + 0.5 * gauss(d - r, 0.03) * (r / 0.52);
  }
  return 0;
}

/** 찾기: 0.9초 동안 양끝에서 모여들고, 그다음 반짝반짝 */
export function findAt(u: number, tSec: number, center: number, isTarget: boolean): number {
  if (tSec < 0.9) {
    const e = ease(tSec / 0.9);
    const l = center * e, r = 1 - (1 - center) * e;
    return 0.9 * (gauss(u - l, 0.04) + gauss(u - r, 0.04)) + 0.12 * (u < l || u > r ? 1 - e : 0);
  }
  if (!isTarget) return 0;
  return ((tSec - 0.9) % 0.9) / 0.9 < 0.55 ? 1 : 0.12;
}
