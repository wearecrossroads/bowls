// Pulls bowl schedule, odds and scores from ESPN's public scoreboard feed.
import { db } from "./db.js";

const BASE = "https://site.api.espn.com/apis/site/v2/sports/football/college-football/scoreboard";
export const POOL_START = process.env.POOL_START || "2026-12-15"; // first day in the pool (Eastern)
export const POOL_END = process.env.POOL_END || "2027-01-31";

const ymd = (s) => s.replaceAll("-", "");

function teamFields(c) {
  if (!c) return {};
  const t = c.team || {};
  const rank = c.curatedRank?.current;
  return {
    id: t.id && !String(t.id).startsWith("-") && t.abbreviation !== "TBD" ? String(t.id) : null,
    name: t.shortDisplayName || t.displayName || t.location || "TBD",
    abbr: t.abbreviation || "TBD",
    logo: t.logo || t.logos?.[0]?.href || "",
    color: t.color ? `#${t.color}` : "#555555",
    rank: rank && rank < 99 ? rank : null,
    record: c.records?.[0]?.summary || "",
    score: c.score != null && c.score !== "" ? Number(c.score) : null,
    winner: !!c.winner,
  };
}

// "College Football Playoff Quarterfinal at the Vrbo Fiesta Bowl" -> "CFP Quarterfinal · Vrbo Fiesta Bowl"
export function shortName(label) {
  let s = label.replace(/\s+presented by.*$/i, "").trim();
  s = s.replace(/^College Football Playoff (First Round|Quarterfinal|Semifinal)( Game)?( at the )?/i, (_m, round, _g, at) => `CFP ${round}${at ? " · " : ""}`);
  s = s.replace(/^College Football Playoff National Championship/i, "CFP National Championship");
  return s.trim();
}

export function parseEvent(ev) {
  const comp = ev.competitions?.[0] || {};
  const headline = comp.notes?.[0]?.headline || ev.notes?.[0]?.headline || "";
  const home = teamFields(comp.competitors?.find((c) => c.homeAway === "home"));
  const away = teamFields(comp.competitors?.find((c) => c.homeAway === "away"));
  const st = comp.status?.type || ev.status?.type || {};
  const label = headline || ev.name || "Bowl Game";
  const isTitle = /national championship/i.test(label);
  const isCfp = isTitle || /(cfp|college football playoff|playoff)/i.test(label);
  let winnerId = null;
  if (st.completed) winnerId = home.winner ? home.id : away.winner ? away.id : null;
  return {
    id: String(ev.id),
    name: shortName(label),
    kickoff: Date.parse(ev.date),
    status: st.state || "pre",
    status_detail: st.shortDetail || st.detail || "",
    is_cfp: isCfp ? 1 : 0,
    is_title: isTitle ? 1 : 0,
    venue: comp.venue?.fullName || "",
    tv: (comp.broadcasts || []).flatMap((b) => b.names || []).join(", "),
    spread: comp.odds?.[0]?.details || "",
    home, away, winnerId,
  };
}

const upsert = db.prepare(`
INSERT INTO games (id,name,kickoff,status,status_detail,is_cfp,is_title,venue,tv,spread,
  home_id,home_name,home_abbr,home_logo,home_color,home_rank,home_record,home_score,
  away_id,away_name,away_abbr,away_logo,away_color,away_rank,away_record,away_score,winner_id,updated_at)
VALUES (@id,@name,@kickoff,@status,@status_detail,@is_cfp,@is_title,@venue,@tv,@spread,
  @home_id,@home_name,@home_abbr,@home_logo,@home_color,@home_rank,@home_record,@home_score,
  @away_id,@away_name,@away_abbr,@away_logo,@away_color,@away_rank,@away_record,@away_score,@winner_id,@updated_at)
ON CONFLICT(id) DO UPDATE SET name=excluded.name,kickoff=excluded.kickoff,status=excluded.status,
  status_detail=excluded.status_detail,is_cfp=excluded.is_cfp,is_title=excluded.is_title,venue=excluded.venue,
  tv=excluded.tv,spread=CASE WHEN excluded.spread<>'' AND games.status='pre' AND games.kickoff>@now THEN excluded.spread ELSE games.spread END,
  home_id=excluded.home_id,home_name=excluded.home_name,home_abbr=excluded.home_abbr,home_logo=excluded.home_logo,
  home_color=excluded.home_color,home_rank=excluded.home_rank,home_record=excluded.home_record,home_score=excluded.home_score,
  away_id=excluded.away_id,away_name=excluded.away_name,away_abbr=excluded.away_abbr,away_logo=excluded.away_logo,
  away_color=excluded.away_color,away_rank=excluded.away_rank,away_record=excluded.away_record,away_score=excluded.away_score,
  winner_id=excluded.winner_id,updated_at=excluded.updated_at`);

export function storeEvents(events) {
  const startMs = Date.parse(`${POOL_START}T05:00:00Z`); // midnight Eastern
  const now = Date.now();
  let n = 0;
  const tx = db.transaction((rows) => {
    for (const g of rows) {
      if (!g.kickoff || g.kickoff < startMs) continue;
      const row = { ...g, updated_at: now, now: Date.now() };
      for (const side of ["home", "away"]) for (const [k, v] of Object.entries(g[side])) if (k !== "winner") row[`${side}_${k}`] = v;
      row.winner_id = g.winnerId;
      delete row.home; delete row.away; delete row.winnerId;
      upsert.run(row);
      n++;
    }
  });
  tx(events.map(parseEvent));
  return n;
}

async function getJson(url) {
  const res = await fetch(url, { headers: { "user-agent": "bowl-pickem/0.1" } });
  if (!res.ok) throw new Error(`ESPN ${res.status} for ${url}`);
  return res.json();
}

export async function syncFromEspn() {
  // Postseason (seasontype=3) is one ESPN "week" holding every bowl and CFP game.
  // Try the date range first, then the postseason week as a fallback.
  const urls = [
    `${BASE}?seasontype=3&groups=80&limit=300&dates=${ymd(POOL_START)}-${ymd(POOL_END)}`,
    `${BASE}?seasontype=3&week=1&groups=80&limit=300`,
  ];
  let lastErr;
  for (const url of urls) {
    try {
      const data = await getJson(url);
      if (data.events?.length) return storeEvents(data.events);
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error("ESPN returned no postseason games");
}
