"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

const HIDE_KEY = "sw-ad-hide-until";
const HOUR = 60 * 60 * 1000;

function hiddenUntil(): number {
  try {
    return Number(localStorage.getItem(HIDE_KEY)) || 0;
  } catch {
    return 0;
  }
}

function Shelfworld({ big, linkRef }: { big?: boolean; linkRef?: React.Ref<HTMLAnchorElement> }) {
  return (
    <Link ref={linkRef} className={big ? "sw-ad sw-ad-big" : "sw-ad"} href="/shelfworld" aria-label="SHELFWORLD 들어가기: 3D 도서관으로 이동">
      <span className="sw-ad-hot" aria-hidden="true">★ NEW ★</span>
      <span className="sw-ad-name">SHELFWORLD</span>
      {big && <span className="sw-ad-sub">智能書架</span>}
      <span className="sw-ad-go">
        들어가기 <span className="sw-ad-arrow" aria-hidden="true">▶▶</span>
      </span>
    </Link>
  );
}

// ORBIT is a separate prebuilt app in public/orbit, so it needs a full page load (plain <a>).
function Orbit({ big }: { big?: boolean }) {
  return (
    <a className={big ? "sw-ad sw-ad-big ob-ad" : "sw-ad ob-ad"} href="/orbit/index.html" aria-label="ORBIT 들어가기: 음악 플레이어로 이동">
      <span className="ob-rings" aria-hidden="true" />
      <span className="sw-ad-hot" aria-hidden="true">★ NEW ★</span>
      <span className="sw-ad-name">ORBIT</span>
      {big && <span className="sw-ad-sub">음악 플레이어</span>}
      <span className="sw-ad-go">
        들어가기 <span className="sw-ad-arrow" aria-hidden="true">▶▶</span>
      </span>
    </a>
  );
}

// 실물 智能書架: 책장 앞 폰 화면(/kiosk). 작은 창(팝업)으로 열고, 막히면 그냥 이동.
function Live({ big }: { big?: boolean }) {
  return (
    <a
      className={big ? "sw-ad sw-ad-big lv-ad" : "sw-ad lv-ad"}
      href="/kiosk"
      target="jineung-kiosk"
      aria-label="智能書架 실물 책장 열기: 카메라, 음성, LED"
      onClick={(e) => {
        e.preventDefault();
        const w = window.open("/kiosk", "jineung-kiosk", "popup,width=430,height=900");
        if (!w) location.href = "/kiosk";
        else w.focus();
      }}
    >
      <span className="lv-leds" aria-hidden="true" />
      <span className="sw-ad-hot" aria-hidden="true">★ LIVE ★</span>
      <span className="sw-ad-name">智能書架</span>
      {big && <span className="sw-ad-sub">말하면 반짝</span>}
      <span className="sw-ad-go">
        열기 <span className="sw-ad-arrow" aria-hidden="true">▶▶</span>
      </span>
    </a>
  );
}

/**
 * SHELFWORLD, ORBIT and 智能書架 LIVE banners. Loud on purpose, unlike the rest of the site.
 * They show as a big centred popup when the home page opens (unless hidden for an hour),
 * and stay as small corner banners after it is closed.
 */
export default function ShelfworldAd() {
  const [popup, setPopup] = useState(false);
  const enter = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    if (Date.now() >= hiddenUntil()) setPopup(true);
  }, []);

  useEffect(() => {
    if (!popup) return;
    enter.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPopup(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [popup]);

  const hideHour = () => {
    try {
      localStorage.setItem(HIDE_KEY, String(Date.now() + HOUR));
    } catch {
      /* private mode: just close */
    }
    setPopup(false);
  };

  if (popup) {
    return (
      <div className="sw-pop" role="dialog" aria-modal="true" aria-label="SHELFWORLD, ORBIT, 智能書架 안내" onClick={() => setPopup(false)}>
        <div className="sw-pop-box" onClick={(e) => e.stopPropagation()}>
          <div className="sw-pop-ads">
            <Shelfworld big linkRef={enter} />
            <Orbit big />
            <Live big />
          </div>
          <div className="sw-pop-actions">
            <button type="button" onClick={hideHour}>1시간 동안 안 보기</button>
            <button type="button" onClick={() => setPopup(false)}>안 보기</button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="sw-corner">
      <Live />
      <Orbit />
      <Shelfworld />
    </div>
  );
}
