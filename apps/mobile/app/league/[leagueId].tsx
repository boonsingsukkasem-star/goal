import { semanticColors } from "@goal-app/design-tokens";
import { ApiRequestError, type FootballLeagueProfile } from "@goal-app/api-client";
import { defaultTimeZone, getLeagueForm, formResultLabel } from "@goal-app/config";
import { Link, router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Image, Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { teamHref, matchHref } from "@/lib/football-links";
import { FootballFixtureList } from "@/components/football-fixture-list";
import { IncompleteFixturesNotice } from "@/components/football-profile";
import { FavoriteButton } from "@/components/favorite-button";
import { BackButton } from "@/components/back-button";
import { goalApi } from "@/lib/api";
import { footballRouteId } from "@/lib/route-ids";

function standingsNotice(profile: FootballLeagueProfile, en: boolean) {
  const state = profile.standingsStatus?.state;
  const hasRows = profile.standings.length > 0;
  if (profile.standingsStatus?.refreshIssue === "quota") {
    const message = en
      ? "Standings updates are temporarily limited by the request quota."
      : "โควตาอัปเดตตารางคะแนนไม่เพียงพอในขณะนี้";
    return hasRows
      ? message + (en ? " Showing saved standings." : " · กำลังแสดงตารางคะแนนที่บันทึกไว้")
      : message;
  }
  if ((state === "available" || state === undefined) && hasRows) return null;
  const message = (
    en
      ? {
          plan_limited: "This API-Football plan does not include standings for this season.",
          unsupported: "Standings are unavailable for this competition and season.",
          error: "Could not update standings",
          pending: "Waiting for standings from the provider",
          empty: "No standings from the provider yet",
        }
      : {
          plan_limited: "แพ็กเกจ API-Football ไม่เปิดให้เข้าถึงตารางคะแนนฤดูกาลนี้",
          unsupported: "ผู้ให้บริการไม่รองรับตารางคะแนนสำหรับรายการและฤดูกาลนี้",
          error: "อัปเดตตารางคะแนนไม่สำเร็จ",
          pending: "กำลังรอข้อมูลตารางคะแนนจากผู้ให้บริการ",
          empty: "ยังไม่มีข้อมูลตารางคะแนนจากผู้ให้บริการ",
        }
  )[state === undefined || state === "available" ? "empty" : state];
  return hasRows
    ? message + (en ? " · Showing saved standings" : " · กำลังแสดงตารางคะแนนที่บันทึกไว้")
    : message;
}

export default function LeagueScreen() {
  const {
    language,
    leagueId,
    seasonId: seasonParam,
  } = useLocalSearchParams<{ language?: string; leagueId: string; seasonId?: string }>();
  const id = footballRouteId(leagueId);
  const seasonId = seasonParam === undefined ? undefined : footballRouteId(seasonParam);
  return (
    <LeagueDetails
      en={language === "en"}
      key={JSON.stringify([id, seasonParam])}
      id={id}
      seasonId={seasonId}
    />
  );
}

function LeagueDetails({
  en,
  id,
  seasonId,
}: {
  en: boolean;
  id: number | null;
  seasonId?: number | null;
}) {
  const [profile, setProfile] = useState<FootballLeagueProfile | null>(null);
  const [error, setError] = useState<"absent" | "season" | "unavailable" | null>(
    !id ? "absent" : seasonId === null ? "season" : null,
  );
  const [retry, setRetry] = useState(0);
  const [pending, setPending] = useState(false);
  useEffect(() => {
    if (!id || seasonId === null) return;
    setError(null);
    setPending(true);
    let active = true;
    const request =
      seasonId === undefined
        ? goalApi.getFootballLeague(id)
        : goalApi.getFootballLeague(id, { seasonId });
    void request
      .then((value) => {
        if (!active) return;
        if (seasonId !== undefined && value.season?.id !== seasonId) setError("season");
        else setProfile(value);
      })
      .catch((reason: unknown) => {
        if (active)
          setError(
            reason instanceof ApiRequestError && reason.status === 404
              ? seasonId === undefined
                ? "absent"
                : "season"
              : "unavailable",
          );
      })
      .finally(() => {
        if (active) setPending(false);
      });
    return () => {
      active = false;
    };
  }, [id, seasonId, retry]);
  const form =
    profile && !profile.standings.length
      ? getLeagueForm(profile.formFixtures ?? profile.fixtures)
      : [];
  const notice = profile ? standingsNotice(profile, en) : null;
  const checkedAt = profile?.standingsStatus?.checkedAt;
  const showDefault = () => router.setParams({ seasonId: undefined });
  return (
    <SafeAreaView className="flex-1 bg-background">
      <ScrollView contentContainerClassName="px-5 pb-10 pt-4">
        <BackButton en={en} fallback="/explore" />
        {!profile && error ? (
          <View className="mt-10 gap-4">
            {error === "unavailable" ? (
              <Pressable
                accessibilityRole="button"
                className="p-4"
                onPress={() => setRetry((n) => n + 1)}
              >
                <Text className="text-center font-body-thai text-primary">
                  {en ? "Could not load data · Retry" : "โหลดข้อมูลไม่ได้ · ลองใหม่"}
                </Text>
              </Pressable>
            ) : (
              <Text className="text-center font-headline-thai text-2xl text-foreground">
                {error === "season"
                  ? en
                    ? "Season not found in this league"
                    : "ไม่พบฤดูกาลนี้ในลีก"
                  : en
                    ? "League not found"
                    : "ไม่พบข้อมูลลีก"}
              </Text>
            )}
            {id && seasonId !== undefined ? (
              <Pressable accessibilityRole="button" className="p-3" onPress={showDefault}>
                <Text className="text-center font-body-thai text-primary">
                  {en ? "View default season" : "ดูฤดูกาลหลัก"}
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : !profile ? (
          <ActivityIndicator className="mt-16" color={semanticColors.primary} />
        ) : (
          <>
            <View className="mt-7 rounded-lg border border-border bg-surface p-7">
              {profile.league.imageUrl ? (
                <Image
                  accessibilityLabel={
                    en ? profile.league.name + " badge" : `ตราสัญลักษณ์ ${profile.league.name}`
                  }
                  className="mb-5 size-20"
                  resizeMode="contain"
                  source={{ uri: profile.league.imageUrl }}
                />
              ) : null}
              <Text className="font-label text-xs tracking-[2px] text-accent">LEAGUE PROFILE</Text>
              <Text className="mt-2 font-headline-thai text-4xl text-foreground">
                {profile.league.name}
              </Text>
              <Text className="mt-3 font-body-thai text-muted">
                {[
                  profile.league.country,
                  profile.league.shortCode,
                  profile.season?.name,
                  profile.league.type,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </Text>
              <View className="mt-5">
                <FavoriteButton en={en} entityId={profile.league.id} entityType="league" />
              </View>
            </View>
            {profile.seasons && profile.seasons.length > 1 && (
              <View className="mt-5 gap-2">
                <Text className="font-body-thai text-sm text-muted">
                  {en ? "Select season" : "เลือกฤดูกาล"}
                </Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerClassName="gap-2"
                >
                  {profile.seasons.map((season) => {
                    const selected = profile.season?.id === season.id;
                    return (
                      <Pressable
                        key={season.id}
                        accessibilityRole="tab"
                        accessibilityState={{ selected }}
                        accessibilityLabel={(en ? "Season " : "ฤดูกาล ") + season.name}
                        className={
                          selected
                            ? "bg-primary px-4 py-3"
                            : "border border-border bg-surface px-4 py-3"
                        }
                        onPress={() => {
                          if (!selected) router.setParams({ seasonId: String(season.id) });
                        }}
                      >
                        <Text
                          className={
                            selected
                              ? "font-body-thai text-primary-foreground"
                              : "font-body-thai text-foreground"
                          }
                        >
                          {season.name}
                          {season.isCurrent ? (en ? " · Current" : " · ปัจจุบัน") : ""}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              </View>
            )}
            <View className="mt-5 rounded-lg border border-border bg-surface p-5">
              <Text className="font-headline-thai text-2xl text-foreground">
                {en ? "Standings" : "ตารางคะแนน"}
              </Text>
              {notice && (
                <Text
                  accessibilityRole="alert"
                  className="mt-3 font-body-thai text-sm text-primary"
                >
                  {notice}
                </Text>
              )}
              {!profile.fixturesIncomplete && profile.standingsStatus?.state === "error" && (
                <Pressable
                  accessibilityRole="button"
                  disabled={pending}
                  className="self-start py-3"
                  onPress={() => setRetry((n) => n + 1)}
                >
                  <Text className="font-body-thai text-sm text-primary">
                    {pending
                      ? en
                        ? "Updating standings…"
                        : "กำลังอัปเดตตารางคะแนน…"
                      : error
                        ? en
                          ? "Update failed · Retry"
                          : "อัปเดตไม่สำเร็จ · ลองใหม่"
                        : en
                          ? "Retry standings"
                          : "ลองโหลดตารางคะแนนใหม่"}
                  </Text>
                </Pressable>
              )}
              {checkedAt && (
                <Text className="mt-2 font-body-thai text-xs text-muted">
                  {en ? "Last checked" : "ตรวจสอบล่าสุด"} ·{" "}
                  {new Date(checkedAt).toLocaleString(en ? "en-GB" : "th-TH", {
                    timeZone: defaultTimeZone,
                    dateStyle: "medium",
                    timeStyle: "short",
                  })}
                </Text>
              )}
              {form.length > 0 && (
                <View className="mt-5">
                  <Text className="font-headline-thai text-xl text-foreground">
                    {en ? "Form from saved results" : "ฟอร์มจากผลที่บันทึกไว้"}
                  </Text>
                  <Text className="mt-1 font-body-thai text-sm text-muted">
                    {en
                      ? "Up to five games per team this season · Latest first · Tap a result for details"
                      : "สูงสุด 5 นัดต่อทีมในฤดูกาลนี้ · นัดล่าสุดอยู่ซ้าย · แตะผลเพื่อดูเกม"}
                  </Text>
                  <Text className="mt-2 font-body-thai text-xs text-muted">
                    {en ? "W Win · D Draw · L Loss" : "W ชนะ · D เสมอ · L แพ้"}
                  </Text>
                  {form.map(({ team, results }) => (
                    <View key={team.id} className="mt-3 border-t border-border py-2">
                      <Link
                        href={teamHref(team.id, en)}
                        className="py-2 font-body-thai text-foreground"
                      >
                        {team.name}
                      </Link>
                      <View className="flex-row flex-wrap gap-2">
                        {results.map((game) => (
                          <Link asChild key={game.fixtureId} href={matchHref(game.fixtureId, en)}>
                            <Pressable
                              accessibilityRole="link"
                              accessibilityLabel={formResultLabel(team.name, game, en)}
                              className="min-h-11 min-w-11 items-center justify-center border border-border bg-background"
                            >
                              <Text
                                className={
                                  game.result === "W"
                                    ? "font-label text-primary"
                                    : game.result === "L"
                                      ? "font-label text-destructive"
                                      : "font-label text-foreground"
                                }
                              >
                                {game.result}
                              </Text>
                            </Pressable>
                          </Link>
                        ))}
                      </View>
                    </View>
                  ))}
                </View>
              )}
              {profile.standings.length > 0 && (
                <View className="mt-4 gap-1">
                  <View className="flex-row items-center border border-transparent px-2 py-2">
                    <Text className="w-7 font-label text-xs text-muted">#</Text>
                    <Text className="flex-1 font-body-thai text-xs text-muted">
                      {en ? "Team" : "ทีม"}
                    </Text>
                    <Text className="w-10 text-right font-body-thai text-xs text-muted">
                      {en ? "Pld" : "แข่ง"}
                    </Text>
                    <Text
                      className="w-10 text-right font-label text-xs text-muted"
                      accessibilityLabel={en ? "Goal difference" : "ผลต่างประตู"}
                    >
                      GD
                    </Text>
                    <Text className="w-11 text-right font-body-thai text-xs text-muted">
                      {en ? "Pts" : "แต้ม"}
                    </Text>
                  </View>
                  {profile.standings.map((row) => (
                    <Link
                      asChild
                      href={teamHref(row.team.id, en)}
                      key={`${row.groupName ?? ""}:${row.team.id}`}
                    >
                      <Pressable className="flex-row items-center rounded-sm border border-border bg-background px-2 py-3">
                        <Text className="w-7 font-label text-primary">{row.position}</Text>
                        <View className="flex-1">
                          <Text className="font-body-thai text-foreground">{row.team.name}</Text>
                          {row.groupName && (
                            <Text className="font-body-thai text-xs text-muted">
                              {row.groupName}
                            </Text>
                          )}
                        </View>
                        <Text className="w-10 text-right font-label text-foreground">
                          {row.details.PLAYED ?? row.details.OVERALL_MATCHES_PLAYED ?? "–"}
                        </Text>
                        <Text className="w-10 text-right font-label text-foreground">
                          {row.details.GOAL_DIFFERENCE ??
                            row.details.OVERALL_GOAL_DIFFERENCE ??
                            "–"}
                        </Text>
                        <Text className="w-11 text-right font-headline text-lg text-foreground">
                          {row.points}
                        </Text>
                      </Pressable>
                    </Link>
                  ))}
                </View>
              )}
            </View>
            <View className="mt-5 rounded-lg border border-border bg-surface p-5">
              <Text className="font-headline-thai text-2xl text-foreground">
                {en ? "Latest fixtures" : "โปรแกรมล่าสุด"}
              </Text>
              {profile.fixturesIncomplete && (
                <IncompleteFixturesNotice
                  en={en}
                  failed={Boolean(error)}
                  pending={pending}
                  retry={() => setRetry((n) => n + 1)}
                />
              )}
              {(!profile.fixturesIncomplete || profile.fixtures.length > 0) && (
                <FootballFixtureList en={en} fixtures={profile.fixtures} />
              )}
            </View>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
