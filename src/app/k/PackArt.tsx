// The drawing shown for a product without a photo. A plain pack with a sign of what it is for;
// it never copies a company's pack.
import { lookOf, type Look } from "@/lib/productLook";

const line = { fill: "none", stroke: "currentColor", strokeWidth: 2.6, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };

/** Drawn around (0,0), about 36 wide. */
function Sign({ look }: { look: Look }) {
  switch (look.crop ?? look.use) {
    case "insect":
      return (
        <g>
          <ellipse cx="0" cy="3" rx="8" ry="11" fill="currentColor" />
          <circle cx="0" cy="-10.5" r="4.6" fill="currentColor" />
          <path d="M-3-14l-4-5M3-14l4-5M-8-2l-8-4M-9 4h-9M-8 10l-7 6M8-2l8-4M9 4h9M8 10l7 6" {...line} />
          <path d="M0-6v19" stroke="#fff" strokeWidth="1.8" />
        </g>
      );
    case "fungus":
      return (
        <g>
          <path d="M-16 14C-18-8-2-18 17-17 18 3 6 17-16 14z" fill="currentColor" />
          <path d="M-18 18C-8 4 2-5 11-11" stroke="#fff" strokeWidth="2" fill="none" strokeLinecap="round" />
          <g fill="#fff"><circle cx="-6" cy="-2" r="3" /><circle cx="6" cy="1" r="3.4" /><circle cx="3" cy="-10" r="2.2" /><circle cx="-4" cy="9" r="2.2" /></g>
        </g>
      );
    case "weed":
      return (
        <g>
          <path d="M0 16C0 2-2-8-9-17M0 16C0 4 3-6 10-15M0 16C-3 6-9 0-17-3M0 16C3 7 9 2 17 0M0 16V-18" {...line} strokeWidth={3} />
          <path d="M-18 17h36" {...line} />
        </g>
      );
    case "cotton":
      return (
        <g>
          <g fill="#fff" stroke="currentColor" strokeWidth="2.4"><circle cx="-7" cy="-5" r="8" /><circle cx="7" cy="-5" r="8" /><circle cx="0" cy="-11" r="8" /><circle cx="0" cy="0" r="8" /></g>
          <path d="M-13 3c3 9 8 11 13 11s10-2 13-11c-5 3-8 4-13 4s-8-1-13-4zM0 14v5" fill="currentColor" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" />
        </g>
      );
    case "pod":
      return (
        <g>
          <path d="M-17 10C-13-9 3-18 17-15 15 3 0 17-17 10z" fill="currentColor" />
          <g fill="#fff"><circle cx="-7" cy="5" r="3.6" /><circle cx="1.5" cy="-1.5" r="3.9" /><circle cx="9.5" cy="-8.5" r="3.3" /></g>
        </g>
      );
    case "corn":
      return (
        <g>
          <path d="M0-19c8 5 9 22 0 34-9-12-8-29 0-34z" fill="currentColor" />
          <path d="M-4.5-9h9M-6-3H6M-6 3H6M-4.5 9h9M0-17v30" stroke="#fff" strokeWidth="1.5" />
          <path d="M-3 17C-13 12-16 2-13-7c6 6 9 14 10 24zM3 17C13 12 16 2 13-7 7-1 4 7 3 17z" fill="currentColor" opacity=".75" />
        </g>
      );
    case "ear":
      return (
        <g>
          <path d="M0 18V-8" {...line} />
          <g fill="currentColor">
            {[-14, -7, 0, 7].map((y) => (
              <g key={y}><path d={`M0 ${y + 5}c-9-1-10-6-9-10 6 1 9 4 9 10zM0 ${y + 5}c9-1 10-6 9-10-6 1-9 4-9 10z`} /></g>
            ))}
            <path d="M0-10c-4-4-3-8 0-11 3 3 4 7 0 11z" />
          </g>
        </g>
      );
    case "flower":
      return (
        <g fill="currentColor">
          {Array.from({ length: 10 }, (_, i) => <ellipse key={i} cx="0" cy="-13" rx="3.8" ry="6.5" transform={`rotate(${i * 36})`} />)}
          <circle r="7.5" stroke="#fff" strokeWidth="2" />
        </g>
      );
    case "onion":
      return (
        <g>
          <path d="M0-18c1 6 4 8 9 11 9 6 9 21-9 23-18-2-18-17-9-23 5-3 8-5 9-11z" fill="currentColor" />
          <path d="M0-10c-6 8-6 18 0 25M0-10c6 8 6 18 0 25" stroke="#fff" strokeWidth="1.7" fill="none" />
        </g>
      );
    case "tomato":
      return (
        <g>
          <ellipse cx="0" cy="2" rx="16" ry="14" fill="currentColor" />
          <path d="M0-12c-3-4-8-4-11-2 3 0 5 2 6 5M0-12c3-4 8-4 11-2-3 0-5 2-6 5M0-12v8M0-12v-6" stroke="#2F6B22" strokeWidth="2.8" fill="none" strokeLinecap="round" />
        </g>
      );
    case "chilli":
      return (
        <g>
          <path d="M7-11C12 2 2 16-16 16-4 11-4 0-3-9c2-4 8-5 10-2z" fill="currentColor" />
          <path d="M2-12c0-4 2-7 6-8" stroke="#2F6B22" strokeWidth="3" fill="none" strokeLinecap="round" />
        </g>
      );
    case "bio":
    case "plant":
    case "sprout":
    case "seed":
      return (
        <g>
          <path d="M0 17V-2" {...line} strokeWidth={3} />
          <path d="M0 0C-13 0-17-8-17-16-5-16 0-9 0 0zM0-5C0-15 6-19 16-19 16-9 10-5 0-5z" fill="currentColor" />
        </g>
      );
    default:
      return <path d="M0-18c10 12 14 17 14 24a14 14 0 0 1-28 0c0-7 4-12 14-24z" fill="currentColor" />;
  }
}

const BODY: Record<Look["shape"], { body: React.ReactNode; label: [number, number, number, number] }> = {
  bottle: {
    body: (
      <>
        <rect x="47" y="5" width="26" height="17" rx="4" fill="#2B332E" />
        <path d="M49 22h22v9c0 6 19 9 19 23v63c0 6-4 9-9 9H39c-5 0-9-3-9-9V54c0-14 19-17 19-23z" fill="currentColor" />
        <path d="M37 53c2-7 8-9 11-14" stroke="#fff" strokeWidth="4" strokeLinecap="round" fill="none" opacity=".4" />
      </>
    ),
    label: [30, 55, 60, 58],
  },
  can: {
    body: (
      <>
        <rect x="68" y="4" width="22" height="13" rx="4" fill="#2B332E" />
        <path d="M66 17h26v8c8 3 11 8 11 15v76c0 7-4 10-10 10H27c-6 0-10-3-10-10V44c0-7 3-11 9-14l14-7c5-3 9-3 14-3h12z" fill="currentColor" />
        <path d="M32 39l19-10c3-2 7-1 7 3v4c0 3-1 4-4 4H33c-3 0-3 0-1-1z" fill="#fff" opacity=".55" />
      </>
    ),
    label: [17, 50, 86, 60],
  },
  pouch: {
    body: (
      <>
        <path d="M24 9l7 5 7-5 7 5 7-5 8 5 8-5 7 5 7-5 7 5 7-5v115H24z" fill="currentColor" />
        <path d="M24 25h72" stroke="#fff" strokeWidth="2" opacity=".6" />
      </>
    ),
    label: [32, 36, 56, 68],
  },
  packet: {
    body: (
      <>
        <path d="M27 8h66c3 0 4 1 4 4v110c0 3-1 4-4 4H27c-3 0-4-1-4-4V12c0-3 1-4 4-4z" fill="currentColor" />
        <path d="M23 24h74" stroke="#fff" strokeWidth="2" strokeDasharray="4 4" opacity=".7" />
      </>
    ),
    label: [31, 34, 58, 72],
  },
  sack: {
    body: (
      <>
        <path d="M21 13h78l5 10-4 6c6 28 7 61 3 89-1 5-4 8-10 8H27c-6 0-9-3-10-8-4-28-3-61 3-89l-4-6z" fill="currentColor" />
        <path d="M21 13h78l5 10H16z" fill="#000" opacity=".18" />
        <path d="M26 18h68" stroke="#fff" strokeWidth="2" strokeDasharray="5 4" opacity=".8" />
      </>
    ),
    label: [18, 40, 84, 60],
  },
};

export function PackArt({ x, size }: { x: { name?: string; technical?: string; category?: string; unit?: string }; size: number }) {
  const look = lookOf(x);
  const { body, label } = BODY[look.shape];
  const [lx, ly, lw, lh] = label;
  const cx = lx + lw / 2;
  const big = look.grade.length > 0;
  // The biggest letters that still fit the label (capitals are about 0.76 of the size wide, digits 0.6, ":" 0.3).
  const wide = Math.max(1, ...look.grade.map((g) => [...g].reduce((n, c) => n + (c === ":" ? 0.3 : /\d/.test(c) ? 0.6 : 0.76), 0)));
  const font = Math.min(look.grade.length > 1 ? 15 : 25, (lw - 10) / wide);
  const packAt = ly + lh - 5.5;
  // The middle of what is left of the label above the pack size.
  const mid = look.pack ? ly + (lh - 14) / 2 : ly + lh / 2;
  return (
    <svg aria-hidden width={size} height={Math.round((size * 130) / 120)} viewBox="0 0 120 130" style={{ color: look.ink }}>
      <ellipse cx="60" cy="126" rx="46" ry="4" fill="#000" opacity=".1" />
      {body}
      <rect x={lx} y={ly} width={lw} height={lh} rx={look.shape === "bottle" || look.shape === "can" ? 0 : 7} fill="#fff" opacity=".96" />
      {big ? (
        look.grade.map((g, i) => (
          <text key={g} x={cx} y={mid + font * 0.35 + (i - (look.grade.length - 1) / 2) * font * 1.05} textAnchor="middle" fontSize={font} fontWeight="700" fill="currentColor">
            {g}
          </text>
        ))
      ) : (
        <g transform={`translate(${cx} ${mid}) scale(${look.shape === "bottle" ? 0.84 : look.shape === "can" ? 0.92 : 1.08})`}>
          <Sign look={look} />
        </g>
      )}
      {look.pack && (
        <text x={cx} y={packAt} textAnchor="middle" fontSize="11.5" fontWeight="700" fill="#25302A">
          {look.pack}
        </text>
      )}
    </svg>
  );
}
