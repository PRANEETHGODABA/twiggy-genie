"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  CheckCircle2,
  ChevronRight,
  Loader2,
  Plus,
  ReceiptText,
  Save,
  User as UserIcon,
  X,
} from "lucide-react";
import {
  ApiError,
  isAbortError,
  listOrders,
  readUserCache,
  updateProfile,
  writeUserCache,
} from "@/lib/api";
import { CITIES, COMMON_ALLERGENS, DIET_OPTIONS } from "@/lib/constants";
import type { DietOption, Order } from "@/lib/types";
import { useAuth } from "@/components/AuthProvider";
import { Navbar } from "@/components/Navbar";

function ProfileWorkspace() {
  const {
    token,
    userId,
    email,
    fullName,
    memberKey,
    profile,
    setProfile,
    refreshProfile,
    createRequestController,
  } = useAuth();

  const [city, setCity] = useState<string>(profile?.city || CITIES[0]);
  const [address, setAddress] = useState(profile?.address || "");
  const [diet, setDiet] = useState<DietOption>((profile?.diet as DietOption) || "veg");
  const [allergens, setAllergens] = useState<string[]>(profile?.allergens || []);
  const [customAllergen, setCustomAllergen] = useState("");
  const [budget, setBudget] = useState(profile?.budget != null ? String(profile.budget) : "");
  const [loading, setLoading] = useState(!profile);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [recentOrders, setRecentOrders] = useState<Order[]>([]);
  const [ordersLoading, setOrdersLoading] = useState(true);
  const [ordersError, setOrdersError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!token || !memberKey) return;

    const { controller: profileCtrl, cleanup: cleanupProfile } = createRequestController();
    refreshProfile(profileCtrl.signal)
      .then((p) => {
        if (profileCtrl.signal.aborted || !mountedRef.current || !p) return;
        setCity(p.city || CITIES[0]);
        setAddress(p.address || "");
        setDiet((p.diet as DietOption) || "veg");
        setAllergens(p.allergens || []);
        setBudget(p.budget != null ? String(p.budget) : "");
      })
      .catch((err) => {
        if (isAbortError(err) || !mountedRef.current) return;
        setError(err instanceof ApiError ? err.message : "Failed to load profile.");
      })
      .finally(() => {
        cleanupProfile();
        if (mountedRef.current) setLoading(false);
      });

    const cachedOrders = readUserCache<Order[]>(memberKey, "orders");
    if (Array.isArray(cachedOrders)) {
      const scoped = userId
        ? cachedOrders.filter((o) => !o.user_id || o.user_id === userId)
        : cachedOrders;
      setRecentOrders(scoped.slice(0, 5));
    }

    const { controller: ordersCtrl, cleanup: cleanupOrders } = createRequestController();
    listOrders(token, ordersCtrl.signal)
      .then((res) => {
        if (ordersCtrl.signal.aborted || !mountedRef.current) return;
        const scoped = userId
          ? res.orders.filter((o) => !o.user_id || o.user_id === userId)
          : res.orders;
        writeUserCache(memberKey, "orders", scoped);
        setRecentOrders(scoped.slice(0, 5));
      })
      .catch((err) => {
        if (isAbortError(err) || !mountedRef.current) return;
        setOrdersError(err instanceof ApiError ? err.message : "Failed to load recent orders.");
      })
      .finally(() => {
        cleanupOrders();
        if (mountedRef.current) setOrdersLoading(false);
      });

    return () => {
      profileCtrl.abort();
      cleanupProfile();
      ordersCtrl.abort();
      cleanupOrders();
    };
  }, [token, memberKey, userId, refreshProfile, createRequestController]);

  const toggleAllergen = (item: string) => {
    setAllergens((prev) =>
      prev.includes(item) ? prev.filter((a) => a !== item) : [...prev, item]
    );
  };

  const addCustomAllergen = () => {
    const cleaned = customAllergen.trim().toLowerCase();
    if (!cleaned) return;
    if (!allergens.includes(cleaned)) {
      setAllergens((prev) => [...prev, cleaned]);
    }
    setCustomAllergen("");
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setError(null);
    setToast(null);
    setSaving(true);
    const { controller, cleanup } = createRequestController();
    try {
      const parsedBudget = budget.trim() ? Number(budget) : null;
      const updated = await updateProfile(
        {
          city,
          address: address.trim() || null,
          diet,
          allergens,
          budget: parsedBudget !== null && !Number.isNaN(parsedBudget) ? parsedBudget : null,
        },
        token,
        controller.signal
      );
      if (controller.signal.aborted || !mountedRef.current) return;
      setProfile(updated);
      setToast("Preferences saved. Future Genie searches and guardrails updated.");
      window.setTimeout(() => {
        if (mountedRef.current) setToast(null);
      }, 4000);
    } catch (err) {
      if (isAbortError(err) || !mountedRef.current) return;
      setError(err instanceof ApiError ? err.message : "Failed to save profile.");
    } finally {
      cleanup();
      if (mountedRef.current) setSaving(false);
    }
  };

  const customChips = allergens.filter(
    (a) => !(COMMON_ALLERGENS as readonly string[]).includes(a)
  );

  return (
    <div className="min-h-screen">
      <Navbar />
      <main className="mx-auto max-w-2xl space-y-6 px-4 py-8">
        <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-8">
          <div className="mb-3 inline-flex items-center gap-1.5 rounded-full bg-brand-50 px-3 py-1 text-xs font-semibold text-brand-700 dark:bg-brand-950/60 dark:text-brand-300">
            <UserIcon className="h-3.5 w-3.5" />
            <span>{fullName ? `${fullName} · ${email ?? ""}` : email ?? "Signed-in member"}</span>
          </div>

          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            Profile &amp; Safety Preferences
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Changing diet or allergens automatically invalidates any pending order confirmation.
          </p>

          {toast && (
            <div className="mt-4 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs font-medium text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{toast}</span>
            </div>
          )}

          {error && (
            <div className="mt-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {loading ? (
            <div className="mt-6 space-y-3">
              <div className="shimmer-line h-10 animate-shimmer rounded-xl" />
              <div className="shimmer-line h-20 animate-shimmer rounded-xl" />
              <div className="shimmer-line h-10 animate-shimmer rounded-xl" />
            </div>
          ) : (
            <form onSubmit={handleSave} className="mt-6 space-y-5">
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    City
                  </label>
                  <select
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-brand-500 focus:bg-white focus:ring-2 focus:ring-brand-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  >
                    {CITIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Default budget (₹)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={50}
                    value={budget}
                    onChange={(e) => setBudget(e.target.value)}
                    placeholder="No limit"
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-brand-500 focus:bg-white focus:ring-2 focus:ring-brand-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Delivery address (optional)
                </label>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="Indiranagar, 100 Feet Road"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-brand-500 focus:bg-white focus:ring-2 focus:ring-brand-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Dietary preference
                </label>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {DIET_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setDiet(opt.value)}
                      className={`rounded-xl border px-3 py-2 text-left transition ${
                        diet === opt.value
                          ? "border-brand-500 bg-brand-50 text-brand-800 dark:bg-brand-950/60 dark:text-brand-200"
                          : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300"
                      }`}
                    >
                      <div className="text-xs font-semibold">{opt.label}</div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">
                        {opt.hint}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Allergens to strictly avoid
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {COMMON_ALLERGENS.map((item) => {
                    const selected = allergens.includes(item);
                    return (
                      <button
                        key={item}
                        type="button"
                        onClick={() => toggleAllergen(item)}
                        className={`rounded-full border px-3 py-1 text-xs font-medium capitalize transition ${
                          selected
                            ? "border-red-400 bg-red-50 text-red-700 dark:border-red-700 dark:bg-red-950/60 dark:text-red-300"
                            : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300"
                        }`}
                      >
                        {item.replace("_", " ")}
                      </button>
                    );
                  })}
                  {customChips.map((item) => (
                    <button
                      key={item}
                      type="button"
                      onClick={() => toggleAllergen(item)}
                      className="inline-flex items-center gap-1 rounded-full border border-red-400 bg-red-50 px-3 py-1 text-xs font-medium capitalize text-red-700 dark:border-red-700 dark:bg-red-950/60 dark:text-red-300"
                    >
                      {item}
                      <X className="h-3 w-3" />
                    </button>
                  ))}
                </div>
                <div className="mt-2 flex gap-2">
                  <input
                    type="text"
                    value={customAllergen}
                    onChange={(e) => setCustomAllergen(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addCustomAllergen();
                      }
                    }}
                    placeholder="Add custom allergen"
                    className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs outline-none focus:border-brand-500 focus:bg-white dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                  <button
                    type="button"
                    onClick={addCustomAllergen}
                    className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={saving}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-700 disabled:opacity-50"
              >
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                Save Preferences
              </button>
            </form>
          )}
        </div>

        {/* Member-scoped Recent Orders */}
        <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-8">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ReceiptText className="h-4 w-4 text-brand-500" />
              <h2 className="text-base font-bold tracking-tight text-slate-900 dark:text-white">
                Recent Orders
              </h2>
            </div>
            <Link
              href="/orders"
              className="text-xs font-semibold text-brand-600 hover:underline dark:text-brand-400"
            >
              View all
            </Link>
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Recent orders placed under {fullName || email || "your account"}.
          </p>

          {ordersError && (
            <div className="mt-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{ordersError}</span>
            </div>
          )}

          {ordersLoading && recentOrders.length === 0 ? (
            <div className="mt-4 space-y-2">
              <div className="shimmer-line h-12 animate-shimmer rounded-xl" />
              <div className="shimmer-line h-12 animate-shimmer rounded-xl" />
            </div>
          ) : recentOrders.length === 0 ? (
            <p className="mt-4 text-xs text-slate-500 dark:text-slate-400">
              No orders yet for this account.
            </p>
          ) : (
            <ul className="mt-4 divide-y divide-slate-100 dark:divide-slate-800">
              {recentOrders.map((order) => (
                <li key={order.order_id} className="py-3">
                  <Link
                    href={`/orders/${encodeURIComponent(order.order_id)}`}
                    className="flex items-center justify-between gap-3 rounded-xl p-1.5 transition hover:bg-slate-50 dark:hover:bg-slate-800/60"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-slate-900 dark:text-white">
                          #{order.order_id.slice(0, 8)}
                        </span>
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                          {order.status.replaceAll("_", " ")}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                        {order.items.map((i) => `${i.quantity}× ${i.dish_name}`).join(", ")}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="text-xs font-semibold text-slate-900 dark:text-white">
                        ₹{order.total.toFixed(2)}
                      </span>
                      <ChevronRight className="h-4 w-4 text-slate-400" />
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
    </div>
  );
}

export default function ProfilePage() {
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
        <main className="mx-auto max-w-2xl px-4 py-12 text-center text-sm text-slate-500 dark:text-slate-400">
          {hydrated ? "Redirecting to sign in..." : "Loading your session..."}
        </main>
      </div>
    );
  }

  return <ProfileWorkspace key={`${memberKey ?? "session"}-${sessionEpoch}`} />;
}
