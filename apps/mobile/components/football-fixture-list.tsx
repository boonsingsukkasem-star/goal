import type { FootballFixturePageDataItem } from "@goal-app/api-client";
import { defaultTimeZone } from "@goal-app/config";
import { Link } from "expo-router";
import { Pressable, Text, View } from "react-native";

import { fixtureLabel } from "@/lib/fixture-status";

export function FootballFixtureList({
  fixtures,
  teamId,
}: {
  fixtures: FootballFixturePageDataItem[];
  teamId?: number;
}) {
  if (fixtures.length === 0) {
    return (
      <Text className="mt-4 font-body-thai text-sm text-muted">
        ยังไม่มีโปรแกรมการแข่งขันในช่วงนี้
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
          <View key={fixture.id} className="rounded-2xl border border-border bg-background p-4">
            {teamId != null && (
              <Link
                className="pb-2 font-body-thai text-sm text-primary"
                href={{
                  pathname: "/league/[leagueId]",
                  params: { leagueId: fixture.league.id, seasonId: fixture.seasonId },
                }}
              >
                {fixture.league.name}
              </Link>
            )}
            <Link
              asChild
              href={{ pathname: "/match/[fixtureId]", params: { fixtureId: fixture.id } }}
            >
              <Pressable>
                <Text className="font-body-thai text-xs text-muted">
                  {[
                    fixtureLabel(fixture),
                    new Date(fixture.startsAt).toLocaleString("th-TH", {
                      timeZone: defaultTimeZone,
                    }),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
                <View className="mt-2 flex-row items-center justify-between gap-3">
                  <Text className="flex-1 font-body-thai text-foreground">
                    {home?.name ?? "Home"} — {away?.name ?? "Away"}
                  </Text>
                  <Text className="font-headline text-xl text-primary">
                    {fixture.homeScore ?? "–"} : {fixture.awayScore ?? "–"}
                  </Text>
                </View>
              </Pressable>
            </Link>
            {teamId != null && opponent && opponent.id !== teamId && (
              <Link
                className="pt-3 font-body-thai text-sm text-primary"
                href={{ pathname: "/team/[teamId]", params: { teamId: opponent.id } }}
                push
              >
                คู่แข่ง · {opponent.name}
              </Link>
            )}
          </View>
        );
      })}
    </View>
  );
}
