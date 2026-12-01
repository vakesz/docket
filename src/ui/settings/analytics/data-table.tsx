"use client";

import { ScrollArea } from "@/ui/primitives/scroll-area";
import type { Bucket } from "@/ui/settings/analytics/types";

export function DataTable({ buckets }: { buckets: Bucket[] }) {
  return (
    <details className="border-border bg-card rounded-2xl border p-4 shadow-sm">
      <summary className="text-foreground cursor-pointer text-sm select-none">
        By day (table)
      </summary>
      <ScrollArea className="mt-3 max-h-72">
        <table className="w-full text-xs">
          <thead>
            <tr className="text-muted-foreground text-left font-mono text-[10px] tracking-wide uppercase">
              <th className="pb-2">Date</th>
              <th className="pb-2 text-right">Conv</th>
              <th className="pb-2 text-right">Tokens in</th>
              <th className="pb-2 text-right">Tokens out</th>
              <th className="pb-2 text-right">Chat $</th>
              <th className="pb-2 text-right">Guardrail $</th>
              <th className="pb-2 text-right">Total $</th>
            </tr>
          </thead>
          <tbody>
            {[...buckets].reverse().map((b) => {
              const totalIn = b.tokensIn + b.guardrailTokensIn;
              const totalOut = b.tokensOut + b.guardrailTokensOut;
              const totalCost = b.costCents + b.guardrailCostCents;
              return (
                <tr key={b.date} className="border-border border-t">
                  <td className="text-foreground py-1 font-mono">{b.date}</td>
                  <td className="text-muted-foreground py-1 text-right">{b.conversations}</td>
                  <td className="text-muted-foreground py-1 text-right">
                    {totalIn.toLocaleString()}
                  </td>
                  <td className="text-muted-foreground py-1 text-right">
                    {totalOut.toLocaleString()}
                  </td>
                  <td className="text-foreground py-1 text-right">
                    ${(b.costCents / 100).toFixed(3)}
                  </td>
                  <td className="text-chart-1 py-1 text-right">
                    ${(b.guardrailCostCents / 100).toFixed(3)}
                  </td>
                  <td className="text-foreground py-1 text-right font-medium">
                    ${(totalCost / 100).toFixed(3)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </ScrollArea>
    </details>
  );
}
