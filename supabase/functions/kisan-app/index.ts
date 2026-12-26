// The farmer app's home-screen name and icon, per shop.
// Served on the app's own address through Vercel rewrites:
//   /s/<shopId>/app.webmanifest -> this function ?s=<shopId>&f=app   (each shop its own app)
//   /k/m/<shopId>.webmanifest -> this function ?s=<shopId>&f=manifest   (apps installed at the old shared address)
//   /k/i/<shopId>/<n>.png  -> this function ?s=<shopId>&f=<n>   (n = 192 or 512)
// Only the shop's public face (name, short name, colour, icon) is shown here; no farmer data.
import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import jpeg from "npm:jpeg-js@0.4.4";
import { PNG } from "npm:pngjs@7.0.0";
import { Buffer } from "node:buffer";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

interface App { name?: string; shortName?: string; color?: string; logo?: string; icons?: { s192?: string; s512?: string } }

/** Square PNG from the shop logo (logo centred on white), for shops whose app has not made its icons yet. */
function iconFromLogo(logo: string, size: number): Uint8Array | null {
  const m = logo.match(/^data:image\/(jpeg|jpg|png);base64,(.+)$/);
  if (!m) return null;
  try {
    const raw = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
    const src = m[1] === "png" ? PNG.sync.read(Buffer.from(raw)) : jpeg.decode(raw, { useTArray: true, maxMemoryUsageInMB: 64 });
    const sw = src.width;
    const sh = src.height;
    const k = Math.min((size * 0.76) / sw, (size * 0.76) / sh);
    const w = Math.max(1, Math.round(sw * k));
    const h = Math.max(1, Math.round(sh * k));
    const ox = Math.round((size - w) / 2);
    const oy = Math.round((size - h) / 2);
    const out = new PNG({ width: size, height: size });
    out.data.fill(255);
    // Average the source pixels that fall in each output pixel (good when shrinking, fine when growing).
    for (let y = 0; y < h; y++) {
      const y0 = Math.floor((y * sh) / h);
      const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * sh) / h));
      for (let x = 0; x < w; x++) {
        const x0 = Math.floor((x * sw) / w);
        const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * sw) / w));
        let r = 0, g = 0, b = 0, a = 0, n = 0;
        for (let yy = y0; yy < y1; yy++)
          for (let xx = x0; xx < x1; xx++) {
            const i = (yy * sw + xx) * 4;
            r += src.data[i];
            g += src.data[i + 1];
            b += src.data[i + 2];
            a += src.data[i + 3];
            n++;
          }
        const al = a / n / 255;
        const o = ((oy + y) * size + ox + x) * 4;
        // Blend on white, so a see-through logo still looks right.
        out.data[o] = Math.round((r / n) * al + 255 * (1 - al));
        out.data[o + 1] = Math.round((g / n) * al + 255 * (1 - al));
        out.data[o + 2] = Math.round((b / n) * al + 255 * (1 - al));
        out.data[o + 3] = 255;
      }
    }
    return new Uint8Array(PNG.sync.write(out));
  } catch (e) {
    console.error("icon from logo failed", String(e).slice(0, 200));
    return null;
  }
}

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
    const bytes = m ? Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0)) : app.logo ? iconFromLogo(app.logo, Number(f)) : null;
    if (!bytes) return new Response(null, { status: 302, headers: { Location: `/k/icon-${f}.png` } });
    return new Response(bytes, { headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=3600" } });
  }

  const name = (app.name || shop.name || "Kisan app").slice(0, 60);
  const has = !!app.icons?.s512 || /^data:image\/(jpeg|jpg|png);base64,/.test(app.logo ?? "");
  // A new logo gets a new icon address, so phones do not keep the old picture.
  const v = `${(app.logo ?? "").length}-${(app.icons?.s512 ?? "").length}`;
  // A separate address per shop: phones treat two shops as two apps, and a shop's links open in its own app.
  const home = f === "app" ? `/s/${encodeURIComponent(shopId)}/` : "/k/";
  const manifest = {
    id: f === "app" ? home : `/k/?shop=${encodeURIComponent(shopId)}`,
    name,
    short_name: (app.shortName || short(name)).slice(0, 12),
    start_url: home,
    scope: home,
    display: "standalone",
    background_color: "#f6f7f2",
    theme_color: app.color || "#1f6f43",
    icons: has
      ? [
          { src: `/k/i/${encodeURIComponent(shopId)}/192.png?v=${v}`, sizes: "192x192", type: "image/png", purpose: "any" },
          { src: `/k/i/${encodeURIComponent(shopId)}/512.png?v=${v}`, sizes: "512x512", type: "image/png", purpose: "any" },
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
