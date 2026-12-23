"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { AlertCircle, ArrowLeft, MapPin, User as UserIcon } from "lucide-react";
import { ApiError, cancelOrder, getOrder, isAbortError } from "@/lib/api";
import type { Order } from "@/lib/types";
import { useAuth } from "@/components/AuthProvider";
import { Navbar } from "@/components/Navbar";
import { OrderTrackingPanel } from "@/components/OrderTrackingPanel";

function OrderDetailsWorkspace({ orderId }: { orderId: string }) {
  const { token, userId, email, fullName, createRequestController } = useAuth();

  const [order, setOrder] = useState<Order | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadOrder = useCallback(
    async (isRefresh = false) => {
      if (!token) return;
      if (isRefresh) setRefreshing(true);
      setError(null);
      const { controller, cleanup } = createRequestController();
      try {
        const fetched = await getOrder(orderId, token, controller.signal);
        if (controller.signal.aborted || !mountedRef.current) return;
        if (fetched.user_id && userId && fetched.user_id !== userId) {
          setOrder(null);
          setError("This order does not belong to your signed-in account.");
          return;
        }
        setOrder(fetched);
      } catch (err) {
        if (isAbortError(err) || !mountedRef.current) return;
        setOrder(null);
        if (err instanceof ApiError && err.status === 404) {
          setError("Order not found for your account.");
        } else {
          setError(err instanceof ApiError ? err.message : "Failed to load order details.");
        }
      } finally {
        cleanup();
        if (mountedRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [orderId, token, userId, createRequestController]
  );

  useEffect(() => {
    void loadOrder(false);
  }, [loadOrder]);

  const handleCancel = async () => {
    if (!order || !token) return;
    setCancelling(true);
    setError(null);
    const { controller, cleanup } = createRequestController();
    try {
      const updated = await cancelOrder(order.order_id, undefined, token, controller.signal);
      if (controller.signal.aborted || !mountedRef.current) return;
      setOrder(updated);
    } catch (err) {
      if (isAbortError(err) || !mountedRef.current) return;
      setError(err instanceof ApiError ? err.message : "Unable to cancel order.");
    } finally {
      cleanup();
      if (mountedRef.current) setCancelling(false);
    }
  };

  return (
    <div className="min-h-screen">
      <Navbar />
      <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6 sm:py-10">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <Link
            href="/orders"
            className="apple-btn apple-surface-subtle inline-flex min-h-[38px] items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-200/80 dark:text-slate-200 dark:hover:bg-slate-700/80"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Orders
          </Link>
          {(fullName || email) && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-50 px-3 py-1 text-xs font-semibold text-brand-700 dark:bg-brand-950/60 dark:text-brand-300">
              <UserIcon className="h-3.5 w-3.5" />
              {fullName ? `${fullName} · ${email ?? ""}` : email}
            </span>
          )}
        </div>

        {error && (
          <div className="apple-enter mb-4 flex items-start gap-2.5 rounded-2xl border border-red-200/80 bg-red-50 px-4 py-3 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {loading ? (
          <div className="space-y-3.5">
            <div className="shimmer-line h-36 animate-shimmer rounded-3xl" />
            <div className="shimmer-line h-52 animate-shimmer rounded-3xl" />
          </div>
        ) : order ? (
          <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_330px]">
            <section className="apple-card apple-enter rounded-3xl p-6 sm:p-7">
              <div className="apple-hairline flex flex-wrap items-start justify-between gap-3 border-b pb-5">
                <div>
                  <p className="apple-text-secondary text-[11px] font-semibold uppercase tracking-wider">
                    Order Receipt
                  </p>
                  <h1 className="tabular-nums mt-0.5 font-mono text-2xl font-semibold tracking-[-0.02em] text-slate-900 dark:text-white">
                    #{order.order_id.slice(0, 8)}
                  </h1>
                  <p className="apple-text-secondary mt-1 text-xs">
                    ID: <span className="tabular-nums font-mono">{order.order_id}</span>
                  </p>
                </div>
                <div className="apple-text-secondary text-right text-xs">
                  <p className="font-medium text-slate-700 dark:text-slate-200">
                    Restaurant {order.restaurant_id}
                  </p>
                  <p className="tabular-nums mt-0.5">
                    {new Date(order.created_at).toLocaleString()}
                  </p>
                </div>
              </div>

              {order.delivery_address && (
                <div className="apple-surface-subtle mt-5 flex items-start gap-2.5 rounded-2xl p-3.5 text-[13px] text-slate-700 dark:text-slate-200">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-brand-500" />
                  <span>{order.delivery_address}</span>
                </div>
              )}

              <h2 className="apple-text-secondary mt-6 text-[11px] font-semibold uppercase tracking-wider">
                Items
              </h2>
              <ul className="apple-hairline mt-2 divide-y text-[14px]">
                {order.items.map((item) => (
                  <li
                    key={`${item.dish_id}-${item.dish_name}`}
                    className="flex items-center justify-between gap-3 py-3.5"
                  >
                    <div>
                      <p className="font-medium text-slate-900 dark:text-white">{item.dish_name}</p>
                      <p className="apple-text-secondary tabular-nums text-xs">
                        Qty {item.quantity} × ₹{item.unit_price.toFixed(2)}
                      </p>
                    </div>
                    <span className="tabular-nums font-semibold text-slate-900 dark:text-white">
                      ₹{item.line_total.toFixed(2)}
                    </span>
                  </li>
                ))}
              </ul>

              <div className="apple-hairline mt-4 space-y-1.5 border-t pt-4 text-[13px]">
                <div className="apple-text-secondary flex justify-between">
                  <span>Subtotal</span>
                  <span className="tabular-nums">₹{order.subtotal.toFixed(2)}</span>
                </div>
                <div className="apple-text-secondary flex justify-between">
                  <span>Delivery fee</span>
                  <span className="tabular-nums">₹{order.delivery_fee.toFixed(2)}</span>
                </div>
                <div className="flex justify-between pt-2 text-[17px] font-semibold text-slate-900 dark:text-white">
                  <span>Total</span>
                  <span className="tabular-nums">₹{order.total.toFixed(2)}</span>
                </div>
              </div>
            </section>

            <aside>
              <OrderTrackingPanel
                order={order}
                refreshing={refreshing}
                cancelling={cancelling}
                onRefresh={() => void loadOrder(true)}
                onCancel={() => void handleCancel()}
              />
            </aside>
          </div>
        ) : null}
      </main>
    </div>
  );
}

export default function OrderDetailsPage() {
  const router = useRouter();
  const params = useParams<{ orderId: string }>();
  const rawOrderId = params?.orderId ?? "";
  const orderId = decodeURIComponent(rawOrderId);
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

  return (
    <OrderDetailsWorkspace
      key={`${memberKey ?? "session"}-${sessionEpoch}-${orderId}`}
      orderId={orderId}
    />
  );
}
