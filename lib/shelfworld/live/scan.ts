"use client";
// [智能書架 실물 서가] 카메라로 책장을 찍어 책등을 읽는다.
//   1. 카메라 한 장 → Gemini(Firebase AI Logic)가 책등마다 서명, 저자, 가로 범위를 돌려준다
//   2. 서명마다 국립중앙도서관(/api/nl)을 찾아 맞는 판의 KDC 분류번호를 붙인다(음성의 "물리학 책" 같은 분야 요청용)
//   3. 보정값으로 책 아래 LED 번호를 정한다
import { getAI, getGenerativeModel, GoogleAIBackend, Schema } from "firebase/ai";
import { firebaseApp } from "./firebase";
import { ledsUnder, type ShelfCalibration } from "./ledmap";
import { normalizeTitle, similarity, type ShelfBook } from "./match";
import { assetBase } from "../../platform";
import type { Book } from "../nl";

const MODEL = process.env.NEXT_PUBLIC_GEMINI_MODEL || "gemini-3.5-flash";

export function grabFrame(video: HTMLVideoElement, maxW = 1600): HTMLCanvasElement {
  const w = video.videoWidth, h = video.videoHeight;
  const k = Math.min(1, maxW / w);
  const c = document.createElement("canvas");
  c.width = Math.round(w * k);
  c.height = Math.round(h * k);
  c.getContext("2d")!.drawImage(video, 0, 0, c.width, c.height);
  return c;
}

const schema = Schema.object({
  properties: {
    books: Schema.array({
      items: Schema.object({
        properties: {
          title: Schema.string({ description: "책등에 적힌 책 제목 (부제 제외, 보이는 그대로)" }),
          author: Schema.string({ description: "책등의 저자/역자. 안 보이면 빈 문자열" }),
          publisher: Schema.string({ description: "책등 아래쪽 출판사. 안 보이면 빈 문자열" }),
          box_2d: Schema.array({ items: Schema.integer(), description: "[ymin, xmin, ymax, xmax], 0~1000" }),
        },
      }),
    }),
  },
});

const PROMPT = `이 사진은 책장 정면입니다. 세로로 꽂힌 책들의 책등을 왼쪽에서 오른쪽 순서로 모두 찾으세요.
각 책마다 책등에 적힌 제목(title), 저자(author), 출판사(publisher), 그 책등 전체를 감싸는 상자(box_2d: [ymin, xmin, ymax, xmax], 사진 크기를 0~1000으로 본 정수)를 주세요.
책등 글자가 세로로 쓰여 있어도 한국어 제목으로 정확히 옮기고, 판 번호나 시리즈 번호(예: 개정 3판, 17)는 제목 뒤에 붙이세요.
책이 아닌 것(전선, 브레드보드, 벽)은 넣지 마세요.`;

interface RawSpine { title: string; author?: string; publisher?: string; box_2d: number[] }

export async function readSpines(frame: HTMLCanvasElement): Promise<RawSpine[]> {
  const app = firebaseApp();
  if (!app) throw new Error("Firebase 설정이 없어 책등을 읽을 수 없습니다. 설정에서 firebaseConfig를 붙여 넣으세요.");
  const ai = getAI(app, { backend: new GoogleAIBackend() });
  const model = getGenerativeModel(ai, {
    model: MODEL,
    generationConfig: { responseMimeType: "application/json", responseSchema: schema, temperature: 0 },
  });
  const data = frame.toDataURL("image/jpeg", 0.88).split(",")[1];
  const r = await model.generateContent([PROMPT, { type: "inlineData", inlineData: { data, mimeType: "image/jpeg" } }]);
  const parsed = JSON.parse(r.response.text()) as { books?: RawSpine[] };
  return (parsed.books || []).filter((b) => b.title && Array.isArray(b.box_2d) && b.box_2d.length === 4);
}

async function nlLookup(title: string, author?: string): Promise<Book | null> {
  try {
    const p = new URLSearchParams({ type: "search", q: title.slice(0, 60), target: "title", page: "1" });
    const res = await fetch(`${assetBase()}/api/nl?${p}`);
    if (!res.ok) return null;
    const body = (await res.json()) as { items?: Book[] };
    const t = normalizeTitle(title);
    let best: Book | null = null, bs = 0;
    for (const b of body.items || []) {
      let s = similarity(t, normalizeTitle(b.title));
      if (author && b.author && b.author.includes(author.split(/[\s,]/)[0])) s += 0.15;
      if (b.classNo) s += 0.05;
      if (s > bs) {
        bs = s;
        best = b;
      }
    }
    return bs >= 0.55 ? best : null;
  } catch {
    return null;
  }
}

/** 책등 목록 → ShelfBook. onProgress로 국립중앙도서관 확인 진행을 알린다 */
export async function toShelf(raw: RawSpine[], cal: ShelfCalibration, onProgress?: (done: number, total: number) => void): Promise<ShelfBook[]> {
  const sorted = raw
    .filter((r) => r.box_2d.every(Number.isFinite) && r.box_2d[3] > r.box_2d[1])
    .sort((a, b) => a.box_2d[1] - b.box_2d[1]);
  const out: ShelfBook[] = sorted.map((r, i) => {
    const x0 = Math.max(0, Math.min(1, r.box_2d[1] / 1000)), x1 = Math.max(0, Math.min(1, r.box_2d[3] / 1000));
    return { id: `s${Date.now().toString(36)}${i}`, title: r.title.trim(), author: r.author?.trim() || "", publisher: r.publisher?.trim() || "", x0, x1, leds: ledsUnder(x0, x1, cal) };
  });
  let done = 0;
  const queue = [...out];
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (let b = queue.shift(); b; b = queue.shift()) {
        const nl = await nlLookup(b.title, b.author);
        if (nl) {
          b.classNo = nl.classNo;
          if (!b.author) b.author = nl.author;
        }
        onProgress?.(++done, out.length);
      }
    })
  );
  return out;
}

export function relight(books: ShelfBook[], cal: ShelfCalibration): ShelfBook[] {
  return books.map((b) => ({ ...b, leds: ledsUnder(b.x0, b.x1, cal) }));
}
