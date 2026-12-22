"use client";

import { Clock, ShoppingBag, Store } from "lucide-react";
import type { Cart } from "@/lib/types";

export function CartPanel({ cart }: { cart: Cart | null }) {
  const hasItems = Boolean(cart && cart.items && cart.items.length > 0);

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <ShoppingBag className="h-4 w-4 text-brand-500" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Your Cart</h2>
        </div>
        {hasItems && (
          <span className="rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-semibold text-brand-700 dark:bg-brand-950/60 dark:text-brand-300">
            {cart!.items.reduce((sum, item) => sum + item.quantity, 0)} items
          </span>
        )}
      </div>

      {!hasItems ? (
        <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
          Your cart is empty. Ask Genie to find dishes and add them here.
        </p>
      ) : (
        <>
          {cart!.restaurant_name && (
            <div className="mt-3 flex items-center gap-1.5 rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:bg-slate-800/80 dark:text-slate-200">
              <Store className="h-3.5 w-3.5 text-slate-400" />
              <span className="truncate">{cart!.restaurant_name}</span>
            </div>
          )}

          <ul className="mt-3 divide-y divide-slate-100 text-xs dark:divide-slate-800">
            {cart!.items.map((item) => (
              <li key={item.dish_id} className="flex items-center justify-between py-2">
                <div className="min-w-0 pr-2">
                  <p className="truncate font-medium text-slate-800 dark:text-slate-100">
                    {item.name}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Qty {item.quantity} × ₹{item.unit_price.toFixed(2)}
                  </p>
                </div>
                <span className="shrink-0 font-semibold text-slate-900 dark:text-white">
                  ₹{item.line_total.toFixed(2)}
                </span>
              </li>
            ))}
          </ul>

          <div className="mt-3 space-y-1 border-t border-slate-200 pt-2.5 text-xs dark:border-slate-800">
            <div className="flex items-center justify-between text-sm font-semibold text-slate-900 dark:text-white">
              <span>Subtotal</span>
              <span>₹{(cart!.subtotal ?? cart!.total).toFixed(2)}</span>
            </div>
            {cart!.estimated_eta_minutes != null && (
              <p className="flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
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
