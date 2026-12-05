"use client";

import { useState } from "react";

// Small, dependency-free SVG charts. Colors from the validated default palette
// (categorical slot 1 blue, slot 2 orange); text uses text colors, not series colors.
export const SERIES = ["#257de0", "#f47230", "#00b894", "#f2a600"];
export const ORDINAL_BLUE = ["#84b9f3", "#519ced", "#2370cd", "#0f4a96"];

function niceMax(v: number) {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}

export function shortMoney(n: number) {
  const a = Math.abs(n);
  if (a >= 1e7) return `₹${(n / 1e7).toFixed(1)}Cr`;
  if (a >= 1e5) return `₹${(n / 1e5).toFixed(1)}L`;
  if (a >= 1e3) return `₹${(n / 1e3).toFixed(1)}k`;
  return `₹${Math.round(n)}`;
}

/** Vertical bars over time; one or two series side by side. Hover shows all values. */
export function BarChart({
  data,
  series,
  format,
  height = 220,
}: {
  data: { label: string; values: number[] }[];
  series: { name: string; color: string }[];
  format: (n: number) => string;
  height?: number;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 720;
  const H = height;
  const pad = { l: 52, r: 8, t: 10, b: 26 };
  const max = niceMax(Math.max(0, ...data.flatMap((d) => d.values)));
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;
  const slot = iw / Math.max(data.length, 1);
  const k = series.length;
  const gap = 2;
  const barW = Math.max(2, Math.min(28, (slot * 0.7 - gap * (k - 1)) / k));
  const y = (v: number) => pad.t + ih - (v / max) * ih;
  const every = Math.ceil(data.length / 12);
  return (
    <div className="relative">
      {k > 1 && (
        <div className="mb-2 flex flex-wrap gap-4 text-xs text-slate-600">
          {series.map((s) => (
            <span key={s.name} className="inline-flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: s.color }} />
              {s.name}
            </span>
          ))}
        </div>
      )}
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" onMouseLeave={() => setHover(null)}>
        {[0, 0.5, 1].map((f) => (
          <g key={f}>
            <line x1={pad.l} x2={W - pad.r} y1={y(max * f)} y2={y(max * f)} stroke="#e2e8f0" strokeWidth={1} />
            <text x={pad.l - 6} y={y(max * f) + 4} textAnchor="end" fontSize={11} fill="#64748b">
              {format(max * f)}
            </text>
          </g>
        ))}
        {data.map((d, i) => {
          const x0 = pad.l + i * slot + (slot - (barW * k + gap * (k - 1))) / 2;
          return (
            <g key={i}>
              <rect
                x={pad.l + i * slot}
                y={pad.t}
                width={slot}
                height={ih}
                fill={hover === i ? "#f1f5f9" : "transparent"}
                onMouseEnter={() => setHover(i)}
                onTouchStart={() => setHover(i)}
              />
              {d.values.map((v, j) => {
                const h = Math.max(0, ih - (y(v) - pad.t));
                const r = Math.min(4, barW / 2, h);
                const x = x0 + j * (barW + gap);
                const top = y(v);
                // Rounded top corners only, anchored to the baseline.
                const path = h <= 0 ? "" : `M${x},${top + h} V${top + r} Q${x},${top} ${x + r},${top} H${x + barW - r} Q${x + barW},${top} ${x + barW},${top + r} V${top + h} Z`;
                return <path key={j} d={path} fill={series[j].color} pointerEvents="none" />;
              })}
              {i % every === 0 && (
                <text x={pad.l + i * slot + slot / 2} y={H - 8} textAnchor="middle" fontSize={11} fill="#64748b">
                  {d.label}
                </text>
              )}
            </g>
          );
        })}
        <line x1={pad.l} x2={W - pad.r} y1={y(0)} y2={y(0)} stroke="#94a3b8" strokeWidth={1} />
      </svg>
      {hover !== null && data[hover] && (
        <div
          className="pointer-events-none absolute top-6 z-10 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-lg"
          style={{ left: `${Math.min(80, Math.max(0, ((pad.l + hover * slot) / W) * 100))}%` }}
        >
          <div className="mb-1 font-semibold text-slate-800">{data[hover].label}</div>
          {series.map((s, j) => (
            <div key={s.name} className="flex items-center gap-2 text-slate-700">
              <span className="inline-block h-2 w-2 rounded-sm" style={{ background: s.color }} />
              {s.name}: <b>{format(data[hover].values[j])}</b>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** One 100% bar split into parts, with a legend that carries names and values. */
export function PartsBar({ parts, format }: { parts: { name: string; value: number; color: string }[]; format: (n: number) => string }) {
  const total = parts.reduce((s, p) => s + Math.max(0, p.value), 0);
  return (
    <div>
      <div className="flex h-5 w-full gap-[2px] overflow-hidden rounded-md bg-slate-100">
        {total > 0 &&
          parts.map((p) =>
            p.value > 0 ? (
              <div key={p.name} title={`${p.name}: ${format(p.value)}`} style={{ width: `${(p.value / total) * 100}%`, background: p.color }} />
            ) : null,
          )}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
        {parts.map((p) => (
          <span key={p.name} className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: p.color }} />
            {p.name}: <b className="text-slate-800">{format(p.value)}</b>
            {total > 0 && <span>({Math.round((p.value / total) * 100)}%)</span>}
          </span>
        ))}
      </div>
    </div>
  );
}

/** Thin horizontal share bar used inside table rows. */
export function ShareBar({ value, max, color = SERIES[0] }: { value: number; max: number; color?: string }) {
  return (
    <div className="h-1.5 w-full min-w-[60px] rounded-full bg-slate-100">
      <div className="h-1.5 rounded-full" style={{ width: `${max > 0 ? Math.max(2, (value / max) * 100) : 0}%`, background: color }} />
    </div>
  );
}
