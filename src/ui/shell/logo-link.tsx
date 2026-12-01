"use client";
import type { Route } from "next";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { DocketLogo } from "@/ui/setup/docket-logo";

/**
 * On `/settings` the active project is carried in `?project=<slug>` (the
 * ProjectSwitcher rewrites that query on switch), so the logo has to read
 * the URL client-side to stay aligned with the switcher. Anywhere else,
 * the server-resolved `currentProjectSlug` is authoritative.
 */
export function LogoLink({ currentProjectSlug }: { currentProjectSlug: string | null }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const onSettings = pathname?.startsWith("/settings") ?? false;
  const urlProject = onSettings ? searchParams.get("project") : null;
  const effective = urlProject ?? currentProjectSlug;
  const href: Route = effective ? (`/projects/${effective}/items` as Route) : "/";

  return (
    <Link
      href={href}
      className="text-foreground hover:text-primary flex shrink-0 items-center gap-2"
      aria-label="Docket"
    >
      <DocketLogo size={20} className="shrink-0" />
      <span className="text-[13px] font-semibold tracking-[0.18em] uppercase">DOCKET</span>
      <span className="text-muted-foreground ml-1 hidden text-[12px] font-light tracking-wide italic sm:inline">
        build something cool together
      </span>
    </Link>
  );
}
