#!/usr/bin/env python3
"""Compile public MLBBDex catalogue and statistics into an offline snapshot."""

import argparse
from collections import defaultdict
import json
from math import isfinite
from pathlib import Path
import re
from statistics import mean

ROOT = Path(__file__).resolve().parents[1]
RANKS = ('all', 'mythic', 'honor', 'glory', 'legend', 'epic')
ALIASES = {"athena's shield": "valkyrie's shield", 'magic boots': 'magic shoes', 'demon boots': 'demon shoes'}


def catalog_rows(name):
    # The catalogue files contain a single array of one-line JSON objects.
    text = (ROOT / 'data' / f'{name}.js').read_text(encoding='utf-8')
    return [json.loads(row) for row in re.findall(r'^  (\{.*\}),$', text, re.M)]


def item_key(name):
    name = re.sub(r'\s*-\s*(favor|conceal|encourage|dire hit)$', '', name.strip().lower())
    name = re.sub(r"^(ice|flame|behemoth) hunter's ", '', name)
    return ALIASES.get(name, name)


def compact(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'))


def build_snapshot(heroes, stats, revision, patch):
    item_rows = catalog_rows('items')
    item_id = {row['nameEn'].lower(): row['id'] for row in item_rows if row['tier'] == 3}
    ids = {row['id'] for row in catalog_rows('heroes')}
    lanes = {hero['slug']: hero['lanes'] for hero in heroes}
    if set(lanes) != ids:
        raise ValueError('Состав источника отличается от локального каталога героев')

    if any(item not in item_id.values() for item, _ in patch['items']):
        raise ValueError('Изменение патча ссылается на предмет вне каталога')
    measured_day = stats['rankings']['measuredAt'][:10]
    if measured_day < patch['released']:
        raise ValueError('Замер выполнен до выхода выбранного патча')
    rankings = {}
    for rank in RANKS:
        raw = stats['rankings']['rates'] if rank == 'all' else stats['rankings']['byRank'][rank]
        rankings[rank] = []
        for hero in sorted(ids & raw.keys()):
            values = [raw[hero][key] for key in ('winRate', 'pickRate', 'banRate')]
            if any(not isinstance(value, (int, float)) or not isfinite(value) or not 0 <= value <= 100
                   for value in values):
                raise ValueError(f'Неверная статистика: {hero} / {rank}')
            rankings[rank].append([hero, *values])
        if not rankings[rank]:
            raise ValueError(f'Нет статистики ранга {rank}')

    counters, allies = defaultdict(list), defaultdict(list)
    for hero in sorted(ids):
        counter_set = stats['counters'].get(hero, {}).get('all', {})
        for row in counter_set.get('strong', []) + counter_set.get('weak', []):
            other, gap = row['slug'], row['advantage']
            if other in ids and other != hero:
                a, b = sorted((hero, other))
                counters[a, b].append(gap if a == hero else -gap)
        for row in stats['teammates'].get(hero, {}).get('all', []):
            other = row['slug']
            if other in ids and other != hero and row['advantage'] > 0:
                allies[tuple(sorted((hero, other)))].append(row['advantage'])

    # Supplemental links from the hero directory, separate from measured gaps.
    notes_counter, notes_ally = set(), set()
    for hero, row in stats['relations'].items():
        if hero not in ids:
            continue
        for other in row['strongAgainst'] + row['weakAgainst'] + row['synergies']:
            if other not in ids or hero == other:
                continue
            if other in row['strongAgainst']:
                notes_counter.add((hero, other))
            if other in row['weakAgainst']:
                notes_counter.add((other, hero))
            if other in row['synergies']:
                notes_ally.add(tuple(sorted((hero, other))))

    builds = {}
    for hero, positions in sorted(lanes.items()):
        builds[hero] = []
        for lane in positions:
            guides = stats['guides'].get(hero, {}).get(lane, {})
            for rank in RANKS:
                guide = guides.get(rank)
                if not guide:
                    continue
                items = [item_id.get(item_key(name)) for name in guide['items']]
                if len(items) == len(set(items)) == 6 and all(items):
                    builds[hero].append([lane, rank, items])
                    break
            else:
                # The Barats EXP guide in this snapshot used a removed item. Replace
                # just that slot with a common Barats EXP core item and mark it adapted.
                guide = guides.get('all')
                if (hero, lane) == ('barats', 'Exp') and guide and 'Twilight Armor (Discarded)' in guide['items']:
                    items = [item_id.get(item_key(name if name != 'Twilight Armor (Discarded)' else 'Brute Force Breastplate'))
                             for name in guide['items']]
                    if len(items) == len(set(items)) == 6 and all(items):
                        builds[hero].append([lane, 'adapted', items])
                        continue
                raise ValueError(f'Нет полной сборки из локального каталога: {hero} / {lane}')

    return {
        'source': revision,
        'date': measured_day,
        'patch': patch,
        'rankings': rankings,
        'counters': [[a, b, round(mean(values), 2)] for (a, b), values in sorted(counters.items())],
        'allies': [[a, b, round(mean(values), 2)] for (a, b), values in sorted(allies.items())],
        'guideCounters': [list(pair) for pair in sorted(notes_counter) if pair[::-1] not in notes_counter],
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
