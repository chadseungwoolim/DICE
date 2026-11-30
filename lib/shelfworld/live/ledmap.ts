// [智能書架 실물 서가] LED 번호, 카메라 화면 위 LED 위치(보정), 책 → LED 계산.
// 하드웨어 배선은 firmware/jineungseoga_esp32/config.h 와 같은 번호를 쓴다.
//   1번 보드: LED 1~20, 2번 보드: LED 21~40 (41번은 없음), 3번 보드: LED 42~51
// 좌표는 모두 카메라 영상 전체 폭/높이에 대한 비율(0..1)로 저장한다.

export const LED_NUMBERS: number[] = [
  ...Array.from({ length: 40 }, (_, i) => i + 1),
  ...Array.from({ length: 10 }, (_, i) => i + 42),
];
export const LED_PITCH_CM = 0.8;
export const SHELF_BOOK_CM = 32;

/** LED 번호 → 카메라 화면 x 비율 */
export type Calibration = Record<number, number>;

export type CameraPoint = { x: number; y: number };
export type ShelfGrid = {
  kind: "shelf-grid";
  left: CameraPoint;
  right: CameraPoint;
  slots: number[]; // 왼쪽부터 물리 칸마다 ESP32 번호를 저장하고, 0은 빈 칸으로 둔다.
};
export type ShelfCalibration = Calibration | ShelfGrid;

export function isShelfGrid(cal: ShelfCalibration): cal is ShelfGrid {
  return "kind" in cal && cal.kind === "shelf-grid";
}

/** object-fit: contain으로 표시한 영상의 여백을 제외한 카메라 좌표 */
export function cameraPointAt(point: CameraPoint, width: number, height: number, videoWidth: number, videoHeight: number): CameraPoint | null {
  const scale = Math.min(width / videoWidth, height / videoHeight);
  const w = videoWidth * scale, h = videoHeight * scale;
  if (!(w > 0 && h > 0)) return null;
  const x = (point.x - (width - w) / 2) / w;
  const y = (point.y - (height - h) / 2) / h;
  return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x, y } : null;
}

export function gridSlotAt(x: number, grid: ShelfGrid): number {
  const width = grid.right.x - grid.left.x;
  if (!Number.isFinite(x) || width <= 0 || x < grid.left.x || x > grid.right.x) return -1;
  return Math.min(grid.slots.length - 1, Math.floor(((x - grid.left.x) / width) * grid.slots.length));
}

/** 이미 쓰인 번호를 고르면 두 칸의 번호를 교환한다. */
export function assignGridLed(slots: number[], index: number, led: number): number[] {
  if (!Number.isInteger(index) || index < 0 || index >= slots.length || (led !== 0 && !LED_NUMBERS.includes(led))) return slots;
  const updated = [...slots];
  const other = led === 0 ? -1 : slots.indexOf(led);
  if (other >= 0 && other !== index) updated[other] = slots[index];
  updated[index] = led;
  return updated;
}

/** 보정 전 기본값: LED가 번호 순서대로 0.8cm 간격, 51칸이 화면 가로 5%~95%에 놓였다고 가정 */
export function defaultCalibration(): Calibration {
  const c: Calibration = {};
  for (const n of LED_NUMBERS) c[n] = 0.05 + ((n - 1) / 50) * 0.9;
  return c;
}

/** 최소제곱 직선 x = a + b * n */
export function fitLine(points: { n: number; x: number }[]): { a: number; b: number } | null {
  if (points.length < 2) return null;
  const m = points.length;
  const sn = points.reduce((s, p) => s + p.n, 0), sx = points.reduce((s, p) => s + p.x, 0);
  const snn = points.reduce((s, p) => s + p.n * p.n, 0), snx = points.reduce((s, p) => s + p.n * p.x, 0);
  const d = m * snn - sn * sn;
  if (Math.abs(d) < 1e-9) return null;
  const b = (m * snx - sn * sx) / d;
  return { a: (sx - b * sn) / m, b };
}

/**
 * 자동 보정 결과 정리: 찾은 LED로 직선을 맞추고, 못 찾은 LED와 직선에서 크게 벗어난 값(반사광 등)은 직선 값으로 채운다.
 * LED가 번호 순서대로 놓이지 않았다면(order=false) 직선을 쓰지 않고 찾은 값만 그대로 둔다.
 */
export function completeCalibration(found: Record<number, number>, outlier = 0.06): { cal: Calibration; fixed: number[]; ordered: boolean } {
  const pts = Object.entries(found).map(([n, x]) => ({ n: Number(n), x }));
  let line = fitLine(pts);
  if (line) {
    const good = pts.filter((p) => Math.abs(p.x - (line!.a + line!.b * p.n)) < outlier);
    if (good.length >= 2) line = fitLine(good) || line;
  }
  const residual = line ? pts.reduce((s, p) => s + Math.abs(p.x - (line!.a + line!.b * p.n)), 0) / Math.max(1, pts.length) : 1;
  const ordered = !!line && pts.length >= 4 && residual < 0.05;
  const cal: Calibration = {};
  const fixed: number[] = [];
  for (const n of LED_NUMBERS) {
    const f = found[n];
    const lx = line ? line.a + line.b * n : undefined;
    if (f !== undefined && (!ordered || lx === undefined || Math.abs(f - lx) < outlier)) cal[n] = f;
    else if (lx !== undefined && ordered) {
      cal[n] = Math.min(1, Math.max(0, lx));
      fixed.push(n);
    } else if (f !== undefined) cal[n] = f;
  }
  return { cal, fixed, ordered };
}

/** 수동 보정: 첫 LED와 마지막 LED의 화면 위치만 정하면 사이를 같은 간격으로 채운다 */
export function linearCalibration(firstX: number, lastX: number): Calibration {
  const c: Calibration = {};
  for (const n of LED_NUMBERS) c[n] = firstX + ((n - 1) / 50) * (lastX - firstX);
  return c;
}

/**
 * 책등 가로 범위(x0..x1, 비율) 아래에 있는 LED 번호.
 * 책 폭의 가운데 80%에 드는 LED를 고르고, 하나도 없으면 책 가운데에서 가장 가까운 LED 하나.
 */
export function ledsUnder(x0: number, x1: number, cal: ShelfCalibration): number[] {
  const mid = (x0 + x1) / 2;
  if (isShelfGrid(cal)) {
    const led = cal.slots[gridSlotAt(mid, cal)];
    return LED_NUMBERS.includes(led) ? [led] : [];
  }
  const lo = Math.min(x0, x1), hi = Math.max(x0, x1);
  const pad = (hi - lo) * 0.1;
  const inside = LED_NUMBERS.filter((n) => cal[n] !== undefined && cal[n] >= lo + pad && cal[n] <= hi - pad);
  if (inside.length) return inside;
  let best = -1, bd = Infinity;
  for (const n of LED_NUMBERS) {
    const x = cal[n];
    if (x === undefined) continue;
    const d = Math.abs(x - mid);
    if (d < bd) {
      bd = d;
      best = n;
    }
  }
  return best > 0 ? [best] : [];
}

/** 화면 위치를 사람이 듣기 좋은 말로: "왼쪽에서 3번째" */
export function spokenPosition(index: number, total: number): string {
  if (total <= 0) return "";
  const fromRight = total - index;
  if (index + 1 <= fromRight) return `왼쪽에서 ${index + 1}번째`;
  return `오른쪽에서 ${fromRight}번째`;
}
