// 智能書架 ESP32 설정. 이 파일만 고치면 된다.
#pragma once

// ---------------- Wi-Fi ----------------
// 비밀번호는 공개 저장소에 올리지 않도록 같은 폴더의 secrets.h(깃에 안 올라감)에 둔다:
//   #define WIFI_BSSID "56:08:a2:bc:9a:18"   // 공유기 MAC 주소 (이름을 몰라도 주변을 찾아서 연결)
//   #define WIFI_SSID  ""                    // 이름을 알면 이름으로
//   #define WIFI_PASS  "비밀번호"
#if __has_include("secrets.h")
#include "secrets.h"
#endif
#ifndef WIFI_SSID
#define WIFI_SSID ""
#endif
#ifndef WIFI_BSSID
#define WIFI_BSSID ""
#endif
#ifndef WIFI_PASS
#define WIFI_PASS ""
#endif

// ---------------- Firebase Realtime Database ----------------
// Firebase 콘솔 → 빌드 → Realtime Database 화면 맨 위 주소에서 https:// 와 끝의 / 를 뺀 부분
//   예: smartshelf-esp32-default-rtdb.asia-southeast1.firebasedatabase.app
//   (미국 위치로 만들었다면 smartshelf-esp32-default-rtdb.firebaseio.com)
#define FIREBASE_HOST "smartshelf-esp32-default-rtdb.asia-southeast1.firebasedatabase.app"
// 웹 앱 firebaseConfig의 apiKey (공개 키). ESP32가 이 키로 익명 로그인해서 데이터베이스를 쓴다.
#define FIREBASE_API_KEY "AIzaSyDh9z2PSciLG3oa77RSFdFnl0gKLowmfeE"
// (선택) 예전 방식 데이터베이스 비밀번호를 쓰려면 여기에. 비워 두면 익명 로그인을 쓴다.
#define FIREBASE_AUTH ""

// ---------------- LED 배선 ----------------
// 열(column) 1~10: 각 열 선이 같은 번호 LED들(1↔11↔21↔31↔42 ...)을 묶는다
static const uint8_t COL_PINS[10] = {21, 22, 23, 25, 26, 27, 32, 33, 19, 4};

// 공통 줄(rail). 2026-11-30 실물 시험 코드(모든 줄 HIGH + 열 LOW = 켜짐)에서 정상 동작이 확인되어
// 다섯 줄 모두 양극(+) 공통으로 맞춘다. 안 쓰는 줄은 LOW로 눌러 두고, 꺼진 열은 HIGH로 둔다.
// LED 1~10 : GPIO 13   LED 11~20 : GPIO 14   LED 21~30 : GPIO 5   LED 31~40 : GPIO 16   LED 42~51 : GPIO 17
#define RAIL_COUNT 5
static const uint8_t RAIL_PINS[RAIL_COUNT]  = {13, 14, 5, 16, 17};
static const uint8_t RAIL_FIRST[RAIL_COUNT] = {1, 11, 21, 31, 42};   // 그 줄의 첫 LED 번호 (열 1)
// 줄마다 true = 양극(+) 공통(줄 HIGH + 열 LOW 이면 켜짐), false = 음극(-) 공통.
static const bool RAIL_ANODE[RAIL_COUNT] = {true, true, true, true, true};
#define BOARD3_ANODE_COMMON true

// 책장 위에서 왼쪽→오른쪽 LED 순서 (대기 애니메이션용). 번호 순서와 다르면 여기만 고친다.
// 0 은 빈자리(41번 자리).
static const uint8_t PHYS_ORDER[] = {
  1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20,
  21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40,
  0, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51,
};

// 1이면 한 줄을 열 1~5, 6~10 두 번에 나눠 켠다 (전류는 적지만 어두움). 0이면 한 번에 켜서 더 밝다.
#define SPLIT_HALVES 0
// LED 밝기 상한 (0~255). 저항이 없거나 너무 밝으면 낮춘다.
#define MAX_LEVEL 255
// 대기 불빛 밝기 배율 (1.0 = 원래, 클수록 밝음)
#define IDLE_GAIN 2.2f
// 감마 (작을수록 중간 밝기가 더 밝게 보임)
#define GAMMA 1.7f
// 책 찾기 불빛이 꺼지고 대기 애니메이션으로 돌아가는 시간 (ms)
#define FIND_TIMEOUT_MS 45000
