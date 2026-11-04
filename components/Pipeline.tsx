"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { runNow } from "@/app/actions";
import { Badge, DECISION_META } from "./ui";

export interface PipelineSku {
  sku_id: string;
  name: string;
  decision: string;
  urgent: boolean;
  hold: boolean;
  high_demand: boolean;
  reason: string;
  reason_source: string;
  qty: number;
  trace: { step: string; detail: string; ec?: string }[];
}

export interface PipelineData {
  runId: number | null;
  runLabel: string;
  stopped: boolean;
  products: number;
  salesRows: number;
  weeks: number;
  snapshot: string;
  zohoPos: number;
  zohoOk: boolean;
  onTheWay: number;
  issues: number;
  festivalAhead: boolean;
  counts: Record<string, number>;
  urgent: number;
  highDemand: number;
  holds: number;
  aiExplained: number;
  explainable: number;
  decided: number;
  awaiting: number;
  ordersApproved: number;
  ordersPlaced: number;
  killSwitches: number;
  skus: PipelineSku[];
}

type Stage = {
  key: string;
  title: string;
  who: string;
  what: string;
  steps: string[]; // trace step names that belong to this stage
  stat: (d: PipelineData) => { value: string; label: string };
};

const STAGES: Stage[] = [
  { key: "collect", title: "Collect data", who: "IT · automatic", steps: ["Stock"],
    what: "Every Monday and Thursday at 7 am, sales and stock are exported from SAP. Open purchase orders are read from Zoho, and orders already approved in this app are added as stock on the way.",
    stat: (d) => ({ value: `${d.products}`, label: `products · ${d.salesRows} sales rows · ${d.zohoPos} open POs` }) },
  { key: "check", title: "Check data", who: "System", steps: ["Product details"],
    what: "Before any rule runs, the data is checked: dates must line up, stock must exist and not be negative, and product details must be complete. If more than 20% of products fail, the whole run stops as a precaution.",
    stat: (d) => ({ value: d.stopped ? "Stopped" : "Passed", label: `${d.issues} note(s) raised` }) },
  { key: "demand", title: "Work out normal demand", who: "System", steps: ["Sales history", "Normal demand"],
    what: "Normal weekly demand is the average of the last 12 weeks. Weeks that look like stockouts or data errors are left out, and past festival weeks are scaled back so the uplift is never counted twice.",
    stat: (d) => ({ value: `${d.weeks}`, label: "weeks of sales history used" }) },
  { key: "ahead", title: "Look ahead", who: "System", steps: ["Weeks of stock"],
    what: "Expected demand is projected week by week. Festival months (October, November and March) get a 25% uplift. This shows how many weeks the current stock will last.",
    stat: (d) => ({ value: `${d.urgent}`, label: `urgent (under 2 weeks)${d.festivalAhead ? " · festival uplift on" : ""}` }) },
  { key: "trend", title: "Check demand trend", who: "System", steps: ["Demand check"],
    what: "Sales in the last 4 weeks are compared with what was expected. More than 20% above counts as high demand, which raises the order to 1.5 times the standard quantity.",
    stat: (d) => ({ value: `${d.highDemand}`, label: "products with high demand" }) },
  { key: "decide", title: "Apply the planning rules", who: "System", steps: ["Decision", "Urgency", "Kill switch"],
    what: "Each product gets one outcome: reorder, pause, watch, OK, or 'needs planner' when the rules can't decide. Perishables use a 3–4 week window, and their orders are capped.",
    stat: (d) => ({ value: `${d.counts.REORDER ?? 0}`, label: `to reorder · ${d.counts.PAUSE ?? 0} pause · ${d.counts.WATCH ?? 0} watch` }) },
  { key: "preorder", title: "Pre-order check", who: "System", steps: ["Pre-order check"],
    what: "Large orders are checked once more. If last week's sales fell by more than 15%, the order is held for a same-day review instead of going straight through.",
    stat: (d) => ({ value: `${d.holds}`, label: "orders on hold" }) },
  { key: "explain", title: "Explain in plain words", who: "AI (Gemini)", steps: ["Explanation"],
    what: "The AI writes a short reason for each suggestion using only the calculated figures. Every number is checked; if anything doesn't match, a standard explanation is used instead. The AI never changes a decision.",
    stat: (d) => ({ value: `${d.aiExplained}/${d.explainable}`, label: "explained by AI, figures checked" }) },
  { key: "review", title: "Planner reviews", who: "Demand planner", steps: [],
    what: "The demand planner approves, changes or rejects each suggestion. A change or rejection needs a short reason, and these reasons feed a monthly summary that suggests rule updates.",
    stat: (d) => ({ value: `${d.awaiting}`, label: `waiting · ${d.decided} decided` }) },
  { key: "order", title: "Procurement orders", who: "Procurement", steps: [],
    what: "Each approved order becomes a draft purchase order in Zoho automatically. Procurement checks the supplier and price, then issues it. The app follows the PO's status in Zoho, and until the stock arrives it counts as stock on the way, so nothing is ordered twice.",
    stat: (d) => ({ value: `${d.ordersApproved + d.ordersPlaced}`, label: `in progress · ${d.ordersPlaced} placed` }) },
];

const STEP_MS = 900;

export function Pipeline({ data }: { data: PipelineData }) {
  const router = useRouter();
  const [selected, setSelected] = useState(0);
  const [sku, setSku] = useState<string>(data.skus.find((s) => s.decision !== "OK")?.sku_id ?? data.skus[0]?.sku_id ?? "");
  const [active, setActive] = useState<number | null>(null); // stage being animated
  const [phase, setPhase] = useState<"idle" | "running" | "done" | "error">("idle");
  const [message, setMessage] = useState<string | null>(null);
  const [, start] = useTransition();
  const finished = useRef(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const current = data.skus.find((s) => s.sku_id === sku);
  const stage = STAGES[selected];
  const skuSteps = useMemo(() => current?.trace.filter((t) => stage.steps.includes(t.step)) ?? [], [current, stage]);

  useEffect(() => () => { if (timer.current) clearInterval(timer.current); }, []);

  // Animate the stages while the real run happens; once the run returns, finish the sweep quickly.
  function run() {
    if (phase === "running") return;
    finished.current = false;
    setPhase("running");
    setMessage(null);
    setActive(0);
    let i = 0;
    const tick = () => {
      i += 1;
      const limit = finished.current ? STAGES.length : STAGES.length - 3; // wait before review stages until the run is back
      if (i < limit) setActive(i);
      if (finished.current && i >= STAGES.length) {
        if (timer.current) clearInterval(timer.current);
        setActive(null);
        setPhase((p) => (p === "error" ? p : "done"));
      }
    };
    timer.current = setInterval(tick, STEP_MS);
    start(async () => {
      const r = await runNow();
      if (r?.error) { setPhase("error"); setMessage(r.error); }
      else setMessage(`${r?.ok ?? "Run finished"}. The figures below are from this run.`);
      router.refresh();
      finished.current = true;
      if (timer.current) clearInterval(timer.current);
      timer.current = setInterval(tick, 250);
    });
  }

  const stateOf = (i: number) => {
    if (phase === "running" && active !== null) return i < active ? "done" : i === active ? "active" : "waiting";
    return "done";
  };

  return (
    <div className="space-y-8">
      {/* Run controls */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-sm border border-line bg-surface p-4">
        <div>
          <p className="font-medium">{phase === "running" ? "Running the pipeline…" : data.runId ? `Showing ${data.runLabel}` : "No run yet"}</p>
          <p className="text-sm text-muted">{message ?? "Press the button to run the full pipeline on the latest data and watch each stage work."}</p>
        </div>
        <button onClick={run} disabled={phase === "running"}
          className="inline-flex items-center gap-2 rounded-sm bg-accent px-5 py-2.5 text-sm font-medium text-white transition hover:bg-accent-ink disabled:opacity-60">
          {phase === "running" ? <span className="size-3 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : "▶"} Run the pipeline
        </button>
      </div>

      {/* SmartArt-style chevron pipeline */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
        {STAGES.map((s, i) => {
          const st = stateOf(i);
          const stat = s.stat(data);
          const isSel = selected === i;
          return (
            <button key={s.key} onClick={() => setSelected(i)} aria-pressed={isSel}
              className="reveal group relative text-left focus:outline-none" style={{ ["--i" as string]: i } as React.CSSProperties}>
              <div className={`chevron relative h-full min-h-[132px] px-7 py-4 transition-all duration-500 ${
                st === "active" ? "scale-[1.03] bg-accent text-white shadow-lg" :
                st === "waiting" ? "bg-stone-200 text-stone-500" :
                isSel ? "bg-hero text-white" : i < 8 ? "bg-hero-2 text-stone-100 hover:bg-hero" : "bg-ink-2 text-stone-100 hover:bg-hero"}`}>
                <p className="text-[11px] font-medium uppercase tracking-[0.14em] opacity-70">{String(i + 1).padStart(2, "0")} · {s.who}</p>
                <p className="mt-1 text-[15px] font-medium leading-tight">{s.title}</p>
                <p className={`tight num mt-2 text-2xl font-medium ${st === "waiting" ? "opacity-30" : ""}`}>
                  {st === "active" ? <span className="inline-block animate-pulse">…</span> : stat.value}
                </p>
                <p className={`text-[11px] leading-snug opacity-70 ${st === "waiting" ? "opacity-30" : ""}`}>{stat.label}</p>
                {isSel && st !== "active" && <span className="absolute left-7 top-2 h-0.5 w-8 bg-accent" />}
              </div>
            </button>
          );
        })}
      </div>

      {/* Feedback loops */}
      <div className="grid gap-3 md:grid-cols-3">
        {[
          ["Loop 1 · Orders → data", "Approved and placed orders count as stock on the way in the next run, so nothing is ordered twice.", `${data.onTheWay} units on the way`],
          ["Loop 2 · Planner's reasons → rules", "Each month, the AI summarises why the planner changed suggestions and proposes rule updates. Only the demand planner can approve them.", "Monthly"],
          ["Loop 3 · Real losses → kill switch", "If losses caused by wrong suggestions rise above a product's baseline, that product is paused and the demand planner plans it by hand.", `${data.killSwitches} active`],
        ].map(([t, d, v]) => (
          <div key={t} className="lift rounded-sm border border-dashed border-ink-2/40 bg-surface p-4">
            <div className="flex items-start justify-between gap-2"><p className="text-sm font-medium">↺ {t}</p><span className="whitespace-nowrap text-xs text-accent-ink">{v}</span></div>
            <p className="mt-1 text-sm text-muted">{d}</p>
          </div>
        ))}
      </div>

      {/* Stage detail + follow a product */}
      <div className="grid gap-6 lg:grid-cols-[1.1fr_1fr]">
        <div className="rounded-sm border border-line bg-surface p-6">
          <p className="text-xs font-medium uppercase tracking-[0.14em] text-accent-ink">Stage {selected + 1} of {STAGES.length} · {stage.who}</p>
          <h3 className="tight mt-2 text-3xl font-medium">{stage.title}</h3>
          <p className="mt-3 leading-relaxed text-ink-2">{stage.what}</p>
          {selected === 5 && (
            <div className="mt-5 flex flex-wrap gap-2">
              {Object.entries(DECISION_META).map(([k, m]) => (
                <span key={k} className="flex items-center gap-2 rounded-sm px-3 py-1.5 text-sm" style={{ background: m.bg, color: m.color }}>
                  <b className="num">{data.counts[k] ?? 0}</b> {m.label}
                </span>
              ))}
            </div>
          )}
          <div className="mt-6 flex gap-2">
            <button onClick={() => setSelected(Math.max(0, selected - 1))} disabled={selected === 0} className="rounded-sm border border-line px-3 py-1.5 text-sm disabled:opacity-40">← Previous</button>
            <button onClick={() => setSelected(Math.min(STAGES.length - 1, selected + 1))} disabled={selected === STAGES.length - 1} className="rounded-sm border border-line px-3 py-1.5 text-sm disabled:opacity-40">Next stage →</button>
          </div>
        </div>

        <div className="rounded-sm border border-line bg-surface p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="font-medium">Follow one product</p>
            <select value={sku} onChange={(e) => setSku(e.target.value)} className="rounded-sm border border-line bg-white px-3 py-1.5 text-sm" aria-label="Product">
              {data.skus.map((s) => <option key={s.sku_id} value={s.sku_id}>{s.name.replace("Freshroots ", "")}</option>)}
            </select>
          </div>
          {current ? (
            <>
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <Badge decision={current.decision} />
                {current.urgent && <span className="text-xs text-urgent">Urgent</span>}
                {current.qty > 0 && <span className="text-xs text-muted">Suggested order: {current.qty} units</span>}
              </div>
              <p className="mt-3 text-xs font-medium uppercase tracking-wide text-muted">At this stage</p>
              {skuSteps.length ? (
                <ul className="mt-2 space-y-2">
                  {skuSteps.map((t, i) => (
                    <li key={i} className={`rounded-sm p-3 text-sm ${t.ec ? "bg-amber-50" : "bg-stone-50"}`}>{t.detail}</li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 rounded-sm bg-stone-50 p-3 text-sm text-ink-2">
                  {selected === 7 ? current.reason :
                   selected === 8 ? (current.decision === "OK" ? "Nothing to review: stock is within the safe range." : "This suggestion is in the demand planner's review queue.") :
                   selected === 9 ? (current.decision === "REORDER" ? "Once the planner approves it, a draft purchase order is created in Zoho, and procurement checks and issues it." : "No order is needed for this product.") :
                   "Nothing special happened to this product at this stage."}
                </p>
              )}
              {selected === 7 && <p className="mt-2 text-xs text-muted">{current.reason_source === "ai" ? "Written by AI, figures checked" : "Standard explanation"}</p>}
            </>
          ) : <p className="mt-4 text-sm text-muted">Run the pipeline to see products here.</p>}
        </div>
      </div>
    </div>
  );
}
