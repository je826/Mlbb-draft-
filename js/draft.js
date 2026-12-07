"use strict";

(() => {
  const $ = id => document.getElementById(id);
  const sides = ["blue", "red"];
  const labels = { blue: "Синие", red: "Красные" };
  const lanes = { Exp: "Линия опыта", Jungle: "Лес", Roam: "Роум", Mid: "Средняя линия", Gold: "Линия золота" };
  const ranks = { all: "все ранги", mythic: "Мифический", honor: "Мифическая честь", glory: "Мифическая слава", legend: "Легенда", epic: "Эпик" };
  const byHero = new Map(MLBB_HEROES.map(hero => [hero.id, hero]));
  const byItem = new Map(MLBB_ITEMS.map(item => [item.id, item]));
  const heroIds = [...byHero.keys()].sort((a, b) => heroName(a).localeCompare(heroName(b), "ru"));
  const advisor = createDraftAdvisor(MLBB_ADVISOR);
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
  const counterResults = $("counter-results");
  const synergyResults = $("synergy-results");
  let draft;
  let controls;

  function add(parent, tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    parent.append(node);
    return node;
  }

  function button(parent, text, onClick, className) {
    const control = add(parent, "button", text, className);
    control.type = "button";
    control.addEventListener("click", onClick);
    return control;
  }

  function heroName(id) { return byHero.get(id).nameRu; }
  function formatPoints(value) { return `${points.format(value)} п. п.`; }
  function enemyOf(side) { return side === "blue" ? "red" : "blue"; }
  function picks(side) { return draft[side].picks.filter(Boolean); }
  function takenIds() { return new Set(sides.flatMap(side => [...picks(side), ...draft[side].bans.filter(Boolean)])); }
  function emptyTeam() { return { picks: Array(5).fill(""), bans: [""] }; }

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
    const choices = add(parent, "details", undefined, "build-options");
    choices.open = expanded;
    add(choices, "summary", "Что докупить под матч");
    add(choices, "p", "Это варианты, не готовая сборка на шесть слотов. Если уже не хватает защиты или снижения лечения, купи подходящий предмет раньше третьего — не жди завершения ядра.", "muted small");
    const available = situationalBuild(hero, build);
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
    for (const [index, [id, reason]] of BUILD_BOOTS.entries()) {
      const item = byItem.get(id);
      add(boots, "strong", item.nameRu).title = item.nameEn;
      boots.append(` — ${reason}${index === BUILD_BOOTS.length - 1 ? "." : "; "}`);
    }
  }

  function openProfile(id, lane) {
    heroInput.value = id;
    renderProfile(true, lane);
    $("profile-heading").focus();
  }

  function initProMeta() {
    const { patch, events, editorial, checkedAt } = MLBB_PRO_META;
    const tournament = $("pro-event");
    const lane = $("pro-lane");
    const sort = $("pro-sort");
    const archive = new Map(MLBB_PRO_ARCHIVE.map(event => [event.id, event]));
    const active = new Map(events.map(event => [event.id, event]));
    const formatter = new Intl.DateTimeFormat("ru-RU", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
    const date = value => formatter.format(new Date(value));
    const percent = (count, total) => `${percentage.format(100 * count / total)} %`;

    for (const [label, list] of [[`Патч ${patch}`, active], ["Архив MPL", archive]]) {
      const group = add(tournament, "optgroup");
      group.label = label;
      for (const event of list.values()) group.append(new Option(event.name, event.id));
    }
    for (const [id, name] of Object.entries(lanes)) lane.add(new Option(name, id));
    $("pro-editorial-source").href = editorial.source;
    $("pro-editorial-source").textContent = `${editorial.name} · ${date(editorial.date)} · статья и методика`;
    for (const [id, heroes] of Object.entries(editorial.lanes)) {
      const group = add($("pro-editorial"), "section");
      add(group, "h4", lanes[id]);
      const chips = add(group, "div", undefined, "chips");
      for (const hero of heroes) button(chips, heroName(hero), () => openProfile(hero, id), "inline-link");
    }

    function renderPro() {
      const current = active.get(tournament.value);
      const event = current ?? archive.get(tournament.value);
      const rows = rankProDraft(event.stats, MLBB_ADVISOR.builds, lane.value, sort.value);
      $("pro-patch").textContent = current ? `Текущий патч ${patch}` : `Архив · ${event.patch}`;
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
        button(name, heroName(row.id), () => openProfile(row.id, lane.value), "inline-link");
        add(tr, "td", `${row.picks}/${event.games} · ${percent(row.picks, event.games)}`);
        add(tr, "td", `${row.bans}/${event.games} · ${percent(row.bans, event.games)}`);
        add(tr, "td", percent(row.presence, event.games));
        const win = add(tr, "td", row.picks ? `${row.wins}/${row.picks} · ${percent(row.wins, row.picks)}` : "—");
        if (row.picks > 0 && row.picks < 5) add(win, "span", "Малая выборка", "rare muted");
      });
    }
    for (const control of [tournament, lane, sort]) control.addEventListener("change", renderPro);
    renderPro();
  }

  function renderMeta() {
    const rows = rankLane(MLBB_ADVISOR.rankings[metaRank.value], MLBB_ADVISOR.builds, metaLane.value, metaSort.value);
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
      for (const stat of [row.win, row.pick, row.ban]) add(tr, "td", `${percentage.format(stat)} %`);
    });
  }

  function initMeta(date) {
    const patch = MLBB_ADVISOR.patch;
    $("meta-patch").textContent = `Снимок ${date} · live-патч ${patch.version}`;
    $("patch-link").href = patch.url;
    for (const [id, text] of patch.items) add($("patch-items"), "li", `${byItem.get(id).nameRu}: ${text}`);
    for (const [id, name] of Object.entries(lanes)) metaLane.add(new Option(name, id));
    for (const [id, name] of Object.entries(ranks)) {
      if (MLBB_ADVISOR.rankings[id]?.length) metaRank.add(new Option(name, id));
    }
    for (const select of [metaLane, metaRank, metaSort]) select.addEventListener("change", renderMeta);
    renderMeta();
  }

  function renderGuide(id) {
    const guide = MLBB_HERO_GUIDES[id];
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
    const builds = MLBB_ADVISOR.builds[id] ?? [];
    if (resetLane) {
      renderGuide(id);
      laneInput.replaceChildren(...builds.map(([lane]) => new Option(lanes[lane], lane)));
      if (builds.some(([lane]) => lane === preferredLane)) laneInput.value = preferredLane;
      laneInput.disabled = builds.length < 2;
    }
    const container = $("profile-build");
    container.replaceChildren();
    add(container, "h3", `Три основных предмета · ${heroName(id)}`);
    renderBuild(container, id, builds.find(([lane]) => lane === laneInput.value), true);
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
        const details = add(section, "details");
        add(details, "summary", `Ещё ${matches.length - 5}`);
        renderList(details, matches.slice(5));
      }
    }
  }

  function applyPick(side, id, lane) {
    const index = draft[side].picks.indexOf("");
    if (index < 0 || takenIds().has(id)) return;
    draft[side].picks[index] = id;
    heroInput.value = id;
    renderProfile(true, lane);
    refresh();
    $("announcement").textContent = `${labels[side]}: добавлен пик ${heroName(id)}.`;
    controls.find(slot => slot.side === side && slot.kind === "picks" && slot.index === index)?.select.focus();
  }

  function addCandidate(parent, result, { side, count, isCounter, first, lane }) {
    const { id, matches } = result;
    const card = add(parent, "article", undefined, "result");
    add(card, "h4", heroName(id));
    if (isCounter && result.measured) {
      add(card, "p", `${count > 1 ? "Сумма: " : "Изменение винрейта: "}${formatPoints(result.score)} · измерено ${result.measured} из ${count}`,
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
      const preview = add(card, "details");
      preview.open = first;
      add(preview, "summary", "Три основных предмета");
      const builds = MLBB_ADVISOR.builds[id];
      renderBuild(preview, id, lane ? builds.find(([position]) => position === lane) : builds[0]);
    }
    const actions = add(card, "div", undefined, "actions");
    const pick = button(actions, "Взять в пик", () => applyPick(side, id, lane));
    pick.setAttribute("aria-label", `Взять в пик: ${heroName(id)} · ${labels[side]}`);
    button(actions, "Справочник", () => openProfile(id, lane));
  }

  function renderAdvice(unavailable) {
    const side = sideInput.value;
    const own = picks(side);
    const enemies = picks(enemyOf(side));
    const previous = targetInput.value;
    targetInput.replaceChildren(new Option("Все пики соперника", ""), ...enemies.map(id => new Option(heroName(id), id)));
    targetInput.value = enemies.includes(previous) ? previous : "";
    targetInput.disabled = !enemies.length;
    const targets = targetInput.value ? [targetInput.value] : enemies;
    const full = own.length === 5;
    const lane = candidateLane.value;
    const pool = lane ? heroIds.filter(id => MLBB_ADVISOR.builds[id].some(([position]) => position === lane)) : heroIds;
    counterResults.replaceChildren();
    synergyResults.replaceChildren();

    if (!targets.length) {
      add(counterResults, "p", "Добавь хотя бы один пик соперника, чтобы увидеть варианты ответа.", "muted");
    } else if (full) {
      add(counterResults, "p", "Все пять пиков выбраны. Освободи слот, чтобы подобрать контрпик.", "muted");
    } else {
      const rows = advisor.counterPicks(pool, targets, unavailable);
      if (!rows.length) add(counterResults, "p", "Для этих пиков нет доступных контрпиков с данными в базе.", "muted");
      const renderCandidates = (parent, matches, highlight) => {
        const list = add(parent, "div");
        matches.forEach((result, i) => addCandidate(list, result, { side, count: targets.length, isCounter: true, first: highlight && i === 0, lane }));
      };
      renderCandidates(counterResults, rows.slice(0, 4), true);
      if (rows.length > 4) {
        const more = add(counterResults, "details");
        add(more, "summary", `Другие варианты (${rows.length - 4})`);
        renderCandidates(more, rows.slice(4), false);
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
      const suggested = advisor.partners(pool, own, unavailable);
      if (suggested.length) {
        add(synergyResults, "h4", "Кого добавить к своим пикам");
        const list = add(synergyResults, "div");
        suggested.slice(0, 3).forEach(result => addCandidate(list, result, { side, isCounter: false, lane }));
        if (suggested.length > 3) {
          const more = add(synergyResults, "details");
          add(more, "summary", `Другие союзники (${suggested.length - 3})`);
          const list = add(more, "div");
          suggested.slice(3).forEach(result => addCandidate(list, result, { side, isCounter: false, lane }));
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

  function refresh() {
    const unavailable = takenIds();
    for (const slot of controls) {
      const current = draft[slot.side][slot.kind][slot.index];
      for (const option of slot.select.options) option.disabled = option.value !== current && unavailable.has(option.value);
      slot.select.value = current;
    }
    $("progress").textContent = `Пиков: ${picks("blue").length + picks("red").length} из 10`;
    renderAdvice(unavailable);
    renderComment();
  }

  function renderSlot(parent, side, kind, index) {
    const label = add(parent, "label", undefined, "slot");
    const title = `${kind === "picks" ? "Пик" : "Бан"} ${index + 1}`;
    add(label, "span", title);
    const select = add(label, "select");
    select.setAttribute("aria-label", `${labels[side]} — ${title}`);
    select.add(new Option("— Нет выбора —", ""));
    for (const id of heroIds) select.add(new Option(heroName(id), id));
    controls.push({ side, kind, index, select });
    select.addEventListener("change", () => {
      const value = select.value;
      if (!value || value === draft[side][kind][index] || !takenIds().has(value)) {
        draft[side][kind][index] = value;
        if (kind === "picks" && value) {
          heroInput.value = value;
          renderProfile(true);
        }
      }
      refresh();
    });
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
      draft[side].bans.forEach((_, i) => renderSlot(bans, side, "bans", i));
      button(card, "+ Слот бана", () => {
        const select = renderSlot(bans, side, "bans", draft[side].bans.push("") - 1);
        refresh();
        select.focus();
      });
    }
    refresh();
  }

  function start(example) {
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
  }

  sideInput.addEventListener("change", () => { targetInput.value = ""; renderAdvice(takenIds()); });
  targetInput.addEventListener("change", () => renderAdvice(takenIds()));
  candidateLane.addEventListener("change", () => renderAdvice(takenIds()));
  for (const [id, name] of Object.entries(lanes)) candidateLane.add(new Option(name, id));
  heroInput.addEventListener("change", () => renderProfile(true));
  laneInput.addEventListener("change", () => renderProfile(false));
  $("example").addEventListener("click", () => start(true));
  $("reset").addEventListener("click", () => start(false));
  for (const id of heroIds) heroInput.add(new Option(heroName(id), id));
  heroInput.value = "diggie";
  $("guide-coverage").textContent = `Гайды на всех героев: ${Object.keys(MLBB_HERO_GUIDES).length} · доступны без драфта`;
  const date = MLBB_ADVISOR.date.split("-").reverse().join(".");
  $("snapshot").textContent = `Патч ${MLBB_ADVISOR.patch.version} · снимок ${date} · все ранги`;
  initMeta(date);
  initProMeta();
  $("source-link").href = `https://github.com/achedon12/mlbb/blob/${MLBB_ADVISOR.source}/src/data/game/statistics.json`;
  start(false);
})();
