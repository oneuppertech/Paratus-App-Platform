"use client";
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card, CardTitle, Empty } from "./ui";

export interface Series { key: string; label: string; color: string }
type Row = Record<string, string | number>;
const short = (v: number, money?: boolean) => { const a = Math.abs(v); const t = a >= 1e9 ? `${+(v / 1e9).toFixed(1)}bn` : a >= 1e6 ? `${+(v / 1e6).toFixed(1)}m` : a >= 1e3 ? `${+(v / 1e3).toFixed(1)}k` : String(+v.toFixed(1)); return money ? `₦${t}` : t; };
const full = (v: number, money?: boolean) => (money ? `₦${v.toLocaleString("en-NG", { maximumFractionDigits: 0 })}` : v.toLocaleString("en-NG"));
const tick = { fill: "#6b6465", fontSize: 12 };
/** One axis, thin bars, rounded ends, and the same numbers as a table underneath. */
export function Chart({ title, note, data, x, series, money, stacked, horizontal }: { title: string; note?: string; data: Row[]; x: string; series: Series[]; money?: boolean; stacked?: boolean; horizontal?: boolean }) {
  const any = data.some((d) => series.some((s) => Number(d[s.key]) > 0));
  return (
    <Card className="min-w-0"><CardTitle note={note}>{title}</CardTitle>
      {!any ? <Empty title="No data for these filters" /> : (
        <>
          {series.length > 1 && <ul className="mb-3 flex flex-wrap gap-4 text-sm">{series.map((s) => <li key={s.key} className="flex items-center gap-1.5"><i aria-hidden className="size-2.5 rounded-sm" style={{ background: s.color }} />{s.label}</li>)}</ul>}
          <div aria-hidden style={{ height: horizontal ? Math.max(120, data.length * 34 + 30) : 230 }}>
            <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 400, height: 230 }}>
              <BarChart data={data} layout={horizontal ? "vertical" : "horizontal"} margin={{ top: 4, right: 12, bottom: 0, left: 0 }} barGap={2} accessibilityLayer={false}>
                <CartesianGrid stroke="#ebe6e6" vertical={Boolean(horizontal)} horizontal={!horizontal} />
                {horizontal ? <><XAxis type="number" tick={tick} tickLine={false} axisLine={false} tickFormatter={(v) => short(v, money)} allowDecimals={false} /><YAxis type="category" dataKey={x} width={150} tick={{ ...tick, fill: "#1d1a1b" }} tickLine={false} axisLine={false} /></> : <><XAxis dataKey={x} tick={tick} tickLine={false} axisLine={{ stroke: "#cfc8c8" }} minTickGap={12} /><YAxis width={56} tick={tick} tickLine={false} axisLine={false} tickFormatter={(v) => short(v, money)} allowDecimals={false} /></>}
                <Tooltip cursor={{ fill: "#f5f3f3" }} content={({ active, payload, label }) => active && payload?.length ? <div className="rounded-lg border border-line bg-white px-3 py-2 text-sm shadow-lift"><p className="font-semibold text-ink">{label}</p>{payload.map((p) => <p key={String(p.dataKey)} className="tnum">{series.length > 1 ? `${p.name}: ` : ""}{full(Number(p.value), money)}</p>)}</div> : null} />
                {series.map((s, i) => <Bar key={s.key} dataKey={s.key} name={s.label} fill={s.color} stackId={stacked ? "a" : undefined} maxBarSize={horizontal ? 16 : 28} stroke={stacked ? "#fff" : undefined} strokeWidth={stacked ? 1 : 0} radius={stacked && i < series.length - 1 ? 0 : horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0]} isAnimationActive={false}>{stacked ? null : data.map((d) => <Cell key={String(d[x])} />)}</Bar>)}
              </BarChart>
            </ResponsiveContainer>
          </div>
          <details className="mt-3 text-sm"><summary className="text-muted">Show as a table</summary><table className="tnum mt-2 w-full"><thead><tr className="text-left text-muted"><th className="py-1 font-medium">{title}</th>{series.map((s) => <th key={s.key} className="text-right font-medium">{s.label}</th>)}</tr></thead><tbody>{data.map((d) => <tr key={String(d[x])} className="border-t border-line"><td className="py-1">{d[x]}</td>{series.map((s) => <td key={s.key} className="text-right text-ink">{full(Number(d[s.key]), money)}</td>)}</tr>)}</tbody></table></details>
        </>
      )}
    </Card>
  );
}
