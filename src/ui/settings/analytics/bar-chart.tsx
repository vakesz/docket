"use client";

import { LegendDot } from "@/ui/settings/analytics/legend-dot";
import type { Bucket } from "@/ui/settings/analytics/types";

export function BarChart({ buckets, peakCost }: { buckets: Bucket[]; peakCost: number }) {
  if (buckets.length === 0) return null;
  const peak = peakCost > 0 ? peakCost : 1;
  return (
    <div className="border-border bg-card rounded-2xl border p-4 shadow-sm">
      <div className="mb-2 flex items-baseline justify-between">
        <h4 className="text-foreground text-sm font-medium">Daily spend</h4>
        <div className="text-muted-foreground flex items-center gap-3 text-[10px] tracking-wide uppercase">
          <LegendDot color="bg-primary/70" label="Chat" />
          <LegendDot color="bg-chart-1/80" label="Guardrail" />
          <span>peak ${(peak / 100).toFixed(2)}</span>
        </div>
      </div>
      <div className="flex h-40 items-end gap-1">
        {buckets.map((b) => {
          const total = b.costCents + b.guardrailCostCents;
          const pct = peak > 0 ? (total / peak) * 100 : 0;
          const chatShare = total > 0 ? (b.costCents / total) * pct : 0;
          const guardShare = total > 0 ? (b.guardrailCostCents / total) * pct : 0;
          return (
            <div
              key={b.date}
              className="group relative flex flex-1 flex-col items-end justify-end"
              title={`${b.date}: chat $${(b.costCents / 100).toFixed(3)} · guardrail $${(b.guardrailCostCents / 100).toFixed(3)} · ${b.conversations} conv`}
            >
              <div
                className="bg-chart-1/80 group-hover:bg-chart-1 w-full transition-colors"
                style={{ height: `${guardShare}%` }}
              />
              <div
                className="bg-primary/70 group-hover:bg-primary w-full rounded-t transition-colors"
                style={{ height: `${Math.max(chatShare, total > 0 && b.costCents > 0 ? 2 : 0)}%` }}
              />
            </div>
          );
        })}
      </div>
      <div className="text-muted-foreground/70 mt-2 flex justify-between font-mono text-[10px]">
        <span>{buckets[0]?.date}</span>
        <span>{buckets[buckets.length - 1]?.date}</span>
      </div>
    </div>
  );
}
