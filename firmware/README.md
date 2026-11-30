# 智能書架 실물 서가

폰(책장 앞) ── Firebase Realtime Database `/shelf` ── ESP32(LED 50개)

| 경로 | 쓰는 쪽 | 내용 |
|---|---|---|
| `/shelf/cmd` | 폰 | `{mode: idle/find/solo/all/off/chase, groups:[[LED번호..]], led, seq}` |
| `/shelf/ack` | ESP32 | 반영한 명령 번호 `{seq}` |
| `/shelf/device` | ESP32 | 20초마다 `{online, ip, rssi, t}` |
| `/shelf/books`, `/shelf/calibration` | 폰 | 스캔한 책 목록, LED 화면 위치 |

## 처음 한 번 (Firebase 콘솔, 프로젝트 smartshelf-esp32)
1. 빌드 → Authentication → 시작하기 → 로그인 방법 → **익명** 사용 설정
2. 빌드 → Realtime Database → 데이터베이스 만들기 (위치: 싱가포르 asia-southeast1 권장) → 규칙 탭에 `firebase/database.rules.json` 내용 붙여 넣고 게시
3. 빌드 → AI Logic → 시작하기 → **Gemini Developer API** 선택 (책등 읽기용, 무료 등급)
4. 프로젝트 설정 → 일반 → 내 앱 → 웹 앱(</>) 추가 → 나온 `const firebaseConfig = {...}` 복사
   → (완료: 웹 앱 jineungseoga-kiosk 등록, 값은 lib/shelfworld/live/firebase.ts 와 config.h에 들어 있음)
   (또는 Vercel 환경변수 NEXT_PUBLIC_FIREBASE_API_KEY, NEXT_PUBLIC_FIREBASE_APP_ID, NEXT_PUBLIC_FIREBASE_DATABASE_URL)
5. 같은 firebaseConfig의 apiKey → `config.h`의 FIREBASE_API_KEY (ESP32도 익명 로그인으로 접속, 비밀 키 필요 없음)

## ESP32
Arduino IDE → 보드 매니저 esp32 (Espressif) → 보드 "ESP32 Dev Module" → 라이브러리 매니저 ArduinoJson 설치
→ `jineungseoga_esp32/config.h`에 Wi-Fi(2.4GHz), FIREBASE_HOST, FIREBASE_API_KEY → 업로드.
시리얼 모니터 115200에서 `t` 를 보내면 1번부터 차례로 켜짐 → 순서와 3번 보드 극성(`p`) 확인.

## 사용 순서
1. 폰을 책장 정면에 고정, /kiosk 열기 (안드로이드 Chrome 권장, 카메라와 마이크 허용)
2. ⚙ → LED 자동 보정 (방을 조금 어둡게) → 책장 스캔
3. 대기 화면을 누르고 "탄소라는 세계 찾아줘" → 그 책 아래 LED 반짝
