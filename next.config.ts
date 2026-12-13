import type { NextConfig } from "next";

// APP_BUILD=1 (scripts/build-app.mjs): static export for the Capacitor app.
const app = process.env.APP_BUILD === "1";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  ...(app
    ? { output: "export", trailingSlash: true, images: { unoptimized: true } }
    : {
        async rewrites() {
          return {
            // The site's front page is the personal page in public/me (with banners into Aₖ, SHELFWORLD and ORBIT).
            beforeFiles: [{ source: "/", destination: "/me/index.html" }],
            afterFiles: [],
            fallback: [],
          };
        },
        async redirects() {
          return [
            { source: "/shelfworld/index.html", destination: "/shelfworld", permanent: false },
            // ORBIT is a prebuilt static app in public/orbit; its assets are relative to /orbit/index.html.
            { source: "/orbit", destination: "/orbit/index.html", permanent: false },
            // SQUID is a prebuilt static app in public/squid (same reason).
            { source: "/squid", destination: "/squid/index.html", permanent: false },
            // BATTERYSIMU: the single-file NCM811-LFP 3D simulation build in public/batterysimu.
            { source: "/batterysimu", destination: "/batterysimu/index.html", permanent: false },
            // The site moved to seungwoolim.org. Pages on the old address go to the same path there.
            // /api and /models stay on the old address too, because installed app builds still call them.
            {
              source: "/:path((?!api/|models/).*)",
              has: [{ type: "host", value: "imecodice.vercel.app" }],
              destination: "https://seungwoolim.org/:path",
              permanent: true,
            },
          ];
        },
        async headers() {
          return [
            {
              // CORS is needed because the Capacitor app (origin https://localhost) fetches the model weights from here.
              source: "/models/:path*",
              headers: [
                { key: "Cache-Control", value: "public, max-age=31536000, immutable" },
                { key: "Access-Control-Allow-Origin", value: "*" },
              ],
            },
          ];
        },
      }),
};

export default nextConfig;
