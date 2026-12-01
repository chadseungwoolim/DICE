"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { secretTap } from "@/lib/lab";
import { AK_HOME } from "@/lib/platform";

/** Logo (Seungwoo Lim's signature). On Aₖ pages it goes to the Aₖ home, and five quick taps there open (or close)
 * the hidden lab menu. On SHELFWORLD and the kiosk it leaves for the front page. */
export default function Brand() {
  const [toast, setToast] = useState("");
  const path = usePathname() || "/";
  const leave = path.startsWith("/shelfworld") || path.startsWith("/kiosk");
  const logo = (
    // eslint-disable-next-line @next/next/no-img-element
    <img className="mark-logo" src="/logo/sign-128.png" alt="" width={34} height={34} />
  );
  // "/" on the website is a static page outside this app, so leaving needs a full page load (plain <a>).
  if (leave)
    return (
      <a href="/" className="brand" aria-label="처음 화면으로">
        {logo}
      </a>
    );
  return (
    <>
      <Link
        href={AK_HOME}
        aria-label="Aₖ 처음으로"
        className="brand"
        onClick={() => {
          const r = secretTap();
          if (r !== null) {
            setToast(r ? "실험실 열림" : "실험실 닫힘");
            setTimeout(() => setToast(""), 1600);
          }
        }}
      >
        {logo}
      </Link>
      {toast && <div className="toast">{toast}</div>}
    </>
  );
}
