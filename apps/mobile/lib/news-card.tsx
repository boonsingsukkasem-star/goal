import { defaultTimeZone, leagueLabel } from "@goal-app/config";
import {
  isRollingNewsUrl,
  type NewsArticle,
  type PersonalizedNewsResponse,
} from "@goal-app/contracts";
import { Link } from "expo-router";
import { leagueHref, playerHref, teamHref } from "@/lib/football-links";
import { Alert, Linking, Pressable, Text, View } from "react-native";

import { memberRead, memberRequest } from "@goal-app/api-client";
import { getSupabaseClient } from "@/lib/auth/supabase";
import { goalApi } from "@/lib/api";

type Reason = PersonalizedNewsResponse["data"][number]["reasons"][number];
const reasonLabels = {
  favorite_team: { th: "ทีมโปรด", en: "Favorite team" },
  favorite_player: { th: "นักเตะโปรด", en: "Favorite player" },
  favorite_league: { th: "ลีกโปรด", en: "Favorite league" },
  trending: { th: "ข่าวมาแรง", en: "Trending" },
} satisfies Record<Reason, Record<"th" | "en", string>>;

export function recordNewsOpen(articleId: string, owner: string | undefined) {
  if (!owner) return;
  void memberRead(undefined, async (signal) =>
    goalApi.recordNewsEngagement(
      articleId,
      await memberRequest(owner, getSupabaseClient(), signal),
    ),
  ).catch(() => undefined);
}

export function MobileNewsCard({
  article,
  onOpen,
  reasons = [],
  owner,
}: {
  article: NewsArticle;
  onOpen?: () => void;
  reasons?: Reason[];
  owner?: string;
}) {
  const en = article.language === "en";
  const rolling = isRollingNewsUrl(article.primaryUrl);
  const openSource = async (url: string) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== "https:" || parsed.username || parsed.password)
        throw new Error("Invalid news link");
      await Linking.openURL(url);
      recordNewsOpen(article.id, owner);
    } catch {
      Alert.alert(
        en ? "Cannot open source" : "เปิดแหล่งข่าวไม่ได้",
        en ? "Try another source." : "กรุณาลองเปิดแหล่งข่าวอื่น",
      );
    }
  };
  return (
    <View className="rounded-lg border border-border bg-surface p-5">
      <View className="flex-row items-center justify-between gap-3">
        <Text className="font-label text-xs text-primary">{article.category.toUpperCase()}</Text>
        <Text className="font-label text-xs text-muted">
          {new Date(article.discoveredAt).toLocaleDateString(en ? "en-GB" : "th-TH", {
            dateStyle: "medium",
            timeZone: defaultTimeZone,
          })}
        </Text>
      </View>
      <Text
        className={
          en
            ? "mt-4 font-headline text-3xl text-foreground"
            : "mt-4 font-headline-thai text-3xl text-foreground"
        }
        accessibilityRole={onOpen ? "link" : "header"}
        onPress={onOpen}
      >
        {article.headline}
      </Text>
      <View className="mt-4 rounded-md bg-background p-4">
        <Text className="font-body-thai leading-7 text-foreground-warm">✦ {article.summary}</Text>
      </View>
      {!onOpen && !!article.headlineProfiles?.length && (
        <View className="mt-4 flex-row flex-wrap gap-2">
          {article.headlineProfiles.map((profile) => {
            const kind = profile.entityType;
            const href = { team: teamHref, player: playerHref, league: leagueHref }[kind](
              profile.entityId,
              en,
            );
            return (
              <Link asChild key={kind + ":" + profile.entityId} href={href}>
                <Pressable
                  accessibilityRole="link"
                  className="min-h-12 max-w-full flex-row items-center gap-2 border border-border px-3 py-2"
                >
                  <Text className="font-body-thai text-xs text-muted">
                    {en
                      ? { team: "Team", player: "Player", league: "League" }[kind]
                      : { team: "ทีม", player: "นักเตะ", league: "ลีก" }[kind]}
                  </Text>
                  <Text className="shrink font-headline-thai text-sm text-primary">
                    {leagueLabel(profile)}
                  </Text>
                </Pressable>
              </Link>
            );
          })}
        </View>
      )}
      {reasons.length > 0 && (
        <Text
          className={
            en ? "mt-3 font-label text-xs text-primary" : "mt-3 font-body-thai text-xs text-primary"
          }
        >
          {reasons.map((reason) => reasonLabels[reason][article.language]).join(" · ")}
        </Text>
      )}
      <View className="mt-4 gap-1">
        {article.summaryBullets.map((bullet, index) => (
          <Text className="font-body-thai text-sm leading-6 text-muted" key={index}>
            • {bullet}
          </Text>
        ))}
      </View>
      <Pressable
        className="mt-4 self-start py-2"
        accessibilityRole="link"
        onPress={() => void openSource(article.primaryUrl)}
      >
        <Text className="font-body-thai text-primary">
          {rolling
            ? en
              ? "Open rolling coverage ↗"
              : "เปิดหน้ารวมข่าวที่อัปเดตต่อเนื่อง ↗"
            : en
              ? "Read original story ↗"
              : "อ่านต้นฉบับ ↗"}
        </Text>
      </Pressable>
      <Text className="mt-5 font-label text-xs tracking-[1px] text-muted">
        {en ? "Sources" : "แหล่งข่าว"}
      </Text>
      <View className="mt-2 gap-2">
        {article.sources.map((source) => (
          <Pressable
            accessibilityRole="link"
            className="rounded-sm border border-border px-3 py-3"
            key={source.url}
            onPress={() => void openSource(source.url)}
          >
            <Text className="font-body-thai text-sm text-foreground">{source.title}</Text>
            <Text className="mt-1 font-label text-xs text-primary">{source.domain} ↗</Text>
          </Pressable>
        ))}
      </View>
      <Text className="mt-3 font-body-thai text-xs leading-5 text-muted">
        {en
          ? "AI summary. Check the original reporting for details."
          : "สรุปโดย AI โปรดตรวจสอบข่าวต้นฉบับก่อนตัดสินใจ"}
      </Text>
    </View>
  );
}
