import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanRef, okLink, refLooksRight, youtubeThumb } from "../src/lib/kisan";
import { kt, KTEXT } from "../src/lib/kisanText";

test("UPI ref check: spaces allowed, 6-40 letters or digits", () => {
  assert.equal(cleanRef("6331 0042 1187"), "633100421187");
  assert.ok(refLooksRight("6331 0042 1187"));
  assert.ok(!refLooksRight("12"));
  assert.ok(!refLooksRight("1234-5678"));
});

test("links and video pictures", () => {
  assert.ok(okLink("https://youtu.be/dQw4w9WgXcQ"));
  assert.ok(!okLink("youtu.be/x"));
  assert.equal(youtubeThumb("https://www.youtube.com/watch?v=dQw4w9WgXcQ"), "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg");
  assert.equal(youtubeThumb("https://youtube.com/shorts/dQw4w9WgXcQ"), "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg");
  assert.equal(youtubeThumb("https://instagram.com/reel/x"), "");
});

test("farmer app words exist in all three languages with the same blanks", () => {
  const blanks = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join();
  for (const k of Object.keys(KTEXT.en) as (keyof typeof KTEXT.en)[]) {
    for (const l of ["hi", "mr"] as const) {
      assert.ok(KTEXT[l][k], `${l}.${k}`);
      assert.equal(blanks(KTEXT[l][k]), blanks(KTEXT.en[k]), `${l}.${k}`);
    }
  }
  assert.equal(kt("en", "overdue", { amt: "₹5" }), "₹5 overdue");
});
