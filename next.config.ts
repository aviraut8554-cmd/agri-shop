import type { NextConfig } from "next";

// Static export: the whole app is client-side and stores data on the device
// (IndexedDB), so it works offline and can be hosted on any static host.
const nextConfig: NextConfig = {
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
