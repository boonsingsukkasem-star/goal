import { semanticColors } from "@goal-app/design-tokens";
import { ApiRequestError, type FootballLeagueProfile } from "@goal-app/api-client";
import { defaultTimeZone } from "@goal-app/config";
import { Link, router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Image, Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { FootballFixtureList } from "@/components/football-fixture-list";
import { IncompleteFixturesNotice } from "@/components/football-profile";
import { FavoriteButton } from "@/components/favorite-button";
import { BackButton } from "@/components/back-button";
import { goalApi } from "@/lib/api";
import { footballRouteId } from "@/lib/route-ids";

function standingsNotice(profile: FootballLeagueProfile) {
  const state = profile.standingsStatus?.state;
  const hasRows = profile.standings.length > 0;
  if (state === "available" || state === undefined)
    return hasRows ? null : "ยังไม่มีข้อมูลตารางคะแนนจากผู้ให้บริการ";
  const message = {
    plan_limited: "แพ็กเกจ API-Football ไม่เปิดให้เข้าถึงตารางคะแนนฤดูกาลนี้",
    unsupported: "ผู้ให้บริการไม่รองรับตารางคะแนนสำหรับรายการและฤดูกาลนี้",
    error: "อัปเดตตารางคะแนนไม่สำเร็จ",
    pending: "กำลังรอข้อมูลตารางคะแนนจากผู้ให้บริการ",
    empty: "ยังไม่มีข้อมูลตารางคะแนนจากผู้ให้บริการ",
  }[state];
  return hasRows ? message + " · กำลังแสดงตารางคะแนนที่บันทึกไว้" : message;
}

export default function LeagueScreen() {
  const { leagueId, seasonId: seasonParam } = useLocalSearchParams<{
    leagueId: string;
    seasonId?: string;
  }>();
  const id = footballRouteId(leagueId);
  const seasonId = seasonParam === undefined ? undefined : footballRouteId(seasonParam);
  return <LeagueDetails key={JSON.stringify([id, seasonParam])} id={id} seasonId={seasonId} />;
}

function LeagueDetails({ id, seasonId }: { id: number | null; seasonId?: number | null }) {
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
  const notice = profile ? standingsNotice(profile) : null;
  const checkedAt = profile?.standingsStatus?.checkedAt;
  const showDefault = () => router.setParams({ seasonId: undefined });
  return (
    <SafeAreaView className="flex-1 bg-background">
      <ScrollView contentContainerClassName="px-5 pb-10 pt-4">
        <BackButton fallback="/explore" />
        {!profile && error ? (
          <View className="mt-10 gap-4">
            {error === "unavailable" ? (
              <Pressable
                accessibilityRole="button"
                className="p-4"
                onPress={() => setRetry((n) => n + 1)}
              >
                <Text className="text-center font-body-thai text-primary">
                  โหลดข้อมูลไม่ได้ · ลองใหม่
                </Text>
              </Pressable>
            ) : (
              <Text className="text-center font-headline-thai text-2xl text-foreground">
                {error === "season" ? "ไม่พบฤดูกาลนี้ในลีก" : "ไม่พบข้อมูลลีก"}
              </Text>
            )}
            {id && seasonId !== undefined ? (
              <Pressable accessibilityRole="button" className="p-3" onPress={showDefault}>
                <Text className="text-center font-body-thai text-primary">ดูฤดูกาลหลัก</Text>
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
                  accessibilityLabel={`ตราสัญลักษณ์ ${profile.league.name}`}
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
                {[profile.league.shortCode, profile.season?.name, profile.league.type]
                  .filter(Boolean)
                  .join(" · ")}
              </Text>
              <View className="mt-5">
                <FavoriteButton entityId={profile.league.id} entityType="league" />
              </View>
            </View>
            {profile.seasons && profile.seasons.length > 1 && (
              <View className="mt-5 gap-2">
                <Text className="font-body-thai text-sm text-muted">เลือกฤดูกาล</Text>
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
                        accessibilityLabel={"ฤดูกาล " + season.name}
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
                          {season.isCurrent ? " · ปัจจุบัน" : ""}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              </View>
            )}
            <View className="mt-5 rounded-lg border border-border bg-surface p-5">
              <Text className="font-headline-thai text-2xl text-foreground">ตารางคะแนน</Text>
              {notice && (
                <Text
                  accessibilityRole="alert"
                  className="mt-3 font-body-thai text-sm text-primary"
                >
                  {notice}
                </Text>
              )}
              {checkedAt && (
                <Text className="mt-2 font-body-thai text-xs text-muted">
                  ตรวจสอบล่าสุด ·{" "}
                  {new Date(checkedAt).toLocaleString("th-TH", {
                    timeZone: defaultTimeZone,
                    dateStyle: "medium",
                    timeStyle: "short",
                  })}
                </Text>
              )}
              {profile.standings.length > 0 && (
                <View className="mt-4 gap-1">
                  <View className="flex-row items-center border border-transparent px-2 py-2">
                    <Text className="w-7 font-label text-xs text-muted">#</Text>
                    <Text className="flex-1 font-body-thai text-xs text-muted">ทีม</Text>
                    <Text className="w-10 text-right font-body-thai text-xs text-muted">แข่ง</Text>
                    <Text
                      className="w-10 text-right font-label text-xs text-muted"
                      accessibilityLabel="ผลต่างประตู"
                    >
                      GD
                    </Text>
                    <Text className="w-11 text-right font-body-thai text-xs text-muted">แต้ม</Text>
                  </View>
                  {profile.standings.map((row) => (
                    <Link
                      asChild
                      href={{ pathname: "/team/[teamId]", params: { teamId: row.team.id } }}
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
              <Text className="font-headline-thai text-2xl text-foreground">โปรแกรมล่าสุด</Text>
              {profile.fixturesIncomplete && (
                <IncompleteFixturesNotice
                  failed={Boolean(error)}
                  pending={pending}
                  retry={() => setRetry((n) => n + 1)}
                />
              )}
              {(!profile.fixturesIncomplete || profile.fixtures.length > 0) && (
                <FootballFixtureList fixtures={profile.fixtures} />
              )}
            </View>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
