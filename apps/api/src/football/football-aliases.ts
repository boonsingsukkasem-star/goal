import type { FootballCatalogEntityType } from "@goal-app/contracts";

// Resolve aliases to current catalog names, preserving distinct clubs with the
// same name. League keys include the source country to distinguish competitions.
const aliases: {
  [K in FootballCatalogEntityType]: Record<
    K extends "league" ? `${string}|${string}` : string,
    string[]
  >;
} = {
  league: {
    "Premier League|England": ["พรีเมียร์ลีก", "พรีเมียร์ลีกอังกฤษ", "อีพีแอล", "epl"],
    "Championship|England": ["แชมเปียนชิป", "แชมเปี้ยนชิพ"],
    "FA Cup|England": ["เอฟเอคัพ", "เอฟเอคัพอังกฤษ"],
    "League Cup|England": ["คาราบาวคัพ", "ลีกคัพอังกฤษ"],
    "Thai League 1|Thailand": ["ไทยลีก", "ลีกไทย", "ไทยลีก1", "ไทยลีก๑", "ไทยลีกหนึ่ง"],
    "Thai League 2|Thailand": ["ไทยลีก", "ลีกไทย", "ไทยลีก2", "ไทยลีก๒", "ไทยลีกสอง"],
    "FA Cup|Thailand": ["ช้างเอฟเอคัพ", "เอฟเอคัพไทย"],
    "League Cup|Thailand": ["ลีกคัพไทย"],
    "La Liga|Spain": ["ลาลีกา", "ลาลีกาสเปน"],
    "Bundesliga|Germany": ["บุนเดสลีกา", "บุนเดสลีกาเยอรมัน"],
    "Serie A|Italy": ["เซเรียอา", "กัลโช่เซเรียอา"],
    "Ligue 1|France": ["ลีกเอิง", "ลีกเอิงฝรั่งเศส"],
    "UEFA Champions League|World": [
      "แชมเปียนส์ลีก",
      "แชมเปี้ยนส์ลีก",
      "ยูฟ่าแชมเปียนส์ลีก",
      "ยูฟ่าแชมเปี้ยนส์ลีก",
      "ucl",
    ],
    "UEFA Europa League|World": [
      "ยูโรปาลีก",
      "ยูฟ่ายูโรปาลีก",
      "ยูฟ่า ยูโรป้า ลีก",
      "ยูโรป้า ลีก",
      "uel",
    ],
    "UEFA Europa Conference League|World": ["คอนเฟอเรนซ์ลีก", "ยูฟ่าคอนเฟอเรนซ์ลีก", "uecl"],
    "AFC Champions League Elite|World": [
      "เอเอฟซีแชมเปียนส์ลีก",
      "เอเอฟซีแชมเปี้ยนส์ลีก",
      "เอเอฟซีแชมเปียนส์ลีกอีลิท",
    ],
    "AFC Champions League Two|World": [
      "เอเอฟซีแชมเปียนส์ลีก",
      "เอเอฟซีแชมเปี้ยนส์ลีก",
      "เอเอฟซีแชมเปียนส์ลีกทู",
    ],
    "FIFA Club World Cup|World": ["สโมสรโลก", "ฟุตบอลสโมสรโลก"],
    "World Cup|World": ["บอลโลก", "ฟุตบอลโลก"],
    "Euro Championship|World": ["บอลยูโร", "ฟุตบอลยูโร"],
    "ASEAN Championship|World": ["อาเซียนคัพ", "เอเอฟเอฟคัพ"],
  },
  team: {
    "Manchester United": [
      "แมนยู",
      "แมนยูไนเต็ด",
      "แมนเชสเตอร์ยูไนเต็ด",
      "ปีศาจแดง",
      "man utd",
      "man united",
      "mufc",
    ],
    "Manchester City": [
      "แมนซิตี้",
      "แมนซิตี",
      "แมนเชสเตอร์ซิตี้",
      "แมนเชสเตอร์ซิตี",
      "เรือใบสีฟ้า",
      "man city",
      "mcfc",
    ],
    Liverpool: ["ลิเวอร์พูล", "ลิเวอพูล", "หงส์แดง", "lfc"],
    Arsenal: ["อาร์เซนอล", "อาร์เซน่อล", "อาร์เซนัล", "ปืนใหญ่"],
    Chelsea: ["เชลซี", "เชลซี่", "สิงห์บลูส์"],
    Tottenham: ["สเปอร์ส", "ท็อตแนม", "ท็อตแน่ม", "ท็อตแนมฮอตสเปอร์", "spurs", "tottenham hotspur"],
    Newcastle: ["นิวคาสเซิล", "นิวคาสเซิ่ล", "นิวคาสเซิลยูไนเต็ด"],
    "Aston Villa": ["แอสตันวิลลา", "แอสตันวิลล่า"],
    Everton: ["เอฟเวอร์ตัน"],
    "West Ham": ["เวสต์แฮม", "เวสต์แฮมยูไนเต็ด"],
    Brighton: ["ไบรท์ตัน", "ไบรตัน"],
    Leeds: ["ลีดส์", "ลีดส์ยูไนเต็ด"],
    Leicester: ["เลสเตอร์", "เลสเตอร์ซิตี้"],
    "Nottingham Forest": ["ฟอเรสต์", "น็อตติ้งแฮมฟอเรสต์"],
    "Crystal Palace": ["คริสตัลพาเลซ"],
    Bournemouth: ["บอร์นมัธ"],
    Wolves: ["วูล์ฟส์", "วูล์ฟแฮมป์ตัน"],
    Fulham: ["ฟูแล่ม", "ฟูแลม"],
    "Real Madrid": ["เรอัลมาดริด", "รีลมาดริด", "ราชันชุดขาว"],
    Barcelona: ["บาร์เซโลนา", "บาร์เซโลน่า", "บาร์ซ่า", "บาร์ซา", "barça", "barca", "fc barcelona"],
    "Atletico Madrid": ["แอตเลติโกมาดริด", "แอตมาดริด"],
    "Paris Saint Germain": ["เปแอสเช", "ปารีสแซงต์แชร์กแมง", "psg"],
    "Bayern München": ["บาเยิร์น", "บาเยิร์นมิวนิค", "บาเยิร์นมิวนิก", "bayern munich"],
    "Borussia Dortmund": ["ดอร์ทมุนด์", "โบรุสเซียดอร์ทมุนด์", "bvb"],
    "Bayer Leverkusen": ["เลเวอร์คูเซน", "ไบเออร์เลเวอร์คูเซน"],
    Juventus: ["ยูเวนตุส", "ยูเว่", "juve"],
    Inter: ["อินเตอร์", "อินเตอร์มิลาน", "inter milan"],
    "AC Milan": ["เอซีมิลาน", "มิลาน"],
    Napoli: ["นาโปลี"],
    "AS Roma": ["โรม่า", "โรมา"],
    "Inter Miami": ["อินเตอร์ไมอามี", "อินเตอร์ไมอามี่"],
    "Al-Nassr": ["อัลนาสเซอร์", "อัลนาสร์"],
    "Buriram United": ["บุรีรัมย์", "บุรีรัมย์ยูไนเต็ด", "ปราสาทสายฟ้า"],
    "Bangkok United": ["แบงค็อก", "แบงค็อกยูไนเต็ด", "ทรูแบงค็อกยูไนเต็ด"],
    "Muangthong United": ["เมืองทอง", "เมืองทองยูไนเต็ด"],
    "BG Pathum United": ["บีจี", "บีจีปทุม", "บีจีปทุมยูไนเต็ด"],
    "Port FC": ["การท่าเรือ", "ท่าเรือ", "การท่าเรือเอฟซี"],
    "Chonburi FC": ["ชลบุรี", "ชลบุรีเอฟซี"],
    "Chiangrai United": ["เชียงราย", "เชียงรายยูไนเต็ด"],
    Ratchaburi: ["ราชบุรี", "ราชบุรีเอฟซี"],
    "Nakhon Ratchasima FC": ["โคราช", "นครราชสีมา"],
    "Lamphun Warrior": ["ลำพูน", "ลำพูนวอริเออร์"],
    "Sukhothai FC": ["สุโขทัย", "สุโขทัยเอฟซี"],
    "Rayong FC": ["ระยอง", "ระยองเอฟซี"],
    "Khon Kaen United": ["ขอนแก่น", "ขอนแก่นยูไนเต็ด"],
    "Uthai Thani": ["อุทัยธานี"],
  },
  player: {
    "L. Messi": [
      "เมสซี",
      "เมสซิ",
      "เมสซี่",
      "ลิโอเนลเมสซี่",
      "ลิโอเนลเมสซี",
      "lionel messi",
      "leo messi",
    ],
    "Cristiano Ronaldo": ["โรนัลโด", "โรนัลโด้", "คริสเตียโนโรนัลโด", "คริสเตียโน่โรนัลโด้", "cr7"],
    "Erling Haaland": ["ฮาแลนด์", "ฮาลันด์", "เออร์ลิงฮาแลนด์", "เออร์ลิงฮาลันด์"],
    "Son Heung-min": ["ซนฮึงมิน", "ซอนเฮืองมิน", "heung-min son"],
    "Harry Kane": ["เคน", "แฮร์รีเคน", "แฮร์รี่เคน"],
    "V. van Dijk": ["ฟานไดจ์ค", "ฟานไดค์", "เวอร์จิลฟานไดจ์ค", "virgil van dijk"],
    "C. Palmer": ["โคลพาลเมอร์", "พาลเมอร์", "cole palmer"],
    "Marcus Rashford": ["แรชฟอร์ด", "มาร์คัสแรชฟอร์ด"],
    "Florian Wirtz": ["เวียร์ตซ์", "เวิร์ตซ์", "ฟลอเรียนเวียร์ตซ์"],
    "Vinicius Junior": ["วินิซิอุส", "วินิซิอุสจูเนียร์", "vinícius júnior"],
  },
};

function normalize(value: string) {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s.ฯ-]+/gu, "");
}

const entries = Object.entries(aliases).flatMap(([kind, names]) =>
  Object.entries(names).flatMap(([name, terms]) =>
    terms.map((term) => ({ kind, name, key: normalize(term) })),
  ),
);

// A recognized alias is scoped to its category. A Thai prefix can match several
// clubs. English prefixes still use the provider's ordinary search.
export function catalogAliases(kind: FootballCatalogEntityType, query: string) {
  const key = normalize(query);
  const thai = /\p{Script=Thai}/u.test(key);
  const exact = entries.filter((entry) => entry.key === key);
  if (!thai && !exact.length) return null;
  const matches = exact.length
    ? exact
    : entries.filter((entry) => key.length >= 2 && entry.key.startsWith(key));
  return [...new Set(matches.filter((entry) => entry.kind === kind).map((entry) => entry.name))];
}
