"use client";

import { useActionState, useState, useTransition } from "react";
import { runNow, decide, logLoss, setBaseline, resumeSku, generateSummary, setOrderStatus, retryDraftPo, type ActionState } from "@/app/actions";

const btn = "inline-flex items-center justify-center gap-2 rounded-sm px-4 py-2 text-sm font-medium transition disabled:opacity-50";
export const btnAccent = `${btn} bg-accent text-white hover:bg-accent-ink`;
export const btnDark = `${btn} bg-ink text-white hover:bg-ink-2`;
export const btnGhost = `${btn} border border-line bg-white text-ink hover:border-ink-2`;
const input = "w-full rounded-sm border border-line bg-white px-3 py-2 text-sm outline-none focus:border-ink";

function Msg({ state }: { state: ActionState }) {
  if (!state) return null;
  return <p className={`text-sm ${state.error ? "text-urgent" : "text-ok"}`} role="status">{state.error ?? state.ok}</p>;
}

export function RunButton({ dark = false }: { dark?: boolean }) {
  const [pending, start] = useTransition();
  const [state, setState] = useState<ActionState>(null);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <button className={dark ? btnAccent : btnDark} disabled={pending} onClick={() => start(async () => setState(await runNow()))}>
        {pending ? "Running the rules…" : "Run now"}
      </button>
      {state && <span className={`text-sm ${state.error ? "text-red-300" : dark ? "text-stone-300" : "text-ok"}`}>{state.error ?? state.ok}</span>}
    </div>
  );
}

export function DecideForm({ flagId, qty, decision, older }: { flagId: number; qty: number; decision: string; older: boolean }) {
  const [state, action, pending] = useActionState(decide, null);
  const [mode, setMode] = useState<"approve" | "change" | "reject" | null>(null);
  const approveLabel = decision === "REORDER" ? `Approve ${qty} units` : decision === "NEEDS_PLANNER" ? "Mark as handled" : "Agree";
  if (state?.ok) return <p className="text-sm font-medium text-ok">✓ {state.ok}</p>;
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="flagId" value={flagId} />
      {older && <p className="text-xs text-amber-700">This item is from an earlier run.</p>}
      <div className="flex flex-wrap gap-2">
        <button name="action" value="approve" className={btnAccent} disabled={pending} onClick={() => setMode("approve")}>{approveLabel}</button>
        <button type="button" className={`${btnGhost} ${mode === "change" ? "border-ink" : ""}`} onClick={() => setMode(mode === "change" ? null : "change")}>
          {decision === "REORDER" ? "Change quantity" : "Order anyway"}
        </button>
        <button type="button" className={`${btnGhost} ${mode === "reject" ? "border-ink" : ""}`} onClick={() => setMode(mode === "reject" ? null : "reject")}>Reject</button>
      </div>
      {(mode === "change" || mode === "reject") && (
        <div className="grid gap-2 rounded-sm bg-stone-50 p-3 sm:grid-cols-[120px_1fr_auto]">
          {mode === "change" && <input name="qty" type="number" min={1} step={1} defaultValue={qty || ""} placeholder="Units" className={input} aria-label="Quantity" required />}
          <input name="reason" placeholder={mode === "reject" ? "Reason for rejecting (required)" : "Reason for the change (required)"} className={`${input} ${mode === "reject" ? "sm:col-span-2" : ""}`} required minLength={3} aria-label="Reason" />
          <button name="action" value={mode} className={btnDark} disabled={pending}>{pending ? "Saving…" : mode === "change" ? "Save change" : "Reject"}</button>
        </div>
      )}
      <Msg state={state} />
    </form>
  );
}

const CAUSES = [
  ["wrong_flag", "Wrong suggestion from the system"],
  ["planner_override", "The planner changed the suggestion"],
  ["procurement_late", "Procurement was late"],
  ["supplier_late", "Supplier was late"],
  ["market_event", "Market event"],
];

export function LossForm({ skus }: { skus: { sku_id: string; name: string }[] }) {
  const [state, action, pending] = useActionState(logLoss, null);
  const thisMonth = new Date().toISOString().slice(0, 7);
  return (
    <form action={action} className="grid gap-3 sm:grid-cols-2">
      <label className="text-sm">Month<input name="month" type="month" max={thisMonth} defaultValue={thisMonth} className={`${input} mt-1`} required /></label>
      <label className="text-sm">SKU<select name="sku" className={`${input} mt-1`} required>{skus.map((s) => <option key={s.sku_id} value={s.sku_id}>{s.sku_id} · {s.name.replace("Freshroots ", "")}</option>)}</select></label>
      <label className="text-sm">Type<select name="type" className={`${input} mt-1`}><option value="lost_sales">Lost sales (stockout)</option><option value="write_off">Write-off (overstock)</option></select></label>
      <label className="text-sm">Amount (₹)<input name="amount" type="number" min={1} step={1} className={`${input} mt-1`} required /></label>
      <label className="text-sm sm:col-span-2">Cause<select name="cause" className={`${input} mt-1`}>{CAUSES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
      <label className="text-sm sm:col-span-2">Note<input name="note" className={`${input} mt-1`} placeholder="Optional" /></label>
      <div className="sm:col-span-2 flex items-center gap-3"><button className={btnDark} disabled={pending}>{pending ? "Saving…" : "Record loss"}</button><Msg state={state} /></div>
    </form>
  );
}

export function BaselineForm({ skus }: { skus: { sku_id: string; name: string }[] }) {
  const [state, action, pending] = useActionState(setBaseline, null);
  return (
    <form action={action} className="grid gap-3 sm:grid-cols-[1fr_1fr_140px_auto] sm:items-end">
      <label className="text-sm">SKU<select name="sku" className={`${input} mt-1`}>{skus.map((s) => <option key={s.sku_id} value={s.sku_id}>{s.sku_id}</option>)}</select></label>
      <label className="text-sm">Type<select name="type" className={`${input} mt-1`}><option value="lost_sales">Lost sales</option><option value="write_off">Write-off</option></select></label>
      <label className="text-sm">₹ / month<input name="amount" type="number" min={0} step={1} className={`${input} mt-1`} required /></label>
      <button className={btnGhost} disabled={pending}>Save</button>
      <div className="sm:col-span-4"><Msg state={state} /></div>
    </form>
  );
}

export function ResumeForm({ id }: { id: number }) {
  const [state, action, pending] = useActionState(resumeSku, null);
  if (state?.ok) return <p className="text-sm text-ok">{state.ok}</p>;
  return (
    <form action={action} className="mt-3 flex flex-wrap gap-2">
      <input type="hidden" name="id" value={id} />
      <input name="reason" placeholder="Reason for resuming (e.g. rules updated)" className={`${input} max-w-xs`} required minLength={3} />
      <button className={btnGhost} disabled={pending}>Resume</button>
      <Msg state={state} />
    </form>
  );
}

export function SummaryButton() {
  const [pending, start] = useTransition();
  const [state, setState] = useState<ActionState>(null);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <button className={btnGhost} disabled={pending} onClick={() => start(async () => setState(await generateSummary()))}>
        {pending ? "Summarising…" : "Generate this month's summary"}
      </button>
      <Msg state={state} />
    </div>
  );
}

export function OrderActions({ id, status, poId, poError }: { id: number; status: string; poId: string | null; poError: string | null }) {
  const [state, action, pending] = useActionState(setOrderStatus, null);
  const [rState, retry, rPending] = useActionState(retryDraftPo, null);
  const next = status === "approved" ? ["placed", "Mark as placed"] : status === "placed" ? ["received", "Mark as received"] : null;
  if (!next) return null;
  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex flex-wrap justify-end gap-2">
        {!poId && (
          <form action={retry}><input type="hidden" name="id" value={id} />
            <button className="rounded-sm bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-ink" disabled={rPending}>{rPending ? "Creating…" : poError ? "Retry draft PO" : "Create draft PO"}</button></form>
        )}
        <form action={action}><input type="hidden" name="id" value={id} /><input type="hidden" name="status" value={next[0]} />
          <button className="rounded-sm bg-ink px-3 py-1.5 text-xs font-medium text-white hover:bg-ink-2" disabled={pending}>{next[1]}</button></form>
        <form action={action}><input type="hidden" name="id" value={id} /><input type="hidden" name="status" value="cancelled" />
          <button className="rounded-sm border border-line px-3 py-1.5 text-xs hover:border-ink-2" disabled={pending}>Cancel</button></form>
      </div>
      <Msg state={state?.error ? state : rState} />
    </div>
  );
}
