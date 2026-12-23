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
    <div className="apple-card apple-enter rounded-3xl p-5">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-brand-600 dark:text-brand-400">
            Order Preview
          </p>
          <h3 className="mt-0.5 text-[15px] font-semibold tracking-[-0.01em] text-slate-900 dark:text-white">
            {preview.restaurant_name}
          </h3>
        </div>
        <span
          className={`tabular-nums inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
            expired
              ? "bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300"
              : "bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
          }`}
        >
          <Clock className="h-3 w-3" />
          {formatCountdown(msLeft)}
        </span>
      </div>

      <ul className="apple-hairline mt-3.5 divide-y text-[13px]">
        {preview.items.map((item) => (
          <li key={item.dish_id} className="flex items-center justify-between gap-3 py-2">
            <span className="min-w-0 truncate text-slate-700 dark:text-slate-200">
              <span className="tabular-nums font-medium">{item.quantity}×</span> {item.name}
            </span>
            <span className="tabular-nums shrink-0 font-medium text-slate-900 dark:text-white">
              ₹{item.line_total.toFixed(2)}
            </span>
          </li>
        ))}
      </ul>

      <div className="apple-hairline mt-3 space-y-1 border-t pt-3">
        <div className="apple-text-secondary flex items-center justify-between text-xs">
          <span>Subtotal</span>
          <span className="tabular-nums">₹{preview.subtotal.toFixed(2)}</span>
        </div>
        <div className="apple-text-secondary flex items-center justify-between text-xs">
          <span>Delivery fee</span>
          <span className="tabular-nums">₹{preview.delivery_fee.toFixed(2)}</span>
        </div>
        <div className="flex items-center justify-between pt-1.5 text-[15px] font-semibold text-slate-900 dark:text-white">
          <span>Total</span>
          <span className="tabular-nums">₹{preview.total.toFixed(2)}</span>
        </div>
      </div>

      <p className="apple-text-secondary tabular-nums mt-1.5 text-[11px]">
        Estimated delivery: {preview.estimated_eta_minutes} min
      </p>

      {preview.allergen_status && (
        <div
          className={`mt-3 rounded-xl border px-3 py-2 text-[11px] leading-snug ${
            preview.ordering_for === "family_or_friend" || preview.use_profile_allergies === false
              ? "border-amber-200/80 bg-amber-50/90 text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200"
              : "border-emerald-200/80 bg-emerald-50/80 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300"
          }`}
        >
          {preview.allergen_status}
        </div>
      )}

      {preview.allergen_info_unavailable && (
        <div className="mt-2 flex items-start gap-1.5 rounded-xl border border-amber-300/80 bg-amber-50 px-3 py-2 text-[11px] text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            Allergen metadata is unavailable for one or more items; cannot be guaranteed allergen-free.
          </span>
        </div>
      )}

      {preview.budget_exceeded && (
        <label className="mt-3 flex cursor-pointer items-start gap-2.5 rounded-xl border border-amber-200/80 bg-amber-50/90 p-3 text-xs text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200">
          <input
            type="checkbox"
            checked={budgetAck}
            onChange={(e) => setBudgetAck(e.target.checked)}
            className="mt-0.5 h-4 w-4 rounded border-amber-400 accent-brand-600"
          />
          <span>
            <AlertTriangle className="mr-1 inline h-3.5 w-3.5" />
            {preview.budget_warning || "This order exceeds your default budget."} I acknowledge and want to proceed.
          </span>
        </label>
      )}

      {preview.extra_confirm_required && (
        <label className="mt-2.5 flex cursor-pointer items-start gap-2.5 rounded-xl border border-red-200/80 bg-red-50/90 p-3 text-xs text-red-900 dark:border-red-800/70 dark:bg-red-950/40 dark:text-red-200">
          <input
            type="checkbox"
            checked={highValueAck}
            onChange={(e) => setHighValueAck(e.target.checked)}
            className="mt-0.5 h-4 w-4 rounded border-red-400 accent-brand-600"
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
        className="apple-btn mt-4 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-45"
      >
        {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
        {expired ? "Preview Expired — Ask Genie to Re-preview" : "Confirm Order"}
      </button>
    </div>
  );
}
