"use client";

import {
  Area, Bar, CartesianGrid, ComposedChart, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis, Cell, Legend,
} from "recharts";

const INK = "#1c1917";
const MUTED = "#a8a29e";
const ACCENT = "#fe4b1e";
const GRID = "#e7e5e4";

export function Sparkline({ data, color }: { data: { units: number; fest: boolean }[]; color: string }) {
  return (
    <ResponsiveContainer width="100%" height={44}>
      <LineChart data={data} margin={{ top: 4, right: 2, bottom: 2, left: 2 }}>
        <YAxis hide domain={["dataMin - 5", "dataMax + 5"]} />
        <Line type="monotone" dataKey="units" stroke={color} strokeWidth={1.75} dot={false} isAnimationActive={false} />
      </LineChart>
    </ResponsiveContainer>
  );
}

export function SalesChart({ data }: { data: { week: string; units: number; fest: boolean; avg4: number | null; base: number }[] }) {
  return (
    <ResponsiveContainer width="100%" height={300}>
      <ComposedChart data={data} margin={{ top: 10, right: 10, bottom: 0, left: -10 }}>
        <CartesianGrid stroke={GRID} vertical={false} />
        <XAxis dataKey="week" tickFormatter={(w: string) => w.slice(5)} tick={{ fontSize: 11, fill: MUTED }} axisLine={false} tickLine={false} />
        <YAxis tick={{ fontSize: 11, fill: MUTED }} axisLine={false} tickLine={false} />
        <Tooltip contentStyle={{ borderRadius: 4, border: `1px solid ${GRID}`, fontSize: 12 }}
          formatter={(v: number, n: string) => [Math.round(v), n]} />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Bar dataKey="units" name="Units sold" radius={[2, 2, 0, 0]} isAnimationActive={false}>
          {data.map((d) => <Cell key={d.week} fill={d.fest ? ACCENT : "#d6d3d1"} />)}
        </Bar>
        <Line dataKey="avg4" name="4-week average" stroke={INK} strokeWidth={2} dot={false} isAnimationActive={false} />
        <Line dataKey="base" name="Expected demand" stroke={ACCENT} strokeDasharray="5 4" strokeWidth={1.5} dot={false} isAnimationActive={false} />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

export function ProjectionChart({ data, minUnits, maxUnits }: {
  data: { week: string; noOrder: number; withOrder: number | null; fest: boolean }[]; minUnits: number[]; maxUnits: number[];
}) {
  const rows = data.map((d, i) => ({ ...d, band: [minUnits[i], maxUnits[i]] as [number, number] }));
  return (
    <ResponsiveContainer width="100%" height={280}>
      <ComposedChart data={rows} margin={{ top: 10, right: 10, bottom: 0, left: -10 }}>
        <CartesianGrid stroke={GRID} vertical={false} />
        <XAxis dataKey="week" tickFormatter={(w: string) => w.slice(5)} tick={{ fontSize: 11, fill: MUTED }} axisLine={false} tickLine={false} />
        <YAxis tick={{ fontSize: 11, fill: MUTED }} axisLine={false} tickLine={false} />
        <Tooltip contentStyle={{ borderRadius: 4, border: `1px solid ${GRID}`, fontSize: 12 }}
          formatter={(v: number | [number, number], n: string) => (Array.isArray(v) ? [`${Math.round(v[0])}–${Math.round(v[1])}`, n] : [Math.round(v), n])} />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Area dataKey="band" name="Safe range" fill="#15803d" fillOpacity={0.08} stroke="none" isAnimationActive={false} />
        <ReferenceLine y={0} stroke="#dc2626" strokeDasharray="3 3" />
        <Line dataKey="noOrder" name="Stock without an order" stroke={MUTED} strokeWidth={2} dot={false} isAnimationActive={false} />
        <Line dataKey="withOrder" name="Stock with the suggested order" stroke={ACCENT} strokeWidth={2.25} dot={false} isAnimationActive={false} />
      </ComposedChart>
    </ResponsiveContainer>
  );
}
