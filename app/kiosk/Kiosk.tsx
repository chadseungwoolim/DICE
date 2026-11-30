"use client";
// [智能書架 실물 서가] 책장 앞에 세워 두는 폰 화면.
//   대기 화면 → 누르거나 "책장아" 하고 부르면 듣기 → 말한 책을 책장에서 찾아 ESP32로 그 자리 LED 반짝
//   오른쪽 위 ⚙ : Firebase 연결, 카메라 스캔(책등 읽기), LED 자동 보정, LED 시험, 책 목록 고치기
import { useCallback, useEffect, useRef, useState } from "react";
import { assignGridLed, cameraPointAt, defaultCalibration, gridSlotAt, isShelfGrid, LED_NUMBERS, spokenPosition, type ShelfCalibration, type ShelfGrid } from "@/lib/shelfworld/live/ledmap";
import { matchBooks, type ShelfBook } from "@/lib/shelfworld/live/match";
import { currentConfig, loadShelf, parseConfig, saveConfig, saveShelf, sendLed, storedConfig, watchDevice, type DeviceStatus, type LedCmd } from "@/lib/shelfworld/live/firebase";
import { grabFrame, readSpines, toShelf } from "@/lib/shelfworld/live/scan";
import { findAt, idleAt } from "@/lib/shelfworld/live/idle";

type Phase = "standby" | "listening" | "thinking" | "found" | "notfound";

// 브라우저 음성 인식(Web Speech API) 최소 타입
interface SRResult { isFinal: boolean; 0: { transcript: string } }
interface SREvent { resultIndex: number; results: ArrayLike<SRResult> }
interface SR {
  lang: string; continuous: boolean; interimResults: boolean;
  onresult: ((e: SREvent) => void) | null; onend: (() => void) | null; onerror: ((e: { error: string }) => void) | null;
  start(): void; stop(): void; abort(): void;
}
function makeSR(): SR | null {
  const w = window as unknown as { SpeechRecognition?: new () => SR; webkitSpeechRecognition?: new () => SR };
  const C = w.SpeechRecognition || w.webkitSpeechRecognition;
  return C ? new C() : null;
}
const WAKE = ["책장아", "책장 아", "지능서가", "지능 서가", "서가야"];

// 대기 화면에서 되풀이하는 안내 음성
export const GREETING = [
  "안녕하세요, 지능서가입니다.",
  "읽고자 하는 책 또는 책의 제목을 알려주면 책의 위치를 알려줍니다.",
  "제작한 개발자들은 조현준, 박시후, 임승우입니다.",
  "우리는 부산일과학고등학교입니다.",
];
const GREET_EVERY_MS = 45000;

// 안내 음성이 나오는 동안과 직후 1.5초는 마이크가 그 소리를 "지능서가"로 알아듣지 않게 무시한다
let speakingUntil = 0;
function speak(text: string | string[], onEnd?: () => void, onSentence?: (i: number) => void) {
  try {
    speechSynthesis.cancel();
    const parts = Array.isArray(text) ? text : [text];
    parts.forEach((t, i) => {
      const u = new SpeechSynthesisUtterance(t);
      u.lang = "ko-KR";
      u.rate = 1.0;
      u.onstart = () => {
        speakingUntil = Date.now() + 60000;
        onSentence?.(i);
      };
      if (i === parts.length - 1)
        u.onend = u.onerror = () => {
          speakingUntil = Date.now() + 1500;
          onEnd?.();
        };
      speechSynthesis.speak(u);
    });
    speakingUntil = Date.now() + 60000;
  } catch {
    onEnd?.();
  }
}
const hushing = () => Date.now() < speakingUntil;
// 첫 터치는 소리 켜기(안내 음성 시작)로만 쓰고, 두 번째 터치부터 듣기
let firstTapUsed = false;
function load<T>(k: string): T | null {
  try {
    const s = localStorage.getItem(k);
    return s ? (JSON.parse(s) as T) : null;
  } catch {
    return null;
  }
}
function store(k: string, v: unknown) {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {}
}

export default function Kiosk() {
  const [phase, setPhase] = useState<Phase>("standby");
  const [heard, setHeard] = useState("");
  const [result, setResult] = useState<{ books: ShelfBook[]; say: string } | null>(null);
  const [books, setBooks] = useState<ShelfBook[]>([]);
  const [cal, setCal] = useState<ShelfCalibration>(defaultCalibration());
  const [settings, setSettings] = useState(false);
  const [wake, setWake] = useState(false);
  const [greetOn, setGreetOn] = useState(true);
  const [greetLine, setGreetLine] = useState(-1); // 지금 읽고 있는 안내 문장 (-1: 안 읽는 중)
  const [device, setDevice] = useState<DeviceStatus | null>(null);
  const [fbOk, setFbOk] = useState(false);
  const [now, setNow] = useState<Date | null>(null); // 서버에서 미리 만든 화면과 어긋나지 않게 열린 뒤에 시각을 넣는다
  const dots = useRef<HTMLCanvasElement>(null);
  const sea = useRef<HTMLCanvasElement>(null);
  const lit = useRef<{ leds: Set<number>; center: number; start: number } | null>(null);
  const backTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const srRef = useRef<SR | null>(null);
  const wakeRef = useRef(false);
  const booksRef = useRef<ShelfBook[]>([]);
  booksRef.current = books;

  // ---------------- 불러오기
  useEffect(() => {
    setFbOk(!!currentConfig());
    const b = load<ShelfBook[]>("jineung.books");
    const c = load<ShelfCalibration>("jineung.cal");
    if (b) setBooks(b);
    if (c) setCal(c);
    let stop = () => {};
    (async () => {
      try {
        if (!b) {
          const rb = await loadShelf<ShelfBook[]>("books");
          if (rb) setBooks(rb);
        }
        if (!c) {
          const rc = await loadShelf<ShelfCalibration>("calibration");
          if (rc) setCal(rc);
        }
        stop = await watchDevice(setDevice);
      } catch {
        setFbOk(false);
      }
    })();
    setNow(new Date());
    const iv = setInterval(() => setNow(new Date()), 15000);
    return () => {
      stop();
      clearInterval(iv);
    };
  }, []);

  const keepBooks = useCallback((b: ShelfBook[]) => {
    setBooks(b);
    store("jineung.books", b);
    saveShelf("books", b).catch(() => {});
  }, []);
  const keepCal = useCallback((c: ShelfCalibration) => {
    setCal(c);
    store("jineung.cal", c);
    saveShelf("calibration", c).catch(() => {});
  }, []);

  const led = useCallback((c: LedCmd) => {
    sendLed(c).catch(() => {});
  }, []);

  // ---------------- 배경: 금색 3D 파도 + 튀어 오르는 캐릭터
  useEffect(() => {
    let w: { dispose(): void } | null = null;
    let off = false;
    import("@/lib/shelfworld/live/waves")
      .then(({ createWaves }) => {
        if (off || !sea.current) return;
        try {
          w = createWaves(sea.current, { reduced: matchMedia("(prefers-reduced-motion: reduce)").matches });
        } catch {
          /* WebGL이 없으면 검은 배경 그대로 */
        }
      })
      .catch(() => {});
    return () => {
      off = true;
      w?.dispose();
    };
  }, []);

  // ---------------- 화면 아래 점 줄 (책장 LED와 같은 모양)
  useEffect(() => {
    let raf = 0;
    const t0 = performance.now();
    const order = Array.from({ length: 51 }, (_, i) => i + 1);
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const cv = dots.current;
      if (!cv) return;
      const dpr = window.devicePixelRatio || 1;
      const W = cv.clientWidth * dpr, H = cv.clientHeight * dpr;
      if (cv.width !== W || cv.height !== H) {
        cv.width = W;
        cv.height = H;
      }
      const g = cv.getContext("2d")!;
      g.clearRect(0, 0, W, H);
      const t = (performance.now() - t0) / 1000;
      const L = lit.current;
      const pad = W * 0.06;
      for (let i = 0; i < order.length; i++) {
        const n = order[i];
        if (n === 41) continue;
        const u = i / (order.length - 1);
        const v = L ? findAt(u, (performance.now() - L.start) / 1000, L.center, L.leds.has(n)) : idleAt(u, t);
        const x = pad + u * (W - 2 * pad), y = H / 2;
        const a = Math.min(1, Math.max(0, v));
        g.beginPath();
        g.fillStyle = `rgba(255,${Math.round(236 - 60 * a)},${Math.round(214 - 120 * a)},${0.08 + 0.92 * a})`;
        g.shadowColor = "rgba(255,190,120,0.9)";
        g.shadowBlur = 14 * dpr * a;
        g.arc(x, y, (1.6 + 1.6 * a) * dpr, 0, Math.PI * 2);
        g.fill();
      }
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, []);

  // ---------------- 찾기
  const goStandby = useCallback(() => {
    if (backTimer.current) clearTimeout(backTimer.current);
    lit.current = null;
    setPhase("standby");
    setResult(null);
    setHeard("");
    led({ mode: "idle" });
  }, [led]);

  const ask = useCallback(
    (text: string) => {
      setHeard(text);
      setPhase("thinking");
      const shelf = booksRef.current;
      if (!shelf.length) {
        setResult({ books: [], say: "아직 책장을 스캔하지 않았어요. 설정에서 책장 스캔을 먼저 해 주세요." });
        setPhase("notfound");
        speak("아직 책장을 스캔하지 않았어요.");
        return;
      }
      const m = matchBooks(text, shelf);
      if (backTimer.current) clearTimeout(backTimer.current);
      if (!m.books.length) {
        const say = "그 책은 이 책장에서 찾지 못했어요.";
        setResult({ books: [], say });
        setPhase("notfound");
        speak(say);
        backTimer.current = setTimeout(goStandby, 9000);
        return;
      }
      const groups = m.books.flatMap((b) => b.leds?.length ? [b.leds] : []);
      const all = new Set(groups.flat());
      const idx = m.books.map((b) => shelf.indexOf(b));
      const centers = m.books.map((b) => (b.x0 + b.x1) / 2);
      lit.current = { leds: all, center: centers.reduce((s, x) => s + x, 0) / centers.length, start: performance.now() };
      led(groups.length ? { mode: "find", groups } : { mode: "off" });
      const say =
        m.books.length === 1
          ? `${m.books[0].title}, ${spokenPosition(idx[0], shelf.length)} 책이에요.${groups.length ? " 불을 켰어요." : " 이 위치에 지정된 LED가 없어요."}`
          : `${m.books.length}권을 찾았어요.${groups.length ? ` 그중 ${groups.length}권의 위치에 불을 켰어요.` : " 이 위치들에 지정된 LED가 없어요."}`;
      setResult({ books: m.books, say });
      setPhase("found");
      speak(say);
      backTimer.current = setTimeout(goStandby, 30000);
    },
    [goStandby, led]
  );

  // ---------------- 음성
  const listen = useCallback(() => {
    const sr = makeSR();
    if (!sr) {
      setResult({ books: [], say: "이 브라우저는 음성 인식을 지원하지 않아요. 안드로이드 Chrome에서 열어 주세요." });
      setPhase("notfound");
      return;
    }
    srRef.current?.abort();
    try {
      speechSynthesis.cancel();
    } catch {}
    setGreetLine(-1);
    srRef.current = sr;
    sr.lang = "ko-KR";
    sr.interimResults = true;
    sr.continuous = false;
    let final = "";
    setHeard("");
    setResult(null);
    lit.current = null;
    setPhase("listening");
    sr.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) final += r[0].transcript;
        else interim += r[0].transcript;
      }
      setHeard(final + interim);
    };
    sr.onerror = () => {};
    sr.onend = () => {
      srRef.current = null;
      if (final.trim()) ask(final.trim());
      else setPhase((p) => (p === "listening" ? "standby" : p));
    };
    try {
      sr.start();
    } catch {}
  }, [ask]);

  // "책장아" 항상 듣기
  useEffect(() => {
    wakeRef.current = wake;
    if (!wake) {
      srRef.current?.abort();
      return;
    }
    let alive = true;
    const loop = () => {
      if (!alive || !wakeRef.current) return;
      const sr = makeSR();
      if (!sr) return;
      srRef.current = sr;
      sr.lang = "ko-KR";
      sr.continuous = true;
      sr.interimResults = false;
      sr.onresult = (e) => {
        for (let i = e.resultIndex; i < e.results.length; i++) {
          if (hushing()) continue; // 안내 음성을 스스로 듣지 않게
          const t = e.results[i][0].transcript.trim();
          const w = WAKE.find((k) => t.includes(k));
          if (!w) continue;
          const rest = t.slice(t.indexOf(w) + w.length).trim();
          if (rest.length >= 2) ask(rest);
          else {
            sr.onend = null;
            sr.abort();
            speak("네, 어떤 책이요?");
            setTimeout(listen, 900);
            return;
          }
        }
      };
      sr.onend = () => setTimeout(loop, 300);
      sr.onerror = () => {};
      try {
        sr.start();
      } catch {
        setTimeout(loop, 1000);
      }
    };
    loop();
    return () => {
      alive = false;
      srRef.current?.abort();
    };
  }, [wake, ask, listen]);

  // ---------------- 대기 화면 안내 음성: 대기 화면에 있는 동안 45초마다 되풀이
  useEffect(() => {
    if (phase !== "standby" || !greetOn) {
      setGreetLine(-1);
      return;
    }
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const say = () => {
      if (!alive) return;
      speak(
        GREETING,
        () => {
          if (!alive) return;
          setGreetLine(-1);
          timer = setTimeout(say, GREET_EVERY_MS);
        },
        (i) => alive && setGreetLine(i)
      );
    };
    timer = setTimeout(say, 2500);
    // 브라우저는 사람이 화면을 한 번 누르기 전에는 소리를 막는다: 첫 터치 때 바로 한 번 읽는다
    const unlock = () => {
      if (!speechSynthesis.speaking) {
        clearTimeout(timer);
        say();
      }
    };
    window.addEventListener("pointerdown", unlock, { once: true });
    return () => {
      alive = false;
      clearTimeout(timer);
      window.removeEventListener("pointerdown", unlock);
      try {
        speechSynthesis.cancel();
      } catch {}
    };
  }, [phase, greetOn]);

  const online = !!device?.t && Date.now() - device.t < 70000;
  const hh = !now ? "" : now.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false });
  const dd = !now ? "" : now.toLocaleDateString("ko-KR", { month: "long", day: "numeric", weekday: "long" });

  return (
    <div className="gx" data-phase={phase} onClick={() => {
        if (phase === "standby" && greetOn && !firstTapUsed) {
          firstTapUsed = true;
          return;
        }
        firstTapUsed = true;
        if (phase === "standby" || phase === "notfound" || phase === "found") listen();
      }}>
      <canvas ref={sea} className="gx-sea" aria-hidden="true" />
      <div className="gx-veil" aria-hidden="true" />
      <div className="gx-top">
        <span className="gx-clock num">{hh}</span>
        <span className="gx-date">{dd}</span>
        <span className="gx-dot" data-on={online ? "1" : "0"} title={online ? "책장 연결됨" : "책장 연결 안 됨"} />
        <button
          className="gx-gear"
          aria-label="설정"
          onClick={(e) => {
            e.stopPropagation();
            setSettings(true);
          }}
        >
          ⚙
        </button>
      </div>

      <div className="gx-center">
        {phase === "standby" && (
          <div className="gx-stand" key="stand">
            <div className="gx-line">
              <i />
            </div>
            <h1 className="gx-word" aria-label="智能書架">
              {"智能書架".split("").map((c, i) => (
                <span key={i} style={{ animationDelay: `${0.9 + i * 0.22}s` }}>
                  {c}
                </span>
              ))}
            </h1>
            <p className="gx-sub">찾는 책 이름을 말씀해 주세요</p>
            <p className="gx-greet" aria-live="polite">{greetLine >= 0 ? GREETING[greetLine] : ""}</p>
            <p className="gx-hint">{wake ? "“책장아” 하고 부르거나 화면을 누르세요" : "화면을 누르고 말하세요"}</p>
          </div>
        )}
        {phase === "listening" && (
          <div className="gx-listen" key="listen">
            <div className="gx-orb">
              <i />
              <i />
              <i />
            </div>
            <p className="gx-heard">{heard || "듣고 있어요"}</p>
          </div>
        )}
        {phase === "thinking" && (
          <div className="gx-listen" key="think">
            <p className="gx-heard">{heard}</p>
            <p className="gx-sub">찾는 중</p>
          </div>
        )}
        {(phase === "found" || phase === "notfound") && result && (
          <div className="gx-result" key="res">
            {heard && <p className="gx-q">“{heard}”</p>}
            {result.books.map((b) => (
              <div key={b.id} className="gx-book">
                <b>{b.title}</b>
                <span>{[b.author, b.classNo].filter(Boolean).join("  |  ")}</span>
              </div>
            ))}
            <p className="gx-say">{result.say}</p>
            <button
              className="gx-ghost"
              onClick={(e) => {
                e.stopPropagation();
                goStandby();
              }}
            >
              처음으로
            </button>
          </div>
        )}
      </div>

      <canvas ref={dots} className="gx-dots" aria-hidden="true" />

      {settings && (
        <Settings
          books={books}
          cal={cal}
          device={device}
          online={online}
          fbOk={fbOk}
          wake={wake}
          setWake={setWake}
          greetOn={greetOn}
          setGreetOn={setGreetOn}
          onBooks={keepBooks}
          onCal={keepCal}
          onAsk={(t) => {
            setSettings(false);
            ask(t);
          }}
          led={led}
          onClose={() => setSettings(false)}
        />
      )}
    </div>
  );
}

// ================================================================ 설정
function Settings(p: {
  books: ShelfBook[];
  cal: ShelfCalibration;
  device: DeviceStatus | null;
  online: boolean;
  fbOk: boolean;
  wake: boolean;
  setWake: (v: boolean) => void;
  greetOn: boolean;
  setGreetOn: (v: boolean) => void;
  onBooks: (b: ShelfBook[]) => void;
  onCal: (c: ShelfCalibration) => void;
  onAsk: (t: string) => void;
  led: (c: LedCmd) => void;
  onClose: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const over = useRef<HTMLCanvasElement>(null);
  const [cam, setCam] = useState(false);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [cfgText, setCfgText] = useState(() => (storedConfig() ? JSON.stringify(storedConfig(), null, 1) : ""));
  const [draft, setDraft] = useState<ShelfGrid | null>(null);
  const [picking, setPicking] = useState<"left" | "right" | null>(null);
  const [slot, setSlot] = useState(0);
  const [typed, setTyped] = useState("");
  const grid = draft ?? (isShelfGrid(p.cal) ? p.cal : null);
  const ready = !!grid && grid.right.x > grid.left.x && !picking;

  function cameraClick(e: React.MouseEvent<HTMLDivElement>) {
    const v = video.current;
    if (!cam || busy || !v?.videoWidth) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const point = cameraPointAt({ x: e.clientX - rect.left, y: e.clientY - rect.top }, rect.width, rect.height, v.videoWidth, v.videoHeight);
    if (!point) return;
    if (picking === "left") {
      setDraft({ kind: "shelf-grid", left: point, right: point, slots: grid?.slots ?? [...LED_NUMBERS] });
      setPicking("right");
      setMsg("같은 LED 줄에서 책장의 오른쪽 끝을 누르세요.");
    } else if (picking === "right" && grid) {
      if (point.x - grid.left.x < 0.05) {
        setMsg("오른쪽 끝을 왼쪽 끝보다 오른쪽으로 충분히 떨어진 곳에 찍어 주세요.");
        return;
      }
      setDraft({ ...grid, right: point });
      setPicking(null);
      setSlot(0);
      setMsg("칸을 고르고 그 자리의 LED 번호를 지정하세요.");
    } else if (grid) {
      const selected = gridSlotAt(point.x, grid);
      if (selected >= 0) setSlot(selected);
    }
  }

  // 카메라: 폰/태블릿은 뒷면 카메라, 맥북/노트북은 있는 카메라 아무거나. 목록에서 고를 수도 있다.
  const [cams, setCams] = useState<{ id: string; label: string }[]>([]);
  const [camId, setCamId] = useState<string>(() => load<string>("jineung.camId") || "");
  useEffect(() => {
    let stream: MediaStream | null = null;
    let off = false;
    const tries: MediaStreamConstraints[] = camId
      ? [{ video: { deviceId: { exact: camId }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false }]
      : [];
    tries.push(
      { video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false },
      { video: true, audio: false }
    );
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setMsg("이 브라우저에서는 카메라를 쓸 수 없어요. https 주소를 Chrome으로 열어 주세요 (앱 안 브라우저는 막힐 수 있어요).");
        return;
      }
      let lastErr = "";
      for (const c of tries) {
        try {
          stream = await navigator.mediaDevices.getUserMedia(c);
          break;
        } catch (e) {
          lastErr = e instanceof Error ? e.name : String(e);
          stream = null;
          if (lastErr === "NotAllowedError" || lastErr === "SecurityError") break;
        }
      }
      if (!stream) {
        const why: Record<string, string> = {
          NotAllowedError: "카메라 권한이 거부됐어요. 주소창 자물쇠 → 권한 → 카메라 허용 (맥: 시스템 설정 → 개인정보 보호 → 카메라에서 Chrome 켜기)",
          NotFoundError: "카메라를 찾지 못했어요. 카메라가 연결돼 있는지 확인하세요.",
          NotReadableError: "다른 앱(줌, 팀즈, 카메라 앱 등)이 카메라를 쓰고 있어요. 그 앱을 닫고 다시 여세요.",
          OverconstrainedError: "고른 카메라를 열 수 없어요. 아래 목록에서 다른 카메라를 고르세요.",
          SecurityError: "이 화면(앱 안 브라우저 등)에서는 카메라가 막혀 있어요. Chrome에서 직접 여세요.",
        };
        setMsg(`카메라를 열지 못했어요 (${lastErr}). ${why[lastErr] || ""}`);
        return;
      }
      if (off) return stream.getTracks().forEach((t) => t.stop());
      try {
        const list = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput");
        setCams(list.map((d, i) => ({ id: d.deviceId, label: d.label || `카메라 ${i + 1}` })));
      } catch {}
      if (video.current) {
        video.current.srcObject = stream;
        await video.current.play().catch(() => {});
        setCam(true);
      }
    })();
    return () => {
      off = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [camId]);

  // 카메라 위에 책 상자와 LED 위치 그리기
  useEffect(() => {
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const v = video.current, c = over.current;
      if (!v || !c || !v.videoWidth) return;
      const W = c.clientWidth, H = c.clientHeight;
      if (c.width !== W || c.height !== H) {
        c.width = W;
        c.height = H;
      }
      // object-fit: contain 과 같은 자리
      const k = Math.min(W / v.videoWidth, H / v.videoHeight);
      const vw = v.videoWidth * k, vh = v.videoHeight * k, ox = (W - vw) / 2, oy = (H - vh) / 2;
      const g = c.getContext("2d")!;
      g.clearRect(0, 0, W, H);
      g.lineWidth = 1.5;
      g.font = "11px sans-serif";
      p.books.forEach((b, i) => {
        if (!b.leds?.length) return;
        g.strokeStyle = "rgba(255,170,90,0.9)";
        g.strokeRect(ox + b.x0 * vw, oy + vh * 0.08, (b.x1 - b.x0) * vw, vh * 0.74);
        g.fillStyle = "rgba(255,210,160,0.95)";
        g.fillText(String(i + 1), ox + b.x0 * vw + 3, oy + vh * 0.08 + 12);
      });
      if (grid) {
        const gx = (u: number) => ox + (grid.left.x + u * (grid.right.x - grid.left.x)) * vw;
        const gy = (u: number) => oy + (grid.left.y + u * (grid.right.y - grid.left.y)) * vh;
        g.fillStyle = "#7df2ff";
        g.strokeStyle = "#7df2ff";
        g.beginPath();
        g.moveTo(gx(0), gy(0));
        g.lineTo(gx(1), gy(1));
        g.stroke();
        for (let i = 0; i <= grid.slots.length; i++) {
          const u = i / grid.slots.length;
          g.fillRect(gx(u) - 0.5, gy(u) - 5, 1, 10);
        }
        const u = (slot + 0.5) / grid.slots.length;
        const label = `${slot + 1}칸 · LED ${grid.slots[slot] || "-"}`;
        const labelX = Math.max(0, Math.min(W - g.measureText(label).width - 8, gx(u) - 22));
        const labelY = Math.max(15, gy(u) - 12);
        g.fillStyle = "#102230";
        g.fillRect(labelX, labelY - 13, g.measureText(label).width + 8, 17);
        g.fillStyle = "#7df2ff";
        g.fillText(label, labelX + 4, labelY);
        g.beginPath();
        g.arc(gx(u), gy(u), 4, 0, Math.PI * 2);
        g.fill();
      }
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [p.books, grid, slot]);

  async function scan() {
    if (!video.current || !cam || !isShelfGrid(p.cal) || draft || picking) return;
    setBusy(true);
    setMsg("책등을 읽는 중 (10~20초)");
    try {
      const raw = await readSpines(grabFrame(video.current));
      setMsg(`${raw.length}권을 읽었어요. 국립중앙도서관에서 분류번호를 찾는 중`);
      const shelf = await toShelf(raw, p.cal, (d, t) => setMsg(`국립중앙도서관 확인 ${d}/${t}`));
      if (!shelf.length) {
        setMsg("책등을 찾지 못했어요. 양끝과 책등이 잘 보이게 맞춘 뒤 다시 스캔하세요.");
        return;
      }
      p.onBooks(shelf);
      const unassigned = shelf.filter((book) => !book.leds.length).length;
      setMsg(`${shelf.length}권 저장. ${unassigned ? `${unassigned}권은 지정된 LED가 없는 위치예요.` : "틀린 제목은 아래 목록에서 고칠 수 있어요."}`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "책등을 읽지 못했어요.");
    } finally {
      setBusy(false);
    }
  }

  function saveGrid() {
    if (!grid || !ready) return;
    p.onCal(grid);
    p.onBooks(p.books.map((book) => ({ ...book, leds: [] })));
    setDraft(null);
    setMsg("LED 칸을 저장했어요. 현재 책 위치를 기록하려면 책장 스캔을 누르세요.");
  }

  function editBook(i: number, patch: Partial<ShelfBook>) {
    const b = p.books.map((x, k) => (k === i ? { ...x, ...patch } : x));
    p.onBooks(b);
  }

  return (
    <div className="gx-set" onClick={(e) => e.stopPropagation()}>
      <div className="gx-set-head">
        <b>설정</b>
        <button className="gx-ghost" onClick={p.onClose}>
          닫기
        </button>
      </div>

      <section>
        <h3>연결</h3>
        <p className="gx-row">
          Firebase <span className={p.fbOk ? "ok" : "bad"}>{p.fbOk ? "설정됨" : "설정 필요"}</span>
          &nbsp; 책장 ESP32 <span className={p.online ? "ok" : "bad"}>{p.online ? `연결됨 ${p.device?.ip ?? ""} (${p.device?.rssi ?? "?"} dBm)` : "연결 안 됨"}</span>
        </p>
        {!p.online && (
          <p className="gx-note">
            ESP32 연결 방법: ESP32를 켜고 1분쯤 기다리면 ESP32가 직접 Wi-Fi <b>JINEUNG-SHELF</b>를 엽니다. 폰으로 그 Wi-Fi에 연결하면 설정 화면이 뜨고(안 뜨면 주소창에 192.168.4.1), 거기서 집/학교 Wi-Fi(2.4GHz)를 고르고 비밀번호를 넣으면 끝입니다. 연결되면 여기 표시가 “연결됨”으로 바뀝니다.
          </p>
        )}
        <details open={!p.fbOk}>
          <summary>firebaseConfig 붙여 넣기</summary>
          <p className="gx-note">Firebase 콘솔 → 프로젝트 설정 → 내 앱(웹 앱)에 있는 const firebaseConfig = {"{ ... }"} 부분을 통째로 붙여 넣으세요.</p>
          <textarea value={cfgText} onChange={(e) => setCfgText(e.target.value)} rows={6} placeholder='const firebaseConfig = { apiKey: "...", ... };' />
          <div className="gx-btns">
            <button
              onClick={() => {
                const c = parseConfig(cfgText);
                if (!c || !c.apiKey) return setMsg("apiKey를 찾지 못했어요. 붙여 넣은 글을 확인하세요.");
                saveConfig(c);
                location.reload();
              }}
            >
              저장하고 다시 시작
            </button>
            <button
              onClick={() => {
                saveConfig(null);
                location.reload();
              }}
            >
              지우기
            </button>
          </div>
        </details>
        <label className="gx-check">
          <input type="checkbox" checked={p.wake} onChange={(e) => p.setWake(e.target.checked)} /> “책장아” 하고 부르면 듣기 (항상 듣기)
        </label>
        <label className="gx-check">
          <input type="checkbox" checked={p.greetOn} onChange={(e) => p.setGreetOn(e.target.checked)} /> 대기 화면에서 안내 음성 되풀이 (45초마다)
        </label>
      </section>

      <section>
        <h3>LED 시험</h3>
        <div className="gx-btns">
          <button onClick={() => p.led({ mode: "idle" })}>대기 불빛</button>
          <button onClick={() => p.led({ mode: "chase" })}>1번부터 차례로</button>
          <button onClick={() => p.led({ mode: "all" })}>전부 켜기</button>
          <button onClick={() => p.led({ mode: "off" })}>끄기</button>
        </div>
      </section>

      <section>
        <h3>카메라</h3>
        {cams.length > 1 && (
          <label className="gx-range">
            사용할 카메라
            <select
              value={camId}
              onChange={(e) => {
                setCam(false);
                setCamId(e.target.value);
                store("jineung.camId", e.target.value);
              }}
            >
              <option value="">자동 (뒷면 카메라 우선)</option>
              {cams.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="gx-cam" onClick={cameraClick} style={cam ? { cursor: "crosshair" } : undefined}>
          <video ref={video} playsInline muted />
          <canvas ref={over} aria-hidden="true" style={{ pointerEvents: "none" }} />
        </div>
        <p className="gx-note">폰을 정면에 고정하고 책장 양끝과 LED 줄이 함께 나오게 맞추세요. 책을 옮기면 다시 스캔하세요. 카메라나 LED 줄을 옮기면 양끝부터 다시 지정하세요.</p>
        <div className="gx-btns">
          <button disabled={busy || !cam || !!draft || !!picking || !isShelfGrid(p.cal)} onClick={scan}>
            책장 스캔 (책등 읽기)
          </button>
          <button disabled={busy || !cam} onClick={() => { setPicking("left"); setMsg("LED 줄을 기준으로 책장의 왼쪽 끝을 누르세요."); }}>
            책장 양끝 지정
          </button>
          {(draft || picking) && <button disabled={busy} onClick={() => { setDraft(null); setPicking(null); setSlot(0); setMsg("편집을 취소했어요."); }}>편집 취소</button>}
        </div>
        {grid && ready && (
          <>
            <p className="gx-note">왼쪽부터 {grid.slots.length}등분했어요. 영상이나 목록에서 칸을 고르세요. 이미 쓰인 번호를 고르면 두 칸의 번호를 교환해요.</p>
            <div className="gx-btns">
              <label>
                위치{" "}
                <select aria-label="책장 칸 선택" disabled={busy} value={slot} onChange={(e) => setSlot(Number(e.target.value))}>
                  {grid.slots.map((n, i) => <option key={i} value={i}>{i + 1}칸 · {n ? `LED ${n}` : "빈 칸"}</option>)}
                </select>
              </label>
              <label>
                LED{" "}
                <select aria-label="이 칸의 LED 번호" disabled={busy} value={grid.slots[slot]} onChange={(e) => setDraft({ ...grid, slots: assignGridLed(grid.slots, slot, Number(e.target.value)) })}>
                  <option value={0}>빈 칸</option>
                  {LED_NUMBERS.map((n) => <option key={n} value={n}>{n}번</option>)}
                </select>
              </label>
              <button disabled={busy || !p.online || !grid.slots[slot]} onClick={() => p.led({ mode: "solo", led: grid.slots[slot] })}>선택 LED 시험</button>
              <button disabled={busy || !draft} onClick={saveGrid}>칸 배치 저장</button>
            </div>
          </>
        )}
        {msg && <p className="gx-msg" role="status">{msg}</p>}
      </section>

      <section>
        <h3>책 목록 {p.books.length}권</h3>
        {p.books.length === 0 && <p className="gx-note">아직 없음. 위에서 책장 스캔을 누르세요.</p>}
        <ol className="gx-list">
          {p.books.map((b, i) => (
            <li key={b.id}>
              <input value={b.title} onChange={(e) => editBook(i, { title: e.target.value })} aria-label={`${i + 1}번째 책 제목`} />
              <span className="gx-meta">
                {b.classNo || "분류 없음"} / LED {b.leds?.join(", ") || "-"}
              </span>
              <button disabled={!b.leds?.length} onClick={() => p.led({ mode: "find", groups: [b.leds] })}>켜기</button>
              <button onClick={() => p.onBooks(p.books.filter((_, k) => k !== i))}>삭제</button>
            </li>
          ))}
        </ol>
      </section>

      <section>
        <h3>말 대신 글로 시험</h3>
        <form
          className="gx-btns"
          onSubmit={(e) => {
            e.preventDefault();
            if (typed.trim()) p.onAsk(typed.trim());
          }}
        >
          <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="예: 탄소라는 세계 찾아줘" />
          <button>찾기</button>
        </form>
      </section>
    </div>
  );
}
