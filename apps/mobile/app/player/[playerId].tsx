import { semanticColors } from "@goal-app/design-tokens";

import { defaultTimeZone } from "@goal-app/config";
import { Link, useLocalSearchParams } from "expo-router";
import { ActivityIndicator, Image, Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { playerDetails } from "@/lib/player-match";
import { compareHref, matchHref, teamHref } from "@/lib/football-links";
import { IncompleteFixturesNotice, useFootballProfile } from "@/components/football-profile";
import { BackButton } from "@/components/back-button";
import { goalApi } from "@/lib/api";
import { footballRouteId } from "@/lib/route-ids";
import { FavoriteButton } from "@/components/favorite-button";

export default function PlayerScreen() {
  const { language, playerId } = useLocalSearchParams<{ language?: string; playerId: string }>();
  const id = footballRouteId(playerId);
  return <PlayerDetails en={language === "en"} key={id} id={id} />;
}

function PlayerDetails({ en, id }: { en: boolean; id: number | null }) {
  const { profile, error, pending, retry } = useFootballProfile(id, goalApi.getFootballPlayer);
  return (
    <SafeAreaView className="flex-1 bg-background">
      <ScrollView contentContainerClassName="px-5 pb-10 pt-4">
        <BackButton en={en} fallback="/explore" />
        {!profile && error === "unavailable" ? (
          <Pressable accessibilityRole="button" className="mt-10 p-4" onPress={retry}>
            <Text className="text-center font-body-thai text-primary">
              {en ? "Could not load data · Retry" : "โหลดข้อมูลไม่ได้ · ลองใหม่"}
            </Text>
          </Pressable>
        ) : !profile && error ? (
          <Text className="mt-10 text-center font-headline-thai text-2xl text-foreground">
            {en ? "Player not found" : "ไม่พบข้อมูลนักเตะ"}
          </Text>
        ) : !profile ? (
          <ActivityIndicator className="mt-16" color={semanticColors.primary} />
        ) : (
          <>
            <View className="mt-7 rounded-lg border border-border bg-surface p-7">
              {profile.player.imageUrl ? (
                <Image
                  accessibilityLabel={
                    en ? profile.player.displayName : `รูป ${profile.player.displayName}`
                  }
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
                  ? (en ? "Born " : "เกิด ") +
                    new Date(profile.player.dateOfBirth).toLocaleDateString(
                      en ? "en-GB" : "th-TH",
                      { timeZone: defaultTimeZone },
                    )
                  : "Football player"}
              </Text>
              <View className="mt-5">
                <FavoriteButton en={en} entityId={profile.player.id} entityType="player" />
                <Link
                  href={compareHref("player", profile.player.id, en)}
                  className="mt-2 self-start py-3 font-headline-thai text-primary"
                >
                  {en ? "Compare player" : "เปรียบเทียบนักเตะ"}
                </Link>
              </View>
            </View>
            <View className="mt-5 rounded-lg border border-border bg-surface p-5">
              <Text className="font-headline-thai text-2xl text-foreground">
                {en ? "Recent matches" : "การแข่งขันล่าสุด"}
              </Text>
              {profile.fixturesIncomplete && (
                <IncompleteFixturesNotice
                  en={en}
                  failed={Boolean(error)}
                  pending={pending}
                  retry={retry}
                />
              )}
              <View className="mt-4 gap-3">
                {!profile.fixturesIncomplete && profile.recentFixtures.length === 0 ? (
                  <Text className="font-body-thai text-sm text-muted">
                    {en ? "No recent match data" : "ยังไม่มีข้อมูลการแข่งขันล่าสุด"}
                  </Text>
                ) : (
                  profile.recentFixtures.map((fixture) => {
                    const { detail, stats } = playerDetails(fixture, en, false);
                    return (
                      <View
                        key={fixture.fixtureId}
                        className="rounded-md border border-border bg-background p-4"
                      >
                        <Link asChild href={matchHref(fixture.fixtureId, en)}>
                          <Pressable>
                            <Text className="font-body-thai text-foreground">
                              {fixture.fixtureName}
                            </Text>
                            <Text className="mt-1 font-body-thai text-xs text-muted">
                              {new Date(fixture.startsAt).toLocaleString(en ? "en-GB" : "th-TH", {
                                timeZone: defaultTimeZone,
                                dateStyle: "medium",
                                timeStyle: "short",
                              })}
                              {detail ? " · " + detail : ""}
                            </Text>
                            {stats && (
                              <Text className="mt-2 font-body-thai text-sm text-foreground">
                                {stats}
                              </Text>
                            )}
                          </Pressable>
                        </Link>
                        <Link
                          className="mt-2 py-2 font-body-thai text-sm text-primary"
                          href={teamHref(fixture.teamId, en)}
                        >
                          {fixture.teamName
                            ? (en ? "Team for this match · " : "ทีมในนัดนี้ · ") + fixture.teamName
                            : en
                              ? "View team for this match"
                              : "ดูทีมในนัดนี้"}
                        </Link>
                      </View>
                    );
                  })
                )}
              </View>
            </View>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
