"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { secretTap } from "@/lib/lab";
import { AK_HOME } from "@/lib/platform";

/** SL logo (Seungwoo Lim). It always goes to the front page; "/" on the website is a static page outside this app,
 * so it needs a full page load (plain <a>). The black of the original logo is transparent, so it sits on the page background. */
function SL() {
  return (
    <a href="/" className="brand brand-sl" aria-label="임승우 소개 페이지로">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="sl-logo" src="/logo/sl-64.png" alt="SL" width={35} height={30} />
    </a>
  );
}

/** Header logo. On SHELFWORLD and the kiosk: the SL logo only. On Aₖ pages: SL, then the Aₖ mark
 * (Aₖ home; five quick taps open or close the hidden lab menu). */
export default function Brand() {
  const [toast, setToast] = useState("");
  const path = usePathname() || "/";
  if (path.startsWith("/shelfworld") || path.startsWith("/kiosk")) return <SL />;
  return (
    <>
      <div className="brands">
        <SL />
        <Link
          href={AK_HOME}
          className="brand"
          aria-label="Aₖ 처음으로"
          onClick={() => {
            const r = secretTap();
            if (r !== null) {
              setToast(r ? "실험실 열림" : "실험실 닫힘");
              setTimeout(() => setToast(""), 1600);
            }
          }}
        >
          <span className="mark">
            A<sub>k</sub>
          </span>
        </Link>
      </div>
      {toast && <div className="toast">{toast}</div>}
    </>
  );
}
