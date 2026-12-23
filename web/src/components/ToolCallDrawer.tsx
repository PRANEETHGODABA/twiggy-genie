"use client";

import { useState } from "react";
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, Wrench } from "lucide-react";
import type { ToolTrace } from "@/lib/types";

export function ToolCallDrawer({ traces }: { traces: ToolTrace[] }) {
  const [open, setOpen] = useState(false);

  if (!traces || traces.length === 0) return null;

  const errorCount = traces.filter((t) => t.is_error).length;
  const totalMs = Math.round(traces.reduce((acc, t) => acc + (t.duration_ms || 0), 0));

  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="apple-btn apple-surface-subtle inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
      >
        <Wrench className="h-3 w-3 text-brand-500" />
        <span className="tabular-nums">
          {traces.length} tool call{traces.length > 1 ? "s" : ""} · {totalMs} ms
        </span>
        {errorCount > 0 && (
          <span className="tabular-nums rounded-full bg-red-100 px-1.5 py-0.5 text-[10px] font-semibold text-red-700 dark:bg-red-950/70 dark:text-red-300">
            {errorCount} blocked
          </span>
        )}
        {open ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
      </button>

      {open && (
        <div className="apple-card apple-enter mt-2 space-y-2 rounded-2xl p-3 text-xs">
          {traces.map((trace, idx) => (
            <div
              key={`${trace.tool_name}-${idx}`}
              className="apple-surface-subtle rounded-xl p-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-mono text-[11px] font-semibold text-slate-900 dark:text-slate-100">
                  {trace.is_error ? (
                    <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                  )}
                  <span>{trace.tool_name}</span>
                </div>
                <span className="apple-text-secondary tabular-nums text-[10px]">
                  {Math.round(trace.duration_ms)} ms
                </span>
              </div>
              <pre className="mt-1.5 max-h-28 overflow-auto rounded-lg bg-white/70 p-2 font-mono text-[10px] text-slate-700 dark:bg-slate-950/70 dark:text-slate-300">
                {JSON.stringify(trace.arguments, null, 2)}
              </pre>
              <p
                className={`mt-1.5 text-[11px] ${
                  trace.is_error
                    ? "text-amber-700 dark:text-amber-300"
                    : "apple-text-secondary"
                }`}
              >
                {trace.result_summary}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
