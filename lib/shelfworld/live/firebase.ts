"use client";
// [智能書架 실물 서가] Firebase 연결: Realtime Database(ESP32와 명령 주고받기), 익명 로그인, Gemini(책등 읽기).
// 설정값은 (1) 환경변수 NEXT_PUBLIC_FIREBASE_* 또는 (2) 키오스크 설정 화면에 붙여 넣은 firebaseConfig(브라우저에 저장) 순서로 쓴다.
import { initializeApp, getApps, type FirebaseApp, type FirebaseOptions } from "firebase/app";
import { getAuth, signInAnonymously } from "firebase/auth";
import { getDatabase, onValue, ref, set, serverTimestamp, type Database } from "firebase/database";

export const PROJECT_ID = "smartshelf-esp32";
const CONFIG_KEY = "jineung.firebaseConfig";

// 웹 앱 jineungseoga-kiosk 설정 (Firebase 웹 설정값은 브라우저에 공개되는 값이다. 보호는 데이터베이스 규칙이 맡는다)
const DEFAULT: FirebaseOptions = {
  apiKey: "AIzaSyDh9z2PSciLG3oa77RSFdFnl0gKLowmfeE",
  authDomain: "smartshelf-esp32.firebaseapp.com",
  databaseURL: "https://smartshelf-esp32-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "smartshelf-esp32",
  storageBucket: "smartshelf-esp32.firebasestorage.app",
  messagingSenderId: "496679916690",
  appId: "1:496679916690:web:599d984d0a03230f22c24b",
};
const ENV: FirebaseOptions = {
  ...DEFAULT,
  ...(process.env.NEXT_PUBLIC_FIREBASE_API_KEY ? { apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY } : {}),
  ...(process.env.NEXT_PUBLIC_FIREBASE_APP_ID ? { appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID } : {}),
  ...(process.env.NEXT_PUBLIC_FIREBASE_DATABASE_URL ? { databaseURL: process.env.NEXT_PUBLIC_FIREBASE_DATABASE_URL } : {}),
};

/** 콘솔에서 복사한 `const firebaseConfig = { apiKey: "...", ... };` 글을 그대로 받아도 읽는다 */
export function parseConfig(text: string): FirebaseOptions | null {
  const body = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  if (!body) return null;
  try {
    return JSON.parse(body);
  } catch {}
  const o: Record<string, string> = {};
  for (const m of body.matchAll(/(\w+)\s*:\s*["'`]([^"'`]+)["'`]/g)) o[m[1]] = m[2];
  return o.apiKey ? (o as FirebaseOptions) : null;
}

export function storedConfig(): FirebaseOptions | null {
  try {
    const s = localStorage.getItem(CONFIG_KEY);
    return s ? JSON.parse(s) : null;
  } catch {
    return null;
  }
}
export function saveConfig(c: FirebaseOptions | null) {
  try {
    if (c) localStorage.setItem(CONFIG_KEY, JSON.stringify(c));
    else localStorage.removeItem(CONFIG_KEY);
  } catch {}
}

export function currentConfig(): FirebaseOptions | null {
  const s = storedConfig();
  const c = { ...ENV, ...(s || {}) };
  if (!c.apiKey || !c.appId) return null;
  if (!c.databaseURL) c.databaseURL = `https://${c.projectId}-default-rtdb.asia-southeast1.firebasedatabase.app`;
  return c;
}

let app: FirebaseApp | null = null;
let db: Database | null = null;
let ready: Promise<void> | null = null;

export function firebaseApp(): FirebaseApp | null {
  if (app) return app;
  const c = currentConfig();
  if (!c) return null;
  app = getApps()[0] || initializeApp(c);
  return app;
}

/** 익명 로그인까지 끝낸 데이터베이스. 설정이 없으면 null */
export async function database(): Promise<Database | null> {
  const a = firebaseApp();
  if (!a) return null;
  if (!ready) ready = signInAnonymously(getAuth(a)).then(() => undefined);
  await ready;
  if (!db) db = getDatabase(a);
  return db;
}

// ---------------------------------------------------------------- ESP32 명령

export type LedCmd =
  | { mode: "idle" | "off" | "all" | "chase" }
  | { mode: "solo"; led: number }
  | { mode: "find"; groups: number[][] };

let seq = Math.floor(Date.now() / 1000) % 1_000_000;

/** /shelf/cmd 에 통째로 쓴다 (ESP32는 통째로 바뀐 것만 바로 반영). 돌려주는 값은 명령 번호 */
export async function sendLed(cmd: LedCmd): Promise<number> {
  const d = await database();
  seq += 1;
  if (d) await set(ref(d, "shelf/cmd"), { ...cmd, seq, t: serverTimestamp() });
  return seq;
}

/** ESP32가 그 번호의 명령을 반영했다고 답할 때까지 기다린다 (시간 초과면 false) */
export async function waitAck(n: number, ms = 2500): Promise<boolean> {
  const d = await database();
  if (!d) return false;
  return new Promise((resolve) => {
    let done = false;
    const stop = onValue(ref(d, "shelf/ack"), (s) => {
      const v = s.val() as { seq?: number } | null;
      if (!done && v && v.seq === n) {
        done = true;
        stop();
        resolve(true);
      }
    });
    setTimeout(() => {
      if (!done) {
        done = true;
        stop();
        resolve(false);
      }
    }, ms);
  });
}

export interface DeviceStatus { online?: boolean; ip?: string; rssi?: number; t?: number; board3Anode?: boolean }
export async function watchDevice(cb: (s: DeviceStatus | null) => void): Promise<() => void> {
  const d = await database();
  if (!d) return () => {};
  return onValue(ref(d, "shelf/device"), (s) => cb(s.val()));
}

/** 책 목록과 보정값을 데이터베이스에도 남겨 다른 폰에서도 이어 쓸 수 있게 한다 */
export async function saveShelf(path: "books" | "calibration", value: unknown) {
  const d = await database();
  if (d) await set(ref(d, `shelf/${path}`), value);
}
export async function loadShelf<T>(path: "books" | "calibration"): Promise<T | null> {
  const d = await database();
  if (!d) return null;
  return new Promise((resolve) => {
    const stop = onValue(ref(d, `shelf/${path}`), (s) => {
      stop();
      resolve(s.val());
    }, () => resolve(null));
  });
}
