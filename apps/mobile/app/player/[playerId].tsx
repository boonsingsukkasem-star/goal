import { semanticColors } from "@goal-app/design-tokens";
import type { FootballPlayerProfile } from "@goal-app/api-client";
import { defaultTimeZone } from "@goal-app/config";
import { Link, useLocalSearchParams } from "expo-router";
import { ActivityIndicator, Image, Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { IncompleteFixturesNotice, useFootballProfile } from "@/components/football-profile";
import { BackButton } from "@/components/back-button";
import { goalApi } from "@/lib/api";
import { footballRouteId } from "@/lib/route-ids";
import { FavoriteButton } from "@/components/favorite-button";

const participation = {
  starter: "ตัวจริง",
  substitute: "ลงสำรอง",
  unused: "สำรองไม่ได้ลงสนาม",
  unknown: null,
};

function FixtureStats({ fixture }: { fixture: FootballPlayerProfile["recentFixtures"][number] }) {
  const { minutes, goals, assists, rating } = fixture;
  const summary = [
    minutes == null ? null : minutes + " นาที",
    goals == null ? null : goals + " ประตู",
    assists == null ? null : assists + " แอสซิสต์",
    rating == null ? null : "เรตติ้ง " + rating,
  ]
    .filter(Boolean)
    .join(" · ");
  return summary ? (
    <Text className="mt-2 font-body-thai text-sm text-foreground">{summary}</Text>
  ) : null;
}

export default function PlayerScreen() {
  const { playerId } = useLocalSearchParams<{ playerId: string }>();
  const id = footballRouteId(playerId);
  return <PlayerDetails key={id} id={id} />;
}

function PlayerDetails({ id }: { id: number | null }) {
  const { profile, error, pending, retry } = useFootballProfile(id, goalApi.getFootballPlayer);
  return (
    <SafeAreaView className="flex-1 bg-background">
      <ScrollView contentContainerClassName="px-5 pb-10 pt-4">
        <BackButton fallback="/explore" />
        {!profile && error === "unavailable" ? (
          <Pressable accessibilityRole="button" className="mt-10 p-4" onPress={retry}>
            <Text className="text-center font-body-thai text-primary">
              โหลดข้อมูลไม่ได้ · ลองใหม่
            </Text>
          </Pressable>
        ) : !profile && error ? (
          <Text className="mt-10 text-center font-headline-thai text-2xl text-foreground">
            ไม่พบข้อมูลนักเตะ
          </Text>
        ) : !profile ? (
          <ActivityIndicator className="mt-16" color={semanticColors.primary} />
        ) : (
          <>
            <View className="mt-7 rounded-lg border border-border bg-surface p-7">
              {profile.player.imageUrl ? (
                <Image
                  accessibilityLabel={`รูป ${profile.player.displayName}`}
                  className="mb-5 size-24 rounded-md"
                  resizeMode="cover"
                  source={{ uri: profile.player.imageUrl }}
                />
              ) : null}
              <Text className="font-label text-xs tracking-[2px] text-accent">PLAYER PROFILE</Text>
              <Text className="mt-2 font-headline-thai text-4xl text-foreground">
                {profile.player.displayName}
              </Text>
              <Text className="mt-3 font-body-thai text-muted">
                {profile.player.dateOfBirth
                  ? `เกิด ${new Date(profile.player.dateOfBirth).toLocaleDateString("th-TH", { timeZone: defaultTimeZone })}`
                  : "Football player"}
              </Text>
              <View className="mt-5">
                <FavoriteButton entityId={profile.player.id} entityType="player" />
              </View>
            </View>
            <View className="mt-5 rounded-lg border border-border bg-surface p-5">
              <Text className="font-headline-thai text-2xl text-foreground">การแข่งขันล่าสุด</Text>
              {profile.fixturesIncomplete && (
                <IncompleteFixturesNotice failed={Boolean(error)} pending={pending} retry={retry} />
              )}
              <View className="mt-4 gap-3">
                {!profile.fixturesIncomplete && profile.recentFixtures.length === 0 ? (
                  <Text className="font-body-thai text-sm text-muted">
                    ยังไม่มีข้อมูลการแข่งขันล่าสุด
                  </Text>
                ) : (
                  profile.recentFixtures.map((fixture) => (
                    <View
                      key={fixture.fixtureId}
                      className="rounded-md border border-border bg-background p-4"
                    >
                      <Link
                        asChild
                        href={{
                          pathname: "/match/[fixtureId]",
                          params: { fixtureId: fixture.fixtureId },
                        }}
                      >
                        <Pressable>
                          <Text className="font-body-thai text-foreground">
                            {fixture.fixtureName}
                          </Text>
                          <Text className="mt-1 font-body-thai text-xs text-muted">
                            {new Date(fixture.startsAt).toLocaleString("th-TH", {
                              timeZone: defaultTimeZone,
                              dateStyle: "medium",
                              timeStyle: "short",
                            })}
                            {fixture.jerseyNumber != null ? " · #" + fixture.jerseyNumber : ""}
                            {fixture.participation && participation[fixture.participation]
                              ? " · " + participation[fixture.participation]
                              : ""}
                          </Text>
                          <FixtureStats fixture={fixture} />
                        </Pressable>
                      </Link>
                      <Link
                        className="mt-2 py-2 font-body-thai text-sm text-primary"
                        href={{ pathname: "/team/[teamId]", params: { teamId: fixture.teamId } }}
                      >
                        {fixture.teamName ? "ทีมในนัดนี้ · " + fixture.teamName : "ดูทีมในนัดนี้"}
                      </Link>
                    </View>
                  ))
                )}
              </View>
            </View>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
