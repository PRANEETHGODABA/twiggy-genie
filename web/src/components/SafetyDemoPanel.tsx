"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Play,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { getSafetyDemoScenarios, isAbortError, runSafetyDemoScenario } from "@/lib/api";
import type { SafetyDemoResult, SafetyScenarioDef } from "@/lib/types";

interface SafetyDemoPanelProps {
  token: string | null;
}

function statusPill(result?: SafetyDemoResult["result"]) {
  if (!result) {
    return {
      label: "Not run",
      className: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400",
    };
  }
  if (result === "passed") {
    return {
      label: "Passed",
      className: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300",
    };
  }
  if (result === "blocked") {
    return {
      label: "Blocked",
      className: "bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300",
    };
  }
  return {
    label: "Unverified",
    className: "bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300",
  };
}

export function SafetyDemoPanel({ token }: SafetyDemoPanelProps) {
  const [scenarios, setScenarios] = useState<SafetyScenarioDef[]>([]);
  const [results, setResults] = useState<Record<string, SafetyDemoResult>>({});
  const [runningId, setRunningId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    setLoading(true);
    getSafetyDemoScenarios(token, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          setScenarios(res.scenarios || []);
        }
      })
      .catch((err) => {
        if (!isAbortError(err)) {
          setError(err instanceof Error ? err.message : "Failed to load safety scenarios.");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [token]);

  const handleRun = async (scenarioId: string) => {
    if (!token) return;
    setError(null);
    setRunningId(scenarioId);
    try {
      const res = await runSafetyDemoScenario(scenarioId, token);
      setResults((prev) => ({ ...prev, [scenarioId]: res }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to run safety demonstration.");
    } finally {
      setRunningId(null);
    }
  };

  const executed = Object.values(results);
  const passedCount = executed.filter((r) => r.result === "passed").length;
  const blockedCount = executed.filter((r) => r.result === "blocked").length;
  const unverifiedCount = executed.filter(
    (r) => r.result === "warning" || r.result === "unknown"
  ).length;

  return (
    <div className="space-y-3">
      <div className="apple-card rounded-3xl p-5">
        <div className="flex items-start gap-2.5">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-brand-500" />
          <div>
            <h2 className="text-[14px] font-semibold tracking-[-0.01em] text-slate-900 dark:text-white">
              Safety Demo
            </h2>
            <p className="apple-text-secondary mt-0.5 text-[11px]">
              See how Twiggy Genie protects every food order.
            </p>
          </div>
        </div>

        <div className="mt-3 flex items-start gap-2 rounded-2xl border border-amber-200/80 bg-amber-50/90 px-3 py-2 text-[11px] font-medium text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>Demonstration mode does not place orders or modify your account.</span>
        </div>

        <div className="apple-surface-subtle mt-3 rounded-2xl p-3">
          <p className="apple-text-secondary text-[10px] font-semibold uppercase tracking-wider">
            Safety checks completed ({executed.length}/{scenarios.length || 7})
          </p>
          <div className="mt-2 grid grid-cols-3 gap-2 text-center">
            <div>
              <p className="tabular-nums text-sm font-semibold text-emerald-700 dark:text-emerald-300">
                {passedCount}
              </p>
              <p className="apple-text-secondary text-[10px]">Passed</p>
            </div>
            <div>
              <p className="tabular-nums text-sm font-semibold text-red-700 dark:text-red-300">
                {blockedCount}
              </p>
              <p className="apple-text-secondary text-[10px]">Blocked</p>
            </div>
            <div>
              <p className="tabular-nums text-sm font-semibold text-amber-700 dark:text-amber-300">
                {unverifiedCount}
              </p>
              <p className="apple-text-secondary text-[10px]">Unverified</p>
            </div>
          </div>
        </div>

        {error && (
          <p className="mt-2.5 text-xs font-medium text-red-600 dark:text-red-400">{error}</p>
        )}
      </div>

      {loading ? (
        <div className="space-y-2.5">
          <div className="shimmer-line h-24 animate-shimmer rounded-3xl" />
          <div className="shimmer-line h-24 animate-shimmer rounded-3xl" />
        </div>
      ) : (
        <div className="space-y-2.5">
          {scenarios.map((s) => {
            const res = results[s.scenario_id];
            const pill = statusPill(res?.result);
            const isRunning = runningId === s.scenario_id;
            return (
              <div key={s.scenario_id} className="apple-card apple-enter rounded-3xl p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-[13px] font-semibold text-slate-900 dark:text-white">
                      {s.scenario_name}
                    </h3>
                    <p className="apple-text-secondary mt-0.5 text-[11px] leading-relaxed">
                      {s.description}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${pill.className}`}
                  >
                    {pill.label}
                  </span>
                </div>

                {res && (
                  <div className="apple-surface-subtle mt-3 space-y-1.5 rounded-2xl p-3 text-[11px]">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-700 dark:bg-slate-900 dark:text-slate-300">
                        {res.execution_type}
                      </span>
                      {res.used_real_record && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                          <CheckCircle2 className="h-2.5 w-2.5" />
                          Live DB row
                        </span>
                      )}
                      {res.triggered_rules.map((rule) => (
                        <span
                          key={rule}
                          className="rounded-full bg-red-50 px-2 py-0.5 font-mono text-[10px] font-medium text-red-700 dark:bg-red-950/60 dark:text-red-300"
                        >
                          {rule}
                        </span>
                      ))}
                    </div>
                    <p className="text-slate-700 dark:text-slate-200">{res.explanation}</p>
                    <p className="apple-text-secondary text-[10px]">{res.input_summary}</p>
                  </div>
                )}

                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => void handleRun(s.scenario_id)}
                  className="apple-btn apple-surface-subtle mt-3 flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl text-xs font-semibold text-slate-800 hover:bg-brand-50 hover:text-brand-700 disabled:opacity-50 dark:text-slate-100 dark:hover:bg-brand-950/50 dark:hover:text-brand-300"
                >
                  {isRunning ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : res?.result === "blocked" ? (
                    <ShieldAlert className="h-3.5 w-3.5 text-red-500" />
                  ) : (
                    <Play className="h-3.5 w-3.5 text-brand-500" />
                  )}
                  {isRunning ? "Running check..." : "Run demonstration"}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
