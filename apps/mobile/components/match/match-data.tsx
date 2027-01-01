import type { FootballFixtureDetail } from "@goal-app/api-client";
import {
  emptyMatchSection,
  matchDetailNotice,
  eventCheckLabel,
  matchEventText,
  matchMinute,
  matchStatistics,
  lineupGroups,
  playerStatsLabel,
} from "@goal-app/config";
import { Link } from "expo-router";
import { Pressable, Text, View } from "react-native";
import { playerHref, teamHref } from "@/lib/football-links";

function valueLabel(value: number | string | null | undefined): string {
  return value === null || value === undefined || value === "" ? "–" : String(value);
}

function EventPlayer({ id, name, en }: { en: boolean; id: number | null; name: string }) {
  if (!id) return <Text className="font-body-thai text-foreground">{name}</Text>;
  return (
    <Link className="font-body-thai text-primary underline" href={playerHref(id, en)}>
      {name}
    </Link>
  );
}

export function MatchData({
  fixture,
  en = false,
  first,
}: {
  fixture: FootballFixtureDetail;
  en?: boolean;
  first?: "lineups" | "stats";
}) {
  const eventCheck = eventCheckLabel(fixture, en);
  const scores = fixture.scores.filter((score) => score.goals != null);
  function emptySection(key: "events" | "scores", label: string, fallback: string) {
    const state = fixture.dataStatus?.[key]?.state;
    const unchecked = fixture.detailIssue && !state && key !== "scores";
    if (en) {
      const section = {
        events: "Key events",
        scores: "Score details",
      }[key];
      if (unchecked || state === "error") return section + " are temporarily unavailable.";
      if (state === "unsupported")
        return section + " are unavailable from the provider for this match.";
      if (state === "pending") return "Waiting for " + section.toLowerCase() + ".";
      return "No " + section.toLowerCase() + " yet.";
    }
    if (unchecked) return `ยังไม่ได้ตรวจข้อมูล${label}`;
    switch (state) {
      case "error":
        return `โหลด${label}ไม่ได้ชั่วคราว`;
      case "unsupported":
        return `ผู้ให้บริการไม่มีข้อมูล${label}สำหรับนัดนี้`;
      case "pending":
        return `กำลังรอข้อมูล${label}`;
      default:
        return fallback;
    }
  }

  const home = fixture.participants.find((item) => item.location === "home")?.team;
  const away = fixture.participants.find((item) => item.location === "away")?.team;
  const formation = new Map(fixture.formations.map((item) => [item.teamId, item.formation]));
  const teamName = new Map(fixture.participants.map(({ team }) => [team.id, team.name]));
  const momentum = fixture.momentum
    .filter((point) => teamName.has(point.teamId))
    .sort(
      (left, right) =>
        right.minute - left.minute ||
        (right.extraMinute ?? 0) - (left.extraMinute ?? 0) ||
        right.id - left.id,
    )
    .slice(0, 12);
  const stats = matchStatistics(fixture.statistics);
  const statsLabel = playerStatsLabel(fixture, en);
  const lineups = (
    <View className="mt-4 border border-border bg-surface p-4">
      <Text
        className={
          en
            ? "font-headline text-2xl text-foreground"
            : "font-headline-thai text-2xl text-foreground"
        }
      >
        {en ? "Formations and lineups" : "แผนและรายชื่อผู้เล่น"}
      </Text>
      {statsLabel && <Text className="mt-2 font-body-thai text-sm text-muted">{statsLabel}</Text>}
      {fixture.lineups.length === 0 && !fixture.playerStatistics?.length && (
        <Text className="mt-4 font-body-thai text-sm text-muted">
          {emptyMatchSection(fixture, "lineups", en)}
        </Text>
      )}
      {(fixture.lineups.length > 0 ||
        fixture.formations.length > 0 ||
        Boolean(fixture.playerStatistics?.length)) && (
        <View className="mt-5 gap-5">
          {[home, away]
            .filter((team): team is NonNullable<typeof team> => Boolean(team))
            .map((team) => (
              <View className="rounded-md bg-background p-4" key={team.id}>
                <View className="flex-row items-center justify-between gap-3">
                  <Link
                    className="flex-1 font-headline-thai text-xl text-foreground"
                    href={teamHref(team.id, en)}
                  >
                    {team.name}
                  </Link>
                  <Text className="rounded-full bg-primary px-3 py-1 font-label text-primary-foreground">
                    {formation.get(team.id) ?? "–"}
                  </Text>
                </View>
                <View className="mt-4 gap-2">
                  {lineupGroups(fixture, team.id, en).map((group) => (
                    <View key={group.title} className="gap-2">
                      <Text className="mt-2 font-headline-thai text-sm text-muted">
                        {group.title}
                      </Text>
                      {group.players.map((player) => (
                        <Link asChild href={playerHref(player.playerId, en)} key={player.playerId}>
                          <Pressable
                            accessibilityRole="link"
                            className="flex-row items-center gap-2 rounded-sm border border-border px-3 py-2 active:bg-surface-elevated"
                          >
                            <Text className="w-7 font-headline text-xl text-primary">
                              {player.jerseyNumber ?? "–"}
                            </Text>
                            <View className="flex-1">
                              <Text className="font-body-thai text-foreground">
                                {player.playerName}
                              </Text>
                              {player.summary ? (
                                <Text className="font-body-thai text-xs text-muted">
                                  {player.summary}
                                </Text>
                              ) : null}
                            </View>
                            {player.rating !== null && (
                              <Text
                                accessibilityLabel={
                                  (en ? "API-Football rating " : "คะแนน API-Football ") +
                                  player.rating.toFixed(2)
                                }
                                className="bg-surface-elevated px-2 py-1 font-label text-sm text-primary"
                              >
                                {player.rating.toFixed(2)}
                              </Text>
                            )}
                          </Pressable>
                        </Link>
                      ))}
                    </View>
                  ))}
                </View>
              </View>
            ))}
        </View>
      )}
    </View>
  );
  const statistics = (
    <View className="mt-4 border border-border bg-surface p-4">
      <Text
        className={
          en
            ? "font-headline text-2xl text-foreground"
            : "font-headline-thai text-2xl text-foreground"
        }
      >
        {en ? "Match statistics" : "สถิติการแข่งขัน"}
      </Text>
      {stats.size === 0 ? (
        <Text className="mt-4 font-body-thai text-sm text-muted">
          {emptyMatchSection(fixture, "statistics", en)}
        </Text>
      ) : (
        <View className="mt-4">
          {[...stats.entries()].map(([key, group]) => (
            <View className="flex-row items-center border-b border-border py-3" key={key}>
              <Text className="w-16 text-center font-headline text-xl text-foreground">
                {valueLabel(home ? group.values.get(home.id) : null)}
              </Text>
              <Text className="flex-1 text-center font-body-thai text-sm text-muted">
                {group.label}
              </Text>
              <Text className="w-16 text-center font-headline text-xl text-foreground">
                {valueLabel(away ? group.values.get(away.id) : null)}
              </Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
  return (
    <>
      {fixture.detailIssue && (
        <Text accessibilityRole="alert" className="mt-4 font-body-thai text-primary">
          {matchDetailNotice(fixture.detailIssue, en)}
        </Text>
      )}
      {first === "stats" && statistics}
      {first === "lineups" && lineups}
      <View className="mt-4 border border-border bg-surface p-4">
        <Text
          className={
            en
              ? "font-headline text-2xl text-foreground"
              : "font-headline-thai text-2xl text-foreground"
          }
        >
          {en ? "Key events" : "เหตุการณ์สำคัญ"}
        </Text>
        {eventCheck && <Text className="mt-1 font-body-thai text-sm text-muted">{eventCheck}</Text>}
        <View className="mt-5 gap-4">
          {fixture.events.length === 0 ? (
            <Text className="font-body-thai text-sm text-muted">
              {emptySection("events", "เหตุการณ์ในเกม", "ยังไม่มีเหตุการณ์ในเกม")}
            </Text>
          ) : (
            fixture.events.map((event) => {
              const { title, detail } = matchEventText(event, fixture.participants, en);
              return (
                <View className="flex-row gap-4 border-b border-border pb-3" key={event.id}>
                  <Text className="w-16 font-label text-sm text-primary">
                    {matchMinute(event.minute, event.extraMinute)}
                  </Text>
                  <View className="flex-1">
                    <View className="flex-row flex-wrap items-center gap-1">
                      <EventPlayer
                        en={en}
                        id={event.playerName ? event.playerId : null}
                        name={title}
                      />
                      {event.relatedPlayerName ? (
                        <>
                          <Text className="font-body-thai text-muted">→</Text>
                          <EventPlayer
                            en={en}
                            id={event.relatedPlayerId}
                            name={event.relatedPlayerName}
                          />
                        </>
                      ) : null}
                    </View>
                    {detail ? (
                      <Text className="font-body-thai text-sm text-muted">{detail}</Text>
                    ) : null}
                  </View>
                </View>
              );
            })
          )}
        </View>
      </View>
      {first !== "lineups" && lineups}
      {first !== "stats" && statistics}
      <View className="mt-4 border border-border bg-surface p-4">
        <Text
          className={
            en
              ? "font-headline text-2xl text-foreground"
              : "font-headline-thai text-2xl text-foreground"
          }
        >
          {en ? "Score details" : "รายละเอียดสกอร์"}
        </Text>
        {scores.length === 0 ? (
          <Text className="mt-4 font-body-thai text-sm text-muted">
            {emptySection("scores", "รายละเอียดสกอร์", "ยังไม่มีรายละเอียดสกอร์")}
          </Text>
        ) : (
          <View className="mt-4 gap-2">
            {scores.map((score, index) => (
              <View
                className="flex-row justify-between rounded-sm bg-background p-3"
                key={`${score.description}-${index}`}
              >
                <Text className="font-body-thai text-foreground">
                  {score.description} ·{" "}
                  {score.teamId
                    ? (teamName.get(score.teamId) ?? `Team ${score.teamId}`)
                    : (score.location ?? "match")}
                </Text>
                <Text className="font-headline text-xl text-primary">{score.goals ?? "–"}</Text>
              </View>
            ))}
          </View>
        )}
      </View>
      {momentum.length > 0 ? (
        <View className="mt-4 rounded-lg border border-accent/40 bg-surface p-6">
          <Text
            className={
              en
                ? "font-headline text-2xl text-foreground"
                : "font-headline-thai text-2xl text-foreground"
            }
          >
            {en ? "Attacking momentum · GOAL" : "โมเมนตัมเกมรุก · GOAL"}
          </Text>
          <Text className="mt-1 font-body-thai text-xs text-muted">
            {en
              ? "Based on changes in shots, shots on target and corners. This score is separate from xG."
              : "คำนวณจากการเปลี่ยนแปลงจำนวนยิง ยิงตรงกรอบ และเตะมุม แยกจากค่า xG"}
          </Text>
          <View className="mt-4 gap-2">
            {momentum.map((point) => (
              <View
                className="flex-row items-center gap-3 border-b border-border py-2"
                key={point.id}
              >
                <Text className="w-16 font-label text-accent">
                  {matchMinute(point.minute, point.extraMinute)}
                </Text>
                <Text className="flex-1 font-body-thai text-sm text-foreground">
                  {teamName.get(point.teamId)}
                </Text>
                <Text className="font-headline text-xl text-primary">
                  {point.value.toFixed(0)}/100
                </Text>
              </View>
            ))}
          </View>
        </View>
      ) : null}
    </>
  );
}
