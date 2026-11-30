// 智能書架 ESP32 펌웨어
//  - 10열 x 5줄 LED(50개)를 빠르게 번갈아 켜는 멀티플렉싱 + 열마다 하드웨어 PWM(LEDC)으로 밝기 256단계
//  - 대기: 가운데에서 양끝으로 스르르 펼쳐지는 빛, 쓸고 지나가는 하이라이트, 숨 쉬듯 밝아졌다 어두워짐, 가운데로 접히며 꺼짐
//  - 찾기: 양끝에서 빛이 책 쪽으로 모여든 뒤 그 책 아래 LED가 반짝반짝
//  - Firebase Realtime Database /shelf/cmd 를 스트리밍(SSE)으로 받아 바로 반영, /shelf/ack 로 응답
//
// 필요한 라이브러리: ArduinoJson (Benoit Blanchon, v7)   보드: ESP32 Dev Module (arduino-esp32 2.x, 3.x 모두)
// 시리얼 모니터 115200: t=순서 테스트, a=전체, o=끄기, i=대기, p=3번 보드 극성 바꾸기, s 23 = 23번만, f 12 13 14 = 찾기

#include <Arduino.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <WebServer.h>
#include <DNSServer.h>
#include <Preferences.h>
#include <ArduinoJson.h>
#include "esp_timer.h"
#include "driver/gpio.h"
#include "esp_arduino_version.h"
#include "config.h"
#include "shelf_types.h"  // Cmd, Mode (아두이노가 자동으로 만드는 함수 선언보다 먼저 와야 해서 따로 둠)

// NLED(52칸, LED 번호 1..51 그대로 씀)는 shelf_types.h
#define HALVES (SPLIT_HALVES ? 2 : 1)
#define SLOTS (RAIL_COUNT * HALVES)
#define SLOT_US (SPLIT_HALVES ? 500 : 1000)
#define PWM_FREQ 20000
#define PWM_BITS 8
#define PWM_FULL 256

// ---------------------------------------------------------------- 출력 (타이머가 읽음)
volatile uint16_t level[NLED];      // 0..256, LED 번호로
volatile bool fixedSlots = true;    // true: 모든 칸을 같은 시간씩 (밝기 일정), false: 켜진 칸만 (더 밝음)
volatile bool board3Anode = BOARD3_ANODE_COMMON;
static int slot = 0;

static inline bool railAnode(int r) {
  if (r == 4) return board3Anode;
  return RAIL_ANODE[r];
}
// 안 쓰는 줄: 양극 줄은 LOW, 음극 줄은 HIGH로 확실히 눌러 둔다(띄워 두면 옆 줄 LED가 같이 켜질 수 있음)
static inline void railOff(int r) { gpio_set_level((gpio_num_t)RAIL_PINS[r], railAnode(r) ? 0 : 1); }
static inline int ledAt(int r, int c) {
  int n = RAIL_FIRST[r] + c;
  return n < NLED ? n : 0;
}

static void colWrite(int c, uint32_t duty) {
#if ESP_ARDUINO_VERSION_MAJOR >= 3
  ledcWrite(COL_PINS[c], duty);
#else
  ledcWrite(c, duty);
#endif
}

static bool slotLit(int s) {
  int r = s / HALVES, h = s % HALVES;
  int c0 = HALVES == 2 ? h * 5 : 0, c1 = HALVES == 2 ? c0 + 5 : 10;
  for (int c = c0; c < c1; c++) {
    int n = ledAt(r, c);
    if (n && level[n]) return true;
  }
  return false;
}

static void scanTick(void*) {
  for (int r = 0; r < RAIL_COUNT; r++) railOff(r);  // 가림: 전부 끄고
  int s = slot;
  if (!fixedSlots) {
    for (int k = 0; k < SLOTS; k++) {
      s = (s + 1) % SLOTS;
      if (slotLit(s)) break;
    }
  } else s = (s + 1) % SLOTS;
  slot = s;
  int r = s / HALVES, h = s % HALVES;
  int c0 = HALVES == 2 ? h * 5 : 0, c1 = HALVES == 2 ? c0 + 5 : 10;
  bool an = railAnode(r);
  bool any = false;
  for (int c = 0; c < 10; c++) {
    uint32_t lv = 0;
    if (c >= c0 && c < c1) {
      int n = ledAt(r, c);
      if (n) lv = level[n];
    }
    if (lv) any = true;
    colWrite(c, an ? PWM_FULL - lv : lv);
  }
  if (!any) return;
  delayMicroseconds(55);  // 새 밝기가 PWM 한 주기(50us) 뒤에 적용되므로 기다린 뒤 줄을 연다
  gpio_set_level((gpio_num_t)RAIL_PINS[r], an ? 1 : 0);
}

static void scanTask(void*) {
  int64_t next = esp_timer_get_time();
  int64_t lastYield = next;
  for (;;) {
    scanTick(nullptr);
    next += SLOT_US;
    while (esp_timer_get_time() < next) {
    }
    int64_t now = esp_timer_get_time();
    if (now - lastYield > 16000) {  // 16ms마다 1틱 쉬어서 loop()(애니메이션, 시리얼)가 돌게 한다
      lastYield = now;
      vTaskDelay(1);
      next = esp_timer_get_time();
    }
  }
}

static void setupLeds() {
  for (int r = 0; r < RAIL_COUNT; r++) {
    pinMode(RAIL_PINS[r], OUTPUT);
    railOff(r);
    gpio_set_drive_capability((gpio_num_t)RAIL_PINS[r], GPIO_DRIVE_CAP_3);  // 줄 하나가 LED 여러 개 전류를 맡으므로 최대 구동
  }
  for (int c = 0; c < 10; c++) {
#if ESP_ARDUINO_VERSION_MAJOR >= 3
    ledcAttach(COL_PINS[c], PWM_FREQ, PWM_BITS);
#else
    ledcSetup(c, PWM_FREQ, PWM_BITS);
    ledcAttachPin(COL_PINS[c], c);
#endif
    colWrite(c, 0);
  }
  // Wi-Fi가 쓰는 코어 0을 비워 두려고, 멀티플렉싱은 코어 1의 전용 작업에서 시간을 재며 돌린다
  xTaskCreatePinnedToCore(scanTask, "led_scan", 4096, nullptr, 2, nullptr, 1);
}

// ---------------------------------------------------------------- 명령
static Cmd pending;
static volatile bool hasPending = false;
static portMUX_TYPE cmdMux = portMUX_INITIALIZER_UNLOCKED;
static volatile uint32_t appliedSeq = 0;

static void post(const Cmd& c) {
  portENTER_CRITICAL(&cmdMux);
  pending = c;
  hasPending = true;
  portEXIT_CRITICAL(&cmdMux);
}

static Mode modeOf(const char* m) {
  if (!m) return M_IDLE;
  if (!strcmp(m, "find")) return M_FIND;
  if (!strcmp(m, "solo")) return M_SOLO;
  if (!strcmp(m, "all")) return M_ALL;
  if (!strcmp(m, "off")) return M_OFF;
  if (!strcmp(m, "chase")) return M_CHASE;
  return M_IDLE;
}

/** {"mode":"find","groups":[[12,13],[30]],"led":23,"seq":7} */
static bool cmdFromJson(JsonVariantConst v, Cmd& c) {
  if (!v.is<JsonObjectConst>()) {
    c = Cmd();
    return true;
  }
  c = Cmd();
  c.mode = modeOf(v["mode"] | "idle");
  c.seq = v["seq"] | 0;
  c.solo = v["led"] | 0;
  for (JsonVariantConst g : v["groups"].as<JsonArrayConst>()) {
    if (g.is<JsonArrayConst>()) {
      for (JsonVariantConst n : g.as<JsonArrayConst>()) {
        int k = n | 0;
        if (k > 0 && k < NLED) c.target[k] = true;
      }
    } else {
      int k = g | 0;
      if (k > 0 && k < NLED) c.target[k] = true;
    }
  }
  if (c.mode == M_SOLO && (c.solo <= 0 || c.solo >= NLED)) c.mode = M_OFF;
  return true;
}

// ---------------------------------------------------------------- 애니메이션 (loop, 코어 1)
static const int P = sizeof(PHYS_ORDER);
static float posOf[NLED];  // 0..1 왼쪽→오른쪽
static float out[NLED];    // 현재 밝기 0..1
static uint8_t gammaT[256];
static Cmd cur;
static uint32_t modeStart = 0;
static float findCenter = 0.5f;

static inline float clamp01(float x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
static inline float ease(float x) {  // easeInOutCubic
  x = clamp01(x);
  return x < 0.5f ? 4 * x * x * x : 1 - powf(-2 * x + 2, 3) / 2;
}
static inline float gauss(float d, float w) { return expf(-(d * d) / (2 * w * w)); }

static float idleAt(float u, float t) {
  const float CYCLE = 10.0f;
  t = fmodf(t, CYCLE);
  float d = fabsf(u - 0.5f);
  const float BASE = 0.16f;
  if (t < 1.8f) {  // 가운데에서 양끝으로 펼쳐짐
    float r = ease(t / 1.8f) * 0.52f;
    return (d < r ? BASE : 0) + 0.85f * gauss(d - r, 0.035f) * (1 - 0.3f * t / 1.8f);
  }
  if (t < 3.2f) {  // 왼쪽에서 오른쪽으로 쓸고 지나가는 하이라이트
    float s = -0.1f + 1.2f * ease((t - 1.8f) / 1.4f);
    return BASE + 0.6f * gauss(u - s, 0.07f);
  }
  if (t < 6.6f) {  // 숨쉬기 + 느린 물결
    float k = (t - 3.2f) / 3.4f;
    float env = sinf(PI * k);
    float wave = 0.10f * env * (0.5f + 0.5f * sinf(2 * PI * (u * 1.3f - k * 1.5f)));
    return BASE + 0.2f * env * env + wave;
  }
  if (t < 8.0f) {  // 양끝에서 가운데로 접히며 꺼짐
    float r = (1 - ease((t - 6.6f) / 1.4f)) * 0.52f;
    return (d < r ? BASE : 0) + 0.5f * gauss(d - r, 0.03f) * (r / 0.52f);
  }
  return 0;  // 잠깐 어둠
}

static void beginMode(const Cmd& c) {
  cur = c;
  modeStart = millis();
  appliedSeq = c.seq;
  if (c.mode == M_FIND) {
    float s = 0;
    int k = 0;
    for (int n = 1; n < NLED; n++)
      if (c.target[n]) {
        s += posOf[n];
        k++;
      }
    findCenter = k ? s / k : 0.5f;
    if (!k) cur.mode = M_IDLE;
  }
  if (cur.mode == M_SOLO || cur.mode == M_OFF)
    for (int n = 0; n < NLED; n++) out[n] = 0;  // 보정할 때는 즉시
}

static void render() {
  static uint32_t last = millis();
  uint32_t now = millis();
  float dt = (now - last) / 1000.0f;
  last = now;
  float t = (now - modeStart) / 1000.0f;
  float goal[NLED] = {};
  float tau = 0.07f;  // 부드럽게 따라가는 시간 상수

  switch (cur.mode) {
    case M_IDLE:
      fixedSlots = true;
      for (int n = 1; n < NLED; n++) goal[n] = posOf[n] >= 0 ? idleAt(posOf[n], t) * IDLE_GAIN : 0;
      break;
    case M_FIND: {
      if (now - modeStart > FIND_TIMEOUT_MS) {
        Cmd c;
        c.seq = cur.seq;
        beginMode(c);
        return;
      }
      const float CONV = 0.9f;
      if (t < CONV) {  // 양끝에서 책 쪽으로 모여듦
        fixedSlots = true;
        float e = ease(t / CONV);
        float l = findCenter * e, r = 1 - (1 - findCenter) * e;
        for (int n = 1; n < NLED; n++) {
          float u = posOf[n];
          if (u < 0) continue;
          goal[n] = 0.9f * (gauss(u - l, 0.04f) + gauss(u - r, 0.04f)) + 0.12f * (u < l || u > r ? 1 - e : 0);
        }
      } else {  // 반짝반짝
        fixedSlots = false;
        tau = 0.045f;
        float ph = fmodf(t - CONV, 0.9f) / 0.9f;
        float on = ph < 0.55f ? 1.0f : 0.12f;
        for (int n = 1; n < NLED; n++) {
          if (cur.target[n]) goal[n] = on;
        }
      }
      break;
    }
    case M_SOLO:
      fixedSlots = false;
      for (int n = 0; n < NLED; n++) out[n] = 0;
      out[cur.solo] = 1;
      tau = 0;
      break;
    case M_ALL:
      fixedSlots = false;
      for (int n = 1; n < NLED; n++) goal[n] = posOf[n] >= 0 ? 1.0f : 0;
      break;
    case M_OFF:
      for (int n = 0; n < NLED; n++) out[n] = 0;
      tau = 0;
      break;
    case M_CHASE: {
      fixedSlots = false;
      int i = int(t / 0.3f) % P;
      int n = PHYS_ORDER[i];
      for (int k = 0; k < NLED; k++) out[k] = 0;
      if (n) out[n] = 1;
      tau = 0;
      break;
    }
  }
  if (tau > 0) {
    float a = 1 - expf(-dt / tau);
    for (int n = 1; n < NLED; n++) out[n] += (clamp01(goal[n]) - out[n]) * a;
  }
  for (int n = 1; n < NLED; n++) {
    uint8_t g = gammaT[int(clamp01(out[n]) * 255 + 0.5f)];
    uint32_t lv = (uint32_t)g * MAX_LEVEL / 255;
    level[n] = lv >= 255 ? PWM_FULL : lv;
  }
}

// ---------------------------------------------------------------- Firebase (코어 0)
static WiFiClientSecure stream;
static WiFiClientSecure restTls;
static HTTPClient rest;
static String host = FIREBASE_HOST;
static uint32_t ackedSeq = 0;

// ---- 인증: 익명 로그인(Identity Toolkit REST) → idToken(1시간), 만료 전에 refresh
static String idToken, refreshToken;
static uint32_t tokenAt = 0, tokenLife = 0;

static bool authPost(const String& url, const String& body, const char* type, JsonDocument& out) {
  WiFiClientSecure tls;
  tls.setInsecure();
  HTTPClient h;
  if (!h.begin(tls, url)) return false;
  h.addHeader("Content-Type", type);
  int code = h.POST(body);
  bool ok = code == 200 && !deserializeJson(out, h.getString());
  if (!ok) Serial.printf("[auth] HTTP %d\n", code);
  h.end();
  return ok;
}

static bool ensureToken() {
  if (strlen(FIREBASE_AUTH) > 0) {
    idToken = FIREBASE_AUTH;
    return true;
  }
  if (idToken.length() && millis() - tokenAt < tokenLife) return true;
  JsonDocument d;
  bool ok;
  if (refreshToken.length()) {
    ok = authPost("https://securetoken.googleapis.com/v1/token?key=" FIREBASE_API_KEY,
                  "grant_type=refresh_token&refresh_token=" + refreshToken, "application/x-www-form-urlencoded", d);
    if (ok) {
      idToken = d["id_token"].as<String>();
      refreshToken = d["refresh_token"].as<String>();
      tokenLife = (d["expires_in"].as<String>().toInt() - 300) * 1000UL;
    }
  } else {
    ok = authPost("https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=" FIREBASE_API_KEY,
                  "{\"returnSecureToken\":true}", "application/json", d);
    if (ok) {
      idToken = d["idToken"].as<String>();
      refreshToken = d["refreshToken"].as<String>();
      tokenLife = (d["expiresIn"].as<String>().toInt() - 300) * 1000UL;
    }
  }
  if (!ok) {
    refreshToken = "";
    idToken = "";
    return false;
  }
  tokenAt = millis();
  Serial.println("[auth] token ok");
  return true;
}

static bool restPut(const String& path, const String& body) {
  if (WiFi.status() != WL_CONNECTED) return false;
  String url = "https://" + String(FIREBASE_HOST) + path + ".json?auth=" + idToken;
  rest.setReuse(true);
  if (!rest.begin(restTls, url)) return false;
  rest.addHeader("Content-Type", "application/json");
  int code = rest.PUT(body);
  rest.end();
  return code == 200;
}

static bool restGetCmd() {
  String url = "https://" + String(FIREBASE_HOST) + "/shelf/cmd.json?auth=" + idToken;
  rest.setReuse(true);
  if (!rest.begin(restTls, url)) return false;
  int code = rest.GET();
  bool ok = false;
  if (code == 200) {
    JsonDocument doc;
    if (!deserializeJson(doc, rest.getString())) {
      Cmd c;
      cmdFromJson(doc.as<JsonVariantConst>(), c);
      post(c);
      ok = true;
    }
  }
  rest.end();
  return ok;
}

static void handleEvent(const String& ev, const String& data) {
  if (ev == "keep-alive") return;
  if (ev == "cancel" || ev == "auth_revoked") {
    stream.stop();
    return;
  }
  if (ev != "put" && ev != "patch") return;
  JsonDocument doc;
  if (deserializeJson(doc, data)) return;
  const char* path = doc["path"] | "/";
  if (strcmp(path, "/") == 0 && ev == "put") {
    Cmd c;
    cmdFromJson(doc["data"].as<JsonVariantConst>(), c);
    post(c);
  } else {
    restGetCmd();  // 일부만 바뀌었으면 전체를 다시 읽는다
  }
}

static bool openStream() {
  stream.stop();
  stream.setInsecure();
  String h = host;
  String path = "/shelf/cmd.json?auth=" + idToken;
  for (int hop = 0; hop < 3; hop++) {
    if (!stream.connect(h.c_str(), 443)) return false;
    stream.print("GET " + path + " HTTP/1.1\r\nHost: " + h + "\r\nAccept: text/event-stream\r\nConnection: keep-alive\r\n\r\n");
    String status = stream.readStringUntil('\n');
    String location;
    while (stream.connected()) {
      String line = stream.readStringUntil('\n');
      line.trim();
      if (line.length() == 0) break;
      if (line.startsWith("Location:") || line.startsWith("location:")) location = line.substring(9);
    }
    if (status.indexOf(" 200") > 0) return true;
    if (status.indexOf(" 307") > 0 && location.length()) {  // Firebase가 다른 서버로 보냄
      location.trim();
      int a = location.indexOf("://") + 3, b = location.indexOf('/', a);
      h = location.substring(a, b);
      path = location.substring(b);
      stream.stop();
      continue;
    }
    Serial.println("[fb] stream " + status);
    stream.stop();
    return false;
  }
  return false;
}

// ---------------- Wi-Fi 설정 화면 (코드 수정 없이 연결)
// 저장된 Wi-Fi로 3번 연결에 실패하거나 저장된 게 없으면 ESP32가 직접 "JINEUNG-SHELF" Wi-Fi를 연다.
// 폰으로 그 Wi-Fi에 붙으면 설정 화면이 뜨고(안 뜨면 192.168.4.1), 거기서 Wi-Fi를 고르고 비밀번호를 넣으면 저장 후 재시작.
#define PORTAL_SSID "JINEUNG-SHELF"
static Preferences prefs;
static String savedSsid, savedPass;
static WebServer* web = nullptr;
static DNSServer* dns = nullptr;
static bool portal = false;
static String portalList;

static String htmlEsc(const String& s) {
  String o;
  for (char c : s) {
    if (c == '<') o += "&lt;";
    else if (c == '>') o += "&gt;";
    else if (c == '"') o += "&quot;";
    else if (c == '&') o += "&amp;";
    else o += c;
  }
  return o;
}

static void startPortal() {
  if (portal) return;
  portal = true;
  WiFi.disconnect();
  int n = WiFi.scanNetworks(false, true);
  portalList = "";
  for (int i = 0; i < n && i < 20; i++) {
    String s = WiFi.SSID(i);
    if (!s.length()) continue;
    portalList += "<button type=button onclick=\"document.getElementById('s').value=this.dataset.s\" data-s=\"" + htmlEsc(s) + "\">" + htmlEsc(s) + " <small>" + String(WiFi.RSSI(i)) + "dBm</small></button>";
  }
  WiFi.scanDelete();
  WiFi.mode(WIFI_AP_STA);
  WiFi.softAP(PORTAL_SSID);
  dns = new DNSServer();
  dns->start(53, "*", WiFi.softAPIP());
  web = new WebServer(80);
  web->on("/", []() {
    web->send(200, "text/html; charset=utf-8",
              "<!doctype html><meta name=viewport content='width=device-width,initial-scale=1'><title>智能書架 Wi-Fi</title>"
              "<style>body{font-family:sans-serif;background:#111;color:#f6efe7;padding:20px;max-width:480px;margin:auto}"
              "button,input{display:block;width:100%;box-sizing:border-box;margin:6px 0;padding:12px;font-size:16px;border-radius:10px;border:1px solid #555;background:#222;color:#fff;text-align:left}"
              "input[type=submit]{background:#e9c9a2;color:#111;text-align:center;font-weight:bold}small{color:#aaa}</style>"
              "<h2>智能書架 Wi-Fi 연결</h2><p>2.4GHz Wi-Fi만 됩니다. 아래에서 고르거나 이름을 직접 쓰세요.</p>" +
                  portalList +
                  "<form method=post action=/save><input id=s name=s placeholder='Wi-Fi 이름' required><input name=p type=password placeholder='비밀번호'>"
                  "<input type=submit value='저장하고 연결'></form>");
  });
  web->on("/save", HTTP_POST, []() {
    prefs.putString("ssid", web->arg("s"));
    prefs.putString("pass", web->arg("p"));
    web->send(200, "text/html; charset=utf-8",
              "<meta name=viewport content='width=device-width,initial-scale=1'><body style='font-family:sans-serif;background:#111;color:#fff;padding:20px'>"
              "<h2>저장했어요</h2><p>ESP32가 다시 켜지며 그 Wi-Fi에 연결합니다. 폰 Wi-Fi를 원래대로 바꾸세요.</p>");
    delay(1500);
    ESP.restart();
  });
  web->onNotFound([]() {
    web->sendHeader("Location", "http://192.168.4.1/");
    web->send(302, "text/plain", "");
  });
  web->begin();
  Serial.println("[wifi] 설정 모드: 폰에서 Wi-Fi 'JINEUNG-SHELF'에 연결하세요 (화면이 안 뜨면 192.168.4.1)");
}

// 저장된 Wi-Fi → config의 이름(SSID) → MAC 주소(BSSID) 순서로 연결
static void wifiConnect() {
  if (savedSsid.length()) {
    Serial.printf("[wifi] 저장된 %s 연결 중\n", savedSsid.c_str());
    WiFi.begin(savedSsid.c_str(), savedPass.c_str());
    return;
  }
  if (strlen(WIFI_SSID)) {
    Serial.printf("[wifi] %s 연결 중\n", WIFI_SSID);
    WiFi.begin(WIFI_SSID, WIFI_PASS);
    return;
  }
  delay(200);
  int n = WiFi.scanNetworks(false, true);
  for (int i = 0; i < n; i++) {
    if (WiFi.BSSIDstr(i).equalsIgnoreCase(WIFI_BSSID) || WiFi.SSID(i) == WIFI_BSSID) {
      Serial.printf("[wifi] %s (%s, ch %d) 연결 중\n", WiFi.SSID(i).c_str(), WiFi.BSSIDstr(i).c_str(), WiFi.channel(i));
      WiFi.begin(WiFi.SSID(i).c_str(), WIFI_PASS, WiFi.channel(i), WiFi.BSSID(i));
      WiFi.scanDelete();
      return;
    }
  }
  Serial.printf("[wifi] %s 를 못 찾음 (주변 %d개)\n", WIFI_BSSID, n);
  for (int i = 0; i < n; i++) Serial.printf("  - %s  %s  ch%d  %ddBm\n", WiFi.SSID(i).c_str(), WiFi.BSSIDstr(i).c_str(), WiFi.channel(i), WiFi.RSSI(i));
  WiFi.scanDelete();
}

static void netTask(void*) {
  restTls.setInsecure();
  prefs.begin("wifi", false);
  savedSsid = prefs.getString("ssid", "");
  savedPass = prefs.getString("pass", "");
  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);
  bool haveCreds = savedSsid.length() || strlen(WIFI_SSID) || strlen(WIFI_BSSID);
  if (haveCreds) wifiConnect();
  else startPortal();
  uint32_t lastBeat = 0, lastData = 0, lastTry = millis();
  int fails = 0;
  String ev, line;
  for (;;) {
    if (portal) {
      dns->processNextRequest();
      web->handleClient();
      if (haveCreds && WiFi.status() == WL_CONNECTED) {  // 그사이 원래 Wi-Fi가 살아나면 설정 화면 닫기
        WiFi.softAPdisconnect(true);
        WiFi.mode(WIFI_STA);
        portal = false;
        fails = 0;
        Serial.println("[wifi] 연결됨, 설정 모드 끝");
      } else if (haveCreds && millis() - lastTry > 30000) {
        lastTry = millis();
        WiFi.disconnect(false, false); vTaskDelay(pdMS_TO_TICKS(150));  // 설정 화면(AP)은 유지하고 이전 시도만 끊음
        wifiConnect();
      }
      vTaskDelay(pdMS_TO_TICKS(5));
      continue;
    }
    if (WiFi.status() != WL_CONNECTED) {
      stream.stop();
      if (millis() - lastTry > 15000) {
        lastTry = millis();
        if (++fails >= 3) {
          startPortal();
          continue;
        }
        WiFi.disconnect();
        wifiConnect();
      }
      vTaskDelay(pdMS_TO_TICKS(500));
      continue;
    }
    fails = 0;
    if (String(FIREBASE_API_KEY).startsWith("여기에") && strlen(FIREBASE_AUTH) == 0) {  // 아직 설정 안 함
      vTaskDelay(pdMS_TO_TICKS(2000));
      continue;
    }
    bool hadToken = idToken.length() > 0;
    String before = idToken;
    if (!ensureToken()) {
      vTaskDelay(pdMS_TO_TICKS(5000));
      continue;
    }
    if (hadToken && before != idToken) stream.stop();  // 새 토큰으로 스트림을 다시 연다
    if (!stream.connected()) {
      Serial.println("[fb] connecting stream");
      if (!openStream()) {
        vTaskDelay(pdMS_TO_TICKS(3000));
        continue;
      }
      Serial.println("[fb] stream open");
      lastData = millis();
      line = "";
    }
    while (stream.available()) {
      char ch = stream.read();
      lastData = millis();
      if (ch == '\r') continue;
      if (ch != '\n') {
        if (line.length() < 4096) line += ch;
        continue;
      }
      if (line.startsWith("event:")) {
        ev = line.substring(6);
        ev.trim();
      } else if (line.startsWith("data:")) {
        String d = line.substring(5);
        d.trim();
        handleEvent(ev, d);
      }
      line = "";
    }
    if (millis() - lastData > 70000) stream.stop();  // keep-alive(30초)가 끊기면 다시 연결

    uint32_t a = appliedSeq;
    if (a != ackedSeq) {
      ackedSeq = a;
      restPut("/shelf/ack", "{\"seq\":" + String(a) + ",\"t\":{\".sv\":\"timestamp\"}}");
    }
    if (millis() - lastBeat > 20000 || lastBeat == 0) {
      lastBeat = millis();
      restPut("/shelf/device", "{\"online\":true,\"ip\":\"" + WiFi.localIP().toString() + "\",\"rssi\":" + String(WiFi.RSSI()) +
                                    ",\"board3Anode\":" + (board3Anode ? "true" : "false") + ",\"t\":{\".sv\":\"timestamp\"}}");
    }
    vTaskDelay(pdMS_TO_TICKS(5));
  }
}

// ---------------------------------------------------------------- 시리얼 명령 (컴퓨터에 꽂고 시험할 때)
static void serialCommand() {
  static String s;
  while (Serial.available()) {
    char ch = Serial.read();
    if (ch != '\n' && ch != '\r') {
      s += ch;
      continue;
    }
    s.trim();
    if (!s.length()) continue;
    Cmd c;
    c.seq = appliedSeq;
    char k = s[0];
    if (k == 't') c.mode = M_CHASE;
    else if (k == 'a') c.mode = M_ALL;
    else if (k == 'o') c.mode = M_OFF;
    else if (k == 'i') c.mode = M_IDLE;
    else if (k == 'w') {  // 저장된 Wi-Fi 지우고 설정 화면으로
      prefs.remove("ssid");
      prefs.remove("pass");
      Serial.println("저장된 Wi-Fi를 지웠어요. 다시 시작합니다.");
      delay(300);
      ESP.restart();
    }
    else if (k == 'p') {
      board3Anode = !board3Anode;
      Serial.printf("3번 보드 극성: %s\n", board3Anode ? "+ 공통" : "- 공통");
      c = cur;
    } else if (k == 's') {
      c.mode = M_SOLO;
      c.solo = s.substring(1).toInt();
      if (c.solo <= 0 || c.solo >= NLED) c.mode = M_OFF;
    } else if (k == 'f') {
      c.mode = M_FIND;
      int i = 1;
      while (i < (int)s.length()) {
        int n = s.substring(i).toInt();
        if (n > 0 && n < NLED) c.target[n] = true;
        int sp = s.indexOf(' ', i + 1);
        if (sp < 0) break;
        i = sp;
      }
    }
    Serial.printf("> %s\n", s.c_str());
    post(c);
    s = "";
  }
}

// ----------------------------------------------------------------
void setup() {
  Serial.begin(115200);
  for (int i = 0; i < 256; i++) gammaT[i] = (uint8_t)(powf(i / 255.0f, GAMMA) * 255 + 0.5f);
  for (int n = 0; n < NLED; n++) posOf[n] = -1;
  for (int i = 0; i < P; i++)
    if (PHYS_ORDER[i]) posOf[PHYS_ORDER[i]] = P > 1 ? float(i) / (P - 1) : 0.5f;
  setupLeds();
  Cmd c;
  beginMode(c);
  xTaskCreatePinnedToCore(netTask, "net", 12288, nullptr, 1, nullptr, 0);
  Serial.println("智能書架 ready. t=순서 a=전체 o=끄기 i=대기 p=3번보드극성 s N=한개 f N N..=찾기 w=Wi-Fi 다시 설정");
}

void loop() {
  if (hasPending) {
    Cmd c;
    portENTER_CRITICAL(&cmdMux);
    c = pending;
    hasPending = false;
    portEXIT_CRITICAL(&cmdMux);
    beginMode(c);
  }
  serialCommand();
  render();
  delay(16);
}
