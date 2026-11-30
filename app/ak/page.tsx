import type { Metadata } from "next";
import Home from "../components/home/Home";

export const metadata: Metadata = { title: { absolute: "Aₖ" } };

/** Aₖ home on the website. ("/" is the personal page; the app build still opens Aₖ at "/".) */
export default function Page() {
  return <Home />;
}
