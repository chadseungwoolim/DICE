import type { Metadata, Viewport } from "next";
import Kiosk from "./Kiosk";

export const metadata: Metadata = { title: "智能書架 실물 서가", description: "책장 앞 폰: 말하면 그 책 아래 LED가 반짝입니다" };
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#050505" };

export default function Page() {
  return <Kiosk />;
}
