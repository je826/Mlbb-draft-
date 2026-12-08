"use strict";

// Tournament figures adapted from Liquipedia (CC BY-SA 3.0), transcribed as
// [hero ID, picks, wins, bans]. Only games from the stated event are counted.
const MLBB_PRO_META = {
  patch: "2.2.23",
  checkedAt: "2026-12-07",
  events: [{
    id: "mlms-s2",
    name: "ML Masters Series S2 · Индия",
    stage: "Групповой этап",
    from: "2026-11-27",
    to: "2026-11-30",
    games: 28,
    source: "https://liquipedia.net/mobilelegends/ML_Masters_Series/Season_2/Statistics/Group_Stage",
    takeaway: "в группе ML Masters Series Фрейя и Маша получили по 26 банов на 28 карт. Уранус (18) и Нолан (17) лидировали по пикам. Для выбора героя на свою линию отфильтруйте позицию; для банов переключите сортировку. Это приоритеты одного турнира, не универсальный список банов.",
    stats: [
      ["uranus",18,10,6], ["nolan",17,10,4], ["bruno",13,7,5], ["atlas",13,6,10],
      ["kalea",12,7,16], ["lylia",11,6,4], ["alice",11,3,7], ["paquito",10,5,7],
      ["zhuxin",9,3,4], ["esmeralda",8,5,20], ["hirara",8,3,5], ["marcel",8,3,20],
      ["belerick",7,4,6], ["hanabi",6,4,1], ["carmilla",6,3,9], ["claude",6,3,4],
      ["eudora",6,3,4], ["gatotkaca",6,3,2], ["kimmy",6,3,7], ["suyou",6,2,1],
      ["aulus",5,3,16], ["obsidia",5,3,3], ["selena",5,3,6], ["zetian",5,3,1],
      ["valir",5,2,3], ["lunox",5,1,1], ["melissa",5,0,4], ["cici",4,4,1],
      ["barats",4,3,8], ["harley",4,3,3], ["brody",4,1,4], ["chou",4,1,0],
      ["lukas",3,3,0], ["yve",3,3,0], ["badang",3,2,0], ["fanny",3,1,17],
      ["gloo",3,0,3], ["freya",2,2,26], ["clint",2,1,1], ["masha",2,1,26],
      ["moskov",2,1,0], ["valentina",2,1,1], ["minotaur",2,0,1], ["yu-zhong",2,0,5],
      ["karrie",1,1,0], ["leomord",1,1,1], ["novaria",1,1,0], ["rafaela",1,1,0],
      ["thamuz",1,1,0], ["diggie",1,0,0], ["harith",1,0,0], ["x-borg",1,0,0],
      ["xavier",1,0,1], ["dyrroth",0,0,1], ["estes",0,0,3], ["phoveus",0,0,1], ["sora",0,0,1],
    ],
  }],
  highlights: {
    items: [
      ["Уранус + Нолан", "8 карт в одной команде, 5 побед в группе ML Masters Series S2. Уранус + Лилия и Уранус + Эйдора: по 5 карт и 3 победы."],
      ["Калеа против Урануса", "команда Калеа выиграла 5 из 5 встреч. Это наблюдение, не доказанный контрпик: результат зависит и от команд, и от остальных героев."],
      ["GG Gaming Festival, Мьянма (2.2.23)", "Калеа появилась во всех 22 картах (12 пиков, 10 банов); Аулуса взяли 14 раз и забанили 4 раза. В ML Masters Series Аулуса чаще банили (16), чем брали (5). Не объединяем эти турниры в один рейтинг."],
    ],
    links: [
      ["Связки ML Masters Series", "https://liquipedia.net/mobilelegends/ML_Masters_Series/Season_2/Statistics/Group_Stage"],
      ["Статистика GG Gaming Festival", "https://liquipedia.net/mobilelegends/GG_Gaming_Festival/2026/Men/Statistics"],
    ],
  },
  editorial: {
    name: "Esports.gg",
    date: "2026-12-07",
    source: "https://esports.gg/guides/mobile-legends-bang-bang/mobile-legends-hero-tier-list/",
    lanes: {
      Exp: ["phoveus", "freya", "paquito", "belerick"],
      Jungle: ["julian", "yi-sun-shin", "aulus", "hirara", "saber", "popol-and-kupa"],
      Mid: ["zhuxin", "zetian", "eudora", "novaria", "selena"],
      Gold: ["karrie", "claude", "hanabi", "harith", "brody"],
      Roam: ["angela", "floryn", "rafaela", "carmilla", "selena", "minotaur", "belerick", "saber"],
    },
  },
};
