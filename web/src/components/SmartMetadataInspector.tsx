"use client";

import { useEffect, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  Pencil,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from "lucide-react";
import type {
  MetadataPatchPayload,
  MetadataPatchResponse,
  MetadataSource,
  SmartMetadata,
} from "@/lib/types";

interface SmartMetadataInspectorProps {
  metadata: SmartMetadata | null;
  sessionId: string | null;
  syncedNotice: boolean;
  onSavePatch: (payload: MetadataPatchPayload) => Promise<MetadataPatchResponse>;
}

const SOURCE_META: Record<MetadataSource, { label: string; className: string }> = {
  message: {
    label: "MESSAGE",
    className: "bg-brand-50 text-brand-700 dark:bg-brand-950/60 dark:text-brand-300",
  },
  user_edit: {
    label: "EDITED",
    className: "bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300",
  },
  conversation: {
    label: "CONVERSATION",
    className: "bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300",
  },
  profile: {
    label: "PROFILE",
    className: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300",
  },
  inferred: {
    label: "INFERRED",
    className: "bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300",
  },
  default: {
    label: "DEFAULT",
    className: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300",
  },
  unknown: {
    label: "UNKNOWN",
    className: "bg-slate-100 text-slate-500 dark:bg-slate-800/80 dark:text-slate-400",
  },
};

function SourceBadge({ source }: { source: MetadataSource }) {
  const info = SOURCE_META[source] ?? SOURCE_META.unknown;
  return (
    <span
      className={`inline-flex items-center rounded-full px-1.5 py-0.5 text-[9px] font-semibold tracking-wide ${info.className}`}
    >
      {info.label}
    </span>
  );
}

function formatVal(val: unknown): string {
  if (val === null || val === undefined || val === "") return "unknown";
  if (Array.isArray(val)) return val.length ? val.join(", ") : "none";
  if (typeof val === "boolean") return val ? "Yes" : "No";
  return String(val);
}

function MetadataRow({
  label,
  value,
  source,
  tabular,
}: {
  label: string;
  value: string;
  source: MetadataSource;
  tabular?: boolean;
}) {
  return (
    <div className="flex items-start justify-between gap-2 py-1.5 text-xs">
      <span className="apple-text-secondary shrink-0">{label}</span>
      <div className="flex min-w-0 flex-col items-end gap-0.5 text-right">
        <span
          className={`break-words font-medium text-slate-900 dark:text-slate-100 ${
            tabular ? "tabular-nums" : ""
          }`}
        >
          {value}
        </span>
        <SourceBadge source={source} />
      </div>
    </div>
  );
}

export function SmartMetadataInspector({
  metadata,
  sessionId,
  syncedNotice,
  onSavePatch,
}: SmartMetadataInspectorProps) {
  const [expanded, setExpanded] = useState(false);
  const [editing, setEditing] = useState(false);

  const [diet, setDiet] = useState<string>("");
  const [cuisines, setCuisines] = useState("");
  const [budget, setBudget] = useState("");
  const [spice, setSpice] = useState<string>("");
  const [servingCount, setServingCount] = useState("");
  const [saveToProfile, setSaveToProfile] = useState(false);

  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (!metadata || editing) return;
    setDiet(metadata.food_preferences.diet.value === "unknown" ? "" : metadata.food_preferences.diet.value);
    setCuisines(metadata.food_preferences.cuisine_preferences.value.join(", "));
    setBudget(metadata.budget.budget.value != null ? String(metadata.budget.budget.value) : "");
    setSpice(
      metadata.food_preferences.spice_preference.value === "unknown"
        ? ""
        : metadata.food_preferences.spice_preference.value
    );
    setServingCount(
      metadata.meal_preferences.serving_count.value != null
        ? String(metadata.meal_preferences.serving_count.value)
        : ""
    );
  }, [metadata, editing]);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!sessionId) {
      setEditError("Send a message first to start a session before editing metadata.");
      return;
    }
    setEditError(null);
    setSaveFeedback(null);

    const payload: MetadataPatchPayload = {
      session_id: sessionId,
      save_to_profile: saveToProfile,
    };
    if (diet) {
      payload.diet = diet as "veg" | "nonveg" | "jain" | "eggetarian";
    }
    const parsedCuisines = cuisines
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (parsedCuisines.length > 0 || (metadata?.food_preferences.cuisine_preferences.value.length ?? 0) > 0) {
      payload.cuisine_preferences = parsedCuisines;
    }
    if (budget.trim()) {
      const num = Number(budget);
      if (Number.isNaN(num) || num < 0) {
        setEditError("Budget must be a non-negative number.");
        return;
      }
      payload.budget = num;
    }
    if (spice) {
      payload.spice_preference = spice as "mild" | "medium" | "hot" | "very_hot" | "unknown";
    }
    if (servingCount.trim()) {
      const num = Number(servingCount);
      if (!Number.isInteger(num) || num < 1 || num > 50) {
        setEditError("Serving count must be a whole number between 1 and 50.");
        return;
      }
      payload.serving_count = num;
    }

    setSaving(true);
    try {
      const res = await onSavePatch(payload);
      const parts: string[] = [];
      if (res.saved_to_profile_fields.length > 0) {
        parts.push(`Saved to profile: ${res.saved_to_profile_fields.join(", ")}`);
      }
      if (res.session_only_fields.length > 0) {
        parts.push(`Session only: ${res.session_only_fields.join(", ")}`);
      }
      if (res.confirmations_invalidated) {
        parts.push("Pending preview invalidated — please re-preview.");
      }
      setSaveFeedback(parts.join(" · ") || "Metadata updated.");
      setEditing(false);
      setSaveToProfile(false);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : "Failed to save metadata.");
    } finally {
      setSaving(false);
    }
  };

  const activeFilters = Object.entries(metadata?.search_optimization ?? {}).filter(
    ([, v]) => v !== null && v !== undefined && v !== "" && !(Array.isArray(v) && v.length === 0)
  );
  const diffs = metadata?.conversation_context.updated_requirements ?? [];
  const safetyStatus = metadata?.dietary_safety.allergy_safety_status.value ?? "unknown";

  return (
    <div className="apple-card rounded-3xl p-5">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
        className="apple-btn flex min-h-[44px] w-full items-center justify-between gap-2 text-left"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <SlidersHorizontal className="h-4 w-4 shrink-0 text-brand-500" />
          <div className="min-w-0">
            <h2 className="truncate text-[14px] font-semibold tracking-[-0.01em] text-slate-900 dark:text-white">
              Smart Metadata Inspector
            </h2>
            <p className="apple-text-secondary truncate text-[11px]">
              Real-time understanding of your food preferences
            </p>
          </div>
        </div>
        {expanded ? (
          <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
        ) : (
          <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
        )}
      </button>

      {syncedNotice && (
        <div className="mt-2.5 rounded-xl bg-sky-50 px-3 py-1.5 text-[11px] font-medium text-sky-800 dark:bg-sky-950/50 dark:text-sky-300">
          Session synced from profile
        </div>
      )}

      {saveFeedback && (
        <div className="apple-enter mt-2.5 flex items-start justify-between gap-2 rounded-xl border border-emerald-200/80 bg-emerald-50 px-3 py-2 text-[11px] text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
          <span className="flex items-start gap-1.5">
            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{saveFeedback}</span>
          </span>
          <button
            type="button"
            onClick={() => setSaveFeedback(null)}
            aria-label="Dismiss feedback"
            className="rounded-full p-0.5 opacity-70 hover:opacity-100"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {expanded && (
        <div className="apple-hairline apple-enter mt-3 space-y-4 border-t pt-4">
          {!metadata ? (
            <p className="apple-text-secondary text-xs leading-relaxed">
              Send a message in chat to extract live preferences, dietary safety rules, budget, and delivery details.
            </p>
          ) : (
            <>
              {/* Clarification cue */}
              {metadata.conversation_context.clarification_required &&
                metadata.conversation_context.clarification_question && (
                  <div className="flex items-start gap-2 rounded-xl border border-amber-200/80 bg-amber-50 px-3 py-2 text-[11px] text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{metadata.conversation_context.clarification_question}</span>
                  </div>
                )}

              {/* 1. Food Preferences */}
              <section>
                <div className="mb-1 flex items-center justify-between">
                  <h3 className="apple-text-secondary text-[10px] font-semibold uppercase tracking-wider">
                    Food Preferences
                  </h3>
                  {sessionId && !editing && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditError(null);
                        setEditing(true);
                      }}
                      className="apple-btn inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold text-brand-600 hover:bg-brand-50 dark:text-brand-400 dark:hover:bg-brand-950/50"
                    >
                      <Pencil className="h-3 w-3" />
                      Edit
                    </button>
                  )}
                </div>

                {editing ? (
                  <form onSubmit={handleSave} className="apple-surface-subtle space-y-2.5 rounded-2xl p-3">
                    {editError && (
                      <p className="text-[11px] font-medium text-red-600 dark:text-red-400">
                        {editError}
                      </p>
                    )}

                    <div>
                      <label className="apple-text-secondary mb-1 block text-[10px] font-medium">
                        Diet (supports profile save)
                      </label>
                      <select
                        value={diet}
                        onChange={(e) => setDiet(e.target.value)}
                        className="apple-hairline min-h-[38px] w-full rounded-xl border bg-white px-2.5 text-xs text-slate-900 dark:bg-slate-900 dark:text-white"
                      >
                        <option value="">Unchanged</option>
                        <option value="veg">Vegetarian</option>
                        <option value="eggetarian">Eggetarian</option>
                        <option value="jain">Jain</option>
                        <option value="nonveg">Non-Veg</option>
                      </select>
                    </div>

                    <div>
                      <label className="apple-text-secondary mb-1 block text-[10px] font-medium">
                        Budget in ₹ (supports profile save)
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={budget}
                        onChange={(e) => setBudget(e.target.value)}
                        placeholder="e.g. 500"
                        className="apple-hairline tabular-nums min-h-[38px] w-full rounded-xl border bg-white px-2.5 text-xs text-slate-900 dark:bg-slate-900 dark:text-white"
                      />
                    </div>

                    <div>
                      <label className="apple-text-secondary mb-1 block text-[10px] font-medium">
                        Cuisines · <span className="italic">Session only</span>
                      </label>
                      <input
                        type="text"
                        value={cuisines}
                        onChange={(e) => setCuisines(e.target.value)}
                        placeholder="South Indian, Chinese"
                        className="apple-hairline min-h-[38px] w-full rounded-xl border bg-white px-2.5 text-xs text-slate-900 dark:bg-slate-900 dark:text-white"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="apple-text-secondary mb-1 block text-[10px] font-medium">
                          Spice · <span className="italic">Session only</span>
                        </label>
                        <select
                          value={spice}
                          onChange={(e) => setSpice(e.target.value)}
                          className="apple-hairline min-h-[38px] w-full rounded-xl border bg-white px-2 text-xs text-slate-900 dark:bg-slate-900 dark:text-white"
                        >
                          <option value="">Unknown</option>
                          <option value="mild">Mild</option>
                          <option value="medium">Medium</option>
                          <option value="hot">Hot</option>
                          <option value="very_hot">Very Hot</option>
                        </select>
                      </div>
                      <div>
                        <label className="apple-text-secondary mb-1 block text-[10px] font-medium">
                          Servings · <span className="italic">Session only</span>
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={50}
                          value={servingCount}
                          onChange={(e) => setServingCount(e.target.value)}
                          placeholder="2"
                          className="apple-hairline tabular-nums min-h-[38px] w-full rounded-xl border bg-white px-2.5 text-xs text-slate-900 dark:bg-slate-900 dark:text-white"
                        />
                      </div>
                    </div>

                    <label className="flex cursor-pointer items-start gap-2 text-[11px] text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={saveToProfile}
                        onChange={(e) => setSaveToProfile(e.target.checked)}
                        className="mt-0.5 h-3.5 w-3.5 rounded accent-brand-600"
                      />
                      <span>Save supported changes (diet &amp; budget) to permanent profile</span>
                    </label>

                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="submit"
                        disabled={saving}
                        className="apple-btn flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-brand-600 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
                      >
                        {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        Apply
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditing(false);
                          setEditError(null);
                          setSaveToProfile(false);
                        }}
                        className="apple-btn min-h-[38px] rounded-xl border border-slate-300 px-3 text-xs font-medium text-slate-700 dark:border-slate-700 dark:text-slate-300"
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="apple-hairline divide-y">
                    <MetadataRow
                      label="Diet"
                      value={formatVal(metadata.food_preferences.diet.value)}
                      source={metadata.food_preferences.diet.source}
                    />
                    <MetadataRow
                      label="Cuisines"
                      value={formatVal(metadata.food_preferences.cuisine_preferences.value)}
                      source={metadata.food_preferences.cuisine_preferences.source}
                    />
                    <MetadataRow
                      label="Spice"
                      value={formatVal(metadata.food_preferences.spice_preference.value)}
                      source={metadata.food_preferences.spice_preference.source}
                    />
                    {metadata.food_preferences.preferred_dishes.value.length > 0 && (
                      <MetadataRow
                        label="Preferred"
                        value={metadata.food_preferences.preferred_dishes.value.join(", ")}
                        source={metadata.food_preferences.preferred_dishes.source}
                      />
                    )}
                    {metadata.food_preferences.excluded_dishes.value.length > 0 && (
                      <MetadataRow
                        label="Excluded"
                        value={metadata.food_preferences.excluded_dishes.value.join(", ")}
                        source={metadata.food_preferences.excluded_dishes.source}
                      />
                    )}
                    {metadata.food_preferences.taste_preferences.value.length > 0 && (
                      <MetadataRow
                        label="Taste"
                        value={metadata.food_preferences.taste_preferences.value.join(", ")}
                        source={metadata.food_preferences.taste_preferences.source}
                      />
                    )}
                    <MetadataRow
                      label="Jain-friendly"
                      value={formatVal(metadata.food_preferences.jain_friendly.value)}
                      source={metadata.food_preferences.jain_friendly.source}
                    />
                  </div>
                )}
              </section>

              {/* 2. Dietary Safety */}
              <section>
                <div className="mb-1 flex items-center justify-between">
                  <h3 className="apple-text-secondary text-[10px] font-semibold uppercase tracking-wider">
                    Dietary Safety
                  </h3>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                      safetyStatus === "verified"
                        ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                        : safetyStatus === "blocked"
                          ? "bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300"
                          : "bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                    }`}
                  >
                    {safetyStatus === "verified" ? (
                      <ShieldCheck className="h-3 w-3" />
                    ) : (
                      <ShieldAlert className="h-3 w-3" />
                    )}
                    {safetyStatus}
                  </span>
                </div>
                <div className="apple-hairline divide-y">
                  <MetadataRow
                    label="Allergens"
                    value={formatVal(metadata.dietary_safety.allergens.value)}
                    source={metadata.dietary_safety.allergens.source}
                  />
                  {metadata.dietary_safety.dietary_restrictions.value.length > 0 && (
                    <MetadataRow
                      label="Restrictions"
                      value={metadata.dietary_safety.dietary_restrictions.value.join(", ")}
                      source={metadata.dietary_safety.dietary_restrictions.source}
                    />
                  )}
                  {metadata.dietary_safety.ingredient_exclusions.value.length > 0 && (
                    <MetadataRow
                      label="Exclude ingr."
                      value={metadata.dietary_safety.ingredient_exclusions.value.join(", ")}
                      source={metadata.dietary_safety.ingredient_exclusions.source}
                    />
                  )}
                </div>
                <p className="apple-text-secondary mt-1.5 text-[10px] leading-snug">
                  Allergy changes always require confirmation in chat and cannot be edited here.
                </p>
              </section>

              {/* 3. Budget & Quantity */}
              <section>
                <h3 className="apple-text-secondary mb-1 text-[10px] font-semibold uppercase tracking-wider">
                  Budget &amp; Quantity
                </h3>
                <div className="apple-hairline divide-y">
                  <MetadataRow
                    label="Budget"
                    value={
                      metadata.budget.budget.value != null
                        ? `₹${metadata.budget.budget.value.toFixed(2)}`
                        : "unknown"
                    }
                    source={metadata.budget.budget.source}
                    tabular
                  />
                  <MetadataRow
                    label="Budget type"
                    value={formatVal(metadata.budget.budget_type.value)}
                    source={metadata.budget.budget_type.source}
                  />
                  <MetadataRow
                    label="Servings"
                    value={
                      metadata.meal_preferences.serving_count.value != null
                        ? String(metadata.meal_preferences.serving_count.value)
                        : "unknown"
                    }
                    source={metadata.meal_preferences.serving_count.source}
                    tabular
                  />
                  <MetadataRow
                    label="Dish qty"
                    value={
                      metadata.meal_preferences.quantity.value != null
                        ? String(metadata.meal_preferences.quantity.value)
                        : "unknown"
                    }
                    source={metadata.meal_preferences.quantity.source}
                    tabular
                  />
                  {metadata.budget.allow_budget_exceeded.value !== "unknown" && (
                    <MetadataRow
                      label="Exceed budget"
                      value={formatVal(metadata.budget.allow_budget_exceeded.value)}
                      source={metadata.budget.allow_budget_exceeded.source}
                    />
                  )}
                </div>
              </section>

              {/* 4. Location & Delivery */}
              <section>
                <h3 className="apple-text-secondary mb-1 text-[10px] font-semibold uppercase tracking-wider">
                  Location &amp; Delivery
                </h3>
                <div className="apple-hairline divide-y">
                  <MetadataRow
                    label="City"
                    value={formatVal(metadata.location_delivery.city.value)}
                    source={metadata.location_delivery.city.source}
                  />
                  <MetadataRow
                    label="Area"
                    value={formatVal(metadata.location_delivery.area.value)}
                    source={metadata.location_delivery.area.source}
                  />
                  {metadata.location_delivery.delivery_address.value && (
                    <MetadataRow
                      label="Address"
                      value={metadata.location_delivery.delivery_address.value}
                      source={metadata.location_delivery.delivery_address.source}
                    />
                  )}
                  {(metadata.meal_preferences.maximum_delivery_time.value != null ||
                    metadata.location_delivery.delivery_eta_preference.value) && (
                    <MetadataRow
                      label="ETA pref"
                      value={
                        metadata.location_delivery.delivery_eta_preference.value ||
                        `Under ${metadata.meal_preferences.maximum_delivery_time.value} min`
                      }
                      source={metadata.location_delivery.delivery_eta_preference.source}
                      tabular
                    />
                  )}
                </div>
              </section>

              {/* 5. Extraction Sources legend */}
              <section>
                <h3 className="apple-text-secondary mb-1.5 text-[10px] font-semibold uppercase tracking-wider">
                  Extraction Sources
                </h3>
                <div className="flex flex-wrap gap-1">
                  {(Object.keys(SOURCE_META) as MetadataSource[]).map((key) => (
                    <SourceBadge key={key} source={key} />
                  ))}
                </div>
              </section>

              {/* 6. Search Optimization */}
              {activeFilters.length > 0 && (
                <section>
                  <h3 className="apple-text-secondary mb-1.5 text-[10px] font-semibold uppercase tracking-wider">
                    Search Optimization
                  </h3>
                  <div className="flex flex-wrap gap-1.5">
                    {activeFilters.map(([k, v]) => (
                      <span
                        key={k}
                        className="apple-surface-subtle rounded-full px-2.5 py-0.5 text-[10px] font-medium text-slate-700 dark:text-slate-200"
                      >
                        {k}: <span className="tabular-nums font-semibold">{formatVal(v)}</span>
                      </span>
                    ))}
                  </div>
                </section>
              )}

              {/* 7. Requirement Changes */}
              {diffs.length > 0 && (
                <section>
                  <h3 className="apple-text-secondary mb-1.5 text-[10px] font-semibold uppercase tracking-wider">
                    Requirement Changes
                  </h3>
                  <ul className="space-y-1.5 text-[11px]">
                    {diffs.map((d) => (
                      <li
                        key={`${d.field}-${d.updated_seq}`}
                        className="apple-surface-subtle rounded-xl px-2.5 py-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-800 dark:text-slate-100">
                            {d.field}
                          </span>
                          <SourceBadge source={d.source} />
                        </div>
                        <p className="apple-text-secondary tabular-nums mt-0.5">
                          {formatVal(d.previous_value)} → {formatVal(d.new_value)}
                        </p>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
