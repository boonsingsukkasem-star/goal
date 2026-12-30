import { ApiRequestError, type FootballTeamProfile } from "@goal-app/api-client";
import { useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Image, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { FootballFixtureList } from "@/components/football-fixture-list";
import { FavoriteButton } from "@/components/favorite-button";
import { BackButton } from "@/components/back-button";
import { goalApi } from "@/lib/api";
import { footballRouteId } from "@/lib/route-ids";

export default function TeamScreen() {
  const { teamId } = useLocalSearchParams<{ teamId: string }>();
  const [profile, setProfile] = useState<FootballTeamProfile | null>(null);
  const [error, setError] = useState<"absent" | "unavailable" | null>(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const id = footballRouteId(teamId);
    if (!id) {
      setError("absent");
      return;
    }
    setError(null);
    setProfile(null);
    let active = true;
    void goalApi
      .getFootballTeam(id)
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
  }, [teamId, retry]);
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
            ไม่พบข้อมูลทีม
          </Text>
        ) : !profile ? (
          <ActivityIndicator className="mt-16" color="#FFD700" />
        ) : (
          <>
            <View className="mt-7 rounded-[28px] border border-border bg-surface p-7">
              {profile.team.imageUrl ? (
                <Image
                  accessibilityLabel={`ตราสัญลักษณ์ ${profile.team.name}`}
                  className="mb-5 size-20"
                  resizeMode="contain"
                  source={{ uri: profile.team.imageUrl }}
                />
              ) : null}
              <Text className="font-label text-xs tracking-[2px] text-accent">TEAM PROFILE</Text>
              <Text className="mt-2 font-headline-thai text-4xl text-foreground">
                {profile.team.name}
              </Text>
              <Text className="mt-3 font-body-thai text-muted">
                {[
                  profile.team.shortCode,
                  profile.team.founded ? `ก่อตั้ง ${profile.team.founded}` : null,
                ]
                  .filter(Boolean)
                  .join(" · ") || "Football club"}
              </Text>
              <View className="mt-5">
                <FavoriteButton entityId={profile.team.id} entityType="team" />
              </View>
            </View>
            <View className="mt-5 rounded-[24px] border border-border bg-surface p-5">
              <Text className="font-headline-thai text-2xl text-foreground">
                โปรแกรมและผลการแข่งขัน
              </Text>
              <FootballFixtureList fixtures={profile.fixtures} linkLeague />
            </View>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
