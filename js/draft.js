"use strict";

const DRAFT_STORAGE_KEY = "mlbb-draft-state-v1";
const INITIAL_BANS = 3;
const MAX_BANS = 5;

function collectBrowserDeps() {
  const names = {
    MLBB_HEROES: typeof MLBB_HEROES !== "undefined" ? MLBB_HEROES : undefined,
    MLBB_ITEMS: typeof MLBB_ITEMS !== "undefined" ? MLBB_ITEMS : undefined,
    MLBB_ADVISOR: typeof MLBB_ADVISOR !== "undefined" ? MLBB_ADVISOR : undefined,
    MLBB_PRO_META: typeof MLBB_PRO_META !== "undefined" ? MLBB_PRO_META : undefined,
    MLBB_PRO_ARCHIVE: typeof MLBB_PRO_ARCHIVE !== "undefined" ? MLBB_PRO_ARCHIVE : undefined,
    MLBB_HERO_GUIDES: typeof MLBB_HERO_GUIDES !== "undefined" ? MLBB_HERO_GUIDES : undefined,
    MLBB_MECHANIC_NOTES: typeof MLBB_MECHANIC_NOTES !== "undefined" ? MLBB_MECHANIC_NOTES : undefined,
    createDraftAdvisor: typeof createDraftAdvisor !== "undefined" ? createDraftAdvisor : undefined,
    rankLane: typeof rankLane !== "undefined" ? rankLane : undefined,
    rankProDraft: typeof rankProDraft !== "undefined" ? rankProDraft : undefined,
    situationalBuild: typeof situationalBuild !== "undefined" ? situationalBuild : undefined,
    BUILD_BOOTS: typeof BUILD_BOOTS !== "undefined" ? BUILD_BOOTS : undefined,
  };
  return names;
}

function showLoadError(doc, missing) {
  const banner = doc.getElementById("app-error");
  if (!banner) return;
  banner.textContent = `Не удалось загрузить часть данных или скриптов (${missing.join(", ")}). Обнови страницу или проверь, что все файлы из папок data/ и js/ доступны.`;
  banner.hidden = false;
}

function initDraftApp(doc, injectedDeps) {
  const deps = injectedDeps ?? collectBrowserDeps();
  const required = [
    "MLBB_HEROES", "MLBB_ITEMS", "MLBB_ADVISOR", "MLBB_PRO_META",
    "MLBB_PRO_ARCHIVE", "MLBB_HERO_GUIDES", "MLBB_MECHANIC_NOTES",
    "createDraftAdvisor", "rankLane", "rankProDraft", "situationalBuild", "BUILD_BOOTS",
  ];
  const missing = required.filter(name => deps[name] === undefined);
  if (missing.length) {
    showLoadError(doc, missing);
    return null;
  }

  const {
    MLBB_HEROES: heroesData,
    MLBB_ITEMS: itemsData,
    MLBB_ADVISOR: advisorData,
    MLBB_PRO_META: proMetaData,
    MLBB_PRO_ARCHIVE: proArchiveData,
    MLBB_HERO_GUIDES: heroGuidesData,
    MLBB_MECHANIC_NOTES: mechanicNotesData,
    createDraftAdvisor: makeAdvisor,
    rankLane: rankLaneFn,
    rankProDraft: rankProDraftFn,
    situationalBuild: buildOptionsFn,
    BUILD_BOOTS: bootsData,
  } = deps;

  const win = deps.window ?? (typeof window !== "undefined" ? window : null);
  const storage = (() => {
    if ("storage" in deps) return deps.storage;
    try { return win?.localStorage ?? null; } catch { return null; }
  })();

  const $ = id => doc.getElementById(id);
  const sides = ["blue", "red"];
  const labels = { blue: "Синие", red: "Красные" };
  const lanes = { Exp: "Линия опыта", Jungle: "Лес", Roam: "Роум", Mid: "Средняя линия", Gold: "Линия золота" };
  const ranks = { all: "все ранги", mythic: "Мифический", honor: "Мифическая честь", glory: "Мифическая слава", legend: "Легенда", epic: "Эпик" };
  const byHero = new Map(heroesData.map(hero => [hero.id, hero]));
  const byItem = new Map(itemsData.map(item => [item.id, item]));
  const compareRu = (a, b) => heroName(a).localeCompare(heroName(b), "ru");
  const heroIds = [...byHero.keys()].sort(compareRu);
  const advisor = makeAdvisor(advisorData, mechanicNotesData);
  const points = new Intl.NumberFormat("ru", { maximumFractionDigits: 2, signDisplay: "exceptZero" });
  const percentage = new Intl.NumberFormat("ru", { minimumFractionDigits: 1, maximumFractionDigits: 2 });

  const sideInput = $("side");
  const targetInput = $("target");
  const candidateLane = $("candidate-lane");
  const heroInput = $("profile-hero");
  const laneInput = $("profile-lane");
  const metaLane = $("meta-lane");
  const metaRank = $("meta-rank");
  const metaSort = $("meta-sort");
  const proEvent = $("pro-event");
  const proLane = $("pro-lane");
  const proSort = $("pro-sort");
  const searchInput = $("hero-search");
  const searchClear = $("hero-search-clear");
  const searchStatus = $("hero-search-status");
  const draftNotice = $("draft-notice");
  const counterResults = $("counter-results");
  const synergyResults = $("synergy-results");

  let draft;
  let controls = [];
  let searchQuery = "";
  let undoSnapshot = null;
  let lastAnnouncement = "";

  function add(parent, tag, text, className) {
    const node = doc.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    parent.append(node);
    return node;
  }

  function makeOption(text, value) {
    const opt = doc.createElement("option");
    opt.textContent = text;
    opt.value = value;
    return opt;
  }

  function externalLink(parent, text, href) {
    const link = add(parent, "a", text);
    link.href = href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    return link;
  }

  function button(parent, text, onClick, className) {
    const control = add(parent, "button", text, className);
    control.type = "button";
    control.addEventListener("click", onClick);
    return control;
  }

  function lazyDetails(parent, summaryText, renderContent, open = false, className) {
    const details = add(parent, "details", undefined, className);
    add(details, "summary", summaryText);
    let rendered = false;
    const ensure = () => {
      if (rendered || !details.open) return;
      rendered = true;
      renderContent(details);
    };
    details.addEventListener("toggle", ensure);
    if (open) {
      details.open = true;
      ensure();
    }
    return details;
  }

  function heroName(id) { return byHero.get(id)?.nameRu ?? id; }
  function heroLabel(id, showEn) {
    const hero = byHero.get(id);
    if (!hero) return id;
    return showEn ? `${hero.nameRu} (${hero.nameEn})` : hero.nameRu;
  }
  function heroHasLane(id, lane) { return Boolean(advisorData.builds[id]?.some(([position]) => position === lane)); }
  function formatPoints(value) { return `${points.format(value)} п. п.`; }
  function enemyOf(side) { return side === "blue" ? "red" : "blue"; }
  function picks(side) { return draft[side].picks.filter(Boolean); }
  function takenIds() { return new Set(sides.flatMap(side => [...picks(side), ...draft[side].bans.filter(Boolean)])); }
  function emptyTeam(banCount = INITIAL_BANS) { return { picks: Array(5).fill(""), bans: Array(banCount).fill("") }; }
  function cloneDraft(source) {
    return {
      blue: { picks: [...source.blue.picks], bans: [...source.blue.bans] },
      red: { picks: [...source.red.picks], bans: [...source.red.bans] },
    };
  }
  function hasDraftEntries(source) {
    return sides.some(side => source[side].picks.some(Boolean) || source[side].bans.some(Boolean));
  }

  function announce(message) {
    const box = $("announcement");
    if (!box) return;
    if (message === lastAnnouncement) box.textContent = "";
    lastAnnouncement = message;
    box.textContent = message;
  }

  function setUndo(message, previousState) {
    undoSnapshot = previousState;
    draftNotice.replaceChildren();
    if (!previousState) {
      draftNotice.hidden = true;
      return;
    }
    add(draftNotice, "span", message);
    const actions = add(draftNotice, "span", undefined, "actions");
    button(actions, "Отменить", () => {
      if (!undoSnapshot) return;
      const saved = undoSnapshot;
      setUndo("", null);
      draft = cloneDraft(saved.draft);
      sideInput.value = saved.side;
      candidateLane.value = saved.candidateLane;
      heroInput.value = saved.profileHero;
      renderBoard();
      renderProfile(true, saved.profileLane);
      saveState();
      announce("Предыдущий драфт восстановлен.");
    }, "inline-link");
    button(actions, "Скрыть", () => setUndo("", null), "inline-link");
    draftNotice.hidden = false;
  }

  function saveState() {
    if (!storage) return;
    try {
      storage.setItem(DRAFT_STORAGE_KEY, JSON.stringify({
        draft,
        side: sideInput.value,
        target: targetInput.value,
        candidateLane: candidateLane.value,
        profileHero: heroInput.value,
        profileLane: laneInput.value,
        metaLane: metaLane.value,
        metaRank: metaRank.value,
        metaSort: metaSort.value,
        proEvent: proEvent.value,
        proLane: proLane.value,
        proSort: proSort.value,
      }));
    } catch {
      // Ignore private-mode / quota storage errors.
    }
  }

  function sanitizeDraft(raw) {
    if (!raw || typeof raw !== "object") return null;
    const seen = new Set();
    const cleanSlot = value => {
      if (typeof value !== "string" || !value || !byHero.has(value) || seen.has(value)) return "";
      seen.add(value);
      return value;
    };
    const result = {};
    for (const side of sides) {
      const team = raw[side];
      if (!team || !Array.isArray(team.picks) || !Array.isArray(team.bans)) return null;
      const cleanPicks = Array.from({ length: 5 }, (_, i) => cleanSlot(team.picks[i]));
      const banLength = Math.min(MAX_BANS, Math.max(1, team.bans.length));
      const cleanBans = Array.from({ length: banLength }, (_, i) => cleanSlot(team.bans[i]));
      result[side] = { picks: cleanPicks, bans: cleanBans };
    }
    return result;
  }

  function loadSavedState() {
    if (!storage) return null;
    try {
      const raw = storage.getItem(DRAFT_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return null;
      return parsed;
    } catch {
      return null;
    }
  }

  function matchingHeroIds() {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return { ids: heroIds, showEn: false, active: false };
    const showEn = /[a-z]/i.test(query);
    const ids = heroIds.filter(id => {
      const hero = byHero.get(id);
      return hero.nameRu.toLowerCase().includes(query) || hero.nameEn.toLowerCase().includes(query);
    });
    return { ids, showEn, active: true };
  }

  function updateSlotOptions(slot, unavailable, filter) {
    const current = draft[slot.side][slot.kind][slot.index];
    const options = [makeOption("— Нет выбора —", "")];
    if (current && !filter.ids.includes(current)) {
      options.push(makeOption(heroLabel(current, filter.showEn), current));
    }
    for (const id of filter.ids) {
      const opt = makeOption(heroLabel(id, filter.showEn), id);
      opt.disabled = id !== current && unavailable.has(id);
      options.push(opt);
    }
    slot.select.replaceChildren(...options);
    slot.select.value = current;
  }

  function renderBuild(parent, hero, build, expanded = false) {
    if (!build) {
      add(parent, "p", "По выбранной позиции нет рекомендаций.", "muted small");
      return;
    }
    const [lane, rank, items, origin] = build;
    const source = origin === "measured" ? "Популярное ядро из выборки MLBBDex" : "Ядро из гайда MLBBDex";
    const rankName = rank === "all" ? "все ранги" : ranks[rank];
    add(parent, "p", `${lanes[lane]} · ${source} · ${rankName}.`, "muted small");
    const list = add(parent, "ol", undefined, "chips items build-core");
    for (const [index, id] of items.entries()) {
      const item = byItem.get(id);
      add(list, "li", `${index + 1}. ${item.nameRu}`).title = item.nameEn;
    }
    lazyDetails(parent, "Что докупить под матч", choices => {
      add(choices, "p", "Это варианты, не готовая сборка на шесть слотов. Если уже не хватает защиты или снижения лечения, купи подходящий предмет раньше третьего — не жди завершения ядра.", "muted small");
      const available = buildOptionsFn(hero, build, byItem);
      for (const note of available.notes) add(choices, "p", note, "muted small");
      const situational = add(choices, "dl", undefined, "build-choices");
      for (const { id, when, text } of available.options) {
        const row = add(situational, "div");
        add(row, "dt", when);
        const item = byItem.get(id);
        const description = add(row, "dd");
        add(description, "strong", item.nameRu).title = item.nameEn;
        description.append(` — ${text}`);
      }
      const boots = add(choices, "p", "Ботинки — отдельно от ядра. ", "muted small");
      for (const [index, [id, reason]] of bootsData.entries()) {
        const item = byItem.get(id);
        add(boots, "strong", item.nameRu).title = item.nameEn;
        boots.append(` — ${reason}${index === bootsData.length - 1 ? "." : "; "}`);
      }
    }, expanded, "build-options");
  }

  function openProfile(id, lane) {
    heroInput.value = id;
    renderProfile(true, lane);
    saveState();
    $("profile-heading").focus();
  }

  function formatTopStat(stats, key, games) {
    if (!stats.length) return "";
    const sorted = [...stats].sort((a, b) => b[key] - a[key] || compareRu(a.id, b.id));
    const topValue = sorted[0][key];
    if (!topValue) return "";
    const leaders = sorted.filter(row => row[key] === topValue).slice(0, 2).map(row => heroName(row.id));
    return `${leaders.join(" и ")} (${topValue}/${games})`;
  }

  function initProMeta(saved) {
    const { patch, events, highlights, editorial, checkedAt } = proMetaData;
    const archive = new Map(proArchiveData.map(event => [event.id, event]));
    const active = new Map(events.map(event => [event.id, event]));
    const formatter = new Intl.DateTimeFormat("ru-RU", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
    const date = value => formatter.format(new Date(value));
    const percent = (count, total) => (total > 0 ? `${percentage.format(100 * count / total)}\u00a0%` : "—");

    for (const [label, list] of [[`Патч ${patch}`, active], ["Архив MPL", archive]]) {
      const group = add(proEvent, "optgroup");
      group.label = label;
      for (const event of list.values()) group.append(makeOption(event.name, event.id));
    }
    for (const [id, name] of Object.entries(lanes)) proLane.append(makeOption(name, id));

    if (saved?.proEvent && (active.has(saved.proEvent) || archive.has(saved.proEvent))) proEvent.value = saved.proEvent;
    if (saved?.proLane && saved.proLane in lanes) proLane.value = saved.proLane;
    if (saved?.proSort && ["presence", "picks", "bans", "winRate"].includes(saved.proSort)) proSort.value = saved.proSort;

    const highlightsList = $("pro-highlights");
    highlightsList.replaceChildren();
    for (const [title, text] of highlights?.items ?? []) {
      const li = add(highlightsList, "li");
      add(li, "strong", `${title}:`);
      li.append(` ${text}`);
    }
    const highlightsLinks = $("pro-highlights-links");
    highlightsLinks.replaceChildren();
    (highlights?.links ?? []).forEach(([label, url], idx) => {
      if (idx > 0) highlightsLinks.append(" · ");
      externalLink(highlightsLinks, label, url);
    });
    $("pro-highlights-details").hidden = !(highlights?.items?.length);

    const livePatch = advisorData.patch;
    $("pro-patch-summary").textContent = `Что изменилось в патче ${livePatch.version}`;
    const patchNotesList = $("pro-patch-notes");
    patchNotesList.replaceChildren();
    for (const [title, text] of livePatch.notes ?? []) {
      const li = add(patchNotesList, "li");
      add(li, "strong", `${title}:`);
      li.append(` ${text}`);
    }
    $("pro-patch-full-link").href = livePatch.fullNotesUrl || livePatch.url;

    $("pro-editorial-note").textContent = `Список для патча ${patch}, основанный на наблюдениях за турнирами и опыте авторов в рейтинге. Это не отдельная выборка игроков со 100+ звёздами и не данные таблицы выше.`;
    $("pro-editorial-source").href = editorial.source;
    $("pro-editorial-source").textContent = `${editorial.name} · ${date(editorial.date)} · статья и методика`;
    const editorialWrap = $("pro-editorial");
    editorialWrap.replaceChildren();
    for (const [id, heroes] of Object.entries(editorial.lanes)) {
      const group = add(editorialWrap, "section");
      add(group, "h4", lanes[id]);
      const chips = add(group, "div", undefined, "chips");
      for (const hero of heroes) button(chips, heroName(hero), () => openProfile(hero, id), "inline-link");
    }

    function renderPro() {
      const current = active.get(proEvent.value);
      const event = current ?? archive.get(proEvent.value) ?? events[0];
      const rows = rankProDraftFn(event.stats, advisorData.builds, proLane.value, proSort.value, compareRu);
      $("pro-patch").textContent = current ? `Текущий патч ${patch}` : `Архив · ${event.patch}`;
      const takeaway = $("pro-takeaway");
      takeaway.replaceChildren();
      if (current && event.takeaway) {
        add(takeaway, "strong", `На что смотреть в ${patch}:`);
        takeaway.append(` ${event.takeaway}`);
        takeaway.hidden = false;
      } else {
        const allRows = rankProDraftFn(event.stats, advisorData.builds, "", "presence", compareRu);
        const topBan = formatTopStat(allRows, "bans", event.games);
        const topPick = formatTopStat(allRows, "picks", event.games);
        add(takeaway, "strong", `Архив ${event.name} (${event.patch}):`);
        const details = [topBan ? `лидеры по банам — ${topBan}` : "", topPick ? `по пикам — ${topPick}` : ""].filter(Boolean).join("; ");
        takeaway.append(` историческая выборка до выхода патча ${patch}${details ? `: ${details}` : ""}. Эти цифры не смешиваются с текущей метой.`);
        takeaway.hidden = false;
      }
      $("pro-count").textContent = `${event.stage} · ${date(event.from)} — ${date(event.to)} · карт: ${event.games} · героев: ${rows.length}`;
      $("pro-source").href = event.source;
      $("pro-checked").textContent = ` · проверено ${date(checkedAt)}`;
      $("pro-table-wrap").hidden = !rows.length;
      const tbody = $("pro-rows");
      tbody.replaceChildren();
      rows.forEach((row, index) => {
        const tr = add(tbody, "tr");
        add(tr, "td", String(index + 1));
        const name = add(tr, "th");
        name.scope = "row";
        button(name, heroName(row.id), () => openProfile(row.id, proLane.value), "inline-link");
        add(tr, "td", `${row.picks}/${event.games} · ${percent(row.picks, event.games)}`);
        add(tr, "td", `${row.bans}/${event.games} · ${percent(row.bans, event.games)}`);
        add(tr, "td", percent(row.presence, event.games));
        const win = add(tr, "td", row.picks ? `${row.wins}/${row.picks} · ${percent(row.wins, row.picks)}` : "—");
        if (row.picks > 0 && row.picks < 5) add(win, "span", "Малая выборка", "rare muted");
      });
    }

    for (const control of [proEvent, proLane, proSort]) {
      control.addEventListener("change", () => { renderPro(); saveState(); });
    }
    renderPro();
  }

  function renderMeta() {
    const rows = rankLaneFn(advisorData.rankings[metaRank.value], advisorData.builds, metaLane.value, metaSort.value, compareRu);
    const tbody = $("meta-rows");
    tbody.replaceChildren();
    $("meta-table-wrap").hidden = !rows.length;
    $("meta-count").textContent = rows.length
      ? `${lanes[metaLane.value]} · ${ranks[metaRank.value]} · героев в списке: ${rows.length}`
      : "Для этой линии и ранга пока нет данных.";
    rows.forEach((row, i) => {
      const tr = add(tbody, "tr");
      add(tr, "td", String(i + 1));
      const heroCell = add(tr, "th");
      heroCell.scope = "row";
      button(heroCell, heroName(row.id), () => openProfile(row.id, metaLane.value), "inline-link");
      if (row.rare) add(heroCell, "span", "Редкий выбор", "rare muted");
      const tier = add(add(tr, "td"), "span", row.tier, `tier tier-${row.tier === "S+" ? "top" : row.tier.toLowerCase()}`);
      tier.title = `Оценка меты: ${percentage.format(row.score)}`;
      for (const stat of [row.win, row.pick, row.ban]) add(tr, "td", `${percentage.format(stat)}\u00a0%`);
    });
  }

  function initMeta(date, saved) {
    const patch = advisorData.patch;
    $("meta-patch").textContent = `Снимок ${date} · live-патч ${patch.version}`;
    $("patch-link").href = patch.url;
    const patchItems = $("patch-items");
    patchItems.replaceChildren();
    for (const [id, text] of patch.items) add(patchItems, "li", `${byItem.get(id)?.nameRu ?? id}: ${text}`);
    for (const [id, name] of Object.entries(lanes)) metaLane.append(makeOption(name, id));
    for (const [id, name] of Object.entries(ranks)) {
      if (advisorData.rankings[id]?.length) metaRank.append(makeOption(name, id));
    }
    if (saved?.metaLane && saved.metaLane in lanes) metaLane.value = saved.metaLane;
    if (saved?.metaRank && advisorData.rankings[saved.metaRank]?.length) metaRank.value = saved.metaRank;
    if (saved?.metaSort && ["score", "win", "pick", "ban"].includes(saved.metaSort)) metaSort.value = saved.metaSort;
    for (const select of [metaLane, metaRank, metaSort]) {
      select.addEventListener("change", () => { renderMeta(); saveState(); });
    }
    renderMeta();
  }

  function renderGuide(id) {
    const guide = heroGuidesData[id];
    const container = $("profile-guide");
    container.replaceChildren();
    if (!guide) return;
    add(container, "h3", `Краткий гайд · ${heroName(id)}`);
    const grid = add(container, "div", undefined, "guide-grid");
    for (const [title, text] of [["Зачем брать", guide.pick], ["Что делать по карте", guide.map]]) {
      const card = add(grid, "section");
      add(card, "h4", title);
      add(card, "p", text);
    }
    const tips = add(container, "section", undefined, "guide-tips");
    add(tips, "h4", "Фишки героя");
    const list = add(tips, "ol");
    for (const tip of guide.tips) add(list, "li", tip);
  }

  function renderProfile(resetLane, preferredLane) {
    const id = heroInput.value;
    const builds = advisorData.builds[id] ?? [];
    let missingLane = "";
    if (resetLane) {
      renderGuide(id);
      laneInput.replaceChildren(...builds.map(([lane]) => makeOption(lanes[lane], lane)));
      if (preferredLane && lanes[preferredLane]) {
        if (builds.some(([lane]) => lane === preferredLane)) laneInput.value = preferredLane;
        else missingLane = preferredLane;
      }
      laneInput.disabled = builds.length < 2;
    }
    const activeBuild = builds.find(([lane]) => lane === laneInput.value) ?? builds[0];
    const container = $("profile-build");
    container.replaceChildren();
    add(container, "h3", `Три основных предмета · ${heroName(id)}`);
    if (missingLane && activeBuild) {
      add(container, "p", `Для позиции «${lanes[missingLane]}» в базе нет отдельной сборки — показана «${lanes[activeBuild[0]]}».`, "muted small lane-fallback");
    }
    renderBuild(container, id, activeBuild, true);
    if (!resetLane) return;

    const grid = $("profile-matchups");
    grid.replaceChildren();
    const evidence = (direction, other) => {
      if (direction === "ally") return advisor.synergy(id, other);
      const m = direction === "against" ? advisor.matchup(id, other) : advisor.matchup(other, id);
      return m && (m.points > 0 || (m.points === null && m.note)) ? m : null;
    };
    for (const [direction, title] of [["counter", "Кто контрит героя"], ["against", "Кого контрит герой"], ["ally", "С кем есть связка"]]) {
      const section = add(grid, "section");
      add(section, "h3", title);
      const matches = heroIds.flatMap(other => {
        const m = evidence(direction, other);
        return m ? [{ other, ...m }] : [];
      }).sort((a, b) => (b.points ?? 0) - (a.points ?? 0));
      if (!matches.length) {
        add(section, "p", "Подтверждений в базе нет.", "muted small");
        continue;
      }
      const renderList = (parent, rows) => {
        const list = add(parent, "ul");
        for (const match of rows) {
          const line = add(list, "li");
          button(line, heroName(match.other), () => openProfile(match.other), "inline-link");
          add(line, "span", match.points === null ? " · по механике/гайду" : ` · ${formatPoints(match.points)}`, "muted small");
          if (match.mechanic) add(line, "p", match.mechanic, "muted small");
        }
      };
      renderList(section, matches.slice(0, 5));
      if (matches.length > 5) {
        lazyDetails(section, `Ещё ${matches.length - 5}`, details => renderList(details, matches.slice(5)));
      }
    }
  }

  function applyPick(side, id, lane) {
    const index = draft[side].picks.indexOf("");
    if (index < 0 || takenIds().has(id)) return;
    setUndo("", null);
    draft[side].picks[index] = id;
    heroInput.value = id;
    renderProfile(true, lane);
    refresh();
    announce(`${labels[side]}: добавлен пик ${heroName(id)}.`);
    controls.find(slot => slot.side === side && slot.kind === "picks" && slot.index === index)?.select.focus();
  }

  function addCandidate(parent, result, { side, count, isCounter, first, top, lane }) {
    const { id, matches } = result;
    const card = add(parent, "article", undefined, top ? "result result-top" : "result");
    add(card, "h4", heroName(id));
    if (isCounter && result.measured) {
      const mixedNote = result.score <= 0 ? " · смешанный матчап" : "";
      add(card, "p", `${count > 1 ? "Сумма: " : "Изменение винрейта: "}${formatPoints(result.score)} · измерено ${result.measured} из ${count}${mixedNote}`,
        `small ${result.score > 0 ? "good" : result.score < 0 ? "bad" : "muted"}`);
    } else if (!isCounter && result.measured && count > 1) {
      add(card, "p", `Сумма: ${formatPoints(result.score)} · измерено ${result.measured} из ${count}`,
        `small ${result.score > 0 ? "good" : result.score < 0 ? "bad" : "muted"}`);
    }
    const tags = add(card, "ul", undefined, "chips");
    for (const match of matches) {
      const mark = match.points === null ? "по механике/гайду" : formatPoints(match.points);
      add(tags, "li", `${isCounter ? "Против" : "Союзник"}: ${heroName(match.other)} · ${mark}`,
        match.points > 0 ? "good" : match.points < 0 ? "bad" : "muted");
    }
    for (const match of matches) if (match.mechanic) add(card, "p", match.mechanic, "muted small");
    if (isCounter) {
      const builds = advisorData.builds[id] ?? [];
      const selectedBuild = lane ? builds.find(([position]) => position === lane) : builds[0];
      lazyDetails(card, "Три основных предмета", preview => {
        renderBuild(preview, id, selectedBuild);
      }, Boolean(first));
    }
    const actions = add(card, "div", undefined, "actions");
    const pick = button(actions, "Взять в пик", () => applyPick(side, id, lane));
    pick.setAttribute("aria-label", `Взять в пик: ${heroName(id)} · ${labels[side]}`);
    const guideBtn = button(actions, "Справочник", () => openProfile(id, lane));
    guideBtn.setAttribute("aria-label", `Справочник: ${heroName(id)}`);
  }

  function renderAdvice(unavailable) {
    const side = sideInput.value;
    const own = picks(side);
    const enemies = picks(enemyOf(side));
    const previous = targetInput.value;
    targetInput.replaceChildren(makeOption("Все пики соперника", ""), ...enemies.map(id => makeOption(heroName(id), id)));
    targetInput.value = enemies.includes(previous) ? previous : "";
    targetInput.disabled = !enemies.length;
    const targets = targetInput.value ? [targetInput.value] : enemies;
    const full = own.length === 5;
    const lane = candidateLane.value;
    const pool = lane ? heroIds.filter(id => heroHasLane(id, lane)) : heroIds;
    counterResults.replaceChildren();
    synergyResults.replaceChildren();

    if (!targets.length) {
      add(counterResults, "p", "Добавь хотя бы один пик соперника, чтобы увидеть варианты ответа.", "muted");
    } else if (full) {
      add(counterResults, "p", "Все пять пиков выбраны. Освободи слот, чтобы подобрать контрпик.", "muted");
    } else {
      const rows = advisor.counterPicks(pool, targets, unavailable, compareRu);
      if (!rows.length) {
        add(counterResults, "p", "Для этих пиков нет доступных контрпиков с данными в базе.", "muted");
      } else {
        const renderCandidates = (parent, matches, highlight) => {
          const list = add(parent, "div");
          matches.forEach((result, i) => {
            const isFirst = highlight && i === 0;
            const isTop = isFirst && (!result.measured || result.score > 0);
            addCandidate(list, result, { side, count: targets.length, isCounter: true, first: isFirst, top: isTop, lane });
          });
        };
        renderCandidates(counterResults, rows.slice(0, 4), true);
        if (rows.length > 4) {
          lazyDetails(counterResults, `Другие варианты (${rows.length - 4})`, more => {
            renderCandidates(more, rows.slice(4), false);
          });
        }
      }
    }

    const confirmed = advisor.teamSynergies(own);
    if (confirmed.length) {
      add(synergyResults, "h4", "Уже в составе");
      const list = add(synergyResults, "ul");
      for (const m of confirmed) {
        const caption = `${heroName(m.hero)} + ${heroName(m.ally)}${m.points === null ? "" : ` · ${formatPoints(m.points)}`}`;
        add(list, "li", m.note ? `${caption}. ${m.note}` : caption);
      }
    } else if (own.length > 1) {
      add(synergyResults, "p", "Для выбранных союзников в базе пока нет связки.", "muted small");
    }
    if (!own.length) {
      add(synergyResults, "p", "Выбери героя своей команды, чтобы увидеть подходящих союзников.", "muted");
    } else if (!full) {
      const suggested = advisor.partners(pool, own, unavailable, compareRu);
      if (suggested.length) {
        add(synergyResults, "h4", "Кого добавить к своим пикам");
        const topList = add(synergyResults, "div");
        suggested.slice(0, 3).forEach((result, i) => {
          addCandidate(topList, result, { side, count: own.length, isCounter: false, top: i === 0, lane });
        });
        if (suggested.length > 3) {
          lazyDetails(synergyResults, `Другие союзники (${suggested.length - 3})`, more => {
            const extraList = add(more, "div");
            suggested.slice(3).forEach(result => {
              addCandidate(extraList, result, { side, count: own.length, isCounter: false, top: false, lane });
            });
          });
        }
      } else {
        add(synergyResults, "p", "В базе нет доступных вариантов связки с этими героями.", "muted");
      }
    }
    if (own.length) {
      add(synergyResults, "h4", "Сборки выбранных героев");
      const links = add(synergyResults, "div", undefined, "actions");
      for (const id of own) button(links, heroName(id), () => openProfile(id));
    }
  }

  function renderComment() {
    const container = $("comment");
    container.replaceChildren();
    for (const side of sides) {
      const own = picks(side), foe = picks(enemyOf(side));
      const synergy = advisor.teamSynergies(own);
      for (const match of synergy) {
        if (match.mechanic) add(container, "p", `${labels[side]}: ${match.mechanic}`);
      }
      for (const hero of own) {
        for (const enemy of foe) {
          const mechanic = advisor.matchup(hero, enemy)?.mechanic;
          if (mechanic) add(container, "p", `${labels[side]}: ${mechanic}`);
        }
      }
    }
    if (!container.childElementCount) add(container, "p", "Здесь появятся короткие реплики для известных игровых взаимодействий.", "muted");
  }

  function updateSearchStatus(filter) {
    searchClear.hidden = !filter.active;
    if (!filter.active) {
      searchStatus.textContent = "";
      return;
    }
    searchStatus.textContent = filter.ids.length
      ? `Найдено героев: ${filter.ids.length} из ${heroIds.length}`
      : "По запросу ничего не найдено (выбранные герои сохранены).";
  }

  function refresh() {
    const unavailable = takenIds();
    const filter = matchingHeroIds();
    updateSearchStatus(filter);
    for (const slot of controls) updateSlotOptions(slot, unavailable, filter);
    $("progress").textContent = `Пиков: ${picks("blue").length + picks("red").length} из 10`;
    renderAdvice(unavailable);
    renderComment();
    saveState();
  }

  function renderSlot(parent, side, kind, index, canRemove = false) {
    const host = canRemove ? add(parent, "div", undefined, "slot-ban") : parent;
    const label = add(host, "label", undefined, "slot");
    const title = `${kind === "picks" ? "Пик" : "Бан"} ${index + 1}`;
    add(label, "span", title);
    const select = add(label, "select");
    select.setAttribute("aria-label", `${labels[side]} — ${title}`);
    controls.push({ side, kind, index, select });
    select.addEventListener("change", () => {
      const value = select.value;
      if (!value || value === draft[side][kind][index] || !takenIds().has(value)) {
        setUndo("", null);
        draft[side][kind][index] = value;
        if (kind === "picks" && value) {
          heroInput.value = value;
          renderProfile(true);
        }
      }
      refresh();
    });
    if (canRemove) {
      const removeBtn = button(host, "×", () => {
        setUndo("", null);
        draft[side].bans.splice(index, 1);
        renderBoard();
        announce(`${labels[side]}: удалён слот бана ${index + 1}.`);
      }, "slot-remove");
      removeBtn.setAttribute("aria-label", `Удалить бан ${index + 1} · ${labels[side]}`);
      removeBtn.title = "Удалить слот бана";
    }
    return select;
  }

  function renderBoard() {
    const board = $("board");
    board.replaceChildren();
    controls = [];
    for (const side of sides) {
      const card = add(board, "section", undefined, `card ${side}`);
      add(card, "h3", labels[side]);
      draft[side].picks.forEach((_, i) => renderSlot(card, side, "picks", i));
      add(card, "h4", "Баны", "bans");
      const bans = add(card, "div");
      const removable = draft[side].bans.length > 1;
      draft[side].bans.forEach((_, i) => renderSlot(bans, side, "bans", i, removable));
      const banActions = add(card, "div", undefined, "ban-actions");
      const addBanBtn = button(banActions, "+ Слот бана", () => {
        if (draft[side].bans.length >= MAX_BANS) return;
        setUndo("", null);
        const newIndex = draft[side].bans.push("") - 1;
        renderBoard();
        controls.find(slot => slot.side === side && slot.kind === "bans" && slot.index === newIndex)?.select.focus();
      });
      addBanBtn.disabled = draft[side].bans.length >= MAX_BANS;
      add(banActions, "p", `${draft[side].bans.length} из ${MAX_BANS}`, "muted small");
    }
    refresh();
  }

  function captureUndoState() {
    return {
      draft: cloneDraft(draft),
      side: sideInput.value,
      candidateLane: candidateLane.value,
      profileHero: heroInput.value,
      profileLane: laneInput.value,
    };
  }

  function start(example, allowUndo = false) {
    const prev = allowUndo && draft && hasDraftEntries(draft) ? captureUndoState() : null;
    draft = { blue: emptyTeam(), red: emptyTeam() };
    sideInput.value = "blue";
    targetInput.value = "";
    candidateLane.value = "";
    if (example) {
      draft.blue.picks[0] = "layla";
      draft.red.picks[0] = "atlas";
      draft.red.picks[1] = "gord";
      heroInput.value = "diggie";
    }
    renderBoard();
    renderProfile(true);
    if (prev) {
      setUndo(example ? "Загружен пример драфта. Предыдущий выбор можно вернуть." : "Драфт очищен.", prev);
    } else {
      setUndo("", null);
    }
  }

  function openDetailsForHash(hashValue) {
    if (!hashValue || hashValue === "#") return false;
    let id = hashValue.slice(1);
    try { id = decodeURIComponent(id); } catch { /* keep raw */ }
    const target = $(id);
    if (!target) return false;
    let opened = false;
    let node = target;
    while (node) {
      if (node.tagName === "DETAILS" && !node.open) {
        node.open = true;
        opened = true;
      }
      node = node.parentElement ?? null;
    }
    target.scrollIntoView?.({ block: "start" });
    return opened;
  }

  const saved = loadSavedState();

  sideInput.addEventListener("change", () => { targetInput.value = ""; renderAdvice(takenIds()); saveState(); });
  targetInput.addEventListener("change", () => { renderAdvice(takenIds()); saveState(); });
  candidateLane.addEventListener("change", () => { renderAdvice(takenIds()); saveState(); });
  for (const [id, name] of Object.entries(lanes)) candidateLane.append(makeOption(name, id));
  heroInput.addEventListener("change", () => { renderProfile(true); saveState(); });
  laneInput.addEventListener("change", () => { renderProfile(false); saveState(); });
  $("example").addEventListener("click", () => start(true, true));
  $("reset").addEventListener("click", () => start(false, true));

  searchInput.addEventListener("input", () => {
    searchQuery = searchInput.value;
    const unavailable = takenIds();
    const filter = matchingHeroIds();
    updateSearchStatus(filter);
    for (const slot of controls) updateSlotOptions(slot, unavailable, filter);
  });
  searchClear.addEventListener("click", () => {
    searchQuery = "";
    searchInput.value = "";
    const unavailable = takenIds();
    const filter = matchingHeroIds();
    updateSearchStatus(filter);
    for (const slot of controls) updateSlotOptions(slot, unavailable, filter);
    searchInput.focus();
  });

  $("meta-gear-link")?.addEventListener("click", () => openDetailsForHash("#meta-gear"));
  win?.addEventListener?.("hashchange", () => openDetailsForHash(win.location?.hash));

  for (const id of heroIds) heroInput.append(makeOption(heroName(id), id));
  heroInput.value = saved?.profileHero && byHero.has(saved.profileHero) ? saved.profileHero : "diggie";
  $("guide-coverage").textContent = `Гайды на всех героев: ${Object.keys(heroGuidesData).length} · доступны без драфта`;
  const date = advisorData.date.split("-").reverse().join(".");
  $("snapshot").textContent = `Патч ${advisorData.patch.version} · снимок ${date} · все ранги`;
  initMeta(date, saved);
  initProMeta(saved);
  $("source-link").href = `https://github.com/achedon12/mlbb/blob/${advisorData.source}/src/data/game/statistics.json`;

  const restoredDraft = sanitizeDraft(saved?.draft);
  if (restoredDraft) {
    draft = restoredDraft;
    if (saved.side === "blue" || saved.side === "red") sideInput.value = saved.side;
    if (saved.candidateLane && saved.candidateLane in lanes) candidateLane.value = saved.candidateLane;
    renderBoard();
    if (saved.target && picks(enemyOf(sideInput.value)).includes(saved.target)) {
      targetInput.value = saved.target;
      renderAdvice(takenIds());
      saveState();
    }
    renderProfile(true, saved.profileLane);
    saveState();
  } else {
    start(false, false);
  }

  if (win?.location?.hash) openDetailsForHash(win.location.hash);

  return { openProfile, openDetailsForHash, start, getDraft: () => cloneDraft(draft) };
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { initDraftApp, DRAFT_STORAGE_KEY, INITIAL_BANS, MAX_BANS };
} else if (typeof document !== "undefined") {
  initDraftApp(document);
}
