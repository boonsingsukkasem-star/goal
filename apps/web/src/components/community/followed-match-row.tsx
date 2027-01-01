import { communityMatchName, type FootballFixturePageDataItem } from "@goal-app/api-client";
import { communityMatchInfo, leagueLabel } from "@goal-app/config";
import Link from "next/link";
import { footballHref } from "@/lib/football-links";
import type { ReactNode } from "react";

export const communityScoreClass = {
  live: "text-primary",
  confirmed: "text-foreground",
  saved: "text-muted-foreground",
};

export function FollowedMatchRow({
  action,
  fixture,
  en = false,
  offline = false,
}: {
  action: ReactNode;
  en?: boolean;
  offline?: boolean;
  fixture: FootballFixturePageDataItem;
}) {
  const { status, score, scoreTone } = communityMatchInfo(fixture, en, offline);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center border border-border bg-[#1a1b1f]">
      <Link
        className="min-w-0 px-4 py-3 hover:bg-surface-elevated"
        href={footballHref("match", fixture.id, en)}
      >
        <p className="truncate font-label text-[0.65rem] tracking-[0.08em] text-muted-foreground uppercase">
          {leagueLabel(fixture.league)}
        </p>
        <div className="mt-1 flex min-w-0 items-center gap-2">
          <p className="truncate font-semibold text-foreground">{communityMatchName(fixture)}</p>
          {score && (
            <span className={`shrink-0 font-headline text-lg ${communityScoreClass[scoreTone]}`}>
              {score}
            </span>
          )}
        </div>
        <p className="mt-1 text-xs text-muted-foreground">{status}</p>
      </Link>
      <div className="border-l border-border px-2">{action}</div>
    </div>
  );
}
