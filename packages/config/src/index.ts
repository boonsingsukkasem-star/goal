import {
  defaultTimeZone,
  getBangkokDayWindow,
  getDateKey,
  type FixtureRangeMode,
} from "./home-fixtures";
export * from "./home-fixtures";

export function dailyScoreLimitNotice(en = false) {
  return en
    ? "Daily score limit reached. The new allowance may take a few minutes to appear after 07:00 Bangkok time."
    : "ถึงขีดจำกัดการอัปเดตผลรายวันแล้ว โควตารอบใหม่อาจใช้เวลาสักครู่หลัง 07:00 น. ตามเวลาไทย";
}

export const appConfig = {
  bundleIdentifier: "th.co.goal.app",
  codename: "Goal",
  defaultLocale: "th-TH",
  domain: "goal.co.th",
  environments: ["nonprod", "prod"],
  navigation: ["home", "live", "match", "ai-analysis", "news", "explore"],
} as const;

// A page of fixtures can stay on screen much longer than the API live window.
// Loading another page must not extend the first page's freshness.
export function calendarLiveExpiry(
  page: {
    data: readonly { isLive: boolean }[];
    feed?: { liveUpdatedAt: string | null; issueCode?: string | null } | null;
  },
  previous: number | null = null,
  now = Date.now(),
) {
  if (!page.data.some((row) => row.isLive)) return previous;
  const checked = page.feed === undefined ? now : Date.parse(page.feed?.liveUpdatedAt ?? "");
  const expiry =
    page.feed?.issueCode || !Number.isFinite(checked) || now - checked >= 600_000
      ? 0
      : Math.min(now, checked) + 600_000;
  return previous === null ? expiry : Math.min(previous, expiry);
}

export function catalogNotice(message: string | null | undefined, en = false) {
  if (
    en &&
    (message === "แสดงผลจากข้อมูลที่บันทึกไว้" || message === "กำลังแสดงข้อมูลที่บันทึกไว้")
  )
    return "Showing saved results";
  return message;
}

export function catalogEmptyMessage(query: string, en = false) {
  if (/[ก-๛]/.test(query))
    return en ? "No results. Try the English name." : "ไม่พบข้อมูล ลองใช้ชื่อภาษาอังกฤษ";
  return en ? "No matching results" : "ไม่พบข้อมูลที่ตรงกับคำค้นหา";
}

// Only these public reasons may cross redirects or reach UI. Never display a
// provider message, or disclose whether an email address belongs to an account.
const authNotices = {
  "email-delivery": [
    "ยังส่งอีเมลไปยังที่อยู่นี้ไม่ได้ กรุณาตรวจสอบอีเมลหรือติดต่อทีมช่วยเหลือ",
    "Email delivery to this address is unavailable. Check the address or contact support.",
  ],
  "email-invalid": ["กรุณาตรวจสอบรูปแบบอีเมล", "Check the email address format."],
  "auth-rate-limit": [
    "ส่งคำขอถี่เกินไป กรุณารอสักครู่แล้วลองอีกครั้ง",
    "Too many requests. Wait a moment and try again.",
  ],
  "auth-unavailable": [
    "เชื่อมต่อระบบบัญชีไม่ได้ กรุณาลองอีกครั้งในภายหลัง",
    "Could not reach the account service. Please try again later.",
  ],
  "password-reused": [
    "กรุณาใช้รหัสผ่านใหม่ที่ต่างจากรหัสเดิม",
    "Choose a password different from your current one.",
  ],
  "password-weak": [
    "กรุณาใช้รหัสผ่านที่ยาวขึ้นและคาดเดายากขึ้น",
    "Choose a longer, harder-to-guess password.",
  ],
  "invalid-credentials": ["อีเมลหรือรหัสผ่านไม่ถูกต้อง", "Incorrect email or password."],
} as const;

export function authNoticeCode(error: unknown): keyof typeof authNotices | undefined {
  if (!error || typeof error !== "object") return;
  const { code, status, name } = error as { code?: unknown; status?: unknown; name?: unknown };
  if (status === 429 || code === "over_request_rate_limit" || code === "over_email_send_rate_limit")
    return "auth-rate-limit";
  if (code === "email_address_not_authorized") return "email-delivery";
  if (code === "email_address_invalid") return "email-invalid";
  if (code === "same_password") return "password-reused";
  if (code === "weak_password") return "password-weak";
  if (code === "invalid_credentials") return "invalid-credentials";
  if (
    code === "request_timeout" ||
    name === "AuthRetryableFetchError" ||
    status === 0 ||
    (typeof status === "number" && status >= 500)
  )
    return "auth-unavailable";
}

export function authNotice(code: unknown, en = false) {
  if (typeof code === "string" && Object.hasOwn(authNotices, code))
    return authNotices[code as keyof typeof authNotices][en ? 1 : 0];
}

type LeagueLabel = { name: string; country?: string };

export function leagueLabel(league: LeagueLabel) {
  return [league.name, league.country].filter(Boolean).join(" · ");
}

export function teamContext(team: { country?: string; recentLeague?: LeagueLabel }, en: boolean) {
  if (team.country) return team.country;
  if (!team.recentLeague) return "";
  return [en ? "Recent league" : "ลีกล่าสุด", leagueLabel(team.recentLeague)].join(" · ");
}

export function playerContext(
  player: { dateOfBirth?: string | null; birthYear?: number; recentSquad?: string },
  en: boolean,
) {
  const year = player.birthYear ?? player.dateOfBirth?.slice(0, 4);
  return [
    year && (en ? "Born " : "เกิดปี ") + year,
    player.recentSquad && (en ? "Last recorded squad · " : "มีชื่อล่าสุดกับ ") + player.recentSquad,
  ]
    .filter(Boolean)
    .join(" · ");
}

type FavoriteLabel = {
  name: string;
  entityType: "team" | "league" | "player";
  entityId: number;
  country?: string;
  recentLeague?: LeagueLabel;
  birthYear?: number;
  recentSquad?: string;
  unavailable?: boolean;
};

export function favoriteLabel(item: FavoriteLabel, en: boolean) {
  if (item.unavailable) {
    const kind = { team: "ทีม", league: "ลีก", player: "นักเตะ" }[item.entityType];
    return en
      ? `${item.entityType} #${item.entityId} · Profile unavailable`
      : `${kind} #${item.entityId} · ไม่มีโปรไฟล์`;
  }
  if (item.entityType === "league") return leagueLabel(item);
  if (item.entityType === "team")
    return [item.name, teamContext(item, en)].filter(Boolean).join(" · ");
  return [item.name, playerContext(item, en)].filter(Boolean).join(" · ");
}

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
      if (participants.filter((side) => side.winner === true).length !== 1) continue;
      form.push({ fixtureId: id, result: team.winner === true ? "W" : "L" });
    } else {
      const margin = team.location === "home" ? homeScore - awayScore : awayScore - homeScore;
      form.push({ fixtureId: id, result: margin > 0 ? "W" : margin < 0 ? "L" : "D" });
    }
    if (form.length === 5) break;
  }
  return form;
}

type LeagueFormFixture = Omit<TeamFormFixture, "participants"> & {
  participants: readonly {
    team: { id: number; name: string };
    location: string;
    winner: boolean | null;
  }[];
};

export function getLeagueForm(fixtures: readonly LeagueFormFixture[]) {
  const games = new Map<number, LeagueFormFixture>();
  const teams = new Map<number, { id: number; name: string }>();
  for (const fixture of fixtures) {
    const home = fixture.participants.find((p) => p.location === "home");
    const away = fixture.participants.find((p) => p.location === "away");
    if (!home || !away || home.team.id === away.team.id || games.has(fixture.id)) continue;
    if (fixture.state.code === "PEN" && (home.winner === true) === (away.winner === true)) continue;
    games.set(fixture.id, fixture);
    teams.set(home.team.id, home.team);
    teams.set(away.team.id, away.team);
  }
  const matches = [...games.values()];
  return [...teams.values()]
    .sort((a, b) => a.name.localeCompare(b.name, "en") || a.id - b.id)
    .flatMap((team) => {
      const results = getTeamForm(matches, team.id).map(({ fixtureId, result }) => {
        const fixture = games.get(fixtureId)!;
        const opponent = fixture.participants.find((p) => p.team.id !== team.id)!.team;
        return { fixtureId, result, opponent: opponent.name, startsAt: fixture.startsAt };
      });
      return results.length ? [{ team, results }] : [];
    });
}

export function formResultLabel(
  team: string,
  game: ReturnType<typeof getLeagueForm>[number]["results"][number],
  en = false,
) {
  const labels = en ? { W: "Win", D: "Draw", L: "Loss" } : { W: "ชนะ", D: "เสมอ", L: "แพ้" };
  return [team, labels[game.result], game.opponent, matchTime(game.startsAt, en)].join(" · ");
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

const matchStates: Record<string, [string, string]> = {
  NS: ["ยังไม่เริ่มแข่งขัน", "Not started"],
  TBD: ["รอยืนยันเวลา", "Time to be confirmed"],
  "1H": ["ครึ่งแรก", "First half"],
  "2H": ["ครึ่งหลัง", "Second half"],
  HT: ["พักครึ่ง", "Half-time"],
  ET: ["ต่อเวลา", "Extra time"],
  BT: ["พักช่วงต่อเวลา", "Extra-time break"],
  P: ["ดวลจุดโทษ", "Penalty shootout"],
  FT: ["จบการแข่งขัน", "Full-time"],
  AET: ["จบหลังต่อเวลา", "After extra time"],
  PEN: ["จบหลังดวลจุดโทษ", "After penalties"],
  PST: ["เลื่อนแข่ง", "Postponed"],
  SUSP: ["พักการแข่งขัน", "Suspended"],
  INT: ["หยุดชั่วคราว", "Interrupted"],
  CANC: ["ยกเลิก", "Cancelled"],
  WO: ["ชนะบาย", "Walkover"],
  ABD: ["ยุติการแข่งขัน", "Abandoned"],
  AWD: ["ตัดสินผล", "Awarded"],
};
export function matchStateName(code: string | null, en: boolean) {
  if (!code) return en ? "Awaiting result" : "รออัปเดตผล";
  return matchStates[code]?.[en ? 1 : 0] ?? code;
}

// Shootout attempts in the timeline can be incomplete and must never be summed.
type ShootoutFixture = {
  state: { code: string | null };
  shootout?: { home: number; away: number };
  scores?: readonly {
    description: string;
    location: string | null;
    goals: number | null;
    teamId?: number | null;
  }[];
  participants?: readonly {
    location: string;
    team: { name: string; id?: number };
    winner: boolean | null;
  }[];
};

export function shootoutLabel(fixture: ShootoutFixture, en: boolean) {
  if (fixture.state?.code !== "PEN") return null;
  const kicks = (fixture.scores ?? []).filter((row) => row.description === "PENALTY");
  const home = fixture.shootout?.home ?? kicks.find((row) => row.location === "home")?.goals;
  const away = fixture.shootout?.away ?? kicks.find((row) => row.location === "away")?.goals;
  const sides = fixture.participants ?? [];
  const winners = sides.filter((side) => side.winner === true);
  if (winners.length > 1) return null;
  const winner = winners[0];
  if (
    (fixture.shootout || kicks.length === 2) &&
    home != null &&
    away != null &&
    Number.isInteger(home) &&
    Number.isInteger(away) &&
    home >= 0 &&
    away >= 0 &&
    home !== away
  ) {
    const winningSide = home > away ? "home" : "away";
    if (
      sides.some((side) => side.winner != null && side.winner !== (side.location === winningSide))
    )
      return null;
    if (
      !fixture.shootout &&
      kicks.some(
        (kick) =>
          kick.teamId != null &&
          sides.some(
            (side) =>
              side.location === kick.location &&
              side.team.id != null &&
              side.team.id !== kick.teamId,
          ),
      )
    )
      return null;
    return (en ? "Penalties " : "จุดโทษ ") + home + "–" + away;
  }
  if (!winner?.team.name) return null;
  return winner.team.name + (en ? " won on penalties" : " ชนะจุดโทษ");
}

export function recentMatchScore(
  fixture: ShootoutFixture & { homeScore: number | null; awayScore: number | null },
  en = false,
) {
  const penalties = shootoutLabel(fixture, en);
  if (fixture.homeScore == null || fixture.awayScore == null)
    return penalties ?? fixture.state.code;
  const score = fixture.homeScore + "–" + fixture.awayScore;
  return fixture.state.code === "PEN" ? score + " · " + (penalties ?? "PEN") : score;
}

export function standingsNotice(
  profile: {
    standings: readonly unknown[];
    standingsStatus?: {
      state: "pending" | "available" | "empty" | "unsupported" | "plan_limited" | "error";
      refreshIssue?: "quota";
    };
  },
  en: boolean,
) {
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

export function playerAppearance(
  match: {
    minutes?: number | null;
    goals?: number | null;
    assists?: number | null;
    rating?: number | null;
    participation?: "starter" | "substitute" | "unused" | "unknown";
  },
  en: boolean,
) {
  const roles = en
    ? { starter: "Starter", substitute: "Substitute", unused: "Unused substitute", unknown: null }
    : { starter: "ตัวจริง", substitute: "ลงสำรอง", unused: "สำรองไม่ได้ลงสนาม", unknown: null };
  // Older API responses can include all-zero performance placeholders on the bench.
  if (match.participation === "unused") {
    return { role: roles.unused, stats: match.minutes === 0 ? (en ? "0 min" : "0 นาที") : "" };
  }
  return {
    role: roles[match.participation ?? "unknown"],
    stats: [
      match.minutes == null ? null : match.minutes + (en ? " min" : " นาที"),
      match.goals == null
        ? null
        : match.goals + (en ? (match.goals === 1 ? " goal" : " goals") : " ประตู"),
      match.assists == null
        ? null
        : match.assists + (en ? (match.assists === 1 ? " assist" : " assists") : " แอสซิสต์"),
      match.rating == null ? null : (en ? "Rating " : "เรตติ้ง ") + match.rating,
    ]
      .filter(Boolean)
      .join(" · "),
  };
}

type SquadPlayer = {
  teamId: number;
  playerId: number;
  playerName: string;
  jerseyNumber: number | null;
};
type SquadEntry = SquadPlayer & {
  typeId: number;
  formationPosition: number | null;
  formationField: string | null;
};
type MatchPerformance = SquadPlayer & {
  minutes: number | null;
  rating: number | null;
  goals: number | null;
  assists: number | null;
  shotsOnTarget: number | null;
  saves: number | null;
};

function performanceText(stats: MatchPerformance, en: boolean) {
  const { minutes, goals, assists, shotsOnTarget, saves } = stats;
  const summary = playerAppearance(
    { minutes: minutes || null, goals: goals || null, assists: assists || null },
    en,
  ).stats;
  return [
    summary,
    shotsOnTarget
      ? en
        ? shotsOnTarget + (shotsOnTarget === 1 ? " shot on target" : " shots on target")
        : "ยิงตรงกรอบ " + shotsOnTarget + " ครั้ง"
      : null,
    saves ? (en ? saves + (saves === 1 ? " save" : " saves") : "เซฟ " + saves + " ครั้ง") : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function lineupGroups(
  fixture: { lineups: readonly SquadEntry[]; playerStatistics?: readonly MatchPerformance[] },
  teamId: number,
  en: boolean,
) {
  const stats = new Map(
    (fixture.playerStatistics ?? [])
      .filter((row) => row.teamId === teamId)
      .map((row) => [row.playerId, row]),
  );
  const players = new Map<number, SquadEntry>();
  for (const player of fixture.lineups) {
    if (player.teamId === teamId && !players.has(player.playerId))
      players.set(player.playerId, player);
  }
  // A recorded performance confirms the player, but cannot establish their lineup role.
  for (const player of stats.values()) {
    if (!players.has(player.playerId))
      players.set(player.playerId, {
        ...player,
        typeId: 0,
        formationField: null,
        formationPosition: null,
      });
  }
  const ordered = [...players.values()]
    .sort(
      (a, b) =>
        (a.formationPosition ?? 999) - (b.formationPosition ?? 999) ||
        (a.formationField ?? "99").localeCompare(b.formationField ?? "99", "en", {
          numeric: true,
        }) ||
        (a.jerseyNumber ?? 999) - (b.jerseyNumber ?? 999) ||
        a.playerId - b.playerId,
    )
    .map((player) => {
      const performance = stats.get(player.playerId);
      return {
        ...player,
        jerseyNumber: player.jerseyNumber ?? performance?.jerseyNumber ?? null,
        rating: performance?.rating ?? null,
        summary: performance ? performanceText(performance, en) : "",
      };
    });
  return [
    {
      title: en ? "Starting XI" : "ผู้เล่นตัวจริง",
      players: ordered.filter((p) => p.typeId === 11),
    },
    { title: en ? "Substitutes" : "ตัวสำรอง", players: ordered.filter((p) => p.typeId === 12) },
    {
      title: en ? "Other players" : "ผู้เล่นอื่น ๆ",
      players: ordered.filter((p) => p.typeId !== 11 && p.typeId !== 12),
    },
  ].filter((group) => group.players.length);
}

export function playerStatsLabel(
  fixture: MatchDetails & {
    playerStatistics?: readonly MatchPerformance[];
    sourceUpdatedAt?: string | null;
  },
  en: boolean,
) {
  if (fixture.dataStatus?.players?.state === "error")
    return en ? "Player stats are temporarily unavailable." : "โหลดสถิตินักเตะไม่ได้ชั่วคราว";
  if (!fixture.playerStatistics?.length) return null;
  const label = en ? "Player stats · API-Football" : "สถิตินักเตะ · API-Football";
  const time = earlierSectionTime(fixture, "players", en);
  return time
    ? label + (en ? " · Checked " + time + " ICT" : " · ตรวจล่าสุด " + time + " เวลาไทย")
    : label;
}

export function matchTime(value: string, en: boolean) {
  return new Date(value).toLocaleString(en ? "en-GB" : "th-TH", {
    timeZone: defaultTimeZone,
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
}

export function hasConfirmedKickoff(code: string | null) {
  return code !== "TBD" && code !== "PST" && code !== "CANC";
}

export function savedScoreLabel(observedAt: string, en: boolean) {
  return (
    (en ? "Saved score · " : "สกอร์ที่บันทึกไว้ · ") +
    matchTime(observedAt, en) +
    (en ? " (Bangkok)" : " น. (เวลาไทย)")
  );
}

export function canShowMatchScore(code: string | null) {
  return code !== "NS" && hasConfirmedKickoff(code);
}

export function communityMatchInfo(
  fixture: ShootoutFixture & {
    startsAt: string;
    isLive: boolean;
    homeScore: number | null;
    awayScore: number | null;
    scoreObservedAt?: string;
  },
  en = false,
  offline = false,
): { status: string; score: string | null; scoreTone: "live" | "saved" | "confirmed" } {
  const code = fixture.state?.code ?? null;
  const saved = !fixture.isLive && !code && fixture.scoreObservedAt;
  const label = saved
    ? en
      ? "Saved score"
      : "สกอร์ที่บันทึกไว้"
    : (shootoutLabel(fixture, en) ??
      (fixture.isLive && code !== "LIVE" ? "LIVE · " : "") + matchStateName(code, en));
  const showTime = saved || hasConfirmedKickoff(code);
  const time = saved || fixture.startsAt;
  const hasScore =
    fixture.homeScore != null && fixture.awayScore != null && canShowMatchScore(code);
  if (fixture.isLive && offline)
    return {
      scoreTone: "saved",
      status: hasScore ? (en ? "Saved score" : "สกอร์ที่บันทึกไว้") : matchStateName(null, en),
      score: hasScore ? fixture.homeScore + " : " + fixture.awayScore : null,
    };
  return {
    scoreTone: fixture.isLive ? "live" : code ? "confirmed" : "saved",
    status:
      showTime && Number.isFinite(Date.parse(time))
        ? label + " · " + matchTime(time, en) + (en ? " ICT" : " เวลาไทย")
        : label,
    score: hasScore ? fixture.homeScore + " : " + fixture.awayScore : null,
  };
}

// Scores and event lists can come from different provider requests.
// Only display a separate check time when the difference is visible in the UI.
export function matchDetailNotice(issue: "quota" | "pending" | "unavailable", en: boolean) {
  if (issue === "quota")
    return en
      ? "Match detail quota reached. Showing saved data."
      : "โควตาดึงรายละเอียดไม่เพียงพอ แสดงข้อมูลที่บันทึกไว้";
  if (issue === "pending")
    return en
      ? "Waiting for the next update. Showing saved data."
      : "รอตรวจรายละเอียดอีกครั้ง แสดงข้อมูลที่บันทึกไว้";
  return en
    ? "Could not refresh match details. Showing saved data."
    : "อัปเดตรายละเอียดไม่ได้ชั่วคราว แสดงข้อมูลที่บันทึกไว้";
}

type MatchDetails = {
  detailIssue?: string;
  dataStatus?: Record<string, { state: string; checkedAt?: string }>;
};

export function canRetryMatchDetails(fixture: MatchDetails) {
  return (
    Boolean(fixture.detailIssue) ||
    Object.values(fixture.dataStatus ?? {}).some((section) => section.state === "error")
  );
}

export function emptyMatchSection(
  fixture: MatchDetails & { state: { code: string | null }; isLive: boolean },
  key: "lineups" | "statistics",
  en: boolean,
) {
  const state = fixture.dataStatus?.[key]?.state;
  const lineups = key === "lineups";
  const label = lineups ? "รายชื่อผู้เล่น" : "สถิติการแข่งขัน";
  const section = lineups ? "Lineups" : "Match statistics";
  if (state === "error")
    return en ? section + " are temporarily unavailable." : "โหลด" + label + "ไม่ได้ชั่วคราว";
  if (state === "unsupported")
    return en
      ? section + " are unavailable from the provider for this match."
      : "ผู้ให้บริการไม่มีข้อมูล" + label + "สำหรับนัดนี้";
  if (fixture.detailIssue && !state)
    return en ? section + " are temporarily unavailable." : "ยังไม่ได้ตรวจข้อมูล" + label;
  if (!fixture.isLive && ["NS", "TBD"].includes(fixture.state.code ?? "")) {
    if (lineups) return en ? "Waiting for lineups." : "รอประกาศรายชื่อก่อนเริ่มเกม";
    return en ? "Statistics will update during the match." : "สถิติจะเริ่มอัปเดตระหว่างการแข่งขัน";
  }
  if (fixture.isLive) return en ? "No " + section.toLowerCase() + " yet." : "ยังไม่มี" + label;
  return en
    ? "No " + section.toLowerCase() + " available for this match."
    : "ไม่มีข้อมูล" + label + "สำหรับนัดนี้";
}

function earlierSectionTime(
  fixture: MatchDetails & { sourceUpdatedAt?: string | null },
  key: "events" | "players",
  en: boolean,
) {
  const section = fixture.dataStatus?.[key];
  if (
    !section?.checkedAt ||
    !fixture.sourceUpdatedAt ||
    (section.state !== "available" && section.state !== "empty")
  )
    return null;
  const checked = Date.parse(section.checkedAt);
  const updated = Date.parse(fixture.sourceUpdatedAt);
  if (!(Math.floor(checked / 60_000) < Math.floor(updated / 60_000))) return null;
  return matchTime(section.checkedAt, en);
}

export function eventCheckLabel(
  fixture: MatchDetails & { sourceUpdatedAt?: string | null },
  en: boolean,
): string | null {
  const time = earlierSectionTime(fixture, "events", en);
  if (!time) return null;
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
  const shootout =
    (key === "penalty" || key === "missed penalty") && /shoot[- ]?out/i.test(event.info ?? "");
  if (shootout) {
    const label =
      key === "penalty"
        ? en
          ? "Shootout scored"
          : "ดวลจุดโทษเข้า"
        : en
          ? "Shootout missed"
          : "ดวลจุดโทษไม่เข้า";
    const team = participants.find((p) => p.team.id === event.teamId)?.team.name;
    return {
      title: event.playerName || label,
      detail: [event.playerName && label, team].filter(Boolean).join(" · "),
    };
  }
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

type MatchStatistic = {
  typeCode: string | null;
  typeName: string | null;
  typeId: number;
  teamId: number;
  value: number | string | null;
};

// Exact aliases only. "Expected goals against" and "Expected goals on target"
// are separate metrics and cannot substitute for a team's xG.
export function matchStatistics(rows: readonly MatchStatistic[]) {
  const groups = new Map<string, { label: string; values: Map<number, number | string | null> }>();
  for (const row of rows) {
    const xg = [row.typeCode, row.typeName].some((name) =>
      /^(xg|expected[ _-]+goals)$/i.test(name?.trim() ?? ""),
    );
    const key = xg ? "xG" : (row.typeCode ?? String(row.typeId));
    const group = groups.get(key) ?? {
      label: xg ? "xG" : (row.typeName ?? row.typeCode ?? `Statistic ${row.typeId}`),
      values: new Map<number, number | string | null>(),
    };
    const value = typeof row.value === "string" ? row.value.trim() || null : row.value;
    if (value !== null || !group.values.has(row.teamId)) group.values.set(row.teamId, value);
    groups.set(key, group);
  }
  return groups;
}

export function matchMinute(minute: number | null, extra: number | null) {
  return minute == null ? "–" : String(minute) + (extra ? "+" + extra : "") + "′";
}
