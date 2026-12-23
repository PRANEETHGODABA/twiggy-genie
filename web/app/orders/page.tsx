"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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

type FilterKey = "all" | "active" | "delivered" | "cancelled";

const FILTER_TABS: { key: FilterKey; label: string }[] = [
  { key: "all", label: "All" },
  { key: "active", label: "Active" },
  { key: "delivered", label: "Delivered" },
  { key: "cancelled", label: "Cancelled" },
];

function matchesFilter(order: Order, filter: FilterKey): boolean {
  if (filter === "all") return true;
  if (filter === "delivered") return order.status === "DELIVERED";
  if (filter === "cancelled") return order.status === "CANCELLED";
  return order.status !== "DELIVERED" && order.status !== "CANCELLED";
}

function statusBadgeClass(status: string): string {
  switch (status) {
    case "DELIVERED":
      return "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300";
    case "CANCELLED":
      return "bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300";
    case "PREPARING":
    case "OUT_FOR_DELIVERY":
      return "bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300";
    default:
      return "bg-brand-50 text-brand-700 dark:bg-brand-950/60 dark:text-brand-300";
  }
}

function OrdersWorkspace() {
  const { token, userId, email, fullName, memberKey, createRequestController } = useAuth();

  const [orders, setOrders] = useState<Order[]>([]);
  const [filter, setFilter] = useState<FilterKey>("all");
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

  const counts = useMemo(
    () => ({
      all: orders.length,
      active: orders.filter((o) => matchesFilter(o, "active")).length,
      delivered: orders.filter((o) => matchesFilter(o, "delivered")).length,
      cancelled: orders.filter((o) => matchesFilter(o, "cancelled")).length,
    }),
    [orders]
  );

  const visibleOrders = useMemo(
    () => orders.filter((o) => matchesFilter(o, filter)),
    [orders, filter]
  );

  return (
    <div className="min-h-screen">
      <Navbar />
      <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6 sm:py-10">
        <div className="apple-card mb-6 rounded-3xl p-6 sm:p-7">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="mb-3 inline-flex items-center gap-1.5 rounded-full bg-brand-50 px-3 py-1 text-xs font-semibold text-brand-700 dark:bg-brand-950/60 dark:text-brand-300">
                <UserIcon className="h-3.5 w-3.5" />
                <span>{fullName ? `${fullName} · ${email ?? ""}` : email ?? "Signed-in member"}</span>
              </div>
              <div className="flex items-baseline gap-2.5">
                <h1 className="text-2xl font-semibold tracking-[-0.02em] text-slate-900 dark:text-white">
                  Your Orders
                </h1>
                <span className="apple-text-secondary tabular-nums text-sm font-medium">
                  ({orders.length})
                </span>
              </div>
              <p className="apple-text-secondary mt-1 text-[13px]">
                Order history strictly scoped to your member account.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void fetchOrders(true)}
              disabled={refreshing || loading}
              className="apple-btn apple-surface-subtle inline-flex min-h-[40px] items-center gap-1.5 rounded-full px-4 text-xs font-semibold text-slate-700 hover:bg-slate-200/80 disabled:opacity-50 dark:text-slate-200 dark:hover:bg-slate-700/80"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
              Refresh
            </button>
          </div>

          {/* Apple-style segmented pill filter bar */}
          <div
            role="tablist"
            aria-label="Filter orders by status"
            className="apple-surface-subtle mt-5 inline-flex w-full flex-wrap gap-1 rounded-full p-1 sm:w-auto"
          >
            {FILTER_TABS.map((tab) => {
              const active = filter === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setFilter(tab.key)}
                  className={`apple-btn flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-full px-4 text-xs font-semibold sm:flex-none ${
                    active
                      ? "bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-white"
                      : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`tabular-nums rounded-full px-1.5 py-0.5 text-[10px] ${
                      active
                        ? "bg-brand-50 text-brand-700 dark:bg-brand-950/60 dark:text-brand-300"
                        : "text-slate-400 dark:text-slate-500"
                    }`}
                  >
                    {counts[tab.key]}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {error && (
          <div className="apple-enter mb-4 flex items-start gap-2.5 rounded-2xl border border-red-200/80 bg-red-50 px-4 py-3 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {loading && orders.length === 0 ? (
          <div className="space-y-3">
            <div className="shimmer-line h-28 animate-shimmer rounded-3xl" />
            <div className="shimmer-line h-28 animate-shimmer rounded-3xl" />
          </div>
        ) : visibleOrders.length === 0 ? (
          <div className="apple-card rounded-3xl p-12 text-center">
            <ReceiptText className="mx-auto mb-3 h-8 w-8 text-slate-400" />
            <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-slate-900 dark:text-white">
              {orders.length === 0 ? "No orders yet" : `No ${filter} orders`}
            </h2>
            <p className="apple-text-secondary mt-1.5 text-[13px]">
              {orders.length === 0
                ? `Orders placed by ${fullName || email || "your account"} will appear here.`
                : "Try switching to another filter tab to see your other orders."}
            </p>
            {orders.length === 0 && (
              <Link
                href="/chat"
                className="apple-btn mt-5 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-brand-600 px-5 text-xs font-semibold text-white shadow-sm hover:bg-brand-700"
              >
                Start Ordering in Chat
              </Link>
            )}
          </div>
        ) : (
          <div className="space-y-3.5">
            {visibleOrders.map((order) => {
              const canCancel = CANCELLABLE_ORDER_STATUSES.has(order.status);
              const itemCount = order.items.reduce((sum, i) => sum + i.quantity, 0);
              return (
                <article
                  key={order.order_id}
                  className="apple-card apple-enter rounded-3xl p-5 transition-all duration-150 ease-apple hover:-translate-y-0.5 sm:p-6"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="tabular-nums font-mono text-[13px] font-semibold text-slate-900 dark:text-white">
                          #{order.order_id.slice(0, 8)}
                        </span>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${statusBadgeClass(order.status)}`}
                        >
                          {order.status.replaceAll("_", " ")}
                        </span>
                      </div>
                      <p className="apple-text-secondary tabular-nums mt-1.5 text-xs">
                        Restaurant {order.restaurant_id} · {itemCount} item{itemCount === 1 ? "" : "s"} ·{" "}
                        {new Date(order.created_at).toLocaleString()}
                      </p>
                    </div>

                    <div className="text-right">
                      <p className="tabular-nums text-[17px] font-semibold tracking-[-0.01em] text-slate-900 dark:text-white">
                        ₹{order.total.toFixed(2)}
                      </p>
                      {order.estimated_eta_minutes != null && (
                        <p className="apple-text-secondary tabular-nums text-[11px]">
                          ETA {order.estimated_eta_minutes} min
                        </p>
                      )}
                    </div>
                  </div>

                  <p className="mt-3.5 truncate text-[13px] text-slate-700 dark:text-slate-300">
                    {order.items.map((item) => `${item.quantity}× ${item.dish_name}`).join(", ")}
                  </p>

                  <div className="apple-hairline mt-4 flex flex-wrap items-center justify-end gap-2 border-t pt-3.5">
                    {canCancel && (
                      <button
                        type="button"
                        disabled={cancellingId === order.order_id}
                        onClick={() => void handleCancel(order.order_id)}
                        className="apple-btn inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-red-200/80 bg-red-50 px-3.5 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
                      >
                        {cancellingId === order.order_id && (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        )}
                        Cancel Order
                      </button>
                    )}
                    <Link
                      href={`/orders/${encodeURIComponent(order.order_id)}`}
                      className="apple-btn apple-surface-subtle inline-flex min-h-[40px] items-center gap-1 rounded-xl px-4 text-xs font-semibold text-slate-800 hover:bg-slate-200/80 dark:text-slate-100 dark:hover:bg-slate-700/80"
                    >
                      Order Details
                      <ChevronRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                </article>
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
        <main className="apple-text-secondary mx-auto max-w-4xl px-4 py-12 text-center text-sm">
          {hydrated ? "Redirecting to sign in..." : "Loading your session..."}
        </main>
      </div>
    );
  }

  return <OrdersWorkspace key={`${memberKey ?? "session"}-${sessionEpoch}`} />;
}
