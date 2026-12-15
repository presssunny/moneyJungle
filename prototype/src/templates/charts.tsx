import type { ReactNode } from "react";
import { useApp } from "../state/AppState";
import { MASKED } from "../lib/format";
import type { SeriesPoint } from "../data/types";
import type { ToneStatus } from "../types";

function Tick({ v }: { v: number }) {
  const { hidden } = useApp();
  return <>{hidden ? MASKED : v === 0 ? "0" : `₪${Math.round(v / 1000)}K`}</>;
}

export function ChartFrame({ title, caption, children, legend }: { title: string; caption?: string; children: ReactNode; legend?: ReactNode }) {
  return (
    <figure className="pj-chart" aria-label={title}>
      {children}
      {legend && <div className="pj-legend">{legend}</div>}
      {caption && <figcaption className="pj-sub">{caption}</figcaption>}
    </figure>
  );
}

export function LegendItem({ color, label, dashed }: { color: string; label: string; dashed?: boolean }) {
  return <span className="pj-legend-item"><span className={`pj-legend-dot ${dashed ? "pj-legend-dashed" : ""}`} style={{ background: dashed ? "transparent" : color, borderColor: color }} />{label}</span>;
}

/** Grouped bars, newest month on the left of an RTL chart's start. Partial months are hatched, unknown months get no bar. */
export function BarsChart({ series, projected = false, single = false }: { series: SeriesPoint[]; projected?: boolean; single?: boolean }) {
  const { hidden } = useApp();
  const pts = [...series].reverse();
  const known = pts.flatMap((p) => [p.income, p.spent]).filter((v): v is number => v !== null);
  const max = Math.max(1, ...known);
  const W = 560, H = 210, L = 46, B = 30, T = 10;
  const slot = (W - L) / Math.max(1, pts.length);
  const h = (v: number): number => ((H - B - T) * v) / max;
  return (
    <svg className="pj-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="הכנסות והוצאות לפי חודש" preserveAspectRatio="xMidYMid meet">
      <defs>
        <pattern id="pj-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="transparent" /><line x1="0" y1="0" x2="0" y2="6" stroke="currentColor" strokeWidth="2" /></pattern>
      </defs>
      {[0, 0.5, 1].map((f) => (
        <g key={f}>
          <line x1={L} x2={W} y1={H - B - (H - B - T) * f} y2={H - B - (H - B - T) * f} className="pj-gridline" />
          <text x={L - 6} y={H - B - (H - B - T) * f + 4} textAnchor="end" className="pj-axis"><Tick v={max * f} /></text>
        </g>
      ))}
      {pts.map((p, i) => {
        const x0 = L + i * slot + slot * 0.18;
        const bw = slot * 0.28;
        return (
          <g key={p.label}>
            {p.income !== null && <rect x={x0} y={H - B - h(p.income)} width={bw} height={h(p.income)} rx={3} className={`pj-bar-income ${p.partial ? "pj-bar-partial" : ""} ${projected ? "pj-bar-projected" : ""}`} />}
            {!single && p.spent !== null && <rect x={x0 + bw + 3} y={H - B - h(p.spent)} width={bw} height={h(p.spent)} rx={3} className={`pj-bar-spent ${p.partial ? "pj-bar-partial" : ""} ${projected ? "pj-bar-projected" : ""}`} />}
            {!single && p.spent === null && <text x={x0 + bw} y={H - B - 8} textAnchor="middle" className="pj-axis">לא ידוע</text>}
            <text x={x0 + bw} y={H - 10} textAnchor="middle" className="pj-axis pj-axis-x">{p.label}</text>
          </g>
        );
      })}
      {hidden && <title>הסכומים מוסתרים</title>}
    </svg>
  );
}

export function TrendChart({ series }: { series: SeriesPoint[] }) {
  const pts = [...series].reverse();
  const known = pts.flatMap((p) => [p.income, p.spent]).filter((v): v is number => v !== null);
  const max = Math.max(1, ...known);
  const W = 560, H = 180, L = 46, B = 28, T = 12;
  const slot = (W - L) / Math.max(1, pts.length - 1);
  const y = (v: number): number => H - B - ((H - B - T) * v) / max;
  const line = (pick: (p: SeriesPoint) => number | null): string => pts.map((p, i) => { const v = pick(p); return v === null ? "" : `${i === 0 || pick(pts[i - 1]) === null ? "M" : "L"}${L + i * slot},${y(v)}`; }).join(" ");
  return (
    <svg className="pj-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="מגמת הכנסות והוצאות, שישה חודשים">
      {[0, 0.5, 1].map((f) => (
        <g key={f}><line x1={L} x2={W} y1={y(max * f)} y2={y(max * f)} className="pj-gridline" /><text x={L - 6} y={y(max * f) + 4} textAnchor="end" className="pj-axis"><Tick v={max * f} /></text></g>
      ))}
      <path d={line((p) => p.income)} className="pj-line pj-line-income" fill="none" />
      <path d={line((p) => p.spent)} className="pj-line pj-line-spent" fill="none" />
      {pts.map((p, i) => (
        <g key={p.label}>
          {p.spent !== null && <circle cx={L + i * slot} cy={y(p.spent)} r={4} className={p.partial ? "pj-dot-partial" : "pj-dot-spent"} />}
          <text x={L + i * slot} y={H - 8} textAnchor="middle" className="pj-axis pj-axis-x">{p.label}</text>
        </g>
      ))}
    </svg>
  );
}

export function Donut({ slices, centerLabel, centerValue }: { slices: { label: string; value: number; color: string }[]; centerLabel: string; centerValue: ReactNode }) {
  const total = slices.reduce((s, x) => s + x.value, 0) || 1;
  let acc = 0;
  return (
    <div className="pj-donut">
      <svg viewBox="0 0 42 42" role="img" aria-label="התפלגות הוצאות לפי קטגוריה">
        <circle cx="21" cy="21" r="15.9155" fill="none" className="pj-donut-track" strokeWidth="5" />
        {slices.map((s) => {
          const share = (s.value / total) * 100;
          const el = <circle key={s.label} cx="21" cy="21" r="15.9155" fill="none" stroke={s.color} strokeWidth="5" strokeDasharray={`${Math.max(0, share - 0.8)} ${100 - Math.max(0, share - 0.8)}`} strokeDashoffset={25 - acc} />;
          acc += share;
          return el;
        })}
      </svg>
      <div className="pj-donut-center"><span>{centerLabel}</span>{centerValue}</div>
    </div>
  );
}

/** Budget-use ring: shown only when the server provides the percentage. */
export function Ring({ pct, label, tone, testId }: { pct: number; label: string; tone?: ToneStatus; testId?: string }) {
  const v = Math.max(0, Math.min(100, pct));
  return (
    <div className="pj-ring" role="img" aria-label={`${label}: ${pct}%`} data-tone={tone} data-testid={testId}>
      <svg viewBox="0 0 42 42"><circle cx="21" cy="21" r="15.9155" fill="none" className="pj-donut-track" strokeWidth="4" /><circle cx="21" cy="21" r="15.9155" fill="none" className="pj-ring-fill" strokeWidth="4" strokeLinecap="round" strokeDasharray={`${v} ${100 - v}`} strokeDashoffset="25" /></svg>
      <span className="pj-ring-text"><bdi className="pj-num">{pct}%</bdi><small>{label}</small></span>
    </div>
  );
}

