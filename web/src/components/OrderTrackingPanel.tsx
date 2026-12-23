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
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Order Tracking
          </p>
          <p className="mt-0.5 font-mono text-xs text-slate-700 dark:text-slate-200">
            #{order.order_id.slice(0, 8)}
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={refreshing}
          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 transition hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          <RefreshCw className={`h-3 w-3 ${refreshing ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      {isCancelled ? (
        <div className="mt-3 flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
          <XCircle className="h-4 w-4" />
          Order Cancelled
        </div>
      ) : (
        <ol className="mt-3 space-y-2">
          {ORDER_STEPS.map((step, idx) => {
            const done = currentStepIdx >= idx;
            const active = currentStepIdx === idx;
            return (
              <li key={step} className="flex items-center gap-2.5 text-xs">
                <span
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[10px] font-semibold ${
                    done
                      ? "border-emerald-500 bg-emerald-500 text-white"
                      : "border-slate-300 bg-white text-slate-400 dark:border-slate-700 dark:bg-slate-950"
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
                      : "text-slate-400 dark:text-slate-500"
                  }`}
                >
                  {step.replaceAll("_", " ")}
                </span>
              </li>
            );
          })}
        </ol>
      )}

      <div className="mt-3 border-t border-slate-200 pt-2.5 dark:border-slate-800">
        <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Events</p>
        <ul className="mt-1.5 space-y-1 text-[11px] text-slate-600 dark:text-slate-300">
          {order.events.map((ev, idx) => (
            <li key={`${ev.status}-${idx}`} className="flex items-center justify-between gap-2">
              <span className="font-medium">{ev.status}</span>
              <span className="text-[10px] text-slate-400">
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
          className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 transition hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-45 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300 dark:hover:bg-red-950/60"
        >
          {cancelling && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          {canCancel ? "Cancel Order" : "Cannot Cancel (Preparation Started)"}
        </button>
      )}

      {detailsHref && (
        <Link
          href={detailsHref}
          className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-[11px] font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          <ExternalLink className="h-3 w-3" />
          View Order Details
        </Link>
      )}
    </div>
  );
}
