"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import QRCode from "qrcode";
import { Suspended } from "@/components/Suspended";
import { upiUri } from "@/lib/ops2";

// Public page sent to farmers: shows the shop's UPI QR and an "open UPI app" button.
// No login, no shop data: everything comes from the link itself.
export default function Page() {
  return (
    <Suspended>
      <Pay />
    </Suspended>
  );
}

const TXT = {
  en: { pay: "Pay", to: "to", open: "Pay with UPI app", scan: "Or scan this QR with any UPI app (GPay, PhonePe, Paytm, BHIM)", copy: "Copy UPI ID", copied: "Copied", bad: "This payment link is not complete.", note: "After paying, please send the screenshot to the shop." },
  hi: { pay: "भुगतान करें", to: "को", open: "UPI ऐप से भुगतान करें", scan: "या किसी भी UPI ऐप (GPay, PhonePe, Paytm, BHIM) से यह QR स्कैन करें", copy: "UPI ID कॉपी करें", copied: "कॉपी हो गया", bad: "यह भुगतान लिंक अधूरा है।", note: "भुगतान के बाद स्क्रीनशॉट दुकान पर भेजें।" },
  mr: { pay: "पैसे भरा", to: "ला", open: "UPI ॲपने पैसे भरा", scan: "किंवा कोणत्याही UPI ॲपने (GPay, PhonePe, Paytm, BHIM) हा QR स्कॅन करा", copy: "UPI ID कॉपी करा", copied: "कॉपी झाले", bad: "ही पेमेंट लिंक अपूर्ण आहे.", note: "पैसे भरल्यावर स्क्रीनशॉट दुकानाला पाठवा." },
};

function Pay() {
  const q = useSearchParams();
  const pa = q.get("pa") ?? "";
  const pn = q.get("pn") ?? "";
  const am = Number(q.get("am") ?? 0);
  const tn = q.get("tn") ?? "";
  const [lang, setLang] = useState<"en" | "hi" | "mr">("mr");
  const [qr, setQr] = useState("");
  const [copied, setCopied] = useState(false);
  const valid = /^[\w.\-]{2,}@[a-zA-Z]{2,}$/.test(pa);
  const uri = valid ? upiUri(pa, pn, am, tn) : "";
  useEffect(() => {
    if (uri) QRCode.toDataURL(uri, { width: 280, margin: 1 }).then(setQr);
  }, [uri]);
  const L = TXT[lang];
  return (
    <div className="mx-auto flex min-h-screen max-w-sm flex-col items-center gap-4 bg-white p-6 text-center">
      <div className="flex gap-1 self-end">
        {(["mr", "hi", "en"] as const).map((l) => (
          <button key={l} onClick={() => setLang(l)} className={`rounded px-2 py-1 text-xs ${lang === l ? "bg-emerald-700 text-white" : "bg-slate-100"}`}>{l === "en" ? "EN" : l === "hi" ? "हिं" : "मरा"}</button>
        ))}
      </div>
      {!valid ? (
        <p className="mt-10 text-slate-600">{L.bad}</p>
      ) : (
        <>
          <div className="text-sm text-slate-500">{L.pay} {L.to}</div>
          <h1 className="text-2xl font-bold text-emerald-800">{pn}</h1>
          {am > 0 && <div className="text-4xl font-bold">₹{am.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>}
          {tn && <div className="text-xs text-slate-500">{tn}</div>}
          <a href={uri} className="w-full rounded-xl bg-emerald-700 px-4 py-4 text-lg font-semibold text-white">{L.open}</a>
          {qr && <img src={qr} alt="UPI QR" width={240} height={240} className="rounded-lg border border-slate-200" />}
          <p className="text-sm text-slate-600">{L.scan}</p>
          <button
            className="text-sm text-emerald-800 underline"
            onClick={async () => {
              await navigator.clipboard?.writeText(pa);
              setCopied(true);
            }}
          >
            {copied ? L.copied : L.copy}: {pa}
          </button>
          <p className="text-xs text-slate-500">{L.note}</p>
        </>
      )}
    </div>
  );
}
