"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ChevronRight,
  Loader2,
  ReceiptText,
  RefreshCw,
  User as UserIcon,
} from "lucide-react";
import {
  ApiError,
  cancelOrder,
  isAbortError,
  listOrders,
  readUserCache,
  writeUserCache,
} from "@/lib/api";
import { CANCELLABLE_ORDER_STATUSES } from "@/lib/constants";
import type { Order } from "@/lib/types";
import { useAuth } from "@/components/AuthProvider";
import { Navbar } from "@/components/Navbar";

function statusBadgeClass(status: string): string {
  switch (status) {
    case "DELIVERED":
      return "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-900/60";
    case "CANCELLED":
      return "bg-red-50 text-red-700 border-red-200 dark:bg-red-950/50 dark:text-red-300 dark:border-red-900/60";
    case "PREPARING":
    case "OUT_FOR_DELIVERY":
      return "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-900/60";
    default:
      return "bg-brand-50 text-brand-700 border-brand-200 dark:bg-brand-950/50 dark:text-brand-300 dark:border-brand-900/60";
  }
}

function OrdersWorkspace() {
  const { token, userId, email, fullName, memberKey, createRequestController } = useAuth();

  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const fetchOrders = useCallback(
    async (isRefresh = false) => {
      if (!token || !memberKey) return;
      if (isRefresh) setRefreshing(true);
      setError(null);
      const { controller, cleanup } = createRequestController();
      try {
        const res = await listOrders(token, controller.signal);
        if (controller.signal.aborted || !mountedRef.current) return;
        const scoped = userId
          ? res.orders.filter((o) => !o.user_id || o.user_id === userId)
          : res.orders;
        setOrders(scoped);
        writeUserCache(memberKey, "orders", scoped);
      } catch (err) {
        if (isAbortError(err) || !mountedRef.current) return;
        setError(err instanceof ApiError ? err.message : "Failed to load your orders.");
      } finally {
        cleanup();
        if (mountedRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [token, userId, memberKey, createRequestController]
  );

  useEffect(() => {
    if (!token || !memberKey) return;
    const cached = readUserCache<Order[]>(memberKey, "orders");
    if (Array.isArray(cached)) {
      const scoped = userId ? cached.filter((o) => !o.user_id || o.user_id === userId) : cached;
      setOrders(scoped);
    }
    void fetchOrders(false);
  }, [token, memberKey, userId, fetchOrders]);

  const handleCancel = async (orderId: string) => {
    if (!token || !memberKey) return;
    setCancellingId(orderId);
    setError(null);
    const { controller, cleanup } = createRequestController();
    try {
      const updated = await cancelOrder(orderId, undefined, token, controller.signal);
      if (controller.signal.aborted || !mountedRef.current) return;
      setOrders((prev) => {
        const next = prev.map((o) => (o.order_id === orderId ? updated : o));
        writeUserCache(memberKey, "orders", next);
        return next;
      });
    } catch (err) {
      if (isAbortError(err) || !mountedRef.current) return;
      setError(err instanceof ApiError ? err.message : "Failed to cancel order.");
    } finally {
      cleanup();
      if (mountedRef.current) setCancellingId(null);
    }
  };

  return (
    <div className="min-h-screen">
      <Navbar />
      <main className="mx-auto max-w-4xl px-4 py-8">
        <div className="mb-6 flex flex-wrap items-start justify-between gap-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div>
            <div className="mb-2 inline-flex items-center gap-1.5 rounded-full bg-brand-50 px-3 py-1 text-xs font-semibold text-brand-700 dark:bg-brand-950/60 dark:text-brand-300">
              <UserIcon className="h-3.5 w-3.5" />
              <span>{fullName ? `${fullName} · ${email ?? ""}` : email ?? "Signed-in member"}</span>
            </div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
              Your Orders
            </h1>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Showing order history strictly for this member account.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void fetchOrders(true)}
            disabled={refreshing || loading}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>

        {error && (
          <div className="mb-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {loading && orders.length === 0 ? (
          <div className="space-y-3">
            <div className="shimmer-line h-24 animate-shimmer rounded-2xl bg-white dark:bg-slate-900" />
            <div className="shimmer-line h-24 animate-shimmer rounded-2xl bg-white dark:bg-slate-900" />
          </div>
        ) : orders.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-slate-300 bg-white p-10 text-center dark:border-slate-700 dark:bg-slate-900">
            <ReceiptText className="mx-auto mb-3 h-8 w-8 text-slate-400" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              No orders yet
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Orders placed by {fullName || email || "your account"} will appear here.
            </p>
            <Link
              href="/chat"
              className="mt-4 inline-flex items-center justify-center rounded-xl bg-brand-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-brand-700"
            >
              Start Ordering in Chat
            </Link>
          </div>
        ) : (
          <div className="space-y-3">
            {orders.map((order) => {
              const canCancel = CANCELLABLE_ORDER_STATUSES.has(order.status);
              const itemCount = order.items.reduce((sum, i) => sum + i.quantity, 0);
              return (
                <div
                  key={order.order_id}
                  className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-brand-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-brand-800"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-slate-900 dark:text-white">
                          #{order.order_id.slice(0, 8)}
                        </span>
                        <span
                          className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${statusBadgeClass(order.status)}`}
                        >
                          {order.status.replaceAll("_", " ")}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                        Restaurant {order.restaurant_id} · {itemCount} item{itemCount === 1 ? "" : "s"} ·{" "}
                        {new Date(order.created_at).toLocaleString()}
                      </p>
                    </div>

                    <div className="text-right">
                      <p className="text-base font-bold text-slate-900 dark:text-white">
                        ₹{order.total.toFixed(2)}
                      </p>
                      {order.estimated_eta_minutes != null && (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          ETA {order.estimated_eta_minutes} min
                        </p>
                      )}
                    </div>
                  </div>

                  <p className="mt-3 truncate text-xs text-slate-700 dark:text-slate-300">
                    {order.items.map((item) => `${item.quantity}× ${item.dish_name}`).join(", ")}
                  </p>

                  <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                    {canCancel && (
                      <button
                        type="button"
                        disabled={cancellingId === order.order_id}
                        onClick={() => void handleCancel(order.order_id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 transition hover:bg-red-100 disabled:opacity-50 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300"
                      >
                        {cancellingId === order.order_id && (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        )}
                        Cancel Order
                      </button>
                    )}
                    <Link
                      href={`/orders/${encodeURIComponent(order.order_id)}`}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                    >
                      Order Details
                      <ChevronRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}

export default function OrdersPage() {
  const router = useRouter();
  const { token, hydrated, memberKey, sessionEpoch } = useAuth();

  useEffect(() => {
    if (hydrated && !token) {
      router.replace("/login");
    }
  }, [hydrated, token, router]);

  if (!hydrated || !token) {
    return (
      <div className="min-h-screen">
        <Navbar />
        <main className="mx-auto max-w-4xl px-4 py-12 text-center text-sm text-slate-500 dark:text-slate-400">
          {hydrated ? "Redirecting to sign in..." : "Loading your session..."}
        </main>
      </div>
    );
  }

  return <OrdersWorkspace key={`${memberKey ?? "session"}-${sessionEpoch}`} />;
}
