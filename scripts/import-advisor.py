#!/usr/bin/env python3
"""Compile public MLBBDex catalogue and statistics into an offline snapshot."""

import argparse
from collections import defaultdict
import json
from math import isfinite
from pathlib import Path
import re
from statistics import mean
import sys

ROOT = Path(__file__).resolve().parents[1]
RANKS = ('all', 'mythic', 'honor', 'glory', 'legend', 'epic')
ALIASES = {"athena's shield": "valkyrie's shield", 'magic boots': 'magic shoes', 'demon boots': 'demon shoes'}
ISO_DATE = re.compile(r'^\d{4}-\d{2}-\d{2}$')


def _strip_trailing_commas(text):
    """Remove JS trailing commas before `]` or `}` outside string literals."""
    out = []
    in_string = False
    escaped = False
    n = len(text)
    i = 0
    while i < n:
        ch = text[i]
        if in_string:
            out.append(ch)
            if escaped:
                escaped = False
            elif ch == '\\':
                escaped = True
            elif ch == '"':
                in_string = False
        else:
            if ch == '"':
                in_string = True
                out.append(ch)
            elif ch == ',':
                j = i + 1
                while j < n and text[j] in ' \t\r\n':
                    j += 1
                if j < n and text[j] in ']}':
                    i += 1
                    continue
                out.append(ch)
            else:
                out.append(ch)
        i += 1
    return ''.join(out)


def parse_js_array(text):
    """Extract and parse the top-level JSON array assigned in a data/*.js file."""
    match = re.search(r'const\s+\w+\s*=\s*(\[)', text)
    if not match:
        raise ValueError('Не найден массив каталога в JS-файле')
    cleaned = _strip_trailing_commas(text[match.start(1):])
    value, _ = json.JSONDecoder().raw_decode(cleaned)
    return value


def catalog_rows(name, root=ROOT):
    text = (root / 'data' / f'{name}.js').read_text(encoding='utf-8')
    rows = parse_js_array(text)
    if not isinstance(rows, list) or not rows:
        raise ValueError(f'Пустой или некорректный каталог: {name}')
    return rows


def valid_number(value, low, high):
    return (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and isfinite(value)
        and low <= value <= high
    )


def item_key(name):
    name = re.sub(r'\s*-\s*(favor|conceal|encourage|dire hit)$', '', name.strip().lower())
    name = re.sub(r"^(ice|flame|behemoth) hunter's ", '', name)
    return ALIASES.get(name, name)


def compact(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'))


def build_snapshot(heroes, stats, revision, patch, root=ROOT):
    item_rows = catalog_rows('items', root=root)
    all_item_ids = {row['id'] for row in item_rows}
    item_id = {row['nameEn'].lower(): row['id'] for row in item_rows if row['tier'] == 3}
    boots = {row['id'] for row in item_rows if 'movement' in row['categories']}
    ids = {row['id'] for row in catalog_rows('heroes', root=root)}
    lanes = {hero['slug']: hero['lanes'] for hero in heroes}
    if set(lanes) != ids:
        raise ValueError('Состав источника отличается от локального каталога героев')

    unknown_patch_items = [item for item, _ in patch['items'] if item not in all_item_ids]
    if unknown_patch_items:
        raise ValueError(f'Изменение патча ссылается на предмет вне каталога: {", ".join(unknown_patch_items)}')

    released = patch.get('released', '')
    measured_raw = stats['rankings'].get('measuredAt', '')
    measured_day = measured_raw[:10] if isinstance(measured_raw, str) else ''
    if not ISO_DATE.fullmatch(released):
        raise ValueError(f'Неверный формат даты выхода патча: {released!r}')
    if not ISO_DATE.fullmatch(measured_day):
        raise ValueError(f'Неверный формат даты замера: {measured_raw!r}')
    if measured_day < released:
        raise ValueError('Замер выполнен до выхода выбранного патча')

    rankings = {}
    for rank in RANKS:
        raw = stats['rankings']['rates'] if rank == 'all' else stats['rankings']['byRank'][rank]
        missing = sorted(ids - raw.keys())
        if missing:
            raise ValueError(f'Неполная статистика ранга {rank}: отсутствуют {", ".join(missing)}')
        rankings[rank] = []
        for hero in sorted(ids):
            values = [raw[hero][key] for key in ('winRate', 'pickRate', 'banRate')]
            if any(not valid_number(value, 0, 100) for value in values):
                raise ValueError(f'Неверная статистика: {hero} / {rank}')
            rankings[rank].append([hero, *values])

    counters, allies = defaultdict(list), defaultdict(list)
    for hero in sorted(ids):
        counter_set = stats['counters'].get(hero, {}).get('all', {})
        for kind, rows in (('strong', counter_set.get('strong', [])), ('weak', counter_set.get('weak', []))):
            for row in rows:
                other, gap = row['slug'], row['advantage']
                if not valid_number(gap, -100, 100):
                    raise ValueError(f'Неверная дельта контрпика: {hero} / {other} ({gap!r})')
                if kind == 'strong' and gap < 0:
                    raise ValueError(f'Ожидалось gap >= 0 для strong: {hero} / {other} ({gap})')
                if kind == 'weak' and gap > 0:
                    raise ValueError(f'Ожидалось gap <= 0 для weak: {hero} / {other} ({gap})')
                if other in ids and other != hero:
                    a, b = sorted((hero, other))
                    counters[a, b].append(gap if a == hero else -gap)
        for row in stats['teammates'].get(hero, {}).get('all', []):
            other, gap = row['slug'], row['advantage']
            if not valid_number(gap, -100, 100):
                raise ValueError(f'Неверная дельта союзника: {hero} / {other} ({gap!r})')
            if other in ids and other != hero:
                # Collect both positive and non-positive values before averaging
                # so contradictory reciprocal readings are not dropped silently.
                allies[tuple(sorted((hero, other)))].append(gap)

    averaged_counters = [[a, b, round(mean(values), 2)] for (a, b), values in sorted(counters.items())]
    counter_map = {(a, b): val for a, b, val in averaged_counters}
    averaged_allies = []
    for (a, b), values in sorted(allies.items()):
        avg = round(mean(values), 2)
        if avg > 0:
            averaged_allies.append([a, b, avg])

    # Supplemental links from the hero directory, separate from measured gaps.
    notes_counter, notes_ally = set(), set()
    for hero, row in stats['relations'].items():
        if hero not in ids:
            continue
        for other in row.get('strongAgainst', []):
            if other in ids and other != hero:
                notes_counter.add((hero, other))
        for other in row.get('weakAgainst', []):
            if other in ids and other != hero:
                notes_counter.add((other, hero))
        for other in row.get('synergies', []):
            if other in ids and other != hero:
                notes_ally.add(tuple(sorted((hero, other))))

    guide_counters = []
    conflicts = 0
    for a, b in sorted(notes_counter):
        if (b, a) in notes_counter:
            continue
        measured_gap = counter_map.get((a, b)) if a < b else (
            -counter_map[(b, a)] if (b, a) in counter_map else None
        )
        if measured_gap is not None and measured_gap < 0:
            conflicts += 1
            continue
        guide_counters.append([a, b])
    if conflicts:
        print(f'Предупреждение: исключено {conflicts} противоречивых пар guideCounters (отрицательный замер).',
              file=sys.stderr)

    builds = {}
    for hero, positions in sorted(lanes.items()):
        builds[hero] = []
        for lane in positions:
            measured = stats['builds'].get(hero, {}).get(lane, {})
            guides = stats['guides'].get(hero, {}).get(lane, {})
            # Prefer an actual three-piece core, over taking the first three slots
            # of a longer published setup. Never count boots or removed items.
            for rank in RANKS:
                rows = sorted(measured.get(rank, []), key=lambda row: row['pickRate'], reverse=True)
                for row in rows:
                    items = [item_id.get(item_key(name)) for name in row['items']]
                    if len(items) == len(set(items)) == 3 and all(items) and not (boots & set(items)):
                        builds[hero].append([lane, rank, items, 'measured'])
                        break
                else:
                    continue
                break
            else:
                for rank in RANKS:
                    guide = guides.get(rank)
                    if not guide:
                        continue
                    guide_ids = (item_id.get(item_key(name)) for name in guide['items'])
                    items = list(dict.fromkeys(item for item in guide_ids if item and item not in boots))[:3]
                    if len(items) == 3:
                        builds[hero].append([lane, rank, items, 'guide'])
                        break
                else:
                    raise ValueError(f'Нет трёх основных предметов: {hero} / {lane}')

    return {
        'source': revision,
        'date': measured_day,
        'patch': patch,
        'rankings': rankings,
        'counters': averaged_counters,
        'allies': averaged_allies,
        'guideCounters': guide_counters,
        'guideAllies': [list(pair) for pair in sorted(notes_ally)],
        'builds': builds,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('heroes', type=Path)
    parser.add_argument('statistics', type=Path)
    parser.add_argument('revision', help='Git SHA из achedon12/mlbb')
    parser.add_argument('--patch', type=Path, default=ROOT / 'data' / 'live-patch.json')
    args = parser.parse_args()
    if not re.fullmatch(r'[a-f0-9]{40}', args.revision):
        parser.error('Нужен полный SHA исходного коммита')
    data = build_snapshot(json.loads(args.heroes.read_text(encoding='utf-8')),
                          json.loads(args.statistics.read_text(encoding='utf-8')), args.revision,
                          json.loads(args.patch.read_text(encoding='utf-8')))
    lines = ['"use strict";', '', '// Generated by scripts/import-advisor.py.', 'const MLBB_ADVISOR = {']
    for key, value in data.items():
        if isinstance(value, list):
            lines += [f'  {key}: [', *(f'    {compact(row)},' for row in value), '  ],']
        elif isinstance(value, dict):
            lines += [f'  {key}: {{', *(f'    {compact(hero)}: {compact(rows)},' for hero, rows in value.items()), '  },']
        else:
            lines.append(f'  {key}: {compact(value)},')
    lines += ['};', '']
    (ROOT / 'data' / 'advisor.js').write_text('\n'.join(lines), encoding='utf-8')


if __name__ == '__main__':
    main()
