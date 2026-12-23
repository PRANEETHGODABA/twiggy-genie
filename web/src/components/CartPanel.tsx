"use client";

import { Clock, ShoppingBag, Store } from "lucide-react";
import type { Cart } from "@/lib/types";

export function CartPanel({ cart }: { cart: Cart | null }) {
  const hasItems = Boolean(cart && cart.items && cart.items.length > 0);
  const itemCount = hasItems
    ? cart!.items.reduce((sum, item) => sum + item.quantity, 0)
    : 0;

  return (
    <div className="apple-card rounded-3xl p-5">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <ShoppingBag className="h-4 w-4 text-brand-500" />
          <h2 className="text-[14px] font-semibold tracking-[-0.01em] text-slate-900 dark:text-white">
            Your Cart
          </h2>
        </div>
        {hasItems && (
          <span className="tabular-nums rounded-full bg-brand-50 px-2.5 py-0.5 text-[11px] font-semibold text-brand-700 dark:bg-brand-950/60 dark:text-brand-300">
            {itemCount} {itemCount === 1 ? "item" : "items"}
          </span>
        )}
      </div>

      {!hasItems ? (
        <p className="apple-text-secondary mt-3 text-[13px] leading-relaxed">
          Your cart is empty. Ask Genie to find dishes and add them here.
        </p>
      ) : (
        <>
          {cart!.restaurant_name && (
            <div className="apple-surface-subtle mt-3.5 flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-200">
              <Store className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              <span className="truncate">{cart!.restaurant_name}</span>
            </div>
          )}

          <ul className="apple-hairline mt-3 divide-y text-[13px]">
            {cart!.items.map((item) => (
              <li key={item.dish_id} className="flex items-start justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <p className="truncate font-medium text-slate-900 dark:text-slate-100">
                    {item.name}
                  </p>
                  <p className="apple-text-secondary tabular-nums text-[11px]">
                    {item.quantity} × ₹{item.unit_price.toFixed(2)}
                  </p>
                </div>
                <span className="tabular-nums shrink-0 font-semibold text-slate-900 dark:text-white">
                  ₹{item.line_total.toFixed(2)}
                </span>
              </li>
            ))}
          </ul>

          <div className="apple-hairline mt-3 space-y-1.5 border-t pt-3">
            <div className="flex items-center justify-between text-sm font-semibold text-slate-900 dark:text-white">
              <span>Subtotal</span>
              <span className="tabular-nums">
                ₹{(cart!.subtotal ?? cart!.total).toFixed(2)}
              </span>
            </div>
            {cart!.estimated_eta_minutes != null && (
              <p className="apple-text-secondary tabular-nums flex items-center gap-1.5 text-[11px]">
                <Clock className="h-3 w-3" />
                Est. delivery: {cart!.estimated_eta_minutes} min
              </p>
            )}
          </div>
        </>
      )}
    </div>
  );
}
