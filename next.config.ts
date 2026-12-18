import type { NextConfig } from "next";

const config: NextConfig = {
  poweredByHeader: false,
  headers: async () => [
    {
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        // The camera is for the race pack scanner, and only for this site's own pages.
        { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=()" },
      ],
    },
    // A new scanner worker must reach phones on their next visit, not after a CDN cache expires.
    { source: "/scanner-sw.js", headers: [{ key: "Cache-Control", value: "no-cache" }] },
  ],
};

export default config;
