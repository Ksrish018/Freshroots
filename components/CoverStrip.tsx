import Link from "next/link";
import { DECISION_META, weeks } from "./ui";

const SCALE = 16; // weeks shown on the track

// Each SKU gets its own safe band (3–4 weeks for perishables, 6–14 otherwise), so the chart is honest per row.
export function CoverStrip({ rows }: {
  rows: { sku_id: string; name: string; cover: number | null; after: number | null; min: number; max: number; decision: string; perishable: boolean; urgent: boolean }[];
}) {
  const pct = (w: number) => `${(Math.min(w, SCALE) / SCALE) * 100}%`;
  return (
    <div>
      <div className="mb-2 grid grid-cols-[minmax(110px,180px)_1fr_56px] gap-3 text-[11px] text-muted">
        <span>Product</span>
        <div className="relative h-4">
          {[0, 2, 4, 6, 8, 10, 12, 14, 16].map((t) => (
            <span key={t} className="absolute -translate-x-1/2 num" style={{ left: pct(t) }}>{t === 16 ? "16+" : t}</span>
          ))}
        </div>
        <span className="text-right">weeks</span>
      </div>
      <ul className="space-y-1.5">
        {rows.map((r, idx) => {
          const m = DECISION_META[r.decision];
          return (
            <li key={r.sku_id}>
              <Link href={`/sku/${r.sku_id}`} className="group grid grid-cols-[minmax(110px,180px)_1fr_56px] items-center gap-3 rounded-sm py-1 hover:bg-stone-50">
                <span className="truncate text-sm">
                  {r.name.replace("Freshroots ", "")}
                  {r.perishable && <span className="ml-1 text-[10px] text-pause" title="Perishable">●</span>}
                </span>
                <div className="relative h-5 rounded-sm bg-stone-100">
                  <div className="absolute inset-y-0 bg-red-500/10" style={{ left: 0, width: pct(2) }} title="Urgent zone (< 2 weeks)" />
                  <div className="absolute inset-y-0 border-x border-ok/40 bg-ok/10" style={{ left: pct(r.min), width: `calc(${pct(r.max)} - ${pct(r.min)})` }} title={`Safe range ${r.min}–${r.max} weeks`} />
                  {r.cover !== null && (
                    <div className="bar-grow absolute inset-y-1 left-0 rounded-r-sm" style={{ width: pct(r.cover), background: m.color, opacity: 0.85, ["--i" as string]: idx }} />
                  )}
                  {r.after !== null && r.cover !== null && r.after > r.cover && (
                    <div className="absolute inset-y-1 rounded-r-sm border border-dashed" style={{ left: pct(r.cover), width: `calc(${pct(r.after)} - ${pct(r.cover)})`, borderColor: m.color }} title={`After order: ${weeks(r.after)} weeks`} />
                  )}
                </div>
                <span className="num text-right text-sm font-medium" style={{ color: r.urgent ? "var(--color-urgent)" : undefined }}>{weeks(r.cover)}</span>
              </Link>
            </li>
          );
        })}
      </ul>
      <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted">
        <span className="flex items-center gap-1.5"><span className="h-3 w-5 rounded-sm border border-ok/40 bg-ok/10" />Safe range for that product</span>
        <span className="flex items-center gap-1.5"><span className="h-3 w-5 rounded-sm bg-red-500/10" />Urgent (&lt; 2 weeks)</span>
        <span className="flex items-center gap-1.5"><span className="h-3 w-5 rounded-sm border border-dashed border-accent" />After suggested order</span>
        <span className="flex items-center gap-1.5"><span className="text-pause">●</span>Perishable</span>
      </div>
    </div>
  );
}
