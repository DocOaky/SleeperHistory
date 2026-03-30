import { useState, useEffect, useRef } from "react";

const LEAGUE_ID = "1180580746893430784";
const BASE_SLEEPER = "https://api.sleeper.app/v1";

// ── Proxy Sleeper API calls through Claude (avoids Brave shields) ────────────
async function sleeperFetch(path) {
  const url = BASE_SLEEPER + path;
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "claude-sonnet-4-20250514",
      max_tokens: 8000,
      tools: [{ type: "web_search_20250305", name: "web_search" }],
      system: "You fetch API data. When given a URL, use web_search to find and fetch it, then output ONLY the raw JSON content from that URL — no explanation, no markdown, no code fences, just the JSON.",
      messages: [{ role: "user", content: `Fetch this URL and return only its raw JSON: ${url}` }],
    }),
  });
  const data = await response.json();
  const text = (data.content || [])
    .filter(b => b.type === "text")
    .map(b => b.text)
    .join("")
    .trim()
    .replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/\s*```$/, "").trim();
  try {
    return JSON.parse(text);
  } catch {
    const m = text.match(/(\[[\s\S]*\]|\{[\s\S]*\})/);
    if (m) return JSON.parse(m[1]);
    throw new Error("Bad JSON from Claude proxy for " + path + ": " + text.slice(0, 120));
  }
}

const fmt = (n) => Number(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtPct = (n) => (n * 100).toFixed(1) + "%";
const winPct = (m) => { const t = m.wins + m.losses; return t ? m.wins / t : 0; };
const getName = (uid, mgrs) => mgrs[uid]?.name || "Unknown";

const C = {
  bg: "#09111e", surface: "#0f1a2e", s2: "#162135", s3: "#1d2d45",
  border: "#243450", gold: "#c9922a", gl: "#f0b84a", gp: "rgba(201,146,42,0.12)",
  gd: "#7a5810", text: "#e4dfd5", td: "#7a8faa", tm: "#3d5065",
  green: "#3ecf8e", red: "#e85555",
};

function Avatar({ uid, managers, size = 28 }) {
  const [err, setErr] = useState(false);
  const m = managers[uid];
  const letter = (m?.name || "?")[0].toUpperCase();
  return (
    <div style={{ width: size, height: size, minWidth: size, borderRadius: "50%", background: C.s3, display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden", flexShrink: 0 }}>
      {m?.avatar && !err
        ? <img src={`https://sleepercdn.com/avatars/thumbs/${m.avatar}`} onError={() => setErr(true)} style={{ width: "100%", height: "100%", objectFit: "cover" }} alt="" />
        : <span style={{ fontSize: size * 0.42, color: C.gold, fontWeight: 700 }}>{letter}</span>}
    </div>
  );
}

function Bar({ pct, width = 52 }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
      <span style={{ fontFamily: "monospace", fontSize: 11, minWidth: 38, textAlign: "right", color: C.td }}>{fmtPct(pct)}</span>
      <div style={{ width, height: 4, borderRadius: 2, background: C.s3, overflow: "hidden", flexShrink: 0 }}>
        <div style={{ width: `${Math.min(pct * 100, 100)}%`, height: "100%", background: `linear-gradient(90deg,${C.gold},${C.gl})`, borderRadius: 2 }} />
      </div>
    </div>
  );
}

function RRow({ label, holder, value, sub }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 10, padding: "8px 0", borderBottom: `1px solid ${C.border}` }}>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ fontSize: 10, color: C.tm }}>{label}</div>
        <div style={{ fontSize: 13, fontWeight: 500, color: C.text }}>{holder}</div>
        {sub && <div style={{ fontSize: 10, color: C.tm, marginTop: 1 }}>{sub}</div>}
      </div>
      <div style={{ fontFamily: "monospace", fontSize: 13, color: C.gl, fontWeight: 700, whiteSpace: "nowrap", paddingTop: 2 }}>{value}</div>
    </div>
  );
}

function Card({ title, children, style }) {
  return (
    <div style={{ background: C.surface, border: `1px solid ${C.border}`, borderRadius: 8, padding: 18, ...style }}>
      {title && <div style={{ fontSize: 12, textTransform: "uppercase", letterSpacing: 1.2, color: C.tm, marginBottom: 12, paddingBottom: 8, borderBottom: `1px solid ${C.border}` }}>{title}</div>}
      {children}
    </div>
  );
}

export default function App() {
  const [phase, setPhase] = useState("loading");
  const [log, setLog] = useState("Connecting...");
  const [progress, setProgress] = useState(0);
  const [errMsg, setErrMsg] = useState("");
  const [tab, setTab] = useState("overview");
  const [sortCol, setSortCol] = useState("winPct");
  const [sortDir, setSortDir] = useState("desc");
  const [selSeason, setSelSeason] = useState(null);

  const [leagues, setLeagues] = useState([]);
  const [managers, setManagers] = useState({});
  const [h2h, setH2H] = useState({});
  const [seasons, setSeasons] = useState({});
  const [champions, setChampions] = useState([]);
  const [weekly, setWeekly] = useState([]);
  const [records, setRecords] = useState({});

  const ran = useRef(false);

  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    doLoad().catch(e => { setErrMsg(e.message); setPhase("error"); });
  }, []);

  async function doLoad() {
    setLog("Fetching league chain..."); setProgress(3);

    const lgList = [];
    let lid = LEAGUE_ID;
    for (let i = 0; i < 20 && lid; i++) {
      setLog(`Loading season ${i + 1}...`);
      const lg = await sleeperFetch(`/league/${lid}`);
      if (!lg?.league_id) break;
      lgList.push(lg);
      lid = lg.previous_league_id || null;
    }
    const lgs = lgList.reverse();
    setLeagues(lgs);
    setProgress(12);

    const mgrs = {}, h2hMap = {}, seasMap = {}, wArr = [];

    for (let i = 0; i < lgs.length; i++) {
      const lg = lgs[i];
      setProgress(12 + Math.round((i / lgs.length) * 62));
      setLog(`Processing ${lg.season} season...`);
      const isMR = i === lgs.length - 1;

      const [users, rosters] = await Promise.all([
        sleeperFetch(`/league/${lg.league_id}/users`),
        sleeperFetch(`/league/${lg.league_id}/rosters`),
      ]);
      if (!Array.isArray(users) || !Array.isArray(rosters)) continue;

      const uMap = {};
      users.forEach(u => uMap[u.user_id] = u);
      const r2u = {};
      rosters.forEach(r => { if (r.owner_id) r2u[r.roster_id] = r.owner_id; });

      for (const roster of rosters) {
        if (!roster.owner_id) continue;
        const u = uMap[roster.owner_id];
        if (!u) continue;
        const uid = u.user_id;
        const name = u.metadata?.team_name || u.display_name || uid;
        if (!mgrs[uid]) mgrs[uid] = { uid, name, avatar: u.avatar, wins: 0, losses: 0, pf: 0, pa: 0, championships: 0, seasons: [] };
        if (isMR) { mgrs[uid].name = name; mgrs[uid].avatar = u.avatar; }
        const st = roster.settings || {};
        const pf = (st.fpts || 0) + (st.fpts_decimal || 0) / 100;
        const pa = (st.fpts_against || 0) + (st.fpts_against_decimal || 0) / 100;
        mgrs[uid].wins += st.wins || 0;
        mgrs[uid].losses += st.losses || 0;
        mgrs[uid].pf += pf;
        mgrs[uid].pa += pa;
        mgrs[uid].seasons.push({ year: lg.season, wins: st.wins || 0, losses: st.losses || 0, pf, pa, rank: st.rank || null });
      }

      const ps = lg.settings?.playoff_week_start || 15;
      for (let wk = 1; wk < ps; wk++) {
        try {
          const mu = await sleeperFetch(`/league/${lg.league_id}/matchups/${wk}`);
          if (!Array.isArray(mu)) continue;
          const grps = {};
          for (const e of mu) { if (!e.matchup_id) continue; (grps[e.matchup_id] = grps[e.matchup_id] || []).push(e); }
          for (const g of Object.values(grps)) {
            if (g.length !== 2) continue;
            const [a, b] = g;
            const ua = r2u[a.roster_id], ub = r2u[b.roster_id];
            if (!ua || !ub || ua === ub) continue;
            const pa2 = a.points || 0, pb = b.points || 0;
            if (!h2hMap[ua]) h2hMap[ua] = {};
            if (!h2hMap[ub]) h2hMap[ub] = {};
            if (!h2hMap[ua][ub]) h2hMap[ua][ub] = { wins: 0, losses: 0 };
            if (!h2hMap[ub][ua]) h2hMap[ub][ua] = { wins: 0, losses: 0 };
            if (pa2 > pb) { h2hMap[ua][ub].wins++; h2hMap[ub][ua].losses++; }
            else if (pb > pa2) { h2hMap[ub][ua].wins++; h2hMap[ua][ub].losses++; }
            wArr.push({ year: lg.season, week: wk, uid: ua, points: pa2, opp: ub, oppPts: pb });
            wArr.push({ year: lg.season, week: wk, uid: ub, points: pb, opp: ua, oppPts: pa2 });
          }
        } catch { }
      }
      seasMap[lg.league_id] = { league: lg, rosters, r2u };
    }

    setProgress(80); setLog("Finding champions...");
    const champs = [];
    for (const lg of lgs) {
      const sd = seasMap[lg.league_id];
      if (!sd) continue;
      let cr = sd.rosters.find(r => r.settings?.rank === 1);
      if (!cr) {
        try {
          const br = await sleeperFetch(`/league/${lg.league_id}/winners_bracket`);
          if (Array.isArray(br) && br.length) {
            const mx = Math.max(...br.map(b => b.r || 0));
            const cg = br.find(b => b.r === mx && b.p !== 3);
            if (cg?.w) cr = sd.rosters.find(r => r.roster_id === cg.w);
          }
        } catch { }
      }
      if (cr?.owner_id) { champs.push({ year: lg.season, uid: cr.owner_id }); if (mgrs[cr.owner_id]) mgrs[cr.owner_id].championships++; }
    }

    setProgress(92); setLog("Computing records...");
    const msl = Object.values(mgrs);
    const rec = {};
    if (wArr.length) {
      const bs = [...wArr].sort((a, b) => b.points - a.points);
      rec.highWeek = bs[0]; rec.lowWeek = bs[bs.length - 1];
      const wins = wArr.filter(g => g.points > g.oppPts);
      rec.bigWin = [...wins].sort((a, b) => (b.points - b.oppPts) - (a.points - a.oppPts))[0];
      rec.closeWin = [...wins].sort((a, b) => (a.points - a.oppPts) - (b.points - b.oppPts))[0];
    }
    const allS = msl.flatMap(m => m.seasons.map(s => ({ ...s, name: m.name, uid: m.uid })));
    rec.bestSeaPF = [...allS].sort((a, b) => b.pf - a.pf)[0];
    rec.worstSeaPF = [...allS].sort((a, b) => a.pf - b.pf)[0];
    rec.mostWins = [...allS].sort((a, b) => b.wins - a.wins)[0];
    rec.fewestWins = [...allS].sort((a, b) => a.wins - b.wins)[0];
    rec.mostChamps = [...msl].sort((a, b) => b.championships - a.championships)[0];
    rec.bestWP = [...msl].filter(m => m.seasons.length >= 2).sort((a, b) => winPct(b) - winPct(a))[0];
    rec.mostPF = [...msl].sort((a, b) => b.pf - a.pf)[0];
    rec.mostSeasons = [...msl].sort((a, b) => b.seasons.length - a.seasons.length)[0];
    let ls = { len: 0, name: "—" };
    for (const m of msl) {
      const gs = wArr.filter(g => g.uid === m.uid).sort((a, b) => a.year !== b.year ? a.year - b.year : a.week - b.week);
      let cur = 0, mx = 0;
      for (const g of gs) { if (g.points > g.oppPts) { cur++; if (cur > mx) mx = cur; } else cur = 0; }
      if (mx > ls.len) ls = { len: mx, name: m.name };
    }
    rec.streak = ls;
    const pairs = {};
    for (const ua of Object.keys(h2hMap)) for (const ub of Object.keys(h2hMap[ua] || {})) {
      if (ua >= ub) continue;
      const tot = (h2hMap[ua][ub]?.wins || 0) + (h2hMap[ua][ub]?.losses || 0);
      pairs[`${ua}|${ub}`] = { ua, ub, tot };
    }
    rec.rivalries = Object.values(pairs).sort((a, b) => b.tot - a.tot).slice(0, 5);

    setManagers(mgrs); setH2H(h2hMap); setSeasons(seasMap); setChampions(champs); setWeekly(wArr); setRecords(rec);
    setSelSeason(lgs[lgs.length - 1]?.league_id || null);
    setProgress(100); setLog("Done!");
    setTimeout(() => setPhase("ready"), 350);
  }

  if (phase === "loading" || phase === "error") {
    return (
      <div style={{ background: C.bg, minHeight: "100vh", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 18, color: C.text, fontFamily: "sans-serif", padding: 24 }}>
        {phase === "error" ? (
          <>
            <div style={{ fontSize: 36 }}>⚠️</div>
            <div style={{ fontSize: 18, color: C.gold }}>Load Error</div>
            <div style={{ fontFamily: "monospace", fontSize: 11, color: C.red, background: C.surface, padding: 14, borderRadius: 8, maxWidth: 480, wordBreak: "break-word" }}>{errMsg}</div>
            <button onClick={() => { ran.current = false; setPhase("loading"); setProgress(0); setTimeout(() => doLoad().catch(e => { setErrMsg(e.message); setPhase("error"); }), 100); }}
              style={{ background: C.gold, color: "#000", border: "none", padding: "9px 22px", borderRadius: 6, cursor: "pointer", fontWeight: 700 }}>Retry</button>
          </>
        ) : (
          <>
            <div style={{ fontFamily: "Impact, sans-serif", fontSize: 56, color: C.gold, letterSpacing: 6, lineHeight: 1 }}>DYNASTY</div>
            <div style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: 3, color: C.td }}>Loading your league history</div>
            <div style={{ width: 300, height: 2, background: C.border, borderRadius: 1, overflow: "hidden" }}>
              <div style={{ height: "100%", background: `linear-gradient(90deg,${C.gold},${C.gl})`, width: `${progress}%`, transition: "width 0.5s ease" }} />
            </div>
            <div style={{ fontSize: 12, color: C.td, fontFamily: "monospace" }}>{log}</div>
            <div style={{ fontSize: 11, color: C.tm, maxWidth: 320, textAlign: "center", lineHeight: 1.6 }}>Using AI proxy to bypass browser shields — this may take 1–2 minutes for multi-season data</div>
          </>
        )}
      </div>
    );
  }

  const msl = Object.values(managers);
  const latest = leagues[leagues.length - 1];

  const sorted = [...msl].sort((a, b) => {
    const dir = sortDir === "asc" ? 1 : -1;
    switch (sortCol) {
      case "name": return dir * a.name.localeCompare(b.name);
      case "wins": return dir * (a.wins - b.wins);
      case "losses": return dir * (a.losses - b.losses);
      case "pf": return dir * (a.pf - b.pf);
      case "pa": return dir * (a.pa - b.pa);
      case "diff": return dir * ((a.pf - a.pa) - (b.pf - b.pa));
      case "champs": return dir * (a.championships - b.championships);
      case "seasons": return dir * (a.seasons.length - b.seasons.length);
      default: return dir * (winPct(a) - winPct(b));
    }
  });

  const thS = col => ({ padding: "7px 9px", fontSize: 10, textTransform: "uppercase", letterSpacing: 1.2, color: sortCol === col ? C.gl : C.tm, borderBottom: `1px solid ${C.border}`, cursor: "pointer", whiteSpace: "nowrap", textAlign: "right", userSelect: "none", background: C.s2 });
  const tdN = { padding: "8px 9px", fontFamily: "monospace", textAlign: "right", whiteSpace: "nowrap", fontSize: 13 };
  const tdL = { padding: "8px 9px", whiteSpace: "nowrap", fontSize: 13 };
  const hs = col => { if (sortCol === col) setSortDir(d => d === "desc" ? "asc" : "desc"); else { setSortCol(col); setSortDir("desc"); } };
  const si = col => sortCol === col ? (sortDir === "asc" ? " ↑" : " ↓") : "";

  const h2hUids = msl.map(m => m.uid).filter(uid => Object.keys(h2h[uid] || {}).length > 0).sort((a, b) => winPct(managers[b]) - winPct(managers[a]));

  const sd = selSeason ? seasons[selSeason] : null;
  const champUid = sd ? champions.find(c => c.year === sd.league.season)?.uid : null;
  const sw = sd ? weekly.filter(g => g.year === sd.league.season) : [];
  const topW = [...sw].sort((a, b) => b.points - a.points).slice(0, 5);
  const sr = sd ? [...sd.rosters].filter(r => r.owner_id).sort((a, b) => { const ra = a.settings?.rank || 999, rb = b.settings?.rank || 999; return ra !== rb ? ra - rb : (b.settings?.wins || 0) - (a.settings?.wins || 0); }) : [];

  const TABS = [["overview","Overview"],["standings","Standings"],["h2h","Head to Head"],["seasons","Seasons"],["records","Record Book"]];

  return (
    <div style={{ background: C.bg, minHeight: "100vh", color: C.text, fontFamily: "sans-serif", fontSize: 14, lineHeight: 1.5 }}>
      <div style={{ background: C.surface, borderBottom: `1px solid ${C.border}`, padding: "0 18px", display: "flex", alignItems: "center", justifyContent: "space-between", height: 52, position: "sticky", top: 0, zIndex: 100, gap: 10, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
          <span style={{ fontFamily: "Impact, sans-serif", fontSize: 19, color: C.gold, letterSpacing: 2, whiteSpace: "nowrap" }}>{latest?.name || "DYNASTY"}</span>
          <span style={{ fontSize: 10, color: C.tm, border: `1px solid ${C.border}`, borderRadius: 3, padding: "2px 6px", letterSpacing: 1.2 }}>{leagues[0]?.season}–{latest?.season}</span>
        </div>
        <div style={{ display: "flex", gap: 2, flexWrap: "wrap" }}>
          {TABS.map(([id, lbl]) => (
            <button key={id} onClick={() => setTab(id)} style={{ background: tab === id ? C.gp : "none", border: "none", color: tab === id ? C.gl : C.td, fontSize: 12, fontWeight: 500, padding: "4px 10px", borderRadius: 5, cursor: "pointer" }}>{lbl}</button>
          ))}
        </div>
      </div>

      <div style={{ padding: "20px 18px", maxWidth: 1200, margin: "0 auto" }}>

        {tab === "overview" && (
          <div>
            <div style={{ background: C.s2, border: `1px solid ${C.border}`, borderRadius: 6, padding: "9px 13px", fontSize: 12, color: C.td, lineHeight: 1.7, marginBottom: 16 }}>
              ⚠️ Sleeper data begins in <strong style={{ color: C.text }}>{leagues[0]?.season}</strong>. Your 20-year history may predate this platform.
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(160px,1fr))", gap: 11, marginBottom: 16 }}>
              {[
                { label: "Seasons on Sleeper", value: leagues.length, sub: `${leagues[0]?.season}–${latest?.season}` },
                { label: "Total Managers", value: msl.length, sub: "all-time" },
                { label: "Matchups Tracked", value: Math.round(weekly.length / 2), sub: "regular season" },
                { label: "Most Championships", value: records.mostChamps?.championships || 0, sub: records.mostChamps?.name || "—", gold: true },
              ].map((s, i) => (
                <div key={i} style={{ background: C.surface, border: `1px solid ${C.border}`, borderRadius: 8, padding: "14px 16px" }}>
                  <div style={{ fontSize: 10, textTransform: "uppercase", letterSpacing: 1.5, color: C.tm, marginBottom: 3 }}>{s.label}</div>
                  <div style={{ fontFamily: "Impact, sans-serif", fontSize: 32, color: s.gold ? C.gl : C.text, lineHeight: 1 }}>{s.value}</div>
                  <div style={{ fontSize: 11, color: C.td, marginTop: 2 }}>{s.sub}</div>
                </div>
              ))}
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
              <Card title="🏆 Champions">
                {[...champions].reverse().map((c, i) => (
                  <div key={i} style={{ display: "flex", alignItems: "center", gap: 9, padding: "6px 0", borderBottom: `1px solid ${C.border}` }}>
                    <span style={{ fontFamily: "Impact, sans-serif", fontSize: 18, color: C.gold, width: 42, flexShrink: 0 }}>{c.year}</span>
                    <Avatar uid={c.uid} managers={managers} size={22} />
                    <span style={{ fontSize: 13, fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{getName(c.uid, managers)}</span>
                    <span style={{ marginLeft: "auto" }}>🏆</span>
                  </div>
                ))}
                {!champions.length && <div style={{ color: C.tm, fontSize: 12, padding: 8 }}>No champion data found</div>}
              </Card>
              <Card title="📊 All-Time Win %">
                {[...msl].sort((a, b) => winPct(b) - winPct(a)).slice(0, 9).map((m, i) => (
                  <div key={m.uid} style={{ display: "flex", alignItems: "center", gap: 8, padding: "5px 0", borderBottom: `1px solid ${C.border}` }}>
                    <span style={{ fontFamily: "monospace", color: C.tm, fontSize: 10, width: 14, flexShrink: 0 }}>{i + 1}</span>
                    <Avatar uid={m.uid} managers={managers} size={20} />
                    <span style={{ fontSize: 12, flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{m.name}</span>
                    <Bar pct={winPct(m)} width={48} />
                  </div>
                ))}
              </Card>
            </div>
          </div>
        )}

        {tab === "standings" && (
          <div>
            <div style={{ marginBottom: 16, display: "flex", alignItems: "baseline", gap: 10 }}>
              <span style={{ fontFamily: "Impact, sans-serif", fontSize: 22, letterSpacing: 2 }}>ALL-TIME STANDINGS</span>
              <span style={{ fontSize: 10, color: C.tm, letterSpacing: 1 }}>CLICK HEADERS TO SORT</span>
            </div>
            <div style={{ background: C.surface, border: `1px solid ${C.border}`, borderRadius: 8, overflow: "hidden" }}>
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse" }}>
                  <thead>
                    <tr>
                      <th style={{ ...thS("_"), textAlign: "left", paddingLeft: 12 }}>#</th>
                      <th style={{ ...thS("name"), textAlign: "left" }} onClick={() => hs("name")}>Manager{si("name")}</th>
                      {[["wins","W"],["losses","L"],["winPct","Win%"],["pf","PF"],["pa","PA"],["diff","+/-"],["champs","🏆"],["seasons","Yrs"]].map(([c,l]) => (
                        <th key={c} style={thS(c)} onClick={() => hs(c)}>{l}{si(c)}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {sorted.map((m, i) => {
                      const pct = winPct(m), diff = m.pf - m.pa;
                      return (
                        <tr key={m.uid} style={{ borderBottom: `1px solid ${C.border}` }}>
                          <td style={{ ...tdL, color: C.tm, fontFamily: "monospace", fontSize: 11, paddingLeft: 12 }}>{i + 1}</td>
                          <td style={tdL}>
                            <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                              <Avatar uid={m.uid} managers={managers} />
                              <span style={{ fontWeight: 500 }}>{m.name}</span>
                              {m.championships > 0 && <span style={{ background: C.gp, color: C.gl, border: `1px solid ${C.gd}`, borderRadius: 3, fontSize: 9, padding: "1px 4px" }}>🏆×{m.championships}</span>}
                            </div>
                          </td>
                          <td style={{ ...tdN, color: C.green }}>{m.wins}</td>
                          <td style={{ ...tdN, color: C.red }}>{m.losses}</td>
                          <td style={tdN}><Bar pct={pct} /></td>
                          <td style={tdN}>{fmt(m.pf)}</td>
                          <td style={{ ...tdN, color: C.td }}>{fmt(m.pa)}</td>
                          <td style={{ ...tdN, color: diff >= 0 ? C.green : C.red }}>{diff >= 0 ? "+" : ""}{fmt(diff)}</td>
                          <td style={{ ...tdN, color: C.gl }}>{m.championships > 0 ? "🏆".repeat(Math.min(m.championships, 5)) : "—"}</td>
                          <td style={{ ...tdN, color: C.tm }}>{m.seasons.length}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {tab === "h2h" && (
          <div>
            <div style={{ marginBottom: 8 }}><span style={{ fontFamily: "Impact, sans-serif", fontSize: 22, letterSpacing: 2 }}>HEAD TO HEAD</span></div>
            <div style={{ fontSize: 11, color: C.tm, marginBottom: 14 }}>Row = you · Column = opponent · <span style={{ color: C.green }}>Green = winning record</span> · <span style={{ color: C.red }}>Red = losing</span></div>
            <Card>
              {!h2hUids.length ? <p style={{ color: C.tm }}>No matchup data found</p> : (
                <div style={{ overflowX: "auto" }}>
                  <table style={{ borderCollapse: "collapse", fontSize: 11 }}>
                    <thead>
                      <tr>
                        <td style={{ minWidth: 110, border: "none" }} />
                        {h2hUids.map(uid => (
                          <th key={uid} style={{ padding: "2px 1px 0", textAlign: "center", fontSize: 9, color: C.td, fontWeight: 400, writingMode: "vertical-rl", transform: "rotate(180deg)", height: 80, verticalAlign: "bottom", border: "none", whiteSpace: "nowrap" }}>{getName(uid, managers)}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {h2hUids.map(ru => (
                        <tr key={ru}>
                          <td style={{ textAlign: "right", paddingRight: 9, color: C.td, border: "none", whiteSpace: "nowrap", fontSize: 11, fontWeight: 500 }}>{getName(ru, managers)}</td>
                          {h2hUids.map(cu => {
                            if (ru === cu) return <td key={cu} style={{ width: 46, height: 32, textAlign: "center", border: `1px solid ${C.border}`, background: C.s3, color: C.tm }}>—</td>;
                            const r = h2h[ru]?.[cu] || { wins: 0, losses: 0 };
                            const tot = r.wins + r.losses;
                            if (!tot) return <td key={cu} style={{ width: 46, height: 32, textAlign: "center", border: `1px solid ${C.border}`, background: C.bg, color: C.tm }}>·</td>;
                            const bg = r.wins > r.losses ? "rgba(62,207,142,0.14)" : r.losses > r.wins ? "rgba(232,85,85,0.12)" : C.s2;
                            const col = r.wins > r.losses ? C.green : r.losses > r.wins ? C.red : C.td;
                            return <td key={cu} style={{ width: 46, height: 32, textAlign: "center", border: `1px solid ${C.border}`, background: bg, color: col, fontFamily: "monospace", fontSize: 11, fontWeight: 600 }} title={`${getName(ru, managers)} vs ${getName(cu, managers)}: ${r.wins}-${r.losses}`}>{r.wins}-{r.losses}</td>;
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          </div>
        )}

        {tab === "seasons" && (
          <div>
            <div style={{ marginBottom: 14 }}><span style={{ fontFamily: "Impact, sans-serif", fontSize: 22, letterSpacing: 2 }}>SEASON HISTORY</span></div>
            <div style={{ display: "flex", gap: 7, flexWrap: "wrap", marginBottom: 16 }}>
              {[...leagues].reverse().map(l => (
                <button key={l.league_id} onClick={() => setSelSeason(l.league_id)}
                  style={{ background: selSeason === l.league_id ? C.gp : C.s2, border: `1px solid ${selSeason === l.league_id ? C.gold : C.border}`, borderRadius: 5, color: selSeason === l.league_id ? C.gl : C.td, fontFamily: "monospace", fontSize: 12, padding: "4px 11px", cursor: "pointer" }}>
                  {l.season}
                </button>
              ))}
            </div>
            {sd && (
              <>
                <Card style={{ marginBottom: 12 }}>
                  <div style={{ marginBottom: 12 }}>
                    <span style={{ fontFamily: "Impact, sans-serif", fontSize: 20, letterSpacing: 2 }}>{sd.league.season}</span>
                    <span style={{ fontSize: 11, color: C.tm, marginLeft: 10 }}>{sd.league.name}</span>
                  </div>
                  <div style={{ overflowX: "auto" }}>
                    <table style={{ width: "100%", borderCollapse: "collapse" }}>
                      <thead><tr>
                        {["#","Manager","W","L","Win%","PF","PA","+/-","Finish"].map((h, i) => (
                          <th key={i} style={{ padding: "7px 9px", fontSize: 10, textTransform: "uppercase", letterSpacing: 1.2, color: C.tm, borderBottom: `1px solid ${C.border}`, textAlign: i <= 1 ? "left" : "right", background: C.s2, whiteSpace: "nowrap" }}>{h}</th>
                        ))}
                      </tr></thead>
                      <tbody>
                        {sr.map((r, i) => {
                          const uid = r.owner_id, st = r.settings || {};
                          const pf = (st.fpts || 0) + (st.fpts_decimal || 0) / 100;
                          const pa = (st.fpts_against || 0) + (st.fpts_against_decimal || 0) / 100;
                          const tot = (st.wins || 0) + (st.losses || 0);
                          const pct = tot ? (st.wins || 0) / tot : 0;
                          const diff = pf - pa, rank = st.rank || (i + 1);
                          const isC = uid === champUid;
                          const fin = rank === 1 ? "🏆 Champ" : rank === 2 ? "🥈 Runner-up" : rank === 3 ? "🥉 3rd" : `${rank}th`;
                          return (
                            <tr key={r.roster_id} style={{ borderBottom: `1px solid ${C.border}` }}>
                              <td style={{ ...tdL, color: C.tm, fontFamily: "monospace", width: 26 }}>{rank}</td>
                              <td style={tdL}><div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                                <Avatar uid={uid} managers={managers} size={20} />
                                <span>{managers[uid]?.name || "Unknown"}</span>
                                {isC && <span style={{ background: C.gp, color: C.gl, border: `1px solid ${C.gd}`, borderRadius: 3, fontSize: 9, padding: "1px 4px" }}>CHAMP</span>}
                              </div></td>
                              <td style={{ ...tdN, color: C.green }}>{st.wins || 0}</td>
                              <td style={{ ...tdN, color: C.red }}>{st.losses || 0}</td>
                              <td style={tdN}>{fmtPct(pct)}</td>
                              <td style={tdN}>{fmt(pf)}</td>
                              <td style={{ ...tdN, color: C.td }}>{fmt(pa)}</td>
                              <td style={{ ...tdN, color: diff >= 0 ? C.green : C.red }}>{diff >= 0 ? "+" : ""}{fmt(diff)}</td>
                              <td style={{ ...tdN, fontSize: 11, color: C.td }}>{fin}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </Card>
                {topW.length > 0 && (
                  <Card title={`⚡ Top Scores — ${sd.league.season}`}>
                    <table style={{ width: "100%", borderCollapse: "collapse" }}>
                      <thead><tr>
                        {["Manager","Wk","Score","Opponent","Opp Pts","Result"].map((h, i) => (
                          <th key={i} style={{ padding: "6px 9px", fontSize: 10, textTransform: "uppercase", letterSpacing: 1.2, color: C.tm, borderBottom: `1px solid ${C.border}`, textAlign: i <= 1 ? "left" : "right", background: C.s2 }}>{h}</th>
                        ))}
                      </tr></thead>
                      <tbody>
                        {topW.map((g, i) => (
                          <tr key={i} style={{ borderBottom: `1px solid ${C.border}` }}>
                            <td style={tdL}><div style={{ display: "flex", alignItems: "center", gap: 7 }}><Avatar uid={g.uid} managers={managers} size={20} />{getName(g.uid, managers)}</div></td>
                            <td style={{ ...tdN, color: C.tm }}>{g.week}</td>
                            <td style={{ ...tdN, color: C.gl, fontWeight: 700 }}>{fmt(g.points)}</td>
                            <td style={{ ...tdN, color: C.td }}>{getName(g.opp, managers)}</td>
                            <td style={{ ...tdN, color: C.tm }}>{fmt(g.oppPts)}</td>
                            <td style={tdN}><span style={{ color: g.points > g.oppPts ? C.green : C.red }}>{g.points > g.oppPts ? "W" : "L"}</span></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </Card>
                )}
              </>
            )}
          </div>
        )}

        {tab === "records" && (
          <div>
            <div style={{ marginBottom: 16 }}><span style={{ fontFamily: "Impact, sans-serif", fontSize: 22, letterSpacing: 2 }}>RECORD BOOK</span></div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(280px,1fr))", gap: 13 }}>
              <Card title="🎯 Scoring">
                {records.highWeek && <RRow label="Highest Week" holder={getName(records.highWeek.uid, managers)} value={fmt(records.highWeek.points)} sub={`${records.highWeek.year} Wk${records.highWeek.week}`} />}
                {records.lowWeek && <RRow label="Lowest Week" holder={getName(records.lowWeek.uid, managers)} value={fmt(records.lowWeek.points)} sub={`${records.lowWeek.year} Wk${records.lowWeek.week}`} />}
                {records.bestSeaPF && <RRow label="Best Season PF" holder={records.bestSeaPF.name} value={fmt(records.bestSeaPF.pf)} sub={records.bestSeaPF.year} />}
                {records.worstSeaPF && <RRow label="Worst Season PF" holder={records.worstSeaPF.name} value={fmt(records.worstSeaPF.pf)} sub={records.worstSeaPF.year} />}
              </Card>
              <Card title="⚔️ Matchups">
                {records.bigWin && <RRow label="Biggest Blowout" holder={getName(records.bigWin.uid, managers)} value={`+${fmt(records.bigWin.points - records.bigWin.oppPts)}`} sub={`${records.bigWin.year} Wk${records.bigWin.week} · ${fmt(records.bigWin.points)} vs ${fmt(records.bigWin.oppPts)}`} />}
                {records.closeWin && <RRow label="Closest Win" holder={getName(records.closeWin.uid, managers)} value={`+${fmt(records.closeWin.points - records.closeWin.oppPts)}`} sub={`${records.closeWin.year} Wk${records.closeWin.week} · ${fmt(records.closeWin.points)} vs ${fmt(records.closeWin.oppPts)}`} />}
                {records.mostWins && <RRow label="Most Season Wins" holder={records.mostWins.name} value={`${records.mostWins.wins}W`} sub={records.mostWins.year} />}
                {records.fewestWins && <RRow label="Fewest Season Wins" holder={records.fewestWins.name} value={`${records.fewestWins.wins}W`} sub={records.fewestWins.year} />}
              </Card>
              <Card title="👑 Championships">
                {msl.filter(m => m.championships > 0).sort((a, b) => b.championships - a.championships).slice(0, 6).map((m, i) => (
                  <RRow key={m.uid} label={["Most Championships","2nd","3rd","4th","5th","6th"][i]} holder={m.name} value={`🏆 ×${m.championships}`} sub={champions.filter(c => c.uid === m.uid).map(c => c.year).join(", ")} />
                ))}
                {msl.every(m => m.championships === 0) && <div style={{ color: C.tm, fontSize: 12 }}>No champion data found</div>}
              </Card>
              <Card title="📈 Consistency">
                {records.bestWP && <RRow label="Best All-Time Win %" holder={records.bestWP.name} value={fmtPct(winPct(records.bestWP))} sub={`${records.bestWP.wins}W–${records.bestWP.losses}L`} />}
                {records.mostPF && <RRow label="Most All-Time Points" holder={records.mostPF.name} value={fmt(records.mostPF.pf)} sub={`${records.mostPF.seasons.length} seasons`} />}
                {records.mostSeasons && <RRow label="Most Seasons" holder={records.mostSeasons.name} value={`${records.mostSeasons.seasons.length} yrs`} sub={`${records.mostSeasons.wins}W–${records.mostSeasons.losses}L`} />}
                {records.streak?.len > 0 && <RRow label="Longest Win Streak" holder={records.streak.name} value={`${records.streak.len} straight`} sub="consecutive regular season wins" />}
              </Card>
              {records.rivalries?.length > 0 && (
                <Card title="😈 Top Rivalries">
                  {records.rivalries.map((p, i) => {
                    const wA = h2h[p.ua]?.[p.ub]?.wins || 0, wB = h2h[p.ub]?.[p.ua]?.wins || 0;
                    const leader = wA >= wB ? getName(p.ua, managers) : getName(p.ub, managers);
                    return <RRow key={i} label={`#${i + 1} Most Played — ${p.tot} games`} holder={`${getName(p.ua, managers)} vs ${getName(p.ub, managers)}`} value={`${Math.max(wA, wB)}–${Math.min(wA, wB)}`} sub={`${leader} leads`} />;
                  })}
                </Card>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
