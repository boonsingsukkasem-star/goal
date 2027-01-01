import { semanticColors } from "@goal-app/design-tokens";
import {
  canShowMatchScore,
  canRetryMatchDetails,
  hasConfirmedKickoff,
  savedScoreLabel,
  shootoutLabel,
  leagueLabel,
} from "@goal-app/config";
import { ApiRequestError, type FootballFixtureDetail } from "@goal-app/api-client";
import { Link, useLocalSearchParams, useIsFocused } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { compareHref, leagueHref, teamHref } from "@/lib/football-links";
import { BackButton } from "@/components/back-button";
import { goalApi } from "@/lib/api";
import { footballRouteId, isUuid } from "@/lib/route-ids";
import { fixtureRefreshMs, matchTime, matchStatus } from "@/lib/fixture-status";
import { AiMatchPanel } from "@/components/match/ai-match-panel";
import { MatchCommunityPanel } from "@/components/match/match-community-panel";
import { MatchData } from "@/components/match/match-data";
import { RelatedNews } from "@/components/match/related-news";

export default function MatchScreen() {
  const { fixtureId, tab, analysisId, language, newsLanguage } = useLocalSearchParams<{
    fixtureId: string;
    newsLanguage?: string;
    tab?: string;
    analysisId?: string;
    language?: string;
  }>();
  const id = footballRouteId(fixtureId);
  return (
    <MatchDetail
      key={id}
      id={id}
      first={
        tab === "ai" || tab === "lineups" || tab === "stats" || tab === "news" || tab === "overview"
          ? tab
          : newsLanguage === "en" || newsLanguage === "th"
            ? "news"
            : "overview"
      }
      newsLanguage={
        newsLanguage === "en" || (newsLanguage === undefined && language === "en") ? "en" : "th"
      }
      language={language === "en" ? "en" : "th"}
      analysisId={tab === "ai" && isUuid(analysisId) ? analysisId : undefined}
    />
  );
}

function MatchDetail({
  id,
  first,
  newsLanguage,
  language,
  analysisId,
}: {
  id: number | null;
  first: "ai" | "lineups" | "stats" | "news" | "overview";
  newsLanguage: "th" | "en";
  language: "th" | "en";
  analysisId?: string;
}) {
  const focused = useIsFocused();
  const [fixture, setFixture] = useState<FootballFixtureDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<"not_found" | "unavailable" | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    if (!focused) return;
    if (!id) {
      setFixture(null);
      setError("not_found");
      setLoading(false);
      return;
    }
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      setRefreshing(true);
      try {
        const value = await goalApi.getFootballFixture(id);
        if (!active) return;
        setFixture(value);
        setError(null);
        const delay = fixtureRefreshMs(value);
        if (delay) timer = setTimeout(refresh, delay);
      } catch (reason) {
        if (!active) return;
        if (reason instanceof ApiRequestError && reason.status === 404) {
          setError("not_found");
          setFixture(null);
        } else {
          setError("unavailable");
          timer = setTimeout(refresh, 60_000);
        }
      } finally {
        if (active) {
          setRefreshing(false);
          setLoading(false);
        }
      }
    };
    void refresh();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [id, focused, retryKey]);

  const home = fixture?.participants.find((item) => item.location === "home")?.team;
  const away = fixture?.participants.find((item) => item.location === "away")?.team;
  const en = language === "en";
  const penalties = fixture && shootoutLabel(fixture, en);
  const aiPanel = fixture && (
    <AiMatchPanel
      fixture={fixture}
      fixtureId={fixture.id}
      language={language}
      analysisId={analysisId}
    />
  );
  const related = fixture && <RelatedNews fixtureId={fixture.id} initialLanguage={newsLanguage} />;

  return (
    <SafeAreaView className="flex-1 bg-background">
      <ScrollView contentContainerClassName="px-5 pb-10 pt-4">
        <BackButton en={en} fallback="/fixtures" />
        {loading ? (
          <ActivityIndicator className="mt-20" color={semanticColors.primary} />
        ) : error === "unavailable" && !fixture ? (
          <View className="mt-10 rounded-lg border border-primary/50 bg-surface p-7">
            <Text className="text-center font-headline-thai text-2xl text-foreground">
              {en ? "Could not load match details" : "โหลดรายละเอียดการแข่งขันไม่ได้"}
            </Text>
            <Text className="mt-2 text-center font-body-thai text-sm text-muted">
              {en ? "Please try again in a moment." : "ข้อมูลอาจขัดข้องชั่วคราว กรุณาลองอีกครั้ง"}
            </Text>
            <Pressable
              accessibilityRole="button"
              className="mx-auto mt-5 bg-primary px-6 py-3"
              onPress={() => {
                setLoading(true);
                setRetryKey((value) => value + 1);
              }}
            >
              <Text className="font-label text-sm text-primary-foreground">
                {en ? "Retry" : "ลองใหม่"}
              </Text>
            </Pressable>
          </View>
        ) : !fixture ? (
          <Text className="mt-16 text-center font-headline-thai text-2xl text-foreground">
            {en ? "Match not found" : "ไม่พบการแข่งขัน"}
          </Text>
        ) : (
          <>
            {fixture.source === "archived" && (
              <Text className="mt-4 font-body-thai text-primary">
                {en
                  ? "Archived match. Live updates are unavailable."
                  : "ข้อมูลจากคลังการแข่งขัน ไม่มีการอัปเดตสด"}
              </Text>
            )}
            {(error === "unavailable" || canRetryMatchDetails(fixture)) && (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ busy: refreshing, disabled: refreshing }}
                disabled={refreshing}
                className="mt-4 min-h-11 justify-center"
                onPress={() => setRetryKey((n) => n + 1)}
              >
                <Text className="font-body-thai text-primary">
                  {refreshing
                    ? en
                      ? "Refreshing…"
                      : "กำลังโหลด…"
                    : error === "unavailable" || !fixture.detailIssue
                      ? en
                        ? "Could not update match details · Retry"
                        : "อัปเดตข้อมูลไม่ได้ · ลองใหม่"
                      : en
                        ? "Refresh match details"
                        : "โหลดรายละเอียดอีกครั้ง"}
                </Text>
              </Pressable>
            )}
            <View className="mt-6 rounded-lg border border-border bg-surface p-6">
              <Link
                className="text-center font-label text-xs tracking-[2px] text-muted"
                href={leagueHref(fixture.league.id, en, fixture.seasonId)}
              >
                {leagueLabel(fixture.league).toUpperCase()}
              </Link>
              <View className="mt-8 flex-row items-center justify-between gap-2">
                {home ? (
                  <Link
                    className="flex-1 text-center font-headline-thai text-xl text-foreground"
                    href={teamHref(home.id, en)}
                  >
                    {home.name}
                  </Link>
                ) : (
                  <Text className="flex-1 text-center font-headline-thai text-xl text-foreground">
                    Home
                  </Text>
                )}
                <View className="rounded-md bg-background px-4 py-3">
                  <Text className="font-headline text-4xl text-foreground">
                    {canShowMatchScore(fixture.state.code)
                      ? `${fixture.homeScore ?? "–"} : ${fixture.awayScore ?? "–"}`
                      : "VS"}
                  </Text>
                </View>
                {away ? (
                  <Link
                    className="flex-1 text-center font-headline-thai text-xl text-foreground"
                    href={teamHref(away.id, en)}
                  >
                    {away.name}
                  </Link>
                ) : (
                  <Text className="flex-1 text-center font-headline-thai text-xl text-foreground">
                    Away
                  </Text>
                )}
              </View>
              <Text
                className={`mt-6 text-center font-body-thai text-sm ${fixture.scoreObservedAt || !fixture.state.code || (fixture.isLive && error === "unavailable") ? "text-muted" : "text-primary"}`}
              >
                {penalties ?? matchStatus(fixture, en, error === "unavailable")}
              </Text>
              {hasConfirmedKickoff(fixture.state.code) && (
                <Text className="mt-2 text-center font-body-thai text-sm text-muted">
                  {en ? "Kickoff" : "เวลาแข่งขัน"} · {matchTime(fixture.startsAt, en)}{" "}
                  {en ? "(Bangkok)" : "น. (เวลาไทย)"}
                </Text>
              )}
              {fixture.scoreObservedAt && (
                <Text className="mt-1 text-center font-body-thai text-xs text-muted">
                  {savedScoreLabel(fixture.scoreObservedAt, en)}
                </Text>
              )}
              {fixture.sourceUpdatedAt && fixture.sourceUpdatedAt !== fixture.scoreObservedAt && (
                <Text className="mt-1 text-center font-body-thai text-xs text-muted">
                  {en ? "Last updated" : "ข้อมูลล่าสุด"} · {matchTime(fixture.sourceUpdatedAt, en)}{" "}
                  {en ? "(Bangkok)" : "น. (เวลาไทย)"}
                </Text>
              )}
              {home && away && home.id !== away.id && (
                <Link
                  href={compareHref("team", home.id, en, away.id)}
                  className="mt-4 self-center border border-border px-4 py-3 font-headline-thai text-primary"
                >
                  {en ? "Compare teams" : "เปรียบเทียบสองทีม"}
                </Link>
              )}
            </View>
            {first === "ai" && aiPanel}
            {first === "news" && related}
            <MatchData
              first={first === "lineups" || first === "stats" ? first : undefined}
              en={en}
              fixture={fixture}
            />
            <MatchCommunityPanel
              en={en}
              startsAt={fixture.startsAt}
              fixtureId={fixture.id}
              teams={fixture.participants.map(({ team }) => ({ id: team.id, name: team.name }))}
            />
            {first !== "ai" && aiPanel}
            {first !== "news" && related}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
