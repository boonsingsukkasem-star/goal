import type { FootballFixturePageDataItem } from "@goal-app/api-client";
import {
  canShowMatchScore,
  defaultTimeZone,
  hasConfirmedKickoff,
  leagueLabel,
  shootoutLabel,
} from "@goal-app/config";
import { Link } from "expo-router";
import { useState } from "react";
import { Image, Pressable, Text, View } from "react-native";
import { leagueHref, matchHref } from "@/lib/football-links";
import { fixtureLabel } from "@/lib/fixture-status";

function TeamBadge({ url, name }: { url?: string | null; name: string }) {
  const [failed, setFailed] = useState<string>();
  if (url?.startsWith("https://") && failed !== url)
    return (
      <Image
        accessible={false}
        source={{ uri: url }}
        onError={() => setFailed(url)}
        resizeMode="contain"
        className="size-6"
      />
    );
  return (
    <View className="size-6 items-center justify-center rounded-full bg-surface-elevated">
      <Text className="font-label text-[10px] text-muted">{name.slice(0, 2).toUpperCase()}</Text>
    </View>
  );
}

type Fixture = FootballFixturePageDataItem;
type ListOptions = { en: boolean; saved?: boolean; calendar?: boolean };
function groupKey(fixture: Fixture) {
  return JSON.stringify([
    fixture.league.id,
    fixture.league.name,
    fixture.seasonId,
    fixture.stage?.id,
    fixture.stage?.name,
    fixture.round?.id,
    fixture.round?.name,
  ]);
}
// Keep the API order and start a new section only when the competition changes.
export function FixtureList({ fixtures, ...options }: ListOptions & { fixtures: Fixture[] }) {
  return (
    <View>
      {fixtures.map((fixture, index) => {
        const previous = fixtures[index - 1];
        const heading = !previous || groupKey(previous) !== groupKey(fixture);
        return (
          <FixtureRow
            {...options}
            key={fixture.id}
            fixture={fixture}
            heading={heading}
            spaced={heading && index > 0}
          />
        );
      })}
    </View>
  );
}
function FixtureRow({
  heading,
  spaced,
  fixture,
  en,
  saved = false,
  calendar = false,
}: ListOptions & { fixture: Fixture; heading: boolean; spaced: boolean }) {
  const locale = en ? "en-GB" : "th-TH";
  const date = new Date(fixture.startsAt);
  const time = date.toLocaleTimeString(locale, {
    timeZone: defaultTimeZone,
    hour: "2-digit",
    minute: "2-digit",
  });
  const status = fixture.scoreObservedAt
    ? new Date(fixture.scoreObservedAt).toLocaleString(locale, {
        timeZone: defaultTimeZone,
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      })
    : saved && fixture.isLive
      ? en
        ? "Saved score"
        : "ข้อมูลที่บันทึกไว้"
      : fixtureLabel(fixture, en);
  const penalties = shootoutLabel(fixture, en);
  const league = [leagueLabel(fixture.league), fixture.stage?.name, fixture.round?.name]
    .filter(Boolean)
    .join(" · ");
  return (
    <View className={spaced ? "mt-4" : undefined}>
      {heading && (
        <Link asChild href={leagueHref(fixture.league.id, en, fixture.seasonId)}>
          <Pressable
            accessibilityLabel={league}
            className="flex-row items-center gap-2 border-l-4 border-primary bg-league px-3 py-2 active:bg-surface-elevated"
          >
            <Text className="flex-1 font-label text-xs text-foreground">{league}</Text>
            <Text className="font-label text-lg text-muted">›</Text>
          </Pressable>
        </Link>
      )}
      <Link asChild href={matchHref(fixture.id, en)}>
        <Pressable className="border-x border-b border-border bg-surface active:bg-surface-elevated">
          <View className="flex-row items-center gap-3 px-3 py-3">
            <View className="w-16 items-center gap-1">
              {calendar && !fixture.isLive && (
                <Text className="text-center font-label text-[11px] text-muted">
                  {date.toLocaleDateString(locale, {
                    day: "numeric",
                    month: "short",
                    timeZone: defaultTimeZone,
                  })}
                </Text>
              )}
              <Text
                className={
                  fixture.scoreObservedAt
                    ? "text-center font-body-thai text-xs text-muted"
                    : fixture.isLive && !saved
                      ? "text-center font-label text-sm text-primary"
                      : "text-center font-label text-xs text-foreground"
                }
              >
                {status ?? time}
              </Text>
              {calendar && !fixture.isLive && status && hasConfirmedKickoff(fixture.state.code) && (
                <Text className="font-label text-[11px] text-muted">{time}</Text>
              )}
            </View>
            <View className="flex-1 gap-1 border-l border-border pl-3">
              {(["home", "away"] as const).map((side) => {
                const team = fixture.participants.find((p) => p.location === side)?.team;
                const name = team?.name ?? (side === "home" ? "Home" : "Away");
                const score = side === "home" ? fixture.homeScore : fixture.awayScore;
                return (
                  <View key={side} className="flex-row items-center gap-2">
                    <TeamBadge url={team?.imageUrl} name={name} />
                    <Text className="flex-1 font-body-semibold text-base text-foreground">
                      {name}
                    </Text>
                    {score != null && canShowMatchScore(fixture.state.code) && (
                      <Text className="min-w-6 text-right font-headline text-xl text-foreground">
                        {score}
                      </Text>
                    )}
                  </View>
                );
              })}
              {penalties && (
                <Text className="font-body-thai text-sm text-primary">{penalties}</Text>
              )}
            </View>
          </View>
        </Pressable>
      </Link>
    </View>
  );
}
