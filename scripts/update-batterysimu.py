"""Copy a new single-file build of the NCM811-LFP simulation (앱_실행.html) into public/batterysimu/index.html,
adding the site's pieces: page title, favicon, and a thin SL bar that leads back to the front page.

  python3 scripts/update-batterysimu.py "<path to 앱_실행.html>"
"""
import sys
from pathlib import Path

STYLE_OLD = "    <style>\n      html, body, #root { margin: 0; height: 100%; background: #08090b; overflow: hidden; }\n    </style>"
STYLE_NEW = """    <style>
      html, body, #root { margin: 0; height: 100%; background: #08090b; overflow: hidden; }
      /* added on seungwoolim.org: a thin bar whose SL logo goes back to the front page */
      .sl-top{height:40px;display:flex;align-items:stretch;border-bottom:1px solid #1d2026;background:#08090b}
      .sl-top a{display:flex;align-items:center;padding:0 14px;border-right:1px solid #1d2026}
      .sl-top img{display:block;width:31px;height:27px}
      /* the app pins its layout with position:fixed; a transform makes #root the box it pins to, so it sits below the bar */
      #root{height:calc(100% - 41px);position:relative;transform:translateZ(0)}
    </style>
    <link rel="icon" href="/favicon.ico?v=3" sizes="any">"""
BODY_OLD = '<body>\n    <div id="root"></div>'
BODY_NEW = ('<body>\n    <div class="sl-top"><a href="/" aria-label="임승우 소개 페이지로">'
            '<img src="/logo/sl-64.png" alt="SL" width="31" height="27"></a></div>\n    <div id="root"></div>')


def main() -> None:
    src = Path(sys.argv[1])
    html = src.read_text("utf-8")
    for old in (STYLE_OLD, BODY_OLD):
        if html.count(old) != 1:
            sys.exit(f"The build's page frame changed; update this script. Missing: {old[:40]!r}")
    html = html.replace(STYLE_OLD, STYLE_NEW).replace(BODY_OLD, BODY_NEW)
    html = html.replace("<title>NCM811–LFP Multi-scale Electrochemistry</title>", "<title>BATTERYSIMU | NCM811–LFP</title>")
    out = Path(__file__).resolve().parents[1] / "public" / "batterysimu" / "index.html"
    out.write_text(html, "utf-8")
    print(f"{out} ({len(html):,} characters)")


if __name__ == "__main__":
    main()
