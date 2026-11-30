// 실물 서가 검사: LED 번호/보정 계산과 음성 문장 → 책 매칭.  npm run test:shelf
import test from "node:test";
import assert from "node:assert/strict";
import * as M from "../lib/shelfworld/live/ledmap.ts";
import { matchBooks, cleanUtterance, similarity } from "../lib/shelfworld/live/match.ts";

test("LED 번호: 1~40, 42~51 (41 없음) 총 50개", () => {
  assert.equal(M.LED_NUMBERS.length, 50);
  assert.ok(!M.LED_NUMBERS.includes(41));
  assert.equal(M.LED_NUMBERS.at(-1), 51);
});

test("자동 보정: 빠진 LED와 튀는 값은 직선으로 채운다", () => {
  const found = {};
  for (const n of M.LED_NUMBERS) if (n % 7 !== 0) found[n] = 0.1 + n * 0.015;
  found[20] = 0.95; // 반사광
  const { cal, fixed, ordered } = M.completeCalibration(found);
  assert.ok(ordered);
  assert.ok(fixed.includes(20) && fixed.includes(14));
  assert.ok(Math.abs(cal[20] - (0.1 + 20 * 0.015)) < 0.01);
  assert.equal(Object.keys(cal).length, 50);
});

test("책 아래 LED", () => {
  const cal = M.linearCalibration(0, 1); // LED n → (n-1)/50
  const leds = M.ledsUnder(0.2, 0.28, cal); // 0.8cm 간격, 3~4개
  assert.ok(leds.length >= 2 && leds.length <= 4, String(leds));
  assert.deepEqual(M.ledsUnder(0.801, 0.805, cal), [41 + 0 === 41 ? 42 : 41]); // 41번은 없어 42번
});

const grid = {
  kind: "shelf-grid",
  left: { x: 0.125, y: 0.8 },
  right: { x: 0.875, y: 0.84 },
  slots: [...M.LED_NUMBERS],
};

test("영상 주변의 검은 여백을 책장 좌표에서 제외한다", () => {
  assert.equal(M.cameraPointAt({ x: 160, y: 20 }, 320, 320, 1600, 800), null);
  assert.deepEqual(M.cameraPointAt({ x: 80, y: 200 }, 320, 320, 1600, 800), { x: 0.25, y: 0.75 });
  assert.equal(M.cameraPointAt({ x: 10, y: 80 }, 320, 160, 800, 1600), null);
  assert.deepEqual(M.cameraPointAt({ x: 160, y: 80 }, 320, 160, 800, 1600), { x: 0.5, y: 0.5 });
});

test("카메라에서 책장 양끝 사이를 50등분하고 실제 LED 번호를 사용한다", () => {
  assert.equal(M.gridSlotAt(0.124, grid), -1);
  assert.equal(M.gridSlotAt(0.125, grid), 0);
  assert.equal(M.gridSlotAt(0.875, grid), 49);
  assert.equal(M.gridSlotAt(0.876, grid), -1);
  for (let i = 0; i < 50; i++) {
    const x = 0.125 + (i + 0.5) * 0.75 / 50;
    assert.deepEqual(M.ledsUnder(x - 0.004, x + 0.004, grid), [M.LED_NUMBERS[i]]);
  }
});

test("책을 옮기고 다시 스캔하면 같은 보정으로 새 칸을 찾는다", () => {
  const changed = { ...grid, slots: M.assignGridLed(grid.slots, 0, 42) };
  assert.deepEqual(M.ledsUnder(0.126, 0.132, changed), [42]);
  assert.deepEqual(M.ledsUnder(0.477, 0.483, changed), [24]);
  assert.equal(changed.slots[40], 1);
  assert.equal(grid.slots[40], 42);
  const gap = { ...changed, slots: M.assignGridLed(changed.slots, 0, 0) };
  assert.deepEqual(M.ledsUnder(0.126, 0.132, gap), []);
  assert.deepEqual(M.ledsUnder(0.05, 0.1, gap), []);
  assert.equal(M.assignGridLed(gap.slots, 0, 41), gap.slots);
});

const shelf = [
  "기계는 어떻게 생각하고 학습하는가", "모두의 딥러닝 개정3판", "모두의 딥러닝 개정2판", "C++ 프로그래밍", "모던 웹 디자인을 위한 HTML5+CSS3 입문",
  "파이썬으로 배우는 창의적 프로그래밍", "장벽의 시대", "파이썬으로 배우는 알고리즘 트레이닝", "도깨비의 춤", "구글 신은 모든 것을 알고 있다",
  "파이썬 코딩 도장", "과학이 필요한 시간", "다이얼로그 물리학 1 고전역학", "탄소라는 세계", "양자컴퓨팅 0과 1 너머의 세상", "신상문구점",
  "파이썬 JUPYTER NOTEBOOK 실전 입문", "딥러닝 컴퓨터 비전", "혼자 공부하는 머신러닝+딥러닝",
].map((title, i) => ({ id: "b" + i, title, x0: i / 19, x1: (i + 1) / 19, leds: [], classNo: title.includes("물리") ? "420" : title.includes("파이썬") ? "005.133" : undefined }));
const pick = (s) => matchBooks(s, shelf).books.map((b) => b.title);

test("말투 걷어내기", () => {
  assert.equal(cleanUtterance("탄소라는 세계 찾아줘"), "탄소라는 세계");
  assert.ok(similarity("딥러닝", "딥러닝") === 1);
});

test("음성 요청 → 책", () => {
  assert.deepEqual(pick("탄소라는 세계 찾아줘"), ["탄소라는 세계"]);
  assert.deepEqual(pick("혼공 머신러닝 어디 있어"), ["혼자 공부하는 머신러닝+딥러닝"]);
  assert.deepEqual(pick("씨 플러스 플러스 책 보여줘"), ["C++ 프로그래밍"]);
  assert.deepEqual(pick("장벽의 시대"), ["장벽의 시대"]);
  assert.deepEqual(pick("다이얼로그 물리학"), ["다이얼로그 물리학 1 고전역학"]);
  assert.deepEqual(pick("양자 컴퓨팅 책"), ["양자컴퓨팅 0과 1 너머의 세상"]);
  assert.deepEqual(pick("파이선 코딩 도장 찾아 줘"), ["파이썬 코딩 도장"]);
  assert.deepEqual(pick("에이치티엠엘 입문서"), ["모던 웹 디자인을 위한 HTML5+CSS3 입문"]);
  assert.deepEqual(pick("주피터 노트북"), ["파이썬 JUPYTER NOTEBOOK 실전 입문"]);
  assert.equal(pick("모두의 딥러닝").length, 2);
  assert.deepEqual(pick("오늘 날씨 어때"), []);
});

test("여러 권 요청", () => {
  const r = pick("파이썬 책 전부 보여줘");
  assert.ok(r.length >= 4 && r.every((t) => t.includes("파이썬")), String(r));
});
