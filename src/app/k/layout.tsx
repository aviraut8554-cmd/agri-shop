import type { Metadata, Viewport } from "next";

// The farmer's app has its own install file, so farmers install their shop's app,
// not the shop's billing app. Once the app knows the shop, it points to that shop's
// own install file (/s/<shop>/app.webmanifest): the shop's name and icon on the home screen.
// The page is served at /s/<shop>/ for every shop (vercel.json); /k/ is the old shared address.
export const metadata: Metadata = {
  title: "Kisan app",
  description: "News, offers, bookings and your account with your agri input shop",
  manifest: "/k/manifest.webmanifest",
  icons: { icon: "/k/icon.svg", apple: "/k/icon-192.png" },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: "#1f6f43",
  width: "device-width",
  initialScale: 1,
};

export default function KisanLayout({ children }: { children: React.ReactNode }) {
  return children;
}
