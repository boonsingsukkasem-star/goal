import { memberRequest } from "@goal-app/api-client";
import {
  matchAiMomentum,
  matchPlayerRatings,
  type FootballFixtureDetail,
} from "@goal-app/contracts";
import { authHref, playerHref } from "@/lib/football-links";
import { semanticColors } from "@goal-app/design-tokens";
import { Link } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";

import { goalApi } from "@/lib/api";
import { getSupabaseClient } from "@/lib/auth/supabase";
import { useAuth } from "@/lib/auth/auth-context";

import { AiFeedback } from "@/components/ai-feedback";
import { aiTimestamp, useAiResult, useAiSubmission } from "@/lib/use-ai-result";

type MatchTarget = {
  fixture?: Pick<
    FootballFixtureDetail,
    "lineups" | "events" | "participants" | "state" | "playerStatistics"
  >;
  fixtureId: number;
  language?: "th" | "en";
  analysisId?: string;
};

export function AiMatchPanel({ fixture, fixtureId, language = "th", analysisId }: MatchTarget) {
  const { session } = useAuth();
  return (
    <MatchAnalysis
      key={JSON.stringify([fixtureId, session?.user.id, language, analysisId])}
      fixture={fixture}
      fixtureId={fixtureId}
      language={language}
      analysisId={analysisId}
      owner={session?.user.id}
    />
  );
}

function MatchAnalysis({
  fixture,
  fixtureId,
  language,
  analysisId,
  owner,
}: MatchTarget & { owner: string | undefined }) {
  const en = language === "en";
  const [target, setTarget] = useState(analysisId);
  const read = useCallback(
    (signal: AbortSignal) =>
      goalApi.getAiMatchAnalysis(
        fixtureId,
        target ? { language, analysisId: target } : { language },
        { signal },
      ),
    [fixtureId, language, target],
  );
  const ai = useAiResult(read);
  const post = useAiSubmission(ai.issue);
  const busy = post.submitting || ai.pending;
  const analysis = ai.result?.analysis ?? ai.lastCompleted?.analysis;
  const observations = matchAiMomentum(fixture?.participants ?? [], analysis?.momentum ?? []);
  const ratings = fixture && analysis ? matchPlayerRatings(fixture, analysis.playerRatings) : [];
  const missingLink =
    target &&
    !busy &&
    !post.issue &&
    !analysis &&
    (ai.issue === "missing" ||
      ai.result?.status === "failed" ||
      (!ai.issue && (ai.result?.status === null || ai.result?.status === "completed")));
  const issue = busy || missingLink ? null : (post.issue ?? ai.issue);
  const recheck = issue === "request" || issue === "read" || issue === "timeout";
  const showLatest = () => {
    if (target) setTarget(undefined);
    else ai.refresh();
  };
  const request = () =>
    post.submit(
      async (signal) =>
        goalApi.requestAiMatchAnalysis(
          fixtureId,
          { language },
          await memberRequest(owner, getSupabaseClient(), signal),
        ),
      showLatest,
    );
  const checkResult = () => {
    // A lost POST response can still mean a job exists. Read the latest result
    // before offering a second submission, even when opened from a notification.
    if (post.issue === "request") {
      post.clearIssue();
      showLatest();
    } else ai.refresh();
  };
  return (
    <View className="mt-4 rounded-lg border border-accent/40 bg-surface p-6">
      <Text className="font-label text-xs tracking-[2px] text-accent">✦ AI MATCH COMPANION</Text>
      <Text className="mt-2 font-headline-thai text-3xl text-foreground">
        {en ? "Match analysis" : "อ่านเกมให้ลึกกว่าแค่สกอร์"}
      </Text>

      {!target && !busy && !issue && !analysis && ai.result?.status === null && (
        <Text className="mt-4 font-body-thai text-sm text-muted">
          {en ? "No analysis in this language yet." : "ยังไม่มีบทวิเคราะห์ในภาษานี้"}
        </Text>
      )}
      {missingLink && (
        <View className="mt-4 rounded-md bg-background p-4">
          <Text className="font-body-thai text-sm text-foreground">
            {en ? "This analysis is unavailable." : "ไม่พบบทวิเคราะห์ที่อ้างถึง"}
          </Text>
          <Pressable accessibilityRole="button" onPress={showLatest} className="py-3">
            <Text className="font-body-thai text-primary">
              {en ? "View latest analysis" : "ดูบทวิเคราะห์ล่าสุด"}
            </Text>
          </Pressable>
        </View>
      )}

      {recheck || issue === "expired" ? null : owner ? (
        <Pressable
          accessibilityRole="button"
          className="mt-5 self-start bg-primary px-5 py-3 disabled:opacity-50"
          disabled={busy}
          onPress={() => void request()}
        >
          <Text className="font-label text-sm text-primary-foreground">
            {analysis
              ? en
                ? "Update analysis"
                : "อัปเดตบทวิเคราะห์"
              : en
                ? "Analyze this match"
                : "วิเคราะห์เกมนี้"}
          </Text>
        </Pressable>
      ) : (
        <Link asChild href={authHref(en)}>
          <Pressable className="mt-5 self-start bg-primary px-5 py-3">
            <Text className="font-label text-sm text-primary-foreground">
              {en ? "Sign in to analyze this match" : "เข้าสู่ระบบเพื่อวิเคราะห์"}
            </Text>
          </Pressable>
        </Link>
      )}

      {busy && (
        <View className="mt-5 flex-row items-center gap-3 rounded-md bg-background p-4">
          <ActivityIndicator color={semanticColors.accent} />
          <Text className="flex-1 font-body-thai text-sm text-foreground-warm">
            {post.submitting
              ? en
                ? "Requesting analysis…"
                : "กำลังส่งคำขอวิเคราะห์"
              : ai.result?.status === "queued" || ai.result?.status === "running"
                ? en
                  ? "Analyzing match events and tactics…"
                  : "AI กำลังอ่านเหตุการณ์และแผนการเล่น"
                : en
                  ? "Loading analysis…"
                  : "กำลังโหลดบทวิเคราะห์"}
          </Text>
        </View>
      )}
      <AiFeedback en={en} match issue={issue} quota={post.quota} retry={checkResult} />
      {!analysis ? (
        <View className="mt-5 rounded-md bg-background p-5">
          <Text className="text-center font-body-thai text-sm leading-6 text-muted">
            {en
              ? "Explore tactics, key moments, momentum and player ratings."
              : "วิเคราะห์แท็กติก เหตุผลของผลการแข่งขัน โมเมนตัม และคะแนนนักเตะแบบอธิบายได้"}
          </Text>
        </View>
      ) : (
        <View className="mt-6 gap-4">
          <Text className="font-body-thai text-xs text-muted">
            {busy || issue || ai.result?.status !== "completed"
              ? en
                ? "Previous analysis"
                : "ผลก่อนหน้า"
              : en
                ? "Analyzed"
                : "วิเคราะห์เมื่อ"}{" "}
            · {aiTimestamp(analysis.generatedAt, en)}
          </Text>
          <View className="rounded-md bg-background p-5">
            <Text className="font-label text-xs text-accent">
              MATCH SUMMARY · {Math.round(analysis.confidence * 100)}%
            </Text>
            <Text className="mt-2 font-headline-thai text-2xl text-foreground">
              {analysis.summary.headline}
            </Text>
            <Text className="mt-2 font-body-thai text-sm leading-6 text-foreground-warm">
              {analysis.summary.short}
            </Text>
            {analysis.summary.keyMoments.map((moment) => (
              <Text className="mt-2 font-body-thai text-xs leading-5 text-muted" key={moment}>
                • {moment}
              </Text>
            ))}
          </View>
          <View className="rounded-md border border-border p-5">
            <Text className="font-headline-thai text-2xl text-foreground">
              {en ? "What shaped the game" : "ทำไมเกมเป็นแบบนี้"}
            </Text>
            <Text className="mt-3 font-body-thai text-sm leading-6 text-foreground-warm">
              {analysis.explanation.whyResult}
            </Text>
            {analysis.explanation.decidingFactors.map((factor) => (
              <Text className="mt-2 font-body-thai text-sm text-foreground" key={factor}>
                • {factor}
              </Text>
            ))}
          </View>
          <View className="rounded-md border border-border p-5">
            <Text className="font-headline-thai text-2xl text-foreground">Tactical analysis</Text>
            {(["home", "away"] as const).map((side) => {
              const tactical = analysis.tactical[side];
              return (
                <View className="mt-4 rounded-md bg-background p-4" key={side}>
                  <Text className="font-label text-primary">
                    {side.toUpperCase()} · {tactical.formation}
                  </Text>
                  <Text className="mt-2 font-body-thai text-sm text-foreground-warm">
                    {tactical.style}
                  </Text>
                  <Text className="mt-2 font-body-thai text-xs leading-5 text-foreground">
                    {en ? "Strengths" : "จุดแข็ง"}:{" "}
                    {tactical.strengths.join(" · ") || (en ? "Insufficient data" : "ข้อมูลไม่พอ")}
                  </Text>
                  <Text className="mt-1 font-body-thai text-xs leading-5 text-muted">
                    {en ? "Weaknesses" : "จุดอ่อน"}:{" "}
                    {tactical.weaknesses.join(" · ") || (en ? "Insufficient data" : "ข้อมูลไม่พอ")}
                  </Text>
                </View>
              );
            })}
            {analysis.tactical.changes.map((change) => (
              <Text className="mt-2 font-body-thai text-sm text-foreground" key={change}>
                • {change}
              </Text>
            ))}
          </View>
          {observations.length > 0 && (
            <View className="rounded-md border border-border p-5">
              <Text className="font-headline-thai text-2xl text-foreground">
                {en ? "Momentum timeline" : "โมเมนตัมของเกม"}
              </Text>
              <Text className="mt-1 font-body-thai text-xs leading-5 text-muted">
                {en
                  ? "AI intensity out of 100, separate from xG."
                  : "ความเข้มข้นของเกมจาก AI เต็ม 100 คะแนน แยกจากค่า xG"}
              </Text>
              {observations.map((point) => (
                <View className="mt-4 gap-2" key={point.key}>
                  <Text className="font-body-thai text-sm text-accent">{point.label}</Text>
                  {point.intensity !== null && (
                    <View className="h-1.5 rounded-full bg-background">
                      <View
                        className="h-1.5 rounded-full bg-accent"
                        style={{ width: `${point.intensity}%` }}
                      />
                    </View>
                  )}
                  <Text className="font-body-thai text-xs leading-5 text-muted">
                    {point.explanation}
                  </Text>
                </View>
              ))}
            </View>
          )}
          {ratings.length > 0 && (
            <Text
              accessibilityRole="header"
              className="font-headline-thai text-2xl text-foreground"
            >
              {en ? "AI player ratings" : "คะแนนนักเตะจาก AI"}
            </Text>
          )}
          {ratings.map((player) => (
            <View className="rounded-md bg-background p-4" key={player.playerId}>
              <View className="flex-row items-center justify-between gap-3">
                <Link
                  accessibilityRole="link"
                  href={playerHref(player.playerId, en)}
                  className="flex-1 py-3 font-body-thai text-primary underline"
                >
                  {player.playerName}
                </Link>
                <Text className="font-headline text-xl text-primary">
                  {player.rating.toFixed(1)}
                </Text>
                <Text className="font-label text-xs text-muted">/ 10</Text>
              </View>
              <Text className="mt-2 font-body-thai text-xs leading-5 text-muted">
                {player.reasons.join(" · ")}
              </Text>
            </View>
          ))}
          <Text className="font-body-thai text-xs text-muted">
            {en
              ? "AI uses available match data and may make mistakes."
              : "AI วิเคราะห์จากข้อมูลการแข่งขันที่มีอยู่ อาจคลาดเคลื่อนได้"}
          </Text>
        </View>
      )}
    </View>
  );
}
