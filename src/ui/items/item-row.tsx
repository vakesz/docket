"use client";

import Link from "next/link";
import type { ItemKind, ItemState } from "@/core/types";
import { displayTag, formatKind } from "@/lib/format";
import { freshnessTone } from "@/lib/staleness";
import { cn } from "@/lib/utils";
import { FreshnessStamp } from "@/ui/items/freshness";
import { StatePill } from "@/ui/items/state-pill";

export type ListItem = {
  id: string;
  providerItemId: string;
  itemNumber: string;
  kind: ItemKind;
  title: string;
  state: ItemState;
  assignee: string | null;
  tags: string[];
  updatedAt: Date;
};

export type PinnedListItem = {
  id: string;
  providerItemId: string;
  itemNumber: string;
  title: string;
  state: ItemState;
  kind: ItemKind;
};

export function ItemRow({
  projectSlug,
  item,
  pinned,
  selected,
  staleThresholdDays,
  maxVisibleTags,
}: {
  projectSlug: string;
  item: ListItem;
  pinned: boolean;
  selected: boolean;
  staleThresholdDays: number | null;
  maxVisibleTags: number;
}) {
  const tags = item.tags ?? [];
  const shownTags = tags.slice(0, maxVisibleTags);
  const extraTags = tags.length - shownTags.length;
  const hasMeta = Boolean(item.assignee) || tags.length > 0;
  const tone = freshnessTone(item.updatedAt, staleThresholdDays);

  return (
    <Link
      href={`/projects/${projectSlug}/items/${item.itemNumber}`}
      // `content-visibility: auto` lets the browser skip layout / paint /
      // FreshnessStamp re-render cost for rows scrolled out of view in a long
      // backlog. `contain-intrinsic-size` provides a stable placeholder height
      // (~78px matches the 2-line title rows) so the scrollbar stays sane and
      // anchor jumps don't shift content.
      style={{ contentVisibility: "auto", containIntrinsicSize: "auto 78px" }}
      className={cn(
        "border-border flex w-full flex-col gap-1 border-b px-3 py-2 text-left transition-colors",
        "hover:bg-muted",
        selected && "bg-muted",
        tone === "warning" && "bg-primary/10 hover:bg-primary/15",
        tone === "stale" && "bg-primary/20 hover:bg-primary/25",
      )}
    >
      <div className="flex items-center gap-2 text-xs">
        <span className="text-muted-foreground/70 text-xs tracking-wide uppercase">
          {formatKind(item.kind)}
        </span>
        <StatePill state={item.state} />
        {pinned && (
          <span className="text-primary font-mono text-[10px]" title="Pinned">
            ●
          </span>
        )}
        <span className="text-muted-foreground/70 ml-auto flex items-center gap-2 font-mono text-[10px]">
          <FreshnessStamp updatedAt={item.updatedAt} thresholdDays={staleThresholdDays} />
          <span>#{item.itemNumber}</span>
        </span>
      </div>
      <div className="text-foreground line-clamp-2 text-sm">{item.title}</div>
      {hasMeta && (
        <div className="text-muted-foreground/70 flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
          {item.assignee && <span className="truncate">{item.assignee}</span>}
          {item.assignee && tags.length > 0 && (
            <span aria-hidden className="text-muted-foreground/70">
              ·
            </span>
          )}
          {shownTags.map((t) => (
            <span
              key={t}
              title={t}
              className="bg-muted text-muted-foreground rounded px-1.5 py-0.5"
            >
              {displayTag(t)}
            </span>
          ))}
          {extraTags > 0 && <span className="text-muted-foreground/70">+{extraTags}</span>}
        </div>
      )}
    </Link>
  );
}

export function PinnedRow({
  projectSlug,
  item,
  selected,
}: {
  projectSlug: string;
  item: PinnedListItem;
  selected: boolean;
}) {
  return (
    <Link
      href={`/projects/${projectSlug}/items/${item.itemNumber}`}
      className={cn(
        "border-border flex items-center gap-2 border-b px-3 py-1.5 text-xs transition-colors",
        "hover:bg-muted",
        selected && "bg-muted",
      )}
    >
      <span className="text-muted-foreground/70 text-xs tracking-wide uppercase">
        {formatKind(item.kind)}
      </span>
      <StatePill state={item.state} />
      <span className="text-foreground flex-1 truncate">{item.title}</span>
      <span className="text-muted-foreground/70 font-mono text-[10px]">#{item.itemNumber}</span>
    </Link>
  );
}

export function EmptyMessage({ text, tone }: { text: string; tone?: "error" }) {
  return (
    <div
      className={cn(
        "flex h-full items-center justify-center p-6 text-center text-sm",
        tone === "error" ? "text-destructive" : "text-muted-foreground/70",
      )}
    >
      {text}
    </div>
  );
}
