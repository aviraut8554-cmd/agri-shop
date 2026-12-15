// The farmer app's home-screen name and icon, per shop.
// Served on the app's own address through Vercel rewrites:
//   /k/m/<shopId>.webmanifest -> this function ?s=<shopId>&f=manifest
//   /k/i/<shopId>/<n>.png  -> this function ?s=<shopId>&f=<n>   (n = 192 or 512)
// Only the shop's public face (name, short name, colour, icon) is shown here; no farmer data.
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

interface App { name?: string; shortName?: string; color?: string; icons?: { s192?: string; s512?: string } }

function short(name: string): string {
  // Home screens cut long names; keep the first words that fit in 12 letters.
  if (name.length <= 12) return name;
  let out = "";
  for (const w of name.split(/\s+/)) {
    if ((out ? out.length + 1 : 0) + w.length > 12) break;
    out = out ? `${out} ${w}` : w;
  }
  return out || name.slice(0, 12);
}

Deno.serve(async (req) => {
  const u = new URL(req.url);
  const shopId = (u.searchParams.get("s") ?? "").slice(0, 80);
  const f = u.searchParams.get("f") ?? "manifest";
  if (!shopId) return new Response("not found", { status: 404 });
  const { data } = await db.from("records").select("data").eq("shop_id", shopId).eq("table_name", "shops").eq("id", shopId).maybeSingle();
  const shop = data?.data as { name?: string; kisanApp?: App } | undefined;
  if (!shop) return new Response("not found", { status: 404 });
  const app = shop.kisanApp ?? {};

  if (f === "192" || f === "512") {
    const src = f === "192" ? app.icons?.s192 : app.icons?.s512;
    const m = src?.match(/^data:image\/png;base64,(.+)$/);
    if (!m) return new Response(null, { status: 302, headers: { Location: `/k/icon-${f}.png` } });
    const bytes = Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0));
    return new Response(bytes, { headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=3600" } });
  }

  const name = (app.name || shop.name || "Kisan app").slice(0, 60);
  const has = !!app.icons?.s512;
  const manifest = {
    id: `/k/?shop=${encodeURIComponent(shopId)}`,
    name,
    short_name: (app.shortName || short(name)).slice(0, 12),
    start_url: "/k/",
    scope: "/k/",
    display: "standalone",
    background_color: "#f6f7f2",
    theme_color: app.color || "#1f6f43",
    icons: has
      ? [
          { src: `/k/i/${encodeURIComponent(shopId)}/192.png`, sizes: "192x192", type: "image/png", purpose: "any" },
          { src: `/k/i/${encodeURIComponent(shopId)}/512.png`, sizes: "512x512", type: "image/png", purpose: "any" },
        ]
      : [
          { src: "/k/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "/k/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
        ],
  };
  return new Response(JSON.stringify(manifest), {
    headers: { "Content-Type": "application/manifest+json", "Cache-Control": "public, max-age=300" },
  });
});
