import { semanticColors } from "@goal-app/design-tokens";
import type { FootballTeamProfile } from "@goal-app/api-client";
import { getTeamForm } from "@goal-app/config";
import { Link, useLocalSearchParams } from "expo-router";
import { ActivityIndicator, Pressable, Image, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { compareHref, matchHref } from "@/lib/football-links";
import { FootballFixtureList } from "@/components/football-fixture-list";
import { FavoriteButton } from "@/components/favorite-button";
import { IncompleteFixturesNotice, useFootballProfile } from "@/components/football-profile";
import { BackButton } from "@/components/back-button";
import { goalApi } from "@/lib/api";
import { footballRouteId } from "@/lib/route-ids";

const formColors = { W: "text-primary", D: "text-foreground", L: "text-destructive" };

function TeamForm({ profile, en }: { profile: FootballTeamProfile; en: boolean }) {
  const formLabels = en ? { W: "Win", D: "Draw", L: "Loss" } : { W: "ชนะ", D: "เสมอ", L: "แพ้" };
  const form = getTeamForm(profile.fixtures, profile.team.id);
  if (!form.length) return null;
  return (
    <View className="mt-5">
      <Text className="font-headline-thai text-lg text-foreground">
        {en ? "Recent form" : "ฟอร์มล่าสุด"}
      </Text>
      <Text className="mt-1 font-body-thai text-xs text-muted">
        {en
          ? "Latest first · Tap a result for details"
          : "เรียงจากนัดล่าสุด · แตะเพื่อดูรายละเอียด"}
      </Text>
      <View className="mt-3 flex-row flex-wrap gap-2">
        {form.map(({ fixtureId, result }) => (
          <Link asChild key={fixtureId} href={matchHref(fixtureId, en)}>
            <Pressable
              className="rounded-sm border border-border bg-background p-3"
              accessibilityLabel={[
                formLabels[result],
                profile.fixtures.find((item) => item.id === fixtureId)?.name,
              ]
                .filter(Boolean)
                .join(" · ")}
            >
              <Text className={`font-headline-thai text-sm ${formColors[result]}`}>
                {formLabels[result]}
              </Text>
            </Pressable>
          </Link>
        ))}
      </View>
    </View>
  );
}

export default function TeamScreen() {
  const { language, teamId } = useLocalSearchParams<{ language?: string; teamId: string }>();
  const id = footballRouteId(teamId);
  return <TeamDetails en={language === "en"} key={id} id={id} />;
}

function TeamDetails({ en, id }: { en: boolean; id: number | null }) {
  const { profile, error, pending, retry } = useFootballProfile(id, goalApi.getFootballTeam);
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
            {en ? "Team not found" : "ไม่พบข้อมูลทีม"}
          </Text>
        ) : !profile ? (
          <ActivityIndicator className="mt-16" color={semanticColors.primary} />
        ) : (
          <>
            <View className="mt-7 rounded-lg border border-border bg-surface p-7">
              {profile.team.imageUrl ? (
                <Image
                  accessibilityLabel={
                    en ? profile.team.name + " badge" : `ตราสัญลักษณ์ ${profile.team.name}`
                  }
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
                  profile.team.country,
                  profile.team.shortCode,
                  profile.team.founded
                    ? (en ? "Founded " : "ก่อตั้ง ") + profile.team.founded
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ") || "Football club"}
              </Text>
              <View className="mt-5">
                <FavoriteButton en={en} entityId={profile.team.id} entityType="team" />
                <Link
                  href={compareHref("team", profile.team.id, en)}
                  className="mt-2 self-start py-3 font-headline-thai text-primary"
                >
                  {en ? "Compare team" : "เปรียบเทียบทีม"}
                </Link>
              </View>
              <TeamForm en={en} profile={profile} />
            </View>
            <View className="mt-5 rounded-lg border border-border bg-surface p-5">
              <Text className="font-headline-thai text-2xl text-foreground">
                {en ? "Fixtures and results" : "โปรแกรมและผลการแข่งขัน"}
              </Text>
              {profile.fixturesIncomplete && (
                <IncompleteFixturesNotice
                  en={en}
                  failed={Boolean(error)}
                  pending={pending}
                  retry={retry}
                />
              )}
              {(!profile.fixturesIncomplete || profile.fixtures.length > 0) && (
                <FootballFixtureList en={en} fixtures={profile.fixtures} teamId={profile.team.id} />
              )}
            </View>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
