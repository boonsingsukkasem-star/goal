import type { FootballFixturePageDataItem } from "@goal-app/api-client";
import {
  canShowMatchScore,
  defaultTimeZone,
  hasConfirmedKickoff,
  leagueLabel,
  savedScoreLabel,
  shootoutLabel,
} from "@goal-app/config";
import { Link } from "expo-router";
import { Pressable, Text, View } from "react-native";

import { leagueHref, matchHref, teamHref } from "@/lib/football-links";
import { fixtureLabel } from "@/lib/fixture-status";

export function FootballFixtureList({
  fixtures,
  teamId,
  en,
}: {
  fixtures: FootballFixturePageDataItem[];
  teamId?: number;
  en: boolean;
}) {
  if (fixtures.length === 0) {
    return (
      <Text className="mt-4 font-body-thai text-sm text-muted">
        {en ? "No fixtures for this period" : "ยังไม่มีโปรแกรมการแข่งขันในช่วงนี้"}
      </Text>
    );
  }
  return (
    <View className="mt-5 gap-3">
      {fixtures.map((fixture) => {
        const home = fixture.participants.find((item) => item.location === "home")?.team;
        const away = fixture.participants.find((item) => item.location === "away")?.team;
        const opponent = home?.id === teamId ? away : away?.id === teamId ? home : null;
        return (
          <View key={fixture.id} className="rounded-md border border-border bg-background p-4">
            {teamId != null && (
              <Link
                className="pb-2 font-body-thai text-sm text-primary"
                href={leagueHref(fixture.league.id, en, fixture.seasonId)}
              >
                {leagueLabel(fixture.league)}
              </Link>
            )}
            <Link asChild href={matchHref(fixture.id, en)}>
              <Pressable>
                <Text className="font-body-thai text-xs text-muted">
                  {[
                    shootoutLabel(fixture, en) ?? fixtureLabel(fixture, en),
                    hasConfirmedKickoff(fixture.state.code)
                      ? new Date(fixture.startsAt).toLocaleString(en ? "en-GB" : "th-TH", {
                          timeZone: defaultTimeZone,
                        })
                      : new Date(fixture.startsAt).toLocaleDateString(en ? "en-GB" : "th-TH", {
                          timeZone: defaultTimeZone,
                        }),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
                {fixture.scoreObservedAt && (
                  <Text className="mt-1 font-body-thai text-xs text-muted">
                    {savedScoreLabel(fixture.scoreObservedAt, en)}
                  </Text>
                )}
                <View className="mt-2 flex-row items-center justify-between gap-3">
                  <Text className="flex-1 font-body-thai text-foreground">
                    {home?.name ?? "Home"} — {away?.name ?? "Away"}
                  </Text>
                  <Text className="font-headline text-xl text-primary">
                    {canShowMatchScore(fixture.state.code)
                      ? `${fixture.homeScore ?? "–"} : ${fixture.awayScore ?? "–"}`
                      : "– : –"}
                  </Text>
                </View>
              </Pressable>
            </Link>
            {teamId != null && opponent && opponent.id !== teamId && (
              <Link
                className="pt-3 font-body-thai text-sm text-primary"
                href={teamHref(opponent.id, en)}
                push
              >
                {en ? "Opponent" : "คู่แข่ง"} · {opponent.name}
              </Link>
            )}
          </View>
        );
      })}
    </View>
  );
}
