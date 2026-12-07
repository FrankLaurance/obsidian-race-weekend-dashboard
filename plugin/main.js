"use strict";
const { Plugin, ItemView, Notice, PluginSettingTab, Setting, MarkdownRenderChild, TFile, requestUrl } = require("obsidian");

const VIEW = "race-weekend-dashboard";
const DATA = "Race Weekend/data/dashboard.json";
const HOME = "Race Weekend/赛车周末看板.md";
const TITLE = "赛车周末看板";
const DEFAULT_URL = "https://raw.githubusercontent.com/FrankLaurance/obsidian-race-weekend-dashboard/data/dashboard.json";
const DATA_KEYS = ["races", "results", "qualifying", "sprints", "driver_standings", "constructor_standings"];
const DEFAULT_SETTINGS = { updateMode: "remote", autoRefresh: true, snapshotUrl: DEFAULT_URL, lastCheckDay: "", lastCheckUrl: "" };
const TABS = [["overview", "总览"], ["results", "正赛成绩"], ["qualifying", "排位"], ["sprints", "冲刺"], ["calendar", "赛历"], ["standings", "积分榜"]];
const PALETTE = ["#ef4444", "#38bdf8", "#f59e0b", "#10b981", "#a78bfa", "#f97316"];
const TEAM_COLORS = { mercedes: "#00a89a", ferrari: "#e22630", red_bull: "#3671c6", mclaren: "#f28313", alpine: "#e969aa", haas: "#8b969e", audi: "#d71920", sauber: "#36a65b", williams: "#3882df", aston_martin: "#168b78", rb: "#5b73e8", alphatauri: "#6d819c", cadillac: "#9a8d67", racing_point: "#d666a2", renault: "#d4ae23", alfa: "#a42134" };
const TREND_DASHES = [null, "9 6", "2 6", "9 5 2 5"];
const SESSION_NAMES = { FP1: "第一节练习", FP2: "第二节练习", FP3: "第三节练习", Qualifying: "排位赛", Race: "正赛", Sprint: "冲刺赛", "Sprint Qualifying": "冲刺排位", SprintQualifying: "冲刺排位", SprintShootout: "冲刺排位", "Sprint Shootout": "冲刺排位" };

function el(parent, tag, cls, text) { const node = parent.createEl(tag); if (cls) node.className = cls; if (text !== undefined && text !== null) node.textContent = String(text); return node; }
function button(parent, label, cls, action) { const b = el(parent, "button", cls, label); b.type = "button"; if (action) b.addEventListener("click", action); return b; }
function safeURL(value) { try { const u = new URL(value); return ["http:", "https:"].includes(u.protocol) ? u.href : null; } catch (_) { return null; } }
function link(parent, label, url, cls) { const safe = safeURL(url); if (!safe) return el(parent, "span", cls, label); const a = el(parent, "a", cls, label); a.href = safe; a.target = "_blank"; a.rel = "noopener noreferrer"; return a; }
function numeric(value, fallback = null) { return value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value)) ? Number(value) : fallback; }
function num(value) { const n = numeric(value); return n === null ? "—" : new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 }).format(n); }
function dateValue(value) { if (!value) return null; const d = new Date(value); return Number.isNaN(d.valueOf()) ? null : d; }
function when(value, full = false) { const d = dateValue(value); if (!d) return "时间待公布"; return new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", ...(full ? { year: "numeric" } : {}), month: "2-digit", day: "2-digit", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false }).format(d); }
function dayKey(value) { const d = dateValue(value); return d ? new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(d) : ""; }
function sessionDate(s) { return s && s.date && s.time ? `${s.date}T${s.time}` : null; }
function raceDate(r) { return sessionDate(r) || (r && r.date ? `${r.date}T23:59:59Z` : null); }
function nextRaceCountdownData(data, season, now = new Date()) {
  const clock=dateValue(now);if(!clock)return null;const today=dayKey(clock);
  const validKey=value=>{if(!/^\d{4}-\d{2}-\d{2}$/.test(value||""))return "";const parsed=dateValue(`${value}T00:00:00Z`);return parsed&&parsed.toISOString().slice(0,10)===value?value:"";};
  const completed=new Set((data.results||[]).filter(row=>Number(row.season)===Number(season)).map(row=>Number(row.round)));
  const candidates=(data.races||[]).filter(race=>Number(race.season)===Number(season)).map(race=>{
    const sourceDate=validKey(race.date);if(!sourceDate)return null;const start=dateValue(sessionDate(race));
    if(start&&start<clock)return null;if(!start&&(sourceDate<today||completed.has(Number(race.round))))return null;
    const dateKey=start?dayKey(start):sourceDate;const days=Math.round((Date.parse(`${dateKey}T00:00:00Z`)-Date.parse(`${today}T00:00:00Z`))/86400000);
    return {race,days,dateKey,timeKnown:!!start,startAt:start?start.toISOString():null,label:days===0?"今天":`还有 ${days} 天`};
  }).filter(Boolean).sort((a,b)=>a.dateKey.localeCompare(b.dateKey)||(a.startAt&&b.startAt?a.startAt.localeCompare(b.startAt):a.startAt?-1:b.startAt?1:0)||Number(a.race.round)-Number(b.race.round));
  return candidates[0]||null;
}
function sourceTeams(row) { return Array.isArray(row.teams) ? row.teams : row.team ? [row.team] : []; }
function matchesTeam(row, team) { return !team || row.team === team || sourceTeams(row).includes(team); }
function finish(status, positionText = null) { if (status === "Lapped") return ["R", "NC"].includes(positionText) ? "未分类" : "完赛"; if (status === "Finished" || /^\+\d+ Laps?$/.test(status || "")) return "完赛"; if (/disqual|excluded/i.test(status || "")) return "取消资格"; if (/Did not start|Withdrawn/.test(status || "")) return "未发车"; return status ? "退赛" : "未提供"; }
function color(row, index = 0) { return TEAM_COLORS[row.team_id] || TEAM_COLORS[(row.team_ids || [])[0]] || PALETTE[index % PALETTE.length]; }
function svgNode(parent, tag, attrs = {}, text) { const n = document.createElementNS("http://www.w3.org/2000/svg", tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v)); if (text !== undefined) n.textContent = String(text); parent.appendChild(n); return n; }
function svgChart(parent, label, width = 740, height = 365) { const s = svgNode(parent, "svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": label, class: "rwd-chart" }); svgNode(s, "title", {}, label); return s; }
function sortPosition(a, b) { return (numeric(a.position, 999) - numeric(b.position, 999)); }
function sortRace(a, b) { return Number(b.round) - Number(a.round) || sortPosition(a, b); }
const RESULT_TABS = new Set(["results", "qualifying", "sprints"]);
let filterSequence = 0;
function availableResultRounds(data, key, season, driver = "") {
  return [...new Set((data[key] || []).filter(row => Number(row.season) === Number(season) && (!driver || row.driver_id === driver)).map(row => numeric(row.round)).filter(round => round !== null))].sort((a,b) => a-b);
}
function driverFilterOptions(data, season) {
  const drivers = new Map();
  const records = ["driver_standings", "results", "qualifying", "sprints"].flatMap(key => data[key] || []).filter(row => Number(row.season) === Number(season)).sort((a,b) => Number(a.round || 0)-Number(b.round || 0));
  for (const row of records) {
    if (!row.driver_id) continue;
    const previous = drivers.get(row.driver_id) || {};
    drivers.set(row.driver_id, {id: row.driver_id, name: row.driver || previous.name || row.driver_id, number: numeric(row.number, previous.number ?? null), team_id: row.team_id || previous.team_id || ""});
  }
  return [...drivers.values()].sort((a,b) => a.name.localeCompare(b.name)).map(row => ({...row, label: row.number === null ? row.name : `#${row.number} · ${row.name}`}));
}
function teamFilterOptions(data, season) {
  const teams = new Map();
  for (const key of ["results", "qualifying", "sprints", "constructor_standings"]) for (const row of data[key] || []) {
    if (Number(row.season) === Number(season) && row.team) teams.set(row.team, {name: row.team, id: row.team_id || ""});
  }
  return [...teams.values()].sort((a,b) => a.name.localeCompare(b.name));
}

function trendDriverStyles(drivers, records, selectedTeam) {
  const rosterRecords = [...drivers, ...records];
  const teamIdsByName = new Map(rosterRecords.filter(row => row.team && row.team_id).map(row => [row.team, row.team_id]));
  const teamOf = row => row.team_id || teamIdsByName.get(row.team) || row.team_ids?.[0] || row.team || "";
  const membersByTeam = new Map(), latestTeamByDriver = new Map();
  for (const row of rosterRecords) {
    const {driver_id: id} = row;
    const team = teamOf(row);
    if (!id || !team) continue;
    if (!membersByTeam.has(team)) membersByTeam.set(team, new Set());
    membersByTeam.get(team).add(id);
    latestTeamByDriver.set(id, team);
  }
  // Assign patterns from the full roster so toggling a teammate cannot change a line.
  const rosterByTeam = new Map([...membersByTeam].map(([team, ids]) => [team, [...ids].sort()]));
  const filteredTeam = teamIdsByName.get(selectedTeam) || selectedTeam;
  return new Map(drivers.map(driver => {
    const team = filteredTeam || latestTeamByDriver.get(driver.driver_id);
    const index = Math.max(0, rosterByTeam.get(team)?.indexOf(driver.driver_id) ?? 0);
    const dash = TREND_DASHES[index % TREND_DASHES.length];
    const stroke = TEAM_COLORS[team] || "#6d7686";
    const line = {stroke, "stroke-width": 3, "stroke-linecap": "round"};
    if (dash) line["stroke-dasharray"] = dash;
    return [driver.driver_id, {team, line}];
  }));
}

function raceRows(data, race, key = "results") {
  return (data[key] || []).filter(row => Number(row.season) === Number(race.season) && Number(row.round) === Number(race.round));
}
function raceCompletion(data, race, now = new Date()) {
  const rows = raceRows(data, race);
  if (!rows.length) return null;
  const clock = dateValue(now);
  if (!clock) return null;
  const start = dateValue(sessionDate(race));
  // Published results establish completion; a scheduled start alone never does.
  const winner = rows.find(row => Number(row.position) === 1);
  const duration = String(winner?.time || "").match(/^(?:(\d+):)?(\d{1,3}):(\d{2}(?:\.\d+)?)$/);
  if (start && duration && (!duration[1] || Number(duration[2]) < 60) && Number(duration[3]) < 60) {
    const seconds = Number(duration[1] || 0) * 3600 + Number(duration[2]) * 60 + Number(duration[3]);
    const end = new Date(start.valueOf() + seconds * 1000);
    if (seconds > 0 && end <= clock) return {endAt: end.toISOString(), endDay: dayKey(end), basis: "winner-duration"};
  }
  if (start && start <= clock && dayKey(start) === dayKey(clock)) {
    return {endAt: null, endDay: dayKey(clock), basis: "published-today"};
  }
  return null;
}
function beijingWeekday(date) {
  return new Intl.DateTimeFormat("en-US", {timeZone: "Asia/Shanghai", weekday: "short"}).format(date);
}
function raceOnWeekend(race, now) {
  if (!["Sat", "Sun"].includes(beijingWeekday(now))) return false;
  const today = dayKey(now);
  if ((race.sessions || []).some(session => sessionDate(session) && dayKey(sessionDate(session)) === today)) return true;
  const start = dateValue(sessionDate(race));
  if (!start) return false;
  const weekday = beijingWeekday(start);
  const daysBefore = weekday === "Mon" ? 2 : weekday === "Sun" ? 1 : weekday === "Sat" ? 0 : null;
  if (daysBefore === null) return false;
  const saturday = new Date(`${dayKey(start)}T12:00:00+08:00`).valueOf() - daysBefore * 86400000;
  return [dayKey(saturday), dayKey(saturday + 86400000)].includes(today);
}
function homePriority(data, state, now = new Date()) {
  const races = (data.races || []).filter(race => Number(race.season) === Number(state.season));
  if (state.round) {
    const race = races.find(item => Number(item.round) === Number(state.round)) || null;
    const hasResults = race && raceRows(data, race).length > 0;
    return {mode: "selected", order: hasResults ? ["scores", "weekend", "standings", "kpis"] : ["weekend", "kpis", "standings"], race, completion: hasResults ? raceCompletion(data, race, now) : null};
  }
  if (Number(state.season) !== Number(data.current_season)) {
    return {mode: "history", order: ["standings", "weekend", "kpis"], race: null, completion: null};
  }
  const today=dayKey(now),isMonday=beijingWeekday(now)==="Mon";
  const weekendDays=isMonday?[0,1,2].map(offset=>dayKey(new Date(`${today}T12:00:00+08:00`).valueOf()-offset*86400000)):[];
  const completed = races.map(race => {
      let completion=raceCompletion(data,race,now);
      const start=dateValue(sessionDate(race));
      // Monday is the review day for this weekend, even if the race ended Sunday.
      // Published weekend results can be reviewed without inventing an end time.
      const mondayResults=isMonday&&raceRows(data,race).length>0&&start&&start<=now&&weekendDays.includes(dayKey(start));
      if(!completion&&mondayResults)completion={endAt:null,endDay:null,basis:"weekend-results"};
      return {race,completion,mondayResults};
    })
    .filter(item => item.completion && (item.completion.endDay === today || item.mondayResults || (isMonday&&weekendDays.includes(item.completion.endDay))))
    .sort((a, b) => Number(b.race.round) - Number(a.race.round));
  if (completed.length) return {mode: "scores", order: ["scores", "standings", "weekend", "kpis"], ...completed[0]};
  const weekendRace = races.find(race => raceOnWeekend(race, now));
  if (weekendRace) return {mode: "weekend", order: ["weekend", "kpis", "standings"], race: weekendRace, completion: null};
  return {mode: "upcoming", order: ["weekend", "kpis", "standings"], race: null, completion: null};
}
function eventScoreSummary(data, race, filters = {}) {
  const keep = row => (!filters.driver || row.driver_id === filters.driver) && matchesTeam(row, filters.team);
  const raceResults = raceRows(data, race), sprintResults = raceRows(data, race, "sprints");
  const racePublished = raceResults.length > 0, sprintPublished = sprintResults.length > 0;
  const hasSprint = sprintPublished || (race.sessions || []).some(session => /Sprint/i.test(session.type || ""));
  const regular = raceResults.filter(keep), sprint = sprintResults.filter(keep);
  const sum = rows => rows.length && rows.every(row => numeric(row.points) !== null) ? rows.reduce((total, row) => total + Number(row.points), 0) : null;
  const total = (regularPoints, sprintPoints) => regularPoints === null || (hasSprint && sprintPoints === null) ? null : regularPoints + (hasSprint ? sprintPoints : 0);
  const identities = [...new Set([...regular, ...sprint].map(row => row.driver_id).filter(Boolean))];
  const drivers = identities.map(id => {
    const r = regular.find(row => row.driver_id === id), s = sprint.find(row => row.driver_id === id), row = r || s;
    const race_points = r ? numeric(r.points) : null, sprint_points = hasSprint && s ? numeric(s.points) : null;
    return {driver_id: id, driver: row.driver, team: row.team, team_id: row.team_id, position: r?.position ?? null,
      race_points, sprint_points, total_points: total(race_points, sprint_points)};
  }).sort((a, b) => (a.total_points === null) - (b.total_points === null) || (b.total_points ?? 0) - (a.total_points ?? 0) || sortPosition(a, b));
  const teamIds = [...new Set([...regular, ...sprint].map(row => row.team_id || row.team).filter(Boolean))];
  const teams = teamIds.map(id => {
    const r = regular.filter(row => (row.team_id || row.team) === id), s = sprint.filter(row => (row.team_id || row.team) === id), row = r[0] || s[0];
    const race_points = sum(r), sprint_points = hasSprint ? sum(s) : null;
    return {team_id: row.team_id, team: row.team, race_points, sprint_points, total_points: total(race_points, sprint_points)};
  }).sort((a, b) => (a.total_points === null) - (b.total_points === null) || (b.total_points ?? 0) - (a.total_points ?? 0));
  const raceTotal = sum(regular), sprintTotal = hasSprint ? sum(sprint) : null;
  return {drivers, teams, hasSprint, racePublished, sprintPublished, raceTotal, sprintTotal, total: total(raceTotal, sprintTotal)};
}

class Dashboard {
  constructor(plugin, container) { this.plugin = plugin; this.container = container; this.state = { tab: "overview", season: null, round: "", driver: "", team: "", search: "", page: 0, trendDrivers: null, trendTeam: "", trendFilterOpen: false }; this.resultRoundChoices = {}; this.browseRound = ""; this.sort = null; this.alive = true; this.plugin.controllers.add(this); }
  destroy() { this.alive = false; this.plugin.controllers.delete(this); this.container.empty(); }
  async load() {
    await this.plugin.loadSnapshot();
    if (!this.alive) return;
    this.render();
    void this.plugin.maybeRefresh();
  }
  data() { return this.plugin.data || {}; }
  now() {
    const data = this.data();
    return (data.demo && dateValue(data.updated_at)) || new Date();
  }
  rows(key, upto = false) { const s = this.state; return (this.data()[key] || []).filter(r => Number(r.season) === Number(s.season) && (!s.round || (upto ? Number(r.round) <= Number(s.round) : Number(r.round) === Number(s.round))) && (!s.driver || r.driver_id === s.driver) && matchesTeam(r, s.team)); }
  standings(key) { const s = this.state; return (this.data()[key] || []).filter(r => Number(r.season) === Number(s.season) && (key === "constructor_standings" || !s.driver || r.driver_id === s.driver) && matchesTeam(r, s.team)).sort(sortPosition); }
  normalizeResultRound() {
    const s = this.state;
    if (!RESULT_TABS.has(s.tab)) return;
    const rounds = availableResultRounds(this.data(), s.tab, s.season, s.driver);
    let choice = this.resultRoundChoices[s.tab];
    if (choice === undefined || (choice === "" && !s.driver) || (choice !== "" && !rounds.includes(Number(choice)))) choice = s.driver ? "" : String(rounds.at(-1) ?? "");
    s.round = choice;
  }
  setFilter(key, value) {
    const s = this.state;
    s[key] = value; s.page = 0; this.sort = null;
    if (key === "season") { s.round = ""; s.driver = ""; s.team = ""; s.trendDrivers = null; s.trendTeam = ""; s.trendFilterOpen = false; this.resultRoundChoices = {}; this.browseRound = ""; }
    if (key === "driver") { this.resultRoundChoices = {}; }
    if (key === "round") { if (RESULT_TABS.has(s.tab)) this.resultRoundChoices[s.tab] = String(value); else this.browseRound = value; }
    this.normalizeResultRound(); this.render();
  }
  navigate(tab) {
    const previous = this.state.tab;
    if (!RESULT_TABS.has(previous) && RESULT_TABS.has(tab)) this.browseRound = this.state.round;
    if (RESULT_TABS.has(previous) && !RESULT_TABS.has(tab)) this.state.round = this.browseRound;
    this.state.tab = tab; this.state.page = 0; this.sort = null; this.normalizeResultRound(); this.render();
  }
  heading(parent, title, subtitle, action) { const h = el(parent, "div", "rwd-section-heading"); const l = el(h, "div"); el(l, "h2", "", title); if (subtitle) el(l, "p", "rwd-muted", subtitle); if (action) button(h, action.label, "rwd-text-button", action.run); return h; }
  select(parent, label, value, values, change) { const wrap = el(parent, "label", "rwd-field"); el(wrap, "span", "rwd-field-label", label); const select = el(wrap, "select"); select.setAttribute("aria-label", label); for (const [val, title] of values) { const option = el(select, "option", "", title); option.value = String(val); } select.value = String(value); select.addEventListener("change", () => change(select.value)); return select; }
  teamIcon(parent, team) {
    const badge = el(parent, "span", "rwd-team-icon");
    badge.style.setProperty("--rwd-team", TEAM_COLORS[team.id] || "#6d7686");
    badge.setAttribute("aria-hidden", "true");
    badge.textContent = team.id ? team.name.split(/\s+/).map(word => word[0]).join("").slice(0, 3).toUpperCase() : "◉";
    return badge;
  }
  driverIcon(parent, driver) {
    const badge = el(parent, "span", "rwd-driver-icon"); badge.setAttribute("aria-hidden", "true");
    const svg = svgNode(badge, "svg", {viewBox:"0 0 36 28",focusable:"false",class:"rwd-driver-number"});
    svgNode(svg,"path",{d:"M5 1H35L30 27H1Z",fill:"#20252e"});
    svgNode(svg,"path",{d:"M5 1H9L5 27H1Z",fill:TEAM_COLORS[driver.team_id]||"#6d7686"});
    if (driver.all) {
      svgNode(svg,"path",{d:"M12 16C12 9 15 6 21 6C27 6 29 10 28 17L25 21H13Z",fill:"none",stroke:"#f3f5fa","stroke-width":1.6});
      svgNode(svg,"path",{d:"M19 11H28L27 15H19Z",fill:"#f3f5fa"});
    } else svgNode(svg,"text",{x:19,y:20,"text-anchor":"middle",fill:"#fff",class:"rwd-driver-number-text"},numeric(driver.number)===null?"—":String(driver.number));
    return badge;
  }
  driverSelect(parent, label, value, change) {
    const drivers = [{id:"",name:"全部车手",value:"",all:true}, ...driverFilterOptions(this.data(),this.state.season).map(driver=>({...driver,value:driver.id}))];
    return this.iconSelect(parent,label,value,drivers,(node,driver)=>this.driverIcon(node,driver),change,"driver");
  }
  teamSelect(parent, label, value, change) {
    const teams = [{id:"",name:"全部车队",value:""}, ...teamFilterOptions(this.data(), this.state.season).map(team => ({...team,value:team.name}))];
    return this.iconSelect(parent,label,value,teams,(node,team)=>this.teamIcon(node,team),change,"team");
  }
  iconSelect(parent, label, value, items, renderIcon, change, kind) {
    const wrap = el(parent, "div", `rwd-field rwd-team-select${kind==="driver"?" rwd-driver-select":""}`), id = `rwd-${kind}-${++filterSequence}`;
    el(wrap, "span", "rwd-field-label", label);
    const selected = items.find(item => item.value === value) || items[0];
    const trigger = button(wrap, "", `rwd-team-trigger${kind==="driver"?" rwd-driver-trigger":""}`); trigger.setAttribute("role", "combobox"); trigger.setAttribute("aria-label", label); trigger.setAttribute("aria-haspopup", "listbox"); trigger.setAttribute("aria-expanded", "false"); trigger.setAttribute("aria-controls", id);
    renderIcon(trigger, selected); el(trigger, "span", "rwd-team-name", selected.name); el(trigger, "span", "rwd-team-chevron", "⌄");
    const menu = el(wrap, "div", `rwd-team-menu${kind==="driver"?" rwd-driver-menu":""}`); menu.id = id; menu.hidden = true; menu.setAttribute("role", "listbox"); menu.setAttribute("aria-label", label);
    const options = [];
    const close = () => { menu.hidden = true; trigger.setAttribute("aria-expanded", "false"); };
    const open = () => { menu.hidden = false; trigger.setAttribute("aria-expanded", "true"); };
    for (const item of items) {
      const option = button(menu, "", `rwd-team-option${kind==="driver"?" rwd-driver-option":""}`); option.setAttribute("role", "option"); option.setAttribute("aria-selected", String(item.value === value)); option.setAttribute("aria-label", item.label || item.name); option.setAttribute("data-value",item.value); option.dataset && (option.dataset.value = item.value);
      renderIcon(option, item); el(option, "span", "rwd-team-name", item.name); if (item.value === value) el(option, "span", "rwd-team-check", "✓");
      option.addEventListener("click", () => { close(); change(item.value); }); options.push(option);
      option.addEventListener("keydown", event => {
        const index = options.indexOf(option); let target;
        if (event.key === "ArrowDown") target = options[(index+1)%options.length];
        if (event.key === "ArrowUp") target = options[(index-1+options.length)%options.length];
        if (event.key === "Home") target = options[0]; if (event.key === "End") target = options.at(-1);
        if (event.key === "Escape") { event.preventDefault(); close(); trigger.focus?.(); }
        if (target) { event.preventDefault(); target.focus?.(); }
      });
    }
    trigger.addEventListener("click", () => menu.hidden ? open() : close());
    trigger.addEventListener("keydown", event => { if (["ArrowDown","ArrowUp"].includes(event.key)) { event.preventDefault(); open(); const index = items.findIndex(item => item.value === value); options[Math.max(0,index)].focus?.(); } if(event.key === "Escape") close(); });
    wrap.addEventListener("focusout", event => { if (!wrap.contains?.(event.relatedTarget)) close(); });
    return trigger;
  }
  filters(parent) {
    const f = el(parent, "div", "rwd-filters"); const s = this.state, d = this.data();
    this.normalizeResultRound(); const change = key => value => this.setFilter(key, value);
    this.select(f, "赛季", s.season, [...(d.seasons || [])].sort((a,b) => b-a).map(y => [y, `${y} 赛季`]), change("season"));
    const races = (d.races || []).filter(r => Number(r.season) === Number(s.season)).sort((a,b) => a.round-b.round);
    const resultTab = RESULT_TABS.has(s.tab), rounds = resultTab ? availableResultRounds(d, s.tab, s.season, s.driver) : races.map(r => Number(r.round));
    const roundOptions = rounds.map(round => { const race = races.find(r => Number(r.round) === round); return [round, `R${round} · ${race?.name || race?.race_name || "分站"}`]; });
    const roundSelect = this.select(f, "分站", s.round, [...(!resultTab || s.driver ? [["", "全部分站"]] : []), ...roundOptions], change("round"));
    if (resultTab && !roundOptions.length) { const option = el(roundSelect, "option", "", "暂无已发布成绩"); option.value = ""; roundSelect.disabled = true; }
    this.driverSelect(f, "车手", s.driver, change("driver"));
    this.teamSelect(f, "车队", s.team, change("team"));
    const searchWrap = el(f, "label", "rwd-field rwd-search"); el(searchWrap, "span", "rwd-field-label", "关键词"); const input = el(searchWrap, "input"); input.type = "search"; input.placeholder = "查找车手、车队或分站…"; input.value = s.search; input.setAttribute("aria-label", "关键词搜索"); input.addEventListener("input", () => { s.search = input.value; s.page = 0; this.renderBody(); });
    button(f, "重置", "rwd-reset", () => { Object.assign(s,{round:"",driver:"",team:"",search:"",page:0,trendDrivers:null,trendTeam:"",trendFilterOpen:false}); this.resultRoundChoices = {}; this.browseRound = ""; this.normalizeResultRound(); this.render(); });
  }
  overview(parent) {
    this.nextRaceCountdown(parent);
    const d=this.data(),s=this.state; const ds=this.standings("driver_standings"),cs=this.standings("constructor_standings");
    const priority=homePriority(d,s,this.now());
    for(const panel of priority.order){
      const section=el(parent,"section",`rwd-home-panel rwd-home-${panel}`);
      section.setAttribute("data-home-panel",panel);
      if(panel==="weekend")this.nextWeekend(section,priority.race);
      else if(panel==="scores")this.eventScores(section,priority.race,priority.completion);
      else if(panel==="kpis")this.seasonKpis(section,ds,cs);
      else if(panel==="standings")this.seasonStandings(section,ds);
    }
  }
  seasonKpis(parent,ds,cs) {
    const d=this.data(),s=this.state;
    const allRaces=(d.races||[]).filter(r=>Number(r.season)===Number(s.season)); const finished=new Set((d.results||[]).filter(r=>Number(r.season)===Number(s.season)).map(r=>r.round));
    const kpis=el(parent,"div","rwd-kpis");
    for(const [label,value,detail] of [["赛季进程",`${finished.size} / ${allRaces.length}`,""],[s.driver?"所选车手积分":"车手积分领跑",ds[0]?num(ds[0].points):"—",ds[0]?.driver||"暂无积分快照"],[s.team?"所选车队积分":"车队积分领跑",cs[0]?num(cs[0].points):"—",cs[0]?.team||"暂无积分快照"]]) { const c=el(kpis,"div","rwd-kpi"); el(c,"span","rwd-kpi-label",label); el(c,"strong","rwd-kpi-value",value); if(detail)el(c,"span","rwd-kpi-detail",detail); }
  }
  seasonStandings(parent,ds) {
    const charts=el(parent,"div","rwd-chart-grid rwd-chart-stack"); this.pointsChart(charts,ds,"车手积分","driver"); this.trendChart(charts);
    this.heading(parent,"车手积分榜","",{label:"完整积分榜 →",run:()=>this.navigate("standings")}); this.table(parent,ds.slice(0,10),[{k:"position",l:"排名",kind:"rank"},{k:"driver",l:"车手"},{k:"team",l:"车队",kind:"team"},{k:"points",l:"积分",kind:"number"},{k:"wins",l:"胜场",kind:"number"}],false);
  }
  eventScores(parent,race,completion) {
    if(!race)return;
    const score=eventScoreSummary(this.data(),race,this.state);
    const timing=completion?.endAt?` · ${completion.basis==="winner-duration"?"预计结束":"结束"} ${when(completion.endAt)}`:"";
    this.heading(parent,"本站得分统计",`R${race.round} · ${race.name||race.race_name}${timing}`);
    if(score.hasSprint&&!score.sprintPublished)el(parent,"p","rwd-warning","冲刺成绩待更新");
    const cards=el(parent,"div","rwd-score-cards");
    const metrics=[["正赛发放积分",score.raceTotal],...(score.hasSprint?[["冲刺发放积分",score.sprintTotal]]:[]),["本站发放合计",score.total]];
    for(const [label,value] of metrics){const c=el(cards,"div","rwd-kpi");el(c,"span","rwd-kpi-label",label);el(c,"strong","rwd-kpi-value",num(value));}
    const cols=[{k:"position",l:"正赛名次",kind:"rank"},{k:"driver",l:"车手"},{k:"team",l:"车队",kind:"team"},{k:"race_points",l:"正赛得分",kind:"number"}];
    if(score.hasSprint)cols.push({k:"sprint_points",l:"冲刺得分",kind:"number"});
    cols.push({k:"total_points",l:"本站合计",kind:"number"});
    this.table(parent,this.searchRows(score.drivers),cols,false);
    this.heading(parent,"车队本站得分");
    const teamCols=[{k:"team",l:"车队",kind:"team"},{k:"race_points",l:"正赛得分",kind:"number"}];
    if(score.hasSprint)teamCols.push({k:"sprint_points",l:"冲刺得分",kind:"number"});
    teamCols.push({k:"total_points",l:"本站合计",kind:"number"});this.table(parent,score.teams,teamCols,false);
  }
  nextWeekend(parent,priorityRace=null) {
    const d=this.data(),season=Number(this.state.season),now=this.now().valueOf(); const list=(d.races||[]).filter(r=>Number(r.season)===season).sort((a,b)=>a.round-b.round);
    const race=this.state.round?list.find(r=>Number(r.round)===Number(this.state.round)):priorityRace||list.find(r=>{const date=dateValue(raceDate(r));return date&&date.valueOf()>now;});
    this.heading(parent,this.state.round?"所选分站赛程":priorityRace?"本站赛程":"下一站赛程");
    if(!race){el(parent,"div","rwd-empty",season<Number(d.current_season)?"赛季已结束":"暂无赛程");return;}
    const card=el(parent,"section","rwd-weekend"); const mast=el(card,"div","rwd-weekend-mast"); el(mast,"span","rwd-round",`ROUND ${String(race.round).padStart(2,"0")}`); el(mast,"h3","",race.name||race.race_name); el(mast,"p","rwd-muted",`${race.circuit||""} · ${race.locality||""} ${race.country||""}`);
    const sessions=[...(race.sessions||[])];if(!sessions.some(v=>v.type==="Race"))sessions.push({type:"Race",date:race.date,time:race.time});
    sessions.sort((a,b)=>String(sessionDate(a)||a.date||"").localeCompare(String(sessionDate(b)||b.date||"")));
    const sprint=sessions.some(v=>/Sprint/i.test(v.type||""));el(mast,"span","rwd-badge",sprint?"冲刺周末":"常规周末");
    const schedule=el(card,"div","rwd-schedule");for(const session of sessions){const important=!/^FP[123]$/.test(session.type||"");const c=el(schedule,"div",`rwd-session${important?" is-featured":""}${session.type==="Race"?" is-race":""}`);el(c,"span","rwd-session-label",SESSION_NAMES[session.type]||session.type||"场次");el(c,"strong","rwd-session-time",session.time?when(sessionDate(session)):session.date?`${session.date} · 时间待公布`:"时间待公布");const moment=dateValue(sessionDate(session));el(c,"span","rwd-session-state",moment?(moment.valueOf()<now?"已进行":"即将开始"):"待来源更新");}
  }
  searchRows(rows) { const query=this.state.search.trim().toLowerCase();if(!query)return rows;return rows.filter(r=>[r.driver,r.team,r.race_name,r.status,r.code].filter(Boolean).some(v=>String(v).toLowerCase().includes(query))); }
  results(parent, key) {
    let rows=this.searchRows(this.rows(key)).sort(sortRace);const qualifying=key==="qualifying";
    this.heading(parent,{results:"正赛成绩",qualifying:"排位赛成绩",sprints:"冲刺赛成绩"}[key],`${num(rows.length)} 条记录`);
    const cols=[{k:"round",l:"分站",kind:"round"},{k:"position",l:"名次",kind:"rank"},{k:"driver",l:"车手"},{k:"team",l:"车队",kind:"team"}];
    if(qualifying) cols.push({k:"q1",l:"Q1",kind:"time"},{k:"q2",l:"Q2",kind:"time"},{k:"q3",l:"Q3",kind:"time"});
    else cols.push({k:"grid",l:"发车",kind:"number"},{k:"position_change",l:"名次变化",kind:"delta"},{k:"points",l:"积分",kind:"number"},{k:"time",l:"用时 / 差距",kind:"time"},{k:"status",l:"完赛状态",kind:"status"});
    this.table(parent,rows,cols);
  }
  table(parent, source, cols, paged=true) {
    let rows=[...source];if(this.sort){const {key,asc}=this.sort;rows.sort((a,b)=>{const va=this.cellValue(a,key),vb=this.cellValue(b,key);const na=numeric(va),nb=numeric(vb);if(na!==null&&nb!==null)return(na-nb)*(asc?1:-1);return String(va??"").localeCompare(String(vb??""))*(asc?1:-1);});}
    const pageSize=30,total=rows.length,pages=Math.max(1,Math.ceil(total/pageSize));if(this.state.page>=pages)this.state.page=pages-1;const visible=paged?rows.slice(this.state.page*pageSize,(this.state.page+1)*pageSize):rows;
    if(!total){el(parent,"div","rwd-empty","暂无数据");return;}
    const wrap=el(parent,"div","rwd-table-wrap");const table=el(wrap,"table","rwd-table");const head=el(el(table,"thead"),"tr");for(const col of cols){const th=el(head,"th",["number","rank","delta","time"].includes(col.kind)?"is-numeric":"");button(th,col.l+(this.sort?.key===col.k?(this.sort.asc?" ↑":" ↓"):""),"rwd-sort",()=>{this.sort={key:col.k,asc:this.sort?.key===col.k?!this.sort.asc:true};this.renderBody();});}
    const body=el(table,"tbody");for(const row of visible){const tr=el(body,"tr");tr.style.setProperty("--rwd-team",color(row));for(const col of cols){const td=el(tr,"td",`rwd-cell-${col.kind||"text"}`);const value=this.cellValue(row,col.k);if(col.kind==="rank")el(td,"span",`rwd-rank${numeric(value)>0&&numeric(value)<=3?` podium-${value}`:""}`,num(value));else if(col.kind==="team"){el(td,"i","rwd-team-dot");el(td,"span","",value||"—");}else if(col.kind==="delta"){const v=numeric(value);el(td,"span",v>0?"rwd-gain":v<0?"rwd-loss":"rwd-muted",v===null?"—":v>0?`↑ ${v}`:v<0?`↓ ${-v}`:"—");}else if(col.kind==="number")el(td,"span","",num(value));else if(col.kind==="round"){el(td,"strong","",`R${row.round}`);el(td,"span","rwd-cell-subtitle",row.race_name||"");}else if(col.kind==="status"){const label=finish(value,row.position_text);const badge=el(td,"span",`rwd-finish${/^完赛/.test(label)?" is-finished":""}`,label);badge.title=value||"";}else el(td,"span","",value===null||value===undefined||value===""?"—":value);}}
    if(paged&&pages>1){const pager=el(parent,"div","rwd-pagination");el(pager,"span","rwd-muted",`第 ${this.state.page+1} / ${pages} 页 · 共 ${num(total)} 条`);const prev=button(pager,"上一页","rwd-secondary",()=>{this.state.page--;this.renderBody();});prev.disabled=this.state.page===0;const next=button(pager,"下一页","rwd-secondary",()=>{this.state.page++;this.renderBody();});next.disabled=this.state.page===pages-1;}
  }
  cellValue(row,key){if(key==="position_change")return numeric(row.grid)!==null&&numeric(row.grid)>0&&numeric(row.position)!==null?Number(row.grid)-Number(row.position):null;return row[key];}
  pointsChart(parent, rows, title, labelKey="driver") {
    const card=el(parent,"section","rwd-chart-card");this.heading(card,title);const values=rows;if(!values.length){el(card,"p","rwd-empty","暂无积分");return;}
    const h=Math.max(220,values.length*31+52),svg=svgChart(card,title,740,h);const max=Math.max(1,...values.map(r=>numeric(r.points,0))),left=190,right=70,width=740-left-right;
    for(let i=0;i<=4;i++){const x=left+(width*i/4);svgNode(svg,"line",{x1:x,x2:x,y1:15,y2:h-30,class:"rwd-grid-line"});svgNode(svg,"text",{x,y:h-10,"text-anchor":"middle",class:"rwd-axis-label"},num(max*i/4));}
    values.forEach((row,i)=>{const y=17+i*31;svgNode(svg,"text",{x:left-14,y:y+14,"text-anchor":"end",class:"rwd-chart-name"},row[labelKey]||"—");const rect=svgNode(svg,"rect",{x:left,y,width:Math.max(0,numeric(row.points,0)/max*width),height:21,rx:5,fill:color(row,i),class:"rwd-bar","aria-label":`${row[labelKey]} ${num(row.points)} 分`});svgNode(rect,"title",{},`${row[labelKey]} · ${num(row.points)} 分 · ${row.team||""}`);svgNode(svg,"text",{x:left+numeric(row.points,0)/max*width+8,y:y+15,class:"rwd-chart-value"},num(row.points));});
  }
  trendChart(parent) {
    const card=el(parent,"section","rwd-chart-card");this.heading(card,"逐站得分走势");const s=this.state,data=this.data();
    const seasonRecords=[...(data.results||[]),...(data.sprints||[])].filter(r=>Number(r.season)===Number(s.season));
    const seasonStandings=(data.driver_standings||[]).filter(r=>Number(r.season)===Number(s.season)).sort((a,b)=>numeric(a.position,999)-numeric(b.position,999));
    const driverMap=new Map();
    for(const row of seasonStandings){if(row.driver_id)driverMap.set(row.driver_id,{...row});}
    const numberedRows=[...seasonRecords,...(data.qualifying||[]).filter(r=>Number(r.season)===Number(s.season))].sort((a,b)=>Number(a.round)-Number(b.round));
    for(const row of numberedRows){if(!row.driver_id)continue;const existing=driverMap.get(row.driver_id);if(!existing)driverMap.set(row.driver_id,{...row,position:null});const driver=driverMap.get(row.driver_id);if(row.number!==null&&row.number!==undefined&&row.number!=="")driver.number=row.number;}
    const trendTeam=s.trendTeam||"";
    const drivers=[...driverMap.values()].filter(driver=>!trendTeam||matchesTeam(driver,trendTeam)||numberedRows.some(row=>row.driver_id===driver.driver_id&&matchesTeam(row,trendTeam))).sort((a,b)=>numeric(a.position,999)-numeric(b.position,999)||String(a.driver).localeCompare(String(b.driver)));
    const styles = trendDriverStyles([...driverMap.values()], numberedRows, trendTeam);
    const driverLabel=driver=>`${driver.number!==null&&driver.number!==undefined&&driver.number!==""?`#${driver.number} `:""}${driver.driver||driver.driver_id}`;
    const defaultIds=drivers.slice(0,5).map(driver=>driver.driver_id);const selectedIds=new Set(Array.isArray(s.trendDrivers)?s.trendDrivers:defaultIds);
    const controls=el(card,"details","rwd-trend-controls");controls.open=!!s.trendFilterOpen;controls.addEventListener("toggle",()=>{s.trendFilterOpen=controls.open;});el(controls,"summary","rwd-trend-summary",`筛选车手 · 已选 ${drivers.filter(driver=>selectedIds.has(driver.driver_id)).length} 人`);const content=el(controls,"div","rwd-trend-content");const toolbar=el(content,"div","rwd-trend-toolbar");
    this.teamSelect(toolbar,"按车队筛选",trendTeam,value=>{s.trendTeam=value;s.trendDrivers=null;s.trendFilterOpen=true;this.renderBody();});
    const presets=el(content,"div","rwd-trend-presets");for(const [label,ids] of [["前五名",null],["全选",drivers.map(driver=>driver.driver_id)],["清空",[]]])button(presets,label,"rwd-trend-preset",()=>{s.trendDrivers=ids;s.trendFilterOpen=true;this.renderBody();});
    const choices=el(content,"div","rwd-trend-choices");choices.setAttribute("aria-label","趋势图车手多选");
    for (const driver of drivers) {
      const selected = selectedIds.has(driver.driver_id);
      const label = el(choices, "label", `rwd-trend-choice${selected ? " is-selected" : ""}`);
      const input = el(label, "input");
      input.type = "checkbox";
      input.checked = selected;
      input.setAttribute("aria-label", `显示 ${driverLabel(driver)} 的积分趋势`);
      input.addEventListener("change", () => {
        const selection = new Set(selectedIds);
        if (input.checked) selection.add(driver.driver_id);
        else selection.delete(driver.driver_id);
        s.trendDrivers = [...selection];
        s.trendFilterOpen = true;
        this.renderBody();
      });
      const {team, line} = styles.get(driver.driver_id);
      const swatch = svgNode(label, "svg", {viewBox: "0 0 32 8", class: "rwd-trend-swatch", "aria-hidden": "true", focusable: "false"});
      svgNode(swatch, "line", {x1: 2, x2: 30, y1: 4, y2: 4, ...line});
      this.driverIcon(label, {...driver, team_id: team});
      el(label, "span", "", driver.driver || driver.driver_id);
    }
    const records=seasonRecords.filter(r=>(!s.round||Number(r.round)<=Number(s.round))&&matchesTeam(r,trendTeam));const rounds=[...new Set(records.map(r=>Number(r.round)))].sort((a,b)=>a-b);const selectedDrivers=drivers.filter(driver=>selectedIds.has(driver.driver_id));
    if(!selectedDrivers.length||!rounds.length){el(card,"div","rwd-empty",!selectedDrivers.length?"未选择车手":"暂无得分");return;}
    const series = selectedDrivers.map(driver => {
      let sum = 0;
      const points = rounds.map(round => {
        sum += records.filter(row => row.driver_id === driver.driver_id && Number(row.round) === round).reduce((total, row) => total + numeric(row.points, 0), 0);
        return {round, value: sum};
      });
      return {driver, line: styles.get(driver.driver_id).line, points};
    });
    const width=740,height=365,left=52,right=28,top=24,bottom=44;const max=Math.max(1,...series.flatMap(line=>line.points.map(p=>p.value))),upper=Math.ceil(max/50)*50;const x=i=>left+(rounds.length===1?(width-left-right)/2:i/(rounds.length-1)*(width-left-right));const y=v=>height-bottom-(v/upper)*(height-top-bottom);const svg=svgChart(card,`${selectedDrivers.length} 位所选车手逐站得分累计`,width,height);
    for(let i=0;i<=4;i++){const value=upper*i/4,py=y(value);svgNode(svg,"line",{x1:left,x2:width-right,y1:py,y2:py,class:"rwd-grid-line"});svgNode(svg,"text",{x:left-10,y:py+4,"text-anchor":"end",class:"rwd-axis-label"},num(value));}
    rounds.forEach((round,i)=>{if(i===0||i===rounds.length-1||i%Math.max(1,Math.ceil(rounds.length/8))===0)svgNode(svg,"text",{x:x(i),y:height-15,"text-anchor":"middle",class:"rwd-axis-label"},`R${round}`);});
    for (const {driver, line, points} of series) {
      svgNode(svg, "polyline", {points: points.map((point, i) => `${x(i)},${y(point.value)}`).join(" "), fill: "none", "stroke-linejoin": "round", ...line});
      points.forEach((point, i) => {
        const circle = svgNode(svg, "circle", {cx: x(i), cy: y(point.value), r: series.length > 10 ? 2.5 : 4, fill: line.stroke, class: "rwd-point", tabindex: 0});
        svgNode(circle, "title", {}, `${driverLabel(driver)} · R${point.round} · 累计 ${num(point.value)} 分`);
      });
    }
  }
  nextRaceCountdown(parent) {
    const next=nextRaceCountdownData(this.data(),this.state.season,this.now());
    const card=el(parent,"section",`rwd-countdown${next?"":" is-empty"}`);const copy=el(card,"div","rwd-countdown-copy");el(copy,"span","rwd-countdown-label","下一场正赛");
    if(!next){el(copy,"strong","rwd-countdown-name",`${this.state.season} 赛季暂无后续比赛`);return;}
    el(copy,"strong","rwd-countdown-name",next.race.name||next.race.race_name||`第 ${next.race.round} 站`);const [year,month,day]=next.dateKey.split("-");const date=`${year}年${Number(month)}月${Number(day)}日`;const weekday=new Intl.DateTimeFormat("zh-CN",{timeZone:"Asia/Shanghai",weekday:"long"}).format(dateValue(next.startAt||`${next.dateKey}T12:00:00Z`));const time=next.timeKnown?new Intl.DateTimeFormat("zh-CN",{timeZone:"Asia/Shanghai",hour:"2-digit",minute:"2-digit",hour12:false}).format(dateValue(next.startAt)):"时间待公布";el(copy,"span","rwd-countdown-date",`${date} · ${weekday} · ${time}${next.timeKnown?" 北京时间":" · 来源日期"}`);el(card,"strong","rwd-countdown-days",next.label);card.setAttribute("aria-label",`${next.race.name||next.race.race_name||"下一场正赛"}，${next.label}，${date}，${time}`);
    {card.setAttribute("role","button");card.tabIndex=0;card.classList.add("is-link");card.addEventListener("click",()=>this.openRace(next.race));card.addEventListener("keydown",event=>{if(["Enter"," "].includes(event.key)){event.preventDefault();this.openRace(next.race);}});}
  }
  calendar(parent) {
    this.nextRaceCountdown(parent);
    this.heading(parent,"赛季赛历");const s=this.state,query=s.search.toLowerCase();const races=(this.data().races||[]).filter(r=>Number(r.season)===Number(s.season)&&(!s.round||Number(r.round)===Number(s.round))&&(!query||[r.name,r.race_name,r.country,r.circuit,r.locality].join(" ").toLowerCase().includes(query))).sort((a,b)=>a.round-b.round);const completed=new Set((this.data().results||[]).filter(r=>Number(r.season)===Number(s.season)).map(r=>Number(r.round)));const grid=el(parent,"div","rwd-calendar");
    for(const race of races){const isCompleted=completed.has(Number(race.round));const card=el(grid,"article",`rwd-race-card${isCompleted?" is-completed":""}`);const date=el(card,"div","rwd-calendar-date");const timestamp=sessionDate(race),knownTime=timestamp&&dateValue(timestamp);const key=knownTime?dayKey(timestamp):/^\d{4}-\d{2}-\d{2}$/.test(race.date||"")?race.date:"";const parts=key?key.split("-"):[];
      el(date,"span","rwd-calendar-date-full",parts.length?`${parts[0]}年${Number(parts[1])}月${Number(parts[2])}日`:"日期待公布");const weekdayDate=knownTime||key&&dateValue(`${key}T12:00:00Z`);const weekday=weekdayDate?new Intl.DateTimeFormat("zh-CN",{timeZone:"Asia/Shanghai",weekday:"long"}).format(weekdayDate):"";const time=knownTime?new Intl.DateTimeFormat("zh-CN",{timeZone:"Asia/Shanghai",hour:"2-digit",minute:"2-digit",hour12:false}).format(knownTime):"时间待公布";el(date,"span","rwd-calendar-date-time",[weekday,time,knownTime?"北京时间":""].filter(Boolean).join(" · "));el(date,"span","rwd-calendar-date-caption",`${knownTime?"正赛":key?"正赛 · 来源日期":"正赛日期待公布"}${parts.length&&Number(parts[0])!==Number(race.season)?" · 跨年赛程":""}`);date.setAttribute("aria-label",`${key||"日期待公布"} ${weekday} ${time}${knownTime?" 北京时间":""}`);
      el(card,"span","rwd-eyebrow",`ROUND ${String(race.round).padStart(2,"0")}`);el(card,"h3","",race.name||race.race_name);el(card,"p","rwd-muted",`${race.circuit||""} · ${race.country||""}`);el(card,"span","rwd-badge",isCompleted?"已完赛":(race.sessions||[]).some(v=>/Sprint/i.test(v.type||""))?"冲刺周末":"待进行");
      const open = button(card,"比赛周末 →","rwd-text-button",()=>this.openRace(race));
      open.setAttribute("aria-label", `查看 ${race.name || race.race_name || race.round} 比赛周末`);
    }
    if(!races.length)el(parent,"p","rwd-empty","暂无分站");
  }
  openRace(race) {
    this.navigate("overview");
    this.setFilter("round", String(race.round));
    this.container.querySelector(".rwd-home-weekend")?.scrollIntoView({ block: "start" });
  }

  standingsPage(parent) {
    const drivers = this.searchRows(this.standings("driver_standings"));
    const teams = this.searchRows(this.standings("constructor_standings"));
    this.heading(parent, "车手积分榜");
    this.table(parent, drivers, [
      { k: "position", l: "排名", kind: "rank" },
      { k: "driver", l: "车手" },
      { k: "team", l: "车队", kind: "team" },
      { k: "points", l: "积分", kind: "number" },
      { k: "wins", l: "胜场", kind: "number" }
    ], false);
    this.heading(parent, "车队积分榜");
    this.table(parent, teams, [
      { k: "position", l: "排名", kind: "rank" },
      { k: "team", l: "车队", kind: "team" },
      { k: "points", l: "积分", kind: "number" },
      { k: "wins", l: "胜场", kind: "number" }
    ], false);
  }

  render() {
    if (!this.alive) return;
    this.container.empty();
    this.container.classList.add("rwd");
    this.body = null;
    const data = this.plugin.data;
    const shell = el(this.container, "div", "rwd-shell");
    const hero = el(shell, "header", "rwd-hero");
    el(hero, "h1", "", TITLE);
    const actions = el(hero, "div", "rwd-hero-actions");
    const updated = data?.last_successful_update || data?.updated_at;
    const status = data?.demo ? "示例数据 · 按示例日期展示" : dateValue(updated) ? `数据更新 ${when(updated, true)}` : "暂无更新时间";
    el(actions, "span", "rwd-status", status);
    const local = this.plugin.settings.updateMode === "local";
    const update = button(actions, this.plugin.pendingUpdate ? "正在更新…" : local ? "重新读取" : "更新数据", "rwd-secondary", () => {
      void this.plugin.update({ notify: true });
    });
    update.disabled = Boolean(this.plugin.pendingUpdate);
    if (this.plugin.updateError) el(shell, "p", "rwd-warning", this.plugin.updateError).setAttribute("role", "status");
    if (this.plugin.loadError && !this.plugin.updateError) el(shell, "p", "rwd-warning", this.plugin.loadError);
    if (!data) {
      const hint = local ? `将数据快照保存到 ${DATA}，然后选择「重新读取」。` : "选择「更新数据」下载第一份赛历与成绩。";
      el(shell, "p", "rwd-empty", this.plugin.pendingUpdate ? "正在获取赛事数据…" : hint);
      return;
    }

    if (!data.seasons.includes(Number(this.state.season))) this.state.season = data.current_season;
    const nav = el(shell, "nav", "rwd-tabs");
    nav.setAttribute("aria-label", "看板栏目");
    for (const [key, title] of TABS) {
      const active = this.state.tab === key;
      const tab = button(nav, title, `rwd-tab${active ? " is-active" : ""}`, () => this.navigate(key));
      tab.setAttribute("aria-pressed", String(active));
    }
    this.filters(shell);
    this.body = el(shell, "main", "rwd-body");
    this.renderBody();
    if (data.source?.name) {
      const footer = el(shell, "footer", "rwd-footer");
      const source = el(footer, "span", "rwd-source");
      el(source, "span", "", "数据来源 ");
      link(source, data.source.attribution || data.source.name, data.source.url);
      if (data.source.license) link(footer, data.source.license, data.source.license_url);
      if (data.source.terms_url) link(footer, "数据使用条款", data.source.terms_url);
    }
  }

  renderBody() {
    if (!this.body) return;
    this.body.empty();
    const tab = this.state.tab;
    if (tab === "overview") this.overview(this.body);
    else if (tab === "calendar") this.calendar(this.body);
    else if (tab === "standings") this.standingsPage(this.body);
    else this.results(this.body, tab);
  }
}

function objectRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function readSnapshot(text) {
  const data = JSON.parse(text);
  const records = rows => Array.isArray(rows) && rows.every(objectRecord);
  if (!objectRecord(data) || data.schema_version !== 1 || !DATA_KEYS.every(key => records(data[key]))) {
    throw new Error("数据格式不兼容，需使用版本 1 的赛事数据快照。");
  }
  if (data.races.some(row => row.sessions != null && !records(row.sessions))) {
    throw new Error("比赛周末场次格式不兼容。");
  }
  const nameKeys = ["driver", "team", "driver_id", "team_id"];
  if (DATA_KEYS.some(key => data[key].some(row => nameKeys.some(field => row[field] != null && typeof row[field] !== "string")))) {
    throw new Error("车手或车队字段格式不兼容。");
  }
  const years = Array.isArray(data.seasons) ? data.seasons : [];
  const yearValues = [...years, data.current_season];
  for (const key of DATA_KEYS) {
    for (const row of data[key]) yearValues.push(row.season);
  }
  const seasons = [...new Set(yearValues.map(Number).filter(year => Number.isInteger(year) && year >= 1950 && year <= 2200))];
  seasons.sort((a, b) => a - b);
  if (!seasons.length) seasons.push(new Date().getFullYear());
  const current = Number(data.current_season);
  return {
    ...data,
    seasons,
    current_season: seasons.includes(current) ? current : seasons.at(-1),
    news: Array.isArray(data.news) ? data.news : []
  };
}

function snapshotUrl(value) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new Error("数据地址必须是无需登录的 HTTPS 链接。");
  }
  return url.href;
}

class DashboardView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType() { return VIEW; }
  getDisplayText() { return TITLE; }
  getIcon() { return "flag"; }

  async onOpen() {
    this.contentEl.classList.add("rwd-view");
    this.dashboard = new Dashboard(this.plugin, this.contentEl);
    await this.dashboard.load();
  }

  async onClose() {
    this.dashboard?.destroy();
  }
}

class DashboardEmbed extends MarkdownRenderChild {
  constructor(container, plugin) {
    super(container);
    this.plugin = plugin;
  }

  async onload() {
    this.dashboard = new Dashboard(this.plugin, this.containerEl);
    await this.dashboard.load();
  }

  onunload() {
    this.dashboard?.destroy();
  }
}

class DashboardSettings extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    this.containerEl.empty();
    const settings = this.plugin.settings;
    new Setting(this.containerEl)
      .setName("数据来源")
      .setDesc("在线更新会请求快照地址。本地模式只读取库里的数据文件。")
      .addDropdown(dropdown => dropdown
        .addOption("remote", "在线快照")
        .addOption("local", "仅本地文件")
        .setValue(settings.updateMode)
        .onChange(async mode => {
          settings.updateMode = mode;
          this.plugin.updateError = "";
          this.plugin.refreshControllers();
          await this.plugin.persistSettings();
          this.display();
        }));

    const local = settings.updateMode === "local";
    new Setting(this.containerEl)
      .setName("首次打开时自动检查")
      .setDesc("北京时间每天最多自动检查一次。也可在看板上手动更新。")
      .addToggle(toggle => toggle
        .setValue(settings.autoRefresh)
        .setDisabled(local)
        .onChange(async value => {
          settings.autoRefresh = value;
          await this.plugin.persistSettings();
        }));
    new Setting(this.containerEl)
      .setName("快照地址")
      .setDesc("可使用自建的公开 HTTPS 快照。清空后恢复默认来源。")
      .addText(text => text
        .setPlaceholder(DEFAULT_URL)
        .setValue(settings.snapshotUrl)
        .setDisabled(local)
        .onChange(async value => {
          try {
            settings.snapshotUrl = snapshotUrl(value.trim() || DEFAULT_URL);
            text.inputEl.setCustomValidity("");
          } catch {
            text.inputEl.setCustomValidity("请输入有效的 HTTPS 快照地址。");
            text.inputEl.reportValidity();
            return;
          }
          this.plugin.updateError = "";
          this.plugin.refreshControllers();
          await this.plugin.persistSettings();
        }));
  }
}

class RaceWeekendDashboard extends Plugin {
  async onload() {
    this.controllers = new Set();
    this.settings = { ...DEFAULT_SETTINGS, ...await this.loadData() };
    this.settings.updateMode = this.settings.updateMode === "local" ? "local" : "remote";
    this.data = null;
    this.loadError = "";
    this.updateError = "";
    this.unloaded = false;
    this.settingsWrite = Promise.resolve();

    this.registerView(VIEW, leaf => new DashboardView(leaf, this));
    const open = () => void this.openDashboard();
    this.addRibbonIcon("flag", `打开${TITLE}`, open);
    this.addCommand({ id: "open-dashboard", name: `打开${TITLE}`, callback: open });
    this.addCommand({ id: "refresh-data", name: "更新赛事数据", callback: () => void this.update({ notify: true }) });
    this.addSettingTab(new DashboardSettings(this.app, this));
    this.registerMarkdownCodeBlockProcessor(VIEW, (_source, container, context) => {
      context.addChild(new DashboardEmbed(container, this));
    });
    const observeData = file => {
      if (file.path !== DATA) return;
      window.clearTimeout(this.reloadTimer);
      this.reloadTimer = window.setTimeout(async () => {
        await this.loadSnapshot(true);
        this.refreshControllers();
      }, 300);
    };
    for (const event of ["create", "modify", "delete"]) this.registerEvent(this.app.vault.on(event, observeData));
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => {
      if (oldPath === DATA) observeData({ path: oldPath });
      else observeData(file);
    }));
    this.currentDay = dayKey(new Date());
    this.registerInterval(window.setInterval(() => {
      const today = dayKey(new Date());
      if (today !== this.currentDay) {
        this.currentDay = today;
        this.refreshControllers();
      }
    }, 60000));
  }

  persistSettings() {
    const settings = { ...this.settings };
    const write = this.settingsWrite.then(() => this.saveData(settings));
    this.settingsWrite = write.catch(() => {});
    return write;
  }

  async ensuredFolder(path) {
    const { vault } = this.app;
    if (!await vault.adapter.exists(path)) {
      try {
        await vault.createFolder(path);
      } catch (error) {
        if (!await vault.adapter.exists(path)) throw error;
      }
    }
  }

  async loadSnapshot(force = false) {
    if (this.pendingLoad) return this.pendingLoad;
    if (this.data && !force) return this.data;
    this.pendingLoad = this.readLocalSnapshot();
    try {
      return await this.pendingLoad;
    } finally {
      this.pendingLoad = null;
    }
  }

  async readLocalSnapshot() {
    try {
      const { adapter } = this.app.vault;
      if (!await adapter.exists(DATA)) {
        this.loadError = this.data ? "本地数据文件已移除，当前显示上次加载的数据。" : "";
        return this.data;
      }
      this.data = readSnapshot(await adapter.read(DATA));
      this.loadError = "";
    } catch {
      this.loadError = this.data ? "本地快照无法读取，当前显示上次加载的数据。" : "本地快照无法读取。";
    }
    return this.data;
  }

  async maybeRefresh() {
    if (this.settings.updateMode !== "remote" || !this.settings.autoRefresh) return;
    const today = dayKey(new Date());
    if (this.settings.lastCheckDay === today && this.settings.lastCheckUrl === this.settings.snapshotUrl) return;
    await this.update();
  }

  async update({ notify = false } = {}) {
    if (this.pendingUpdate) return this.pendingUpdate;
    this.pendingUpdate = this.performUpdate(notify);
    this.refreshControllers();
    try {
      return await this.pendingUpdate;
    } finally {
      this.pendingUpdate = null;
      this.refreshControllers();
    }
  }

  async performUpdate(notify) {
    this.updateError = "";
    if (this.settings.updateMode === "local") {
      const data = await this.loadSnapshot(true);
      if (data && !this.loadError && notify) new Notice("已读取本地赛事数据。");
      return;
    }

    const configuredUrl = this.settings.snapshotUrl;
    this.settings.lastCheckDay = dayKey(new Date());
    this.settings.lastCheckUrl = configuredUrl;
    try {
      await this.persistSettings();
    } catch {
      // A settings write failure should not prevent the current update.
    }
    if (!this.isCurrentSource(configuredUrl)) return;

    try {
      const url = snapshotUrl(configuredUrl);
      let response;
      try {
        response = await requestUrl({ url, throw: false, headers: { Accept: "application/json" } });
      } catch {
        throw new Error("无法连接数据来源。");
      }
      if (response.status !== 200) throw new Error(`数据来源返回 HTTP ${response.status}。`);
      let data;
      try {
        data = readSnapshot(response.text);
      } catch (error) {
        if (error instanceof SyntaxError) throw new Error("数据来源未返回有效的 JSON。");
        throw error;
      }
      if (!this.isCurrentSource(configuredUrl)) return;
      await this.writeSnapshot(data);
      if (notify && !this.unloaded) new Notice("赛事数据已更新。");
    } catch (error) {
      if (!this.isCurrentSource(configuredUrl)) return;
      const message = error instanceof Error ? error.message : "请稍后重试。";
      this.updateError = `更新失败。${message}${this.data ? " 当前显示上次加载的数据。" : ""}`;
      if (notify && !this.unloaded) new Notice(this.updateError);
    }
  }

  isCurrentSource(url) {
    return !this.unloaded && this.settings.updateMode === "remote" && this.settings.snapshotUrl === url;
  }

  async writeSnapshot(data) {
    const { vault } = this.app;
    await this.ensuredFolder("Race Weekend");
    await this.ensuredFolder("Race Weekend/data");
    const file = vault.getAbstractFileByPath(DATA);
    const serialized = JSON.stringify(data) + "\n";
    if (file instanceof TFile) {
      await vault.process(file, () => serialized);
    } else {
      await vault.create(DATA, serialized);
    }
    this.data = data;
    this.loadError = "";
  }

  refreshControllers() {
    if (this.unloaded) return;
    for (const controller of this.controllers) controller.render();
  }

  async openDashboard() {
    if (this.pendingOpen) return this.pendingOpen;
    this.pendingOpen = this.showDashboard();
    try {
      await this.pendingOpen;
    } catch {
      if (!this.unloaded) new Notice("无法打开赛车周末看板。");
    } finally {
      this.pendingOpen = null;
    }
  }

  async showDashboard() {
    let leaf = this.app.workspace.getLeavesOfType(VIEW)[0];
    if (!leaf) {
      leaf = this.app.workspace.getLeaf("tab");
      await leaf.setViewState({ type: VIEW, active: true });
    }
    await this.app.workspace.revealLeaf(leaf);
    await this.ensuredFolder("Race Weekend");
    if (!await this.app.vault.adapter.exists(HOME)) {
      await this.app.vault.create(HOME, `# ${TITLE}\n\n\`\`\`${VIEW}\nview: overview\n\`\`\`\n`);
    }
  }

  onunload() {
    this.unloaded = true;
    window.clearTimeout(this.reloadTimer);
    for (const controller of this.controllers) controller.destroy();
    this.app.workspace.detachLeavesOfType(VIEW);
  }
}

module.exports = RaceWeekendDashboard;
