import type {
  FootballComparisonOptionsResponseDataItem,
  FootballPlayerProfile,
  FootballTeamProfile,
} from "@goal-app/api-client";
import { defaultTimeZone } from "@goal-app/config";
import { Link } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";

import { goalApi } from "@/lib/api";

type Profile = FootballPlayerProfile | FootballTeamProfile;
type PlayerMatch = FootballPlayerProfile["recentFixtures"][number];

function playerDetails(match: PlayerMatch, en: boolean) {
  const roles = en
    ? { starter: "Starter", substitute: "Substitute", unused: "Unused substitute", unknown: null }
    : { starter: "ตัวจริง", substitute: "ลงสำรอง", unused: "สำรองไม่ได้ลงสนาม", unknown: null };
  return {
    id: match.fixtureId,
    name: match.fixtureName,
    startsAt: match.startsAt,
    detail: [
      match.teamName,
      match.jerseyNumber == null ? null : "#" + match.jerseyNumber,
      match.participation && roles[match.participation],
    ]
      .filter(Boolean)
      .join(" · "),
    stats: [
      match.minutes == null ? null : match.minutes + (en ? " min" : " นาที"),
      match.goals == null
        ? null
        : match.goals + (en ? (match.goals === 1 ? " goal" : " goals") : " ประตู"),
      match.assists == null
        ? null
        : match.assists + (en ? (match.assists === 1 ? " assist" : " assists") : " แอสซิสต์"),
      match.rating == null ? null : (en ? "Rating " : "เรตติ้ง ") + match.rating,
    ]
      .filter(Boolean)
      .join(" · "),
  };
}

function recentMatches(profile: Profile, en: boolean) {
  const matches =
    "player" in profile
      ? profile.recentFixtures.map((match) => playerDetails(match, en))
      : profile.fixtures
          .filter(
            (match) =>
              !match.isLive && ["FT", "AET", "PEN", "AWD", "WO"].includes(match.state.code ?? ""),
          )
          .map((match) => ({
            id: match.id,
            name: match.name,
            startsAt: match.startsAt,
            detail:
              match.homeScore == null || match.awayScore == null
                ? match.state.code
                : match.homeScore + "–" + match.awayScore,
            stats: null,
          }));
  return matches.sort((a, b) => Date.parse(b.startsAt) - Date.parse(a.startsAt)).slice(0, 5);
}

export function CompareRecentContext({
  id,
  entityType,
  name,
  onRestore,
  side,
  en,
}: {
  id: number;
  entityType: "player" | "team";
  name: string | null;
  onRestore: (item: FootballComparisonOptionsResponseDataItem) => void;
  side: "A" | "B";
  en: boolean;
}) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setStatus("loading");
    const request =
      entityType === "team"
        ? goalApi.getFootballTeam(id, { signal })
        : goalApi.getFootballPlayer(id, { signal });
    void request
      .then((value) => {
        if (signal.aborted) return;
        const item =
          "player" in value
            ? { ...value.player, entityType: "player" as const }
            : { ...value.team, entityType: "team" as const };
        if (item.id !== id || item.entityType !== entityType) {
          setStatus("error");
          return;
        }
        onRestore(item);
        setProfile(value);
        setStatus("ready");
      })
      .catch(() => {
        if (!signal.aborted) setStatus("error");
      });
    return () => controller.abort();
  }, [id, entityType, attempt, onRestore]);

  const matches = profile ? recentMatches(profile, en) : [];
  return (
    <View className="mt-5 rounded-md border border-border bg-surface p-5">
      <Text accessibilityRole="header" className="font-headline-thai text-xl text-foreground">
        {en ? "Side " : "ฝั่ง "}
        {side}
        {name ? " · " + name : ""}
      </Text>
      <Text className="mt-1 font-body-thai text-xs text-muted">
        {en ? "Recent matches · API-Football" : "การแข่งขันล่าสุด · API-Football"}
      </Text>
      <View accessibilityLiveRegion="polite">
        {status === "loading" ? (
          <Text className="mt-3 font-body-thai text-muted">
            {en ? "Loading profile…" : "กำลังโหลดโปรไฟล์…"}
          </Text>
        ) : status === "error" || profile?.fixturesIncomplete ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              en ? "Retry profile " + side : "ลองโหลดโปรไฟล์ " + side + " อีกครั้ง"
            }
            className="mt-2 py-3"
            onPress={() => setAttempt((value) => value + 1)}
          >
            <Text className="font-body-thai text-primary">
              {status === "error"
                ? en
                  ? "Could not load profile · Retry"
                  : "โหลดโปรไฟล์ไม่สำเร็จ · ลองใหม่"
                : en
                  ? "Some matches may be missing · Retry"
                  : "ข้อมูลการแข่งขันอาจไม่ครบ · ลองใหม่"}
            </Text>
          </Pressable>
        ) : !matches.length ? (
          <Text className="mt-3 font-body-thai text-muted">
            {en ? "No recent matches" : "ยังไม่มีการแข่งขันล่าสุด"}
          </Text>
        ) : null}
      </View>
      {matches.map((match) => (
        <Link
          key={match.id}
          asChild
          href={{
            pathname: "/match/[fixtureId]",
            params: { fixtureId: match.id, ...(en && { language: "en" }) },
          }}
        >
          <Pressable className="mt-3 border-t border-border pt-3">
            <Text className="font-body-thai text-xs text-muted">
              {new Date(match.startsAt).toLocaleDateString(en ? "en-GB" : "th-TH", {
                dateStyle: "medium",
                timeZone: defaultTimeZone,
              })}
            </Text>
            <Text className="mt-1 font-headline-thai text-foreground">{match.name}</Text>
            {match.detail ? (
              <Text className="mt-1 font-body-thai text-sm text-primary">{match.detail}</Text>
            ) : null}
            {match.stats ? (
              <Text className="mt-1 font-body-thai text-sm text-foreground">{match.stats}</Text>
            ) : null}
          </Pressable>
        </Link>
      ))}
    </View>
  );
}
