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
            beforeFiles: [
              { source: "/", destination: "/me/index.html" },
              // ORBIT, LIM1 and BATTERYSIMU are prebuilt static apps in public/<name>; their assets use absolute paths.
              { source: "/:app(orbit|lim1|batterysimu)", destination: "/:app/index.html" },
            ],
            afterFiles: [],
            fallback: [],
          };
        },
        async redirects() {
          return [
            { source: "/shelfworld/index.html", destination: "/shelfworld", permanent: false },
            // Prebuilt static apps are served at clean addresses (see rewrites); old .../index.html links go there.
            // SQUID was taken off the site; its old addresses go to the front page.
            { source: "/squid/:path*", destination: "/", permanent: false },
            { source: "/squid", destination: "/", permanent: false },
            { source: "/:app(orbit|lim1|batterysimu)/index.html", destination: "/:app", permanent: false },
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
