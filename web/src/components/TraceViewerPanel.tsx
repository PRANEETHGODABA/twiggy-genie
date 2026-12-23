"use client";

import { useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ShieldCheck,
  Sparkles,
  Wrench,
} from "lucide-react";
import type { ChatTrace } from "@/lib/types";

type TraceFilter = "all" | "decisions" | "tools" | "safety" | "errors";

const FILTER_TABS: { key: TraceFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "decisions", label: "AI decisions" },
  { key: "tools", label: "MCP tools" },
  { key: "safety", label: "Safety checks" },
  { key: "errors", label: "Errors" },
];

interface TimelineItem {
  id: string;
  seq: number;
  kind: "decision" | "tool" | "safety" | "recommendation";
  title: string;
  subtitle: string;
  status: string;
  isError: boolean;
  durationMs?: number;
  details?: string;
}

function badgeClass(status: string): string {
  if (status === "ok" || status === "passed") {
    return "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300";
  }
  if (status === "error" || status === "blocked") {
    return "bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300";
  }
  if (status === "warning" || status === "unknown") {
    return "bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300";
  }
  return "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300";
}

export function TraceViewerPanel({ trace }: { trace: ChatTrace | null }) {
  const [filter, setFilter] = useState<TraceFilter>("all");
  const [openIds, setOpenIds] = useState<Record<string, boolean>>({});

  const toggleItem = (id: string) => {
    setOpenIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const items = useMemo<TimelineItem[]>(() => {
    if (!trace) return [];
    const list: TimelineItem[] = [];
    for (const d of trace.decisions || []) {
      list.push({
        id: `d-${d.seq}`,
        seq: d.seq,
        kind: "decision",
        title: d.intent.replaceAll("_", " "),
        subtitle: d.summary,
        status: "info",
        isError: false,
        details: Object.keys(d.active_filters || {}).length
          ? JSON.stringify(d.active_filters, null, 2)
          : undefined,
      });
    }
    for (const t of trace.tool_calls || []) {
      list.push({
        id: `t-${t.sequence}-${t.seq}`,
        seq: t.seq,
        kind: "tool",
        title: `#${t.sequence} ${t.tool_name}`,
        subtitle: t.output_summary || t.status,
        status: t.status,
        isError: t.status === "error" || t.status === "blocked",
        durationMs: t.duration_ms,
        details: JSON.stringify(
          {
            input: t.input_summary,
            output: t.output_summary,
            error_category: t.error_category,
          },
          null,
          2
        ),
      });
    }
    for (const s of trace.safety_checks || []) {
      list.push({
        id: `s-${s.seq}`,
        seq: s.seq,
        kind: "safety",
        title: s.check_name.replaceAll("_", " "),
        subtitle: s.explanation,
        status: s.status,
        isError: s.status === "blocked",
      });
    }
    for (const r of trace.recommendations || []) {
      list.push({
        id: `r-${r.seq}`,
        seq: r.seq,
        kind: "recommendation",
        title:
          r.dish_name !== "Not available"
            ? `${r.dish_name} · ${r.restaurant_name}`
            : r.restaurant_name,
        subtitle: `${r.allergen_status} · ETA ${r.eta}`,
        status: "ok",
        isError: false,
        details: JSON.stringify(
          {
            price: r.price != null ? `₹${r.price.toFixed(2)}` : "Not available",
            diet_compatibility: r.diet_compatibility,
            jain_friendly: r.jain_friendly === null ? "Unknown" : r.jain_friendly,
            reason: r.reason,
            exclusion_reasons: r.exclusion_reasons,
          },
          null,
          2
        ),
      });
    }
    return list.sort((a, b) => a.seq - b.seq);
  }, [trace]);

  const filtered = useMemo(() => {
    if (filter === "all") return items;
    if (filter === "decisions") return items.filter((i) => i.kind === "decision");
    if (filter === "tools") return items.filter((i) => i.kind === "tool");
    if (filter === "safety") return items.filter((i) => i.kind === "safety");
    return items.filter((i) => i.isError);
  }, [items, filter]);

  const totalTools = trace?.tool_calls?.length ?? 0;
  const succeededTools = trace?.tool_calls?.filter((t) => t.status === "ok").length ?? 0;
  const failedTools =
    trace?.tool_calls?.filter((t) => t.status === "error" || t.status === "blocked").length ?? 0;
  const safetyCount = trace?.safety_checks?.length ?? 0;
  const totalTimeMs = Math.round(trace?.total_duration_ms ?? 0);

  return (
    <div className="apple-card rounded-3xl p-5">
      <div className="flex items-start gap-2.5">
        <Activity className="mt-0.5 h-4 w-4 shrink-0 text-brand-500" />
        <div>
          <h2 className="text-[14px] font-semibold tracking-[-0.01em] text-slate-900 dark:text-white">
            AI Decision &amp; MCP Trace
          </h2>
          <p className="apple-text-secondary mt-0.5 text-[11px]">
            Understand how Twiggy Genie reached its decision.
          </p>
        </div>
      </div>

      <p className="apple-text-secondary mt-2 text-[10px] italic">
        In-memory trace — read-only, resets on server restart.
      </p>

      {/* Summary bar */}
      <div className="apple-surface-subtle mt-3 grid grid-cols-5 gap-1 rounded-2xl p-2.5 text-center">
        <div>
          <p className="tabular-nums text-xs font-semibold text-slate-900 dark:text-white">
            {totalTools}
          </p>
          <p className="apple-text-secondary text-[9px]">Tools</p>
        </div>
        <div>
          <p className="tabular-nums text-xs font-semibold text-emerald-700 dark:text-emerald-300">
            {succeededTools}
          </p>
          <p className="apple-text-secondary text-[9px]">OK</p>
        </div>
        <div>
          <p className="tabular-nums text-xs font-semibold text-red-700 dark:text-red-300">
            {failedTools}
          </p>
          <p className="apple-text-secondary text-[9px]">Failed</p>
        </div>
        <div>
          <p className="tabular-nums text-xs font-semibold text-brand-700 dark:text-brand-300">
            {safetyCount}
          </p>
          <p className="apple-text-secondary text-[9px]">Safety</p>
        </div>
        <div>
          <p className="tabular-nums text-xs font-semibold text-slate-900 dark:text-white">
            {totalTimeMs}ms
          </p>
          <p className="apple-text-secondary text-[9px]">Time</p>
        </div>
      </div>

      {/* Filter pills */}
      <div className="mt-3 flex flex-wrap gap-1">
        {FILTER_TABS.map((tab) => {
          const active = filter === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setFilter(tab.key)}
              className={`apple-btn min-h-[32px] rounded-full px-2.5 text-[11px] font-semibold ${
                active
                  ? "bg-brand-600 text-white"
                  : "apple-surface-subtle text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Timeline */}
      {!trace ? (
        <p className="apple-text-secondary mt-4 text-xs leading-relaxed">
          Send a message in chat to inspect real-time AI decisions, MCP tool calls, and safety checks.
        </p>
      ) : filtered.length === 0 ? (
        <p className="apple-text-secondary mt-4 text-xs">
          No events match this filter for the latest turn.
        </p>
      ) : (
        <ul className="mt-3 space-y-2">
          {filtered.map((item) => {
            const isOpen = Boolean(openIds[item.id]);
            const Icon =
              item.kind === "tool"
                ? Wrench
                : item.kind === "safety"
                  ? ShieldCheck
                  : item.kind === "recommendation"
                    ? CheckCircle2
                    : Sparkles;
            return (
              <li key={item.id} className="apple-surface-subtle rounded-2xl p-2.5 text-xs">
                <button
                  type="button"
                  onClick={() => item.details && toggleItem(item.id)}
                  className="flex w-full items-start justify-between gap-2 text-left"
                >
                  <div className="flex min-w-0 items-start gap-2">
                    {item.isError ? (
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-500" />
                    ) : (
                      <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand-500" />
                    )}
                    <div className="min-w-0">
                      <p className="truncate font-semibold capitalize text-slate-900 dark:text-slate-100">
                        {item.title}
                      </p>
                      <p className="apple-text-secondary mt-0.5 line-clamp-2 text-[11px]">
                        {item.subtitle}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[9px] font-semibold uppercase ${badgeClass(item.status)}`}
                    >
                      {item.status}
                    </span>
                    {item.durationMs != null && (
                      <span className="apple-text-secondary tabular-nums text-[9px]">
                        {Math.round(item.durationMs)} ms
                      </span>
                    )}
                    {item.details &&
                      (isOpen ? (
                        <ChevronDown className="h-3 w-3 text-slate-400" />
                      ) : (
                        <ChevronRight className="h-3 w-3 text-slate-400" />
                      ))}
                  </div>
                </button>
                {item.details && isOpen && (
                  <pre className="mt-2 max-h-36 overflow-auto rounded-xl bg-white/80 p-2 font-mono text-[10px] text-slate-700 dark:bg-slate-950/70 dark:text-slate-300">
                    {item.details}
                  </pre>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
