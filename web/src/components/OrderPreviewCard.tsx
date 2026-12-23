"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, Clock, Loader2, ShieldCheck } from "lucide-react";
import type { PendingConfirmation } from "@/lib/types";

interface OrderPreviewCardProps {
  preview: PendingConfirmation;
  submitting: boolean;
  onConfirm: (opts: {
    budgetAcknowledged: boolean;
    highValueConfirmed: boolean;
  }) => Promise<void>;
  onDismiss?: () => void;
}

function formatCountdown(msRemaining: number): string {
  if (msRemaining <= 0) return "Expired";
  const totalSec = Math.ceil(msRemaining / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function OrderPreviewCard({
  preview,
  submitting,
  onConfirm,
}: OrderPreviewCardProps) {
  const [budgetAck, setBudgetAck] = useState(false);
  const [highValueAck, setHighValueAck] = useState(false);
  const [msLeft, setMsLeft] = useState<number>(() =>
    new Date(preview.expires_at).getTime() - Date.now()
  );

  useEffect(() => {
    setBudgetAck(false);
    setHighValueAck(false);
    const update = () => setMsLeft(new Date(preview.expires_at).getTime() - Date.now());
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [preview.confirmation_id, preview.expires_at]);

  const expired = msLeft <= 0;
  const canConfirm =
    !expired &&
    !submitting &&
    (!preview.budget_exceeded || budgetAck) &&
    (!preview.extra_confirm_required || highValueAck);

  return (
    <div className="rounded-2xl border border-brand-200 bg-gradient-to-b from-brand-50/70 to-white p-4 shadow-sm dark:border-brand-800/60 dark:from-brand-950/30 dark:to-slate-900">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-brand-700 dark:text-brand-300">
            Order Preview
          </p>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            {preview.restaurant_name}
          </h3>
        </div>
        <span
          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
            expired
              ? "bg-red-100 text-red-700 dark:bg-red-950/70 dark:text-red-300"
              : "bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300"
          }`}
        >
          <Clock className="h-3 w-3" />
          {formatCountdown(msLeft)}
        </span>
      </div>

      <ul className="mt-3 divide-y divide-slate-200/70 text-xs dark:divide-slate-800">
        {preview.items.map((item) => (
          <li key={item.dish_id} className="flex items-center justify-between py-1.5">
            <span className="text-slate-700 dark:text-slate-200">
              {item.quantity}× {item.name}
            </span>
            <span className="font-medium text-slate-900 dark:text-white">
              ₹{item.line_total.toFixed(2)}
            </span>
          </li>
        ))}
      </ul>

      <div className="mt-3 flex items-center justify-between border-t border-slate-200 pt-2.5 text-sm font-semibold text-slate-900 dark:border-slate-700 dark:text-white">
        <span>Total</span>
        <span>₹{preview.total.toFixed(2)}</span>
      </div>
      <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
        Estimated delivery: {preview.estimated_eta_minutes} min
      </p>

      {preview.allergen_status && (
        <div
          className={`mt-2.5 rounded-xl border px-2.5 py-2 text-[11px] leading-snug ${
            preview.ordering_for === "family_or_friend" || preview.use_profile_allergies === false
              ? "border-amber-200 bg-amber-50/80 text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200"
              : "border-emerald-200 bg-emerald-50/70 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300"
          }`}
        >
          {preview.allergen_status}
        </div>
      )}

      {preview.allergen_info_unavailable && (
        <div className="mt-2 flex items-start gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-2.5 py-2 text-[11px] text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>Allergen metadata is unavailable for one or more items; cannot be guaranteed allergen-free.</span>
        </div>
      )}

      {preview.budget_exceeded && (
        <label className="mt-3 flex cursor-pointer items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200">
          <input
            type="checkbox"
            checked={budgetAck}
            onChange={(e) => setBudgetAck(e.target.checked)}
            className="mt-0.5 h-3.5 w-3.5 rounded border-amber-400 accent-brand-600"
          />
          <span>
            <AlertTriangle className="mr-1 inline h-3.5 w-3.5" />
            {preview.budget_warning || "This order exceeds your default budget."} I acknowledge and want to proceed.
          </span>
        </label>
      )}

      {preview.extra_confirm_required && (
        <label className="mt-2.5 flex cursor-pointer items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-2.5 text-xs text-red-900 dark:border-red-800/70 dark:bg-red-950/40 dark:text-red-200">
          <input
            type="checkbox"
            checked={highValueAck}
            onChange={(e) => setHighValueAck(e.target.checked)}
            className="mt-0.5 h-3.5 w-3.5 rounded border-red-400 accent-brand-600"
          />
          <span>
            <ShieldCheck className="mr-1 inline h-3.5 w-3.5" />
            High-value order (&gt; ₹2,000). I explicitly confirm placing this order.
          </span>
        </label>
      )}

      <button
        type="button"
        disabled={!canConfirm}
        onClick={() =>
          onConfirm({
            budgetAcknowledged: budgetAck,
            highValueConfirmed: highValueAck,
          })
        }
        className="mt-3.5 flex w-full items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
        {expired ? "Preview Expired — Ask Genie to Re-preview" : "Confirm Order"}
      </button>
    </div>
  );
}
