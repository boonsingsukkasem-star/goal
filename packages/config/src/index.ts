export const appConfig = {
  bundleIdentifier: "th.co.goal.app",
  codename: "Goal",
  defaultLocale: "th-TH",
  domain: "goal.co.th",
  environments: ["nonprod", "prod"],
  navigation: ["home", "live", "match", "ai-analysis", "news", "explore"],
} as const;

export const defaultTimeZone = "Asia/Bangkok";

interface TeamFormFixture {
  id: number;
  startsAt: string;
  state: { code: string | null };
  participants: readonly { team: { id: number }; location: string; winner: boolean | null }[];
  homeScore: number | null;
  awayScore: number | null;
}

export function getTeamForm(fixtures: readonly TeamFormFixture[], teamId: number) {
  const form: { fixtureId: number; result: "W" | "D" | "L" }[] = [];
  const recent = [...fixtures].sort(
    (a, b) => Date.parse(b.startsAt) - Date.parse(a.startsAt) || b.id - a.id,
  );
  for (const fixture of recent) {
    const { homeScore, awayScore, participants, state, id } = fixture;
    if (
      !["FT", "AET", "PEN"].includes(state.code ?? "") ||
      homeScore === null ||
      awayScore === null ||
      form.some((row) => row.fixtureId === id)
    )
      continue;
    const team = participants.find((side) => side.team.id === teamId);
    if (!team || (team.location !== "home" && team.location !== "away")) continue;
    if (state.code === "PEN") {
      // The displayed score can be tied after extra time. A shootout still has a winner.
      const winner = participants.find((side) => side.winner === true);
      if (!winner && team.winner === null) continue;
      form.push({ fixtureId: id, result: team.winner === true ? "W" : "L" });
    } else {
      const margin = team.location === "home" ? homeScore - awayScore : awayScore - homeScore;
      form.push({ fixtureId: id, result: margin > 0 ? "W" : margin < 0 ? "L" : "D" });
    }
    if (form.length === 5) break;
  }
  return form;
}

export function getLatestResultQuery(date = new Date()) {
  return {
    from: new Date(date.getTime() - 365 * 86_400_000).toISOString(),
    to: date.toISOString(),
    status: "played",
    order: "desc",
    limit: 1,
  } as const;
}

// Match the inclusive window in public.cheer_for_fixture.
function cheerWindow(startsAt: string) {
  const kickoff = Date.parse(startsAt);
  return { start: kickoff - 24 * 3_600_000, end: kickoff + 12 * 3_600_000 };
}

export function canCheer(startsAt: string, now: number) {
  const { start, end } = cheerWindow(startsAt);
  return start <= now && now <= end;
}

export function nextCheerBoundary(startsAt: string, now: number) {
  const { start, end } = cheerWindow(startsAt);
  return now < start ? start : now <= end ? end + 1 : null;
}

export type FixtureRangeMode = "results" | "today" | "upcoming";

export function getDateKey(date = new Date(), timeZone = defaultTimeZone): string {
  const parts = new Intl.DateTimeFormat("en", {
    day: "2-digit",
    month: "2-digit",
    timeZone,
    year: "numeric",
  }).formatToParts(date);
  const value = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${value.year}-${value.month}-${value.day}`;
}

export function getBangkokDayWindow(dateKey = getDateKey()): { from: string; to: string } {
  const from = new Date(`${dateKey}T00:00:00+07:00`);
  const to = new Date(from);
  to.setUTCDate(to.getUTCDate() + 1);
  to.setUTCMilliseconds(to.getUTCMilliseconds() - 1);
  return { from: from.toISOString(), to: to.toISOString() };
}

export function getFixtureRange(mode: FixtureRangeMode, date = new Date()) {
  const today = new Date(getBangkokDayWindow(getDateKey(date)).from);
  const from = new Date(today);
  const to = new Date(today);

  if (mode === "results") {
    from.setUTCDate(from.getUTCDate() - 30);
    to.setUTCMilliseconds(to.getUTCMilliseconds() - 1);
  } else if (mode === "today") {
    to.setUTCDate(to.getUTCDate() + 1);
    to.setUTCMilliseconds(to.getUTCMilliseconds() - 1);
  } else {
    from.setUTCDate(from.getUTCDate() + 1);
    to.setUTCDate(to.getUTCDate() + 31);
    to.setUTCMilliseconds(to.getUTCMilliseconds() - 1);
  }

  return { from: from.toISOString(), to: to.toISOString() };
}

// Scores and event lists can come from different provider requests.
// Only display a separate check time when the difference is visible in the UI.
export function eventCheckLabel(
  fixture: {
    sourceUpdatedAt?: string | null;
    dataStatus?: Record<string, { checkedAt?: string; state: string }>;
  },
  en: boolean,
): string | null {
  const events = fixture.dataStatus?.events;
  if (
    !events?.checkedAt ||
    !fixture.sourceUpdatedAt ||
    (events.state !== "available" && events.state !== "empty")
  )
    return null;
  const checked = Date.parse(events.checkedAt);
  const updated = Date.parse(fixture.sourceUpdatedAt);
  if (!(Math.floor(checked / 60_000) < Math.floor(updated / 60_000))) return null;
  const time = new Intl.DateTimeFormat(en ? "en-GB" : "th-TH", {
    timeZone: defaultTimeZone,
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(checked);
  return en ? `Events checked · ${time} ICT` : `ตรวจเหตุการณ์ล่าสุด · ${time} เวลาไทย`;
}

const thaiEvents: Record<string, string> = {
  goal: "ทำประตู",
  "normal goal": "ทำประตู",
  "own goal": "ทำเข้าประตูตัวเอง",
  penalty: "จุดโทษ",
  "missed penalty": "ยิงจุดโทษไม่เข้า",
  "yellow card": "ใบเหลือง",
  "red card": "ใบแดง",
  "second yellow card": "ใบเหลืองที่สอง",
  substitution: "เปลี่ยนตัว",
  "goal cancelled": "ยกเลิกประตู",
  "goal confirmed": "ยืนยันประตู",
  "penalty confirmed": "ยืนยันจุดโทษ",
  "penalty cancelled": "ยกเลิกจุดโทษ",
  "card upgrade": "เพิ่มระดับโทษ",
  "red card cancelled": "ยกเลิกใบแดง",
};

export function matchEventText(
  event: {
    typeName: string | null;
    typeId: number;
    playerName: string | null;
    teamId: number | null;
    result: string | null;
    info: string | null;
  },
  participants: readonly { team: { id: number; name: string } }[],
  en = false,
) {
  const original = event.typeName?.trim();
  const key = original?.toLowerCase();
  const substitution = key?.match(/^substitution (\d+)$/);
  const label =
    !en && key
      ? substitution
        ? "เปลี่ยนตัวครั้งที่ " + substitution[1]
        : Object.hasOwn(thaiEvents, key)
          ? thaiEvents[key]
          : original
      : original;
  const title =
    event.playerName || label || event.info || (en ? "Event " : "เหตุการณ์ ") + event.typeId;
  const team = participants.find((p) => p.team.id === event.teamId)?.team.name;
  const parts = [label, team, event.result, event.info === original ? null : event.info];
  const detail = [...new Set(parts.filter((v) => v && v !== title))].join(" · ");
  return { title, detail };
}

export function matchMinute(minute: number | null, extra: number | null) {
  return minute == null ? "–" : String(minute) + (extra ? "+" + extra : "") + "′";
}
