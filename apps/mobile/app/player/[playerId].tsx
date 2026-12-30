import { ApiRequestError, type FootballPlayerProfile } from "@goal-app/api-client";
import { defaultTimeZone } from "@goal-app/config";
import { Link, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Image, Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { BackButton } from "@/components/back-button";
import { goalApi } from "@/lib/api";
import { footballRouteId } from "@/lib/route-ids";
import { FavoriteButton } from "@/components/favorite-button";

export default function PlayerScreen() {
  const { playerId } = useLocalSearchParams<{ playerId: string }>();
  const [profile, setProfile] = useState<FootballPlayerProfile | null>(null);
  const [error, setError] = useState<"absent" | "unavailable" | null>(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const id = footballRouteId(playerId);
    if (!id) {
      setError("absent");
      return;
    }
    setError(null);
    setProfile(null);
    let active = true;
    void goalApi
      .getFootballPlayer(id)
      .then((value) => active && setProfile(value))
      .catch(
        (reason: unknown) =>
          active &&
          setError(
            reason instanceof ApiRequestError && reason.status === 404 ? "absent" : "unavailable",
          ),
      );
    return () => {
      active = false;
    };
  }, [playerId, retry]);
  return (
    <SafeAreaView className="flex-1 bg-background">
      <ScrollView contentContainerClassName="px-5 pb-10 pt-4">
        <BackButton fallback="/explore" />
        {error === "unavailable" ? (
          <Pressable className="mt-10 p-4" onPress={() => setRetry((n) => n + 1)}>
            <Text className="text-center font-body-thai text-primary">
              โหลดข้อมูลไม่ได้ · ลองใหม่
            </Text>
          </Pressable>
        ) : error ? (
          <Text className="mt-10 text-center font-headline-thai text-2xl text-foreground">
            ไม่พบข้อมูลนักเตะ
          </Text>
        ) : !profile ? (
          <ActivityIndicator className="mt-16" color="#FFD700" />
        ) : (
          <>
            <View className="mt-7 rounded-[28px] border border-border bg-surface p-7">
              {profile.player.imageUrl ? (
                <Image
                  accessibilityLabel={`รูป ${profile.player.displayName}`}
                  className="mb-5 size-24 rounded-2xl"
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
            <View className="mt-5 rounded-[24px] border border-border bg-surface p-5">
              <Text className="font-headline-thai text-2xl text-foreground">การแข่งขันล่าสุด</Text>
              <View className="mt-4 gap-3">
                {profile.recentFixtures.length === 0 ? (
                  <Text className="font-body-thai text-sm text-muted">
                    ยังไม่มีข้อมูลการแข่งขันล่าสุด
                  </Text>
                ) : (
                  profile.recentFixtures.map((fixture) => (
                    <View
                      key={fixture.fixtureId}
                      className="rounded-2xl border border-border bg-background p-4"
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
                          <Text className="mt-1 font-label text-xs text-muted">
                            {new Date(fixture.startsAt).toLocaleString("th-TH", {
                              timeZone: defaultTimeZone,
                            })}
                            {fixture.jerseyNumber !== null ? " · #" + fixture.jerseyNumber : ""}
                          </Text>
                        </Pressable>
                      </Link>
                      <Link
                        className="mt-2 py-2 font-body-thai text-sm text-primary"
                        href={{ pathname: "/team/[teamId]", params: { teamId: fixture.teamId } }}
                      >
                        ดูทีมในนัดนี้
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
