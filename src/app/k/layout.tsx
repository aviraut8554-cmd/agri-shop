import type { Metadata, Viewport } from "next";

// The farmer's app has its own install file, so farmers install "My khata",
// not the shop's billing app.
export const metadata: Metadata = {
  title: "My khata",
  description: "Your khata, bills and payments with your agri input shop",
  manifest: "/k/manifest.webmanifest",
  icons: { icon: "/k/icon.svg", apple: "/k/icon-192.png" },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: "#b45309",
  width: "device-width",
  initialScale: 1,
};

export default function KisanLayout({ children }: { children: React.ReactNode }) {
  return children;
}
