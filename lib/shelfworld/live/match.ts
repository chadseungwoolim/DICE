// [智能書架 실물 서가] 직접 만든 음성 요청 해석기: 말한 문장 → 책장에 실제로 꽂힌 책.
// 외부 AI를 쓰지 않는다. 음성을 글자로 바꾸는 단계(브라우저 음성 인식)가 틀리게 받아 적어도 맞출 수 있도록
//   1. 요청 말투("찾아줘", "어디 있어")를 걷어내고
//   2. 영어 낱말을 한글 소리로 바꾼 뒤(파이썬/python, 씨쁠쁠/C++)
//   3. 한글을 자모(ㄱㅏㄴ)로 풀어 자모 2-gram 유사도(Dice 계수)로 서명, 저자와 비교하고
//   4. 3_책추천의 규칙 사전(분야 → KDC 번호)으로 "물리학 책" 같은 분야 요청도 받는다.

import { parseIntent } from "../recommend.ts";

export interface ShelfBook {
  id: string;
  title: string;
  author?: string;
  publisher?: string;
  classNo?: string; // KDC, 국립중앙도서관에서 찾은 값
  x0: number; // 카메라 화면 가로 비율
  x1: number;
  leds: number[];
}

export interface MatchResult {
  books: ShelfBook[];
  scores: { book: ShelfBook; score: number; why: string }[];
  plural: boolean;
  query: string;
}

const CHO = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ";
const JUNG = "ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ";
const JONG = ["", "ㄱ", "ㄲ", "ㄳ", "ㄴ", "ㄵ", "ㄶ", "ㄷ", "ㄹ", "ㄺ", "ㄻ", "ㄼ", "ㄽ", "ㄾ", "ㄿ", "ㅀ", "ㅁ", "ㅂ", "ㅄ", "ㅅ", "ㅆ", "ㅇ", "ㅈ", "ㅊ", "ㅋ", "ㅌ", "ㅍ", "ㅎ"];

export function jamo(s: string): string {
  let out = "";
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (c >= 0xac00 && c <= 0xd7a3) {
      const i = c - 0xac00;
      out += CHO[Math.floor(i / 588)] + JUNG[Math.floor((i % 588) / 28)] + JONG[i % 28];
    } else out += ch;
  }
  return out;
}

// 음성 인식이 영어 제목을 한글로 받아 적는 경우가 많아, 책 제목의 영어를 한글 소리로 맞춰 둔다.
const SOUND: [RegExp, string][] = [
  [/c\+\+/g, "씨쁠쁠"], [/c#/g, "씨샵"], [/python/g, "파이썬"], [/jupyter/g, "주피터"], [/notebook/g, "노트북"],
  [/html5?/g, "에이치티엠엘"], [/css3?/g, "씨에스에스"], [/javascript/g, "자바스크립트"], [/java/g, "자바"],
  [/deep ?learning/g, "딥러닝"], [/machine ?learning/g, "머신러닝"], [/carbon/g, "카본"], [/\bai\b/g, "에이아이"],
  [/arduino/g, "아두이노"], [/raspberry ?pi/g, "라즈베리파이"], [/linux/g, "리눅스"], [/\+/g, " "],
];
// 받아 적힌 말 쪽의 흔한 변형
const SAY: [RegExp, string][] = [
  [/씨\s?플러스\s?플러스|씨\s?플플|씨쁠쁠/g, "씨쁠쁠"], [/파이선|파이쏜/g, "파이썬"], [/에이치\s?티\s?엠\s?엘/g, "에이치티엠엘"],
  [/에이\s?아이/g, "에이아이"], [/혼공/g, "혼자공부하는"], [/머신\s?러닝/g, "머신러닝"], [/딥\s?러닝/g, "딥러닝"],
];

const ASK_WORDS = [
  "찾아줄래", "찾아줘요", "찾아주세요", "찾아 주세요", "찾아줘", "찾아 줘", "찾아봐", "찾고 싶어", "찾을래", "찾아",
  "어디에 있어", "어디 있어", "어딨어", "어디야", "어디있지", "어디 있지", "보여줘", "보여 줘", "보여주세요", "알려줘", "알려 줘",
  "켜줘", "켜 줘", "불 켜", "가져와", "읽고 싶어", "읽고싶어", "빌려줘", "있어", "있니", "주세요", "줘", "좀", "그", "그거", "책장아", "지능서가야", "지능서가",
];
const PLURAL = ["전부", "다 보여", "모든 책", "관련 책", "책들", "다 찾아", "몽땅", "싹 다"];

export function normalizeTitle(t: string): string {
  let s = t.toLowerCase();
  for (const [re, k] of SOUND) s = s.replace(re, k);
  return s.replace(/[\s\p{P}\p{S}]+/gu, "");
}

export function cleanUtterance(u: string): string {
  let s = " " + u.toLowerCase() + " ";
  for (const [re, k] of SAY) s = s.replace(re, k);
  for (const w of [...ASK_WORDS].sort((a, b) => b.length - a.length)) s = s.split(w).join(" ");
  s = s.replace(/(이라는|라는|이란)\s책/g, " 책").replace(/\s책\s/g, " ").replace(/책(을|이|은|좀)?\s/g, " ");
  for (const [re, k] of SOUND) s = s.replace(re, k);
  return s.replace(/[\s\p{P}\p{S}]+/gu, " ").trim();
}

function bigrams(s: string): Map<string, number> {
  const m = new Map<string, number>();
  for (let i = 0; i < s.length - 1; i++) {
    const g = s.slice(i, i + 2);
    m.set(g, (m.get(g) || 0) + 1);
  }
  return m;
}
/** 자모 2-gram Dice 계수 (0..1) */
export function similarity(a: string, b: string): number {
  const ja = jamo(a), jb = jamo(b);
  if (!ja || !jb) return 0;
  if (ja === jb) return 1;
  const A = bigrams(ja), B = bigrams(jb);
  let inter = 0, na = 0, nb = 0;
  for (const v of A.values()) na += v;
  for (const v of B.values()) nb += v;
  for (const [g, v] of A) inter += Math.min(v, B.get(g) || 0);
  return na + nb ? (2 * inter) / (na + nb) : 0;
}

/** 말한 낱말 조각이 제목 안 어딘가와 얼마나 비슷한지: 제목을 같은 길이 창으로 밀며 가장 비슷한 곳 */
export function partial(q: string, title: string): number {
  if (!q || !title) return 0;
  if (title.includes(q)) return 1;
  if (q.length >= title.length) return similarity(q, title);
  let best = 0;
  for (let i = 0; i + q.length <= title.length; i++) best = Math.max(best, similarity(q, title.slice(i, i + q.length)));
  return best;
}

function scoreBook(utter: string, words: string[], b: ShelfBook, prefixes: string[], subjectWords: string[]): { score: number; why: string } {
  const qt = utter.replace(/\s/g, "");
  const t = normalizeTitle(b.title);
  const whole = similarity(qt, t);
  const contain = qt.length >= 2 ? partial(qt, t) * Math.min(1, qt.length / 5) : 0;
  // 낱말별: 말한 낱말 중 긴 낱말이 제목에 들어 있을수록
  let wsum = 0, wlen = 0;
  for (const w of words) {
    if (w.length < 2) continue;
    wlen += w.length;
    wsum += w.length * partial(w, t);
  }
  const wordScore = wlen ? wsum / wlen : 0;
  let score = Math.max(whole, contain * 0.95, wordScore * 0.9);
  let why = "서명";
  if (b.author) {
    const a = normalizeTitle(b.author);
    const as = Math.max(...words.filter((w) => w.length >= 2).map((w) => partial(w, a)), 0);
    if (as * 0.85 > score) {
      score = as * 0.85;
      why = "저자";
    }
  }
  if (prefixes.length && b.classNo && prefixes.some((p) => b.classNo!.startsWith(p))) {
    score = Math.max(score, 0.55) + 0.15;
    why = why === "서명" && score < 0.75 ? "분야" : why + "+분야";
  }
  if (subjectWords.some((w) => t.includes(normalizeTitle(w)))) {
    score = Math.max(score, 0.6) + 0.1;
    if (!why.includes("분야")) why += "+분야어";
  }
  return { score: Math.min(1.2, score), why };
}

export function matchBooks(utterance: string, shelf: ShelfBook[]): MatchResult {
  const raw = utterance.trim();
  const plural = PLURAL.some((p) => raw.includes(p));
  const query = cleanUtterance(plural ? PLURAL.reduce((s, p) => s.split(p).join(" "), raw) : raw);
  const words = query.split(" ").filter(Boolean);
  const intent = parseIntent(raw);
  const prefixes = intent.subjects.flatMap((s) => s.prefixes);
  const subjectWords = intent.subjectWords;
  const scores = shelf
    .map((b) => ({ book: b, ...scoreBook(query, words, b, prefixes, subjectWords) }))
    .sort((a, b) => b.score - a.score);
  if (!scores.length || !query) return { books: [], scores, plural, query };
  const top = scores[0].score;
  let books: ShelfBook[];
  if (plural) books = scores.filter((s) => s.score >= Math.max(0.5, top * 0.7)).map((s) => s.book);
  else if (top < 0.42) books = [];
  else {
    // 거의 같은 점수(예: "모두의 딥러닝" 16판/17판)는 함께 켠다
    books = scores.filter((s) => s.score >= top - 0.03 && s.score >= 0.42).slice(0, 3).map((s) => s.book);
  }
  return { books, scores, plural, query };
}
