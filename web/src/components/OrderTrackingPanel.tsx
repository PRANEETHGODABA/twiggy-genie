"use client";

import Link from "next/link";
import { CheckCircle2, ExternalLink, Loader2, RefreshCw, XCircle } from "lucide-react";
import { CANCELLABLE_ORDER_STATUSES, ORDER_STEPS } from "@/lib/constants";
import type { Order } from "@/lib/types";

interface OrderTrackingPanelProps {
  order: Order;
  refreshing: boolean;
  cancelling: boolean;
  onRefresh: () => void;
  onCancel: () => void;
  detailsHref?: string;
}

export function OrderTrackingPanel({
  order,
  refreshing,
  cancelling,
  onRefresh,
  onCancel,
  detailsHref,
}: OrderTrackingPanelProps) {
  const isCancelled = order.status === "CANCELLED";
  const currentStepIdx = ORDER_STEPS.indexOf(order.status as (typeof ORDER_STEPS)[number]);
  const canCancel = CANCELLABLE_ORDER_STATUSES.has(order.status);

  return (
    <div className="apple-card rounded-3xl p-5">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="apple-text-secondary text-[11px] font-semibold uppercase tracking-wider">
            Order Tracking
          </p>
          <p className="tabular-nums mt-0.5 font-mono text-[13px] font-semibold text-slate-900 dark:text-slate-100">
            #{order.order_id.slice(0, 8)}
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={refreshing}
          className="apple-btn apple-surface-subtle inline-flex min-h-[36px] items-center gap-1.5 rounded-full px-3 text-[11px] font-semibold text-slate-700 hover:bg-slate-200/80 disabled:opacity-50 dark:text-slate-200 dark:hover:bg-slate-700/80"
        >
          <RefreshCw className={`h-3 w-3 ${refreshing ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      {isCancelled ? (
        <div className="mt-4 flex items-center gap-2 rounded-xl border border-red-200/80 bg-red-50 px-3 py-2.5 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
          <XCircle className="h-4 w-4 shrink-0" />
          Order Cancelled
        </div>
      ) : (
        <ol className="mt-4 space-y-2.5">
          {ORDER_STEPS.map((step, idx) => {
            const done = currentStepIdx >= idx;
            const active = currentStepIdx === idx;
            return (
              <li key={step} className="flex items-center gap-3 text-[13px]">
                <span
                  className={`tabular-nums flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[10px] font-semibold transition-colors ${
                    done
                      ? "border-emerald-500 bg-emerald-500 text-white"
                      : "apple-hairline bg-transparent text-slate-400"
                  }`}
                >
                  {done ? <CheckCircle2 className="h-3.5 w-3.5" /> : idx + 1}
                </span>
                <span
                  className={`${
                    active
                      ? "font-semibold text-slate-900 dark:text-white"
                      : done
                        ? "text-slate-700 dark:text-slate-300"
                        : "apple-text-secondary"
                  }`}
                >
                  {step.replaceAll("_", " ")}
                </span>
              </li>
            );
          })}
        </ol>
      )}

      <div className="apple-hairline mt-4 border-t pt-3">
        <p className="apple-text-secondary text-[11px] font-semibold uppercase tracking-wider">
          Timeline
        </p>
        <ul className="mt-2 space-y-1.5 text-[11px] text-slate-700 dark:text-slate-300">
          {order.events.map((ev, idx) => (
            <li key={`${ev.status}-${idx}`} className="flex items-center justify-between gap-2">
              <span className="font-medium">{ev.status.replaceAll("_", " ")}</span>
              <span className="apple-text-secondary tabular-nums text-[10px]">
                {new Date(ev.created_at).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                  second: "2-digit",
                })}
              </span>
            </li>
          ))}
        </ul>
      </div>

      {!isCancelled && (
        <button
          type="button"
          disabled={!canCancel || cancelling}
          onClick={onCancel}
          className="apple-btn mt-4 flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-red-200/80 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-45 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300 dark:hover:bg-red-950/60"
        >
          {cancelling && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          {canCancel ? "Cancel Order" : "Cannot Cancel (Preparation Started)"}
        </button>
      )}

      {detailsHref && (
        <Link
          href={detailsHref}
          className="apple-btn apple-surface-subtle mt-2.5 flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-200/80 dark:text-slate-200 dark:hover:bg-slate-700/80"
        >
          <ExternalLink className="h-3.5 w-3.5" />
          View Order Details
        </Link>
      )}
    </div>
  );
}
