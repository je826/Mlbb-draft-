"use strict";

// Matchup advice is editorial, separate from the imported sample of item cores.
const BUILD_BOOTS = [
  ["tough-boots", "против магического урона и обычного контроля"],
  ["warrior-boots", "против частых физических попаданий на линии"],
];
const MAGIC_CARRIES = new Set("aamon alice aurora cecilion chang-e cyclops esmeralda eudora faramis gord guinevere gusion harith harley joy julian kadita kagura karina kimmy lunox luo-yi lylia nana natan novaria odette pharsa selena silvanna vale valentina valir vexana xavier yve zetian zhask zhuxin".split(" "));
const ROAM_SUPPORTS = new Set("angela diggie estes faramis floryn mathilda rafaela".split(" "));
const ROAM_ASSASSINS = new Set(["helcurt", "natalia", "saber"]);
const FRONTLINERS = new Set("akai atlas barats baxia belerick carmilla chip edith franco fredrinn gatotkaca gloo grock hilda hylos johnson kalea khufra lolita marcel minotaur tigreal uranus".split(" "));
const AUTOATTACKERS = new Set("aulus argus badang freya karrie masha minsitthar popol-and-kupa roger sun thamuz zilong".split(" "));
const PHYSICAL_CASTERS = new Set(["beatrix", "brody", "clint", "granger", "lesley"]);
const SUSTAIN_FIGHTERS = new Set("alpha alice arlott cici esmeralda fredrinn freya gloo khaleed lapu-lapu lukas phoveus ruby terizla thamuz uranus x-borg yu-zhong".split(" "));
const HERO_GROUPS = { MAGIC_CARRIES, ROAM_SUPPORTS, ROAM_ASSASSINS, FRONTLINERS, AUTOATTACKERS, PHYSICAL_CASTERS, SUSTAIN_FIGHTERS };
const BRUISER_DEFENSE = new Set(["brute-force-breastplate", "oracle", "queens-wings"]);
const DEFAULT_PURE_DEFENSE = new Set([
  "antique-cuirass", "blade-armor", "brute-force-breastplate", "chastise-pauldron",
  "cursed-helmet", "dominance-ice", "guardian-helmet", "immortality",
  "oracle", "queens-wings", "radiant-armor", "thunder-belt", "valkyries-shield",
]);
const ANTIHEAL = ["dominance-ice", "glowing-wand", "sea-halberd"];
const PHYSICAL_PEN = ["malefic-gun", "malefic-roar"];
let cachedItemsMap = null;

function resolveItemsMap(itemsById) {
  if (itemsById) return itemsById;
  if (!cachedItemsMap && typeof MLBB_ITEMS !== "undefined") {
    cachedItemsMap = new Map(MLBB_ITEMS.map(item => [item.id, item]));
  }
  return cachedItemsMap;
}

function isPureDefense(id, itemsById) {
  const item = itemsById?.get(id);
  if (item) return item.tier === 3 && item.categories.length === 1 && item.categories[0] === "defense";
  return DEFAULT_PURE_DEFENSE.has(id);
}

function situationalBuild(hero, [lane, , core], itemsById) {
  const catalog = resolveItemsMap(itemsById);
  const tracking = new Set(core);
  const options = [];
  const notes = [];
  const offer = (id, when, text) => {
    if (tracking.has(id)) return;
    tracking.add(id);
    options.push({ id, when, text });
  };
  const magic = MAGIC_CARRIES.has(hero);
  const rangedPhysical = (lane === "Gold" || hero === "popol-and-kupa") && !magic && hero !== "granger";
  const physicalAutos = (rangedPhysical && !PHYSICAL_CASTERS.has(hero)) || AUTOATTACKERS.has(hero);
  const support = lane === "Roam" && ROAM_SUPPORTS.has(hero);
  const pureDefCount = core.filter(id => isPureDefense(id, catalog)).length;
  const tankDefCount = core.filter(id => isPureDefense(id, catalog) && !BRUISER_DEFENSE.has(id)).length;
  const front = FRONTLINERS.has(hero) ||
    (lane === "Roam" && !support && !ROAM_ASSASSINS.has(hero)) ||
    (lane === "Exp" && ((core.length > 0 && pureDefCount === core.length) || tankDefCount >= 2));

  // Don't suggest buying a second copy of a named passive.
  const antiHealCore = ANTIHEAL.find(id => tracking.has(id));
  if (antiHealCore) {
    if (antiHealCore === "dominance-ice") {
      notes.push("Снижение лечения уже есть в ядре и действует рядом с тобой. Если лечащаяся цель остаётся далеко, попроси дальнего союзника накладывать эффект.");
    } else {
      notes.push("Снижение лечения уже есть в ядре. Наноси урон тому, кто получает лечение или щит; второй предмет с тем же эффектом не усилит его.");
    }
  } else if (front) {
    offer("dominance-ice", "Лечение и щиты в ближнем бою", "Бери раньше против Эстеса, Руби или Эсмеральды, если можешь держаться рядом с тем, кого лечат.");
  } else if (magic || support) {
    offer("glowing-wand", "Лечение и щиты у врага", "Бери раньше, если можешь регулярно попадать по целям, которые лечатся. Если ты редко наносишь урон в драке, лучше поручить это союзнику.");
  } else {
    offer("sea-halberd", "Лечение и щиты у врага", "Бери раньше, если твоя цель переживает размен за счёт лечения или щитов. Накладывай эффект на того, кого лечат, а не только на саппорта.");
  }

  if (front) {
    offer("antique-cuirass", "Сильные физические навыки", "Против героев, которые убивают серией умений, например Нолана или Ланселота.");
    offer("chastise-pauldron", "Быстрые физические автоатаки", "Если основной урон по тебе идёт от частой стрельбы или ударов: предмет снижает скорость атаки тех, кто тебя атакует.");
    offer("blade-armor", "Физические критические автоатаки", "Если тебя пробивают в основном критами с руки, а не навыками. Не заменяет защиту от магии.");
  } else if (rangedPhysical || hero === "granger") {
    offer("wind-of-nature", "Физический врыв на стрелка", "Активируй перед опасной серией ударов вражеского убийцы или стрелка. Не спасает от магического и чистого урона.");
  } else {
    offer("antique-cuirass", "Физический прокаст мешает драться", "Если тебя снимают серией физических навыков и можно отдать слот урона под защиту. Против автоатак лучше защита для этой угрозы.");
  }
  offer("valkyries-shield", "Резкий магический урон", "Если тебя убивают одним магическим прокастом, например Эйдора или Кадита. Защита полезнее ещё одного предмета на урон, если не успеваешь сыграть.");
  if (front || support || SUSTAIN_FIGHTERS.has(hero)) {
    offer("radiant-armor", "Постоянный магический урон", "Вместо защиты от одного прокаста бери против частых магических попаданий: сопротивление накапливается постепенно.");
  }

  if (!front && !support && magic) {
    offer("divine-glaive", "Враги купили магическую защиту", "Против целей с высоким магическим сопротивлением; полезнее лишней чистой магической силы, если главный урон перестал проходить.");
    offer("wishing-lantern", "Много здоровья, а не сопротивления", "Если умеешь наносить магический урон сериями по живучим целям. Против набранной магической защиты сначала оцени пробивание.");
  } else if (!front && !support && !magic) {
    if (!PHYSICAL_PEN.some(id => tracking.has(id)) && !["lesley", "karrie"].includes(hero)) {
      if (rangedPhysical) {
        offer("malefic-gun", "Нужны дальность и пробивание", "Если тяжело безопасно достать переднюю линию автоатакой. Против особенно плотной брони можно выбрать «Злобный рык» вместо него, а не вместе с ним.");
      } else {
        offer("malefic-roar", "Враги собрали физическую броню", "Бери против плотной цели, которую должен пробивать твоим физическим уроном; не складывай с «Губительным пулемётом».");
      }
    }
    if (hero === "karrie" && !PHYSICAL_PEN.some(id => tracking.has(id))) {
      offer("malefic-gun", "Не хватает дальности", "Если опасно подходить для автоатак. Пробивание не усиливает чистый урон меток: здесь прежде всего нужна дополнительная дальность.");
    }
    if (hero === "lesley") {
      offer("endless-battle", "Можешь безопасно чередовать навыки и выстрелы", "Для усиления коротких разменов: после навыка попади автоатакой и снова отойди на безопасную дистанцию.");
    }
    if (physicalAutos && !PHYSICAL_CASTERS.has(hero)) {
      offer("demon-hunter-sword", "Большой запас здоровья", "Когда успеваешь много раз ударить с руки по толстым целям: предмет добавляет урон от их текущего здоровья.");
    }
    if (!physicalAutos || ["lesley", "bruno"].includes(hero)) {
      offer("blade-of-despair", "Можно играть на урон", "Дорогой слот для добивания, если вы впереди, враги не закрылись бронёй, а защиты уже хватает.");
    }
  }
  if (support && ["angela", "estes", "floryn", "mathilda", "rafaela"].includes(hero)) {
    offer("flask-of-the-oasis", "Нужно спасать союзника от добивания", "Если тебя взяли для лечения или щитов и союзник часто остаётся на низком здоровье после входа.");
  }
  if (SUSTAIN_FIGHTERS.has(hero)) {
    offer("oracle", "Ты выживаешь за счёт лечения и щитов", "Усиливает получаемые щиты и восстановление. Не заменяет защиту от прокаста, если умираешь до того, как успел восстановиться.");
  }
  if (!front) {
    offer("winter-crown", "Нужно переждать решающий навык", "Нажми до попадания опасного урона. В заморозке нельзя двигаться — заранее оставь безопасное место для выхода.");
  }
  offer("immortality", "Поздний бой за Лорда или базу", "Подходит, если после возрождения союзники смогут прикрыть тебя. Не спасёт, если ты один глубоко за врагами.");

  if (core.includes("golden-staff")) notes.push("С «Золотым посохом» не докупай предметы ради критов: он конвертирует шанс крита в скорость атаки.");
  if (core.includes("sky-piercer")) notes.push("«Пронзающий небеса» лучше работает при преимуществе и частых добиваниях. Если отстаёшь, сдвинь его ради пробивания или защиты.");
  if (hero === "floryn") notes.push("Встроенный предмет Флорин не считается покупкой и не входит в эти три предмета.");
  if (hero === "wanwan") notes.push("Ботинки здесь необязательны: оцени, нужнее ли тебе сопротивление контролю или ещё один предмет на автоатаки.");
  return { options, notes };
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { situationalBuild, BUILD_BOOTS, HERO_GROUPS };
}
