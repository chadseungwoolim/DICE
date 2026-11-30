"use client";
// [智能書架 실물 서가] LED 자동 보정: LED를 하나씩 켜서 카메라 화면의 어디가 밝아지는지 찾는다.
// 모두 끈 화면(배경)과 한 개만 켠 화면의 밝기 차이가 가장 큰 곳 = 그 LED 위치.
import { completeCalibration, LED_NUMBERS, type Calibration } from "./ledmap";
import { sendLed, waitAck } from "./firebase";

const W = 320;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function luma(video: HTMLVideoElement, canvas: HTMLCanvasElement): { px: Float32Array; w: number; h: number } {
  const w = W, h = Math.round((video.videoHeight / video.videoWidth) * W);
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext("2d", { willReadFrequently: true })!;
  g.drawImage(video, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  const px = new Float32Array(w * h);
  for (let i = 0; i < px.length; i++) px[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  return { px, w, h };
}
async function avgFrame(video: HTMLVideoElement, canvas: HTMLCanvasElement, n = 2) {
  let acc: { px: Float32Array; w: number; h: number } | null = null;
  for (let k = 0; k < n; k++) {
    const f = luma(video, canvas);
    if (!acc) acc = f;
    else for (let i = 0; i < f.px.length; i++) acc.px[i] += f.px[i];
    await sleep(60);
  }
  for (let i = 0; i < acc!.px.length; i++) acc!.px[i] /= n;
  return acc!;
}

/** 밝아진 곳의 무게중심 (x, y 비율)과 세기. 아래쪽 band(기본: 화면 전체) 안에서만 본다 */
export function brightest(bg: Float32Array, fr: Float32Array, w: number, h: number, minDiff = 22): { x: number; y: number; peak: number } | null {
  let peak = 0, pi = -1;
  for (let i = 0; i < fr.length; i++) {
    const d = fr[i] - bg[i];
    if (d > peak) {
      peak = d;
      pi = i;
    }
  }
  if (pi < 0 || peak < minDiff) return null;
  const px = pi % w, py = Math.floor(pi / w);
  let sx = 0, sy = 0, sw = 0;
  for (let y = Math.max(0, py - 10); y < Math.min(h, py + 11); y++)
    for (let x = Math.max(0, px - 10); x < Math.min(w, px + 11); x++) {
      const d = fr[y * w + x] - bg[y * w + x];
      if (d > peak * 0.5) {
        sx += x * d;
        sy += y * d;
        sw += d;
      }
    }
  return { x: sx / sw / w, y: sy / sw / h, peak };
}

export interface CalibrationRun { cal: Calibration; found: number; fixed: number[]; ordered: boolean; ledY: number }

export async function autoCalibrate(video: HTMLVideoElement, onStep: (n: number, i: number, total: number, hit: boolean) => void, signal?: { stop: boolean }): Promise<CalibrationRun> {
  const canvas = document.createElement("canvas");
  const found: Record<number, number> = {};
  const ys: number[] = [];
  let bg = null as null | { px: Float32Array; w: number; h: number };
  for (let i = 0; i < LED_NUMBERS.length; i++) {
    if (signal?.stop) break;
    if (i % 10 === 0) {
      await waitAck(await sendLed({ mode: "off" }));
      await sleep(350);
      bg = await avgFrame(video, canvas, 3);
    }
    const n = LED_NUMBERS[i];
    await waitAck(await sendLed({ mode: "solo", led: n }));
    await sleep(260);
    const fr = await avgFrame(video, canvas, 2);
    const hit = brightest(bg!.px, fr.px, fr.w, fr.h);
    if (hit) {
      found[n] = hit.x;
      ys.push(hit.y);
    }
    onStep(n, i + 1, LED_NUMBERS.length, !!hit);
  }
  await sendLed({ mode: "idle" });
  const r = completeCalibration(found);
  ys.sort((a, b) => a - b);
  return { ...r, found: Object.keys(found).length, ledY: ys.length ? ys[Math.floor(ys.length / 2)] : 0.85 };
}
