"""Unit tests for scripts/import-advisor.py, import-pro-archive.py, and version-assets.py."""

import importlib.util
from pathlib import Path
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]


def load_script(filename, name):
    spec = importlib.util.spec_from_file_location(name, ROOT / 'scripts' / filename)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


import_advisor = load_script('import-advisor.py', 'import_advisor_mod')
import_pro_archive = load_script('import-pro-archive.py', 'import_pro_archive_mod')
version_assets = load_script('version-assets.py', 'version_assets_mod')

REV = 'a' * 40


def make_mini_repo(tmpdir):
    root = Path(tmpdir)
    (root / 'data').mkdir()
    # Intentionally mix multiline objects and omit trailing comma on last item.
    (root / 'data' / 'heroes.js').write_text(
        '"use strict";\nconst MLBB_HEROES = [\n'
        '  {"id": "alpha", "nameEn": "Alpha", "nameRu": "Альфа", "roles": ["fighter"]},\n'
        '  {\n    "id": "beta",\n    "nameEn": "Beta",\n    "nameRu": "Бета",\n    "roles": ["mage"]\n  }\n'
        '];\n',
        encoding='utf-8',
    )
    (root / 'data' / 'items.js').write_text(
        '"use strict";\nconst MLBB_ITEMS = [\n'
        '  {"id": "comp", "nameEn": "Comp", "nameRu": "Комп", "categories": ["defense"], "tier": 2},\n'
        '  {"id": "item-1", "nameEn": "Item One", "nameRu": "Предмет 1", "categories": ["attack"], "tier": 3},\n'
        '  {"id": "item-2", "nameEn": "Item Two", "nameRu": "Предмет 2", "categories": ["attack"], "tier": 3},\n'
        '  {"id": "item-3", "nameEn": "Item Three", "nameRu": "Предмет 3", "categories": ["defense"], "tier": 3},\n'
        '  {"id": "boot", "nameEn": "Tough Boots", "nameRu": "Сапоги", "categories": ["movement"], "tier": 3},\n'
        '];\n',
        encoding='utf-8',
    )
    return root


def make_mini_inputs():
    heroes = [
        {'slug': 'alpha', 'lanes': ['Exp']},
        {'slug': 'beta', 'lanes': ['Mid']},
    ]
    rate_row = {'winRate': 50.0, 'pickRate': 1.0, 'banRate': 2.0}
    rank_table = {'alpha': dict(rate_row), 'beta': dict(rate_row)}
    stats = {
        'rankings': {
            'measuredAt': '2026-12-07T00:00:00Z',
            'rates': dict(rank_table),
            'byRank': {rank: dict(rank_table) for rank in import_advisor.RANKS if rank != 'all'},
        },
        'counters': {
            'alpha': {'all': {'strong': [{'slug': 'beta', 'advantage': 3.0}], 'weak': []}},
            'beta': {'all': {'strong': [], 'weak': [{'slug': 'alpha', 'advantage': -2.0}]}},
        },
        'teammates': {
            'alpha': {'all': [{'slug': 'beta', 'advantage': 2.0}]},
            'beta': {'all': [{'slug': 'alpha', 'advantage': 1.0}]},
        },
        'relations': {
            'alpha': {'strongAgainst': ['beta'], 'weakAgainst': [], 'synergies': ['beta']},
            'beta': {'strongAgainst': ['alpha'], 'weakAgainst': [], 'synergies': []},
        },
        'builds': {
            'alpha': {'Exp': {'all': [{'pickRate': 0.5, 'items': ['Item One', 'Item Two', 'Item Three']}]}},
            'beta': {'Mid': {'all': [{'pickRate': 0.5, 'items': ['Item One', 'Item Two', 'Item Three']}]}},
        },
        'guides': {},
    }
    patch = {
        'version': '2.2.23',
        'released': '2026-11-11',
        'url': 'https://liquipedia.net/mobilelegends/Patch_2.2.23',
        'items': [['comp', 'Изменение компонента 2-го уровня.']],
    }
    return heroes, stats, patch


class TestImportAdvisor(unittest.TestCase):
    def test_parses_multiline_without_trailing_comma_and_allows_tier2_patch_item(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = make_mini_repo(tmp)
            heroes, stats, patch = make_mini_inputs()
            snap = import_advisor.build_snapshot(heroes, stats, REV, patch, root=root)
            self.assertEqual(snap['counters'], [['alpha', 'beta', 2.5]])
            self.assertEqual(snap['allies'], [['alpha', 'beta', 1.5]])
            # Symmetric contradiction alpha<->beta in guideCounters is excluded.
            self.assertEqual(snap['guideCounters'], [])
            self.assertEqual(snap['guideAllies'], [['alpha', 'beta']])

    def test_allies_averages_negative_reciprocal_and_excludes_zero_rounding(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = make_mini_repo(tmp)
            heroes, stats, patch = make_mini_inputs()
            # +1.5 and -1.5 average to 0.0 -> must NOT be saved as +1.5!
            stats['teammates'] = {
                'alpha': {'all': [{'slug': 'beta', 'advantage': 1.5}]},
                'beta': {'all': [{'slug': 'alpha', 'advantage': -1.5}]},
            }
            snap = import_advisor.build_snapshot(heroes, stats, REV, patch, root=root)
            self.assertEqual(snap['allies'], [])

            # Tiny positive values rounding to 0.0 must also be omitted.
            stats['teammates'] = {
                'alpha': {'all': [{'slug': 'beta', 'advantage': 0.002}]},
                'beta': {'all': [{'slug': 'alpha', 'advantage': 0.001}]},
            }
            snap = import_advisor.build_snapshot(heroes, stats, REV, patch, root=root)
            self.assertEqual(snap['allies'], [])

    def test_rejects_bad_numbers_bools_wrong_signs_and_missing_heroes(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = make_mini_repo(tmp)
            heroes, stats, patch = make_mini_inputs()
            stats['rankings']['rates']['alpha']['winRate'] = True
            with self.assertRaises(ValueError):
                import_advisor.build_snapshot(heroes, stats, REV, patch, root=root)

            heroes, stats, patch = make_mini_inputs()
            del stats['rankings']['byRank']['epic']['beta']
            with self.assertRaises(ValueError):
                import_advisor.build_snapshot(heroes, stats, REV, patch, root=root)

            heroes, stats, patch = make_mini_inputs()
            stats['counters']['alpha']['all']['strong'][0]['advantage'] = float('nan')
            with self.assertRaises(ValueError):
                import_advisor.build_snapshot(heroes, stats, REV, patch, root=root)

            heroes, stats, patch = make_mini_inputs()
            stats['counters']['beta']['all']['weak'][0]['advantage'] = 2.0
            with self.assertRaises(ValueError):
                import_advisor.build_snapshot(heroes, stats, REV, patch, root=root)

            heroes, stats, patch = make_mini_inputs()
            stats['rankings']['measuredAt'] = 'not-a-date'
            with self.assertRaises(ValueError):
                import_advisor.build_snapshot(heroes, stats, REV, patch, root=root)

    def test_filters_contradictory_guide_counter_with_negative_measurement(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = make_mini_repo(tmp)
            heroes, stats, patch = make_mini_inputs()
            stats['relations'] = {
                'alpha': {'strongAgainst': [], 'weakAgainst': ['beta'], 'synergies': []},
                'beta': {'strongAgainst': [], 'weakAgainst': [], 'synergies': []},
            }
            snap = import_advisor.build_snapshot(heroes, stats, REV, patch, root=root)
            # alpha beats beta (+2.5), so beta -> alpha guide counter is excluded.
            self.assertEqual(snap['guideCounters'], [])

    def test_preserves_commas_inside_json_strings(self):
        parsed = import_advisor.parse_js_array(
            'const X = [{"id": "a", "text": "a, ] b, }"},];\nif (module) { const y = [1]; }\n'
        )
        self.assertEqual(parsed, [{'id': 'a', 'text': 'a, ] b, }'}])


class TestImportProArchive(unittest.TestCase):
    def _sample_tournament(self):
        hero_ids = {f'h{i}' for i in range(20)}
        heroes = (
            [{'slug': f'h{i}', 'picks': 1, 'wins': 1 if i < 5 else 0, 'bans': 0} for i in range(10)]
            + [{'slug': f'h{i}', 'picks': 0, 'wins': 0, 'bans': 1} for i in range(10, 20)]
        )
        raw = {
            'tournaments': [{
                'slug': 'test-s1',
                'shortName': 'Test S1',
                'patch': '2.1.0',
                'endPatch': '2.2.0',
                'sources': [{'url': 'https://liquipedia.net/mobilelegends/Test'}],
                'games': 1,
                'startDate': '2026-08-01',
                'endDate': '2026-08-10',
                'heroes': heroes,
            }],
        }
        return raw, hero_ids

    def test_builds_valid_archive(self):
        raw, hero_ids = self._sample_tournament()
        profiles = import_pro_archive.build_archive(raw, ['test-s1'], hero_ids)
        self.assertEqual(len(profiles), 1)
        self.assertEqual(profiles[0]['patch'], '2.1.0–2.2.0')
        self.assertEqual(len(profiles[0]['stats']), 20)

    def test_rejects_missing_event_bad_totals_unknown_hero_and_http_source(self):
        raw, hero_ids = self._sample_tournament()
        with self.assertRaises(ValueError):
            import_pro_archive.build_archive(raw, ['nope'], hero_ids)

        raw, hero_ids = self._sample_tournament()
        raw['tournaments'][0]['heroes'][0]['wins'] = 0  # sum wins = 4 != 5
        with self.assertRaises(ValueError):
            import_pro_archive.build_archive(raw, ['test-s1'], hero_ids)

        raw, hero_ids = self._sample_tournament()
        raw['tournaments'][0]['heroes'][0]['slug'] = 'ghost'
        with self.assertRaises(ValueError):
            import_pro_archive.build_archive(raw, ['test-s1'], hero_ids)

        raw, hero_ids = self._sample_tournament()
        raw['tournaments'][0]['sources'][0]['url'] = 'http://insecure.example/x'
        with self.assertRaises(ValueError):
            import_pro_archive.build_archive(raw, ['test-s1'], hero_ids)

        raw, hero_ids = self._sample_tournament()
        raw['tournaments'][0]['games'] = 0
        with self.assertRaises(ValueError):
            import_pro_archive.build_archive(raw, ['test-s1'], hero_ids)


class TestVersionAssets(unittest.TestCase):
    def test_handles_nested_paths_quotes_nonhex_and_skips_external(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / 'js' / 'ui').mkdir(parents=True)
            (root / 'css').mkdir()
            (root / 'js' / 'ui' / 'app.min.js').write_text('console.log(1);', encoding='utf-8')
            (root / 'css' / 'theme.css').write_text('body{}', encoding='utf-8')
            html = (
                "<link rel='stylesheet' href='css/theme.css?v=old-tag'>\n"
                '<link rel="icon" href="data:image/svg+xml,<svg/>">\n'
                '<script src="https://example.com/lib.js"></script>\n'
                '<script defer src="js/ui/app.min.js"></script>\n'
            )
            updated, stale = version_assets.version_html(html, root=root)
            self.assertEqual([p for p, _, _ in stale], ['css/theme.css', 'js/ui/app.min.js'])
            self.assertIn('https://example.com/lib.js', updated)
            self.assertIn('data:image/svg+xml,<svg/>', updated)
            updated2, stale2 = version_assets.version_html(updated, root=root)
            self.assertEqual(updated2, updated)
            self.assertEqual(stale2, [])


if __name__ == '__main__':
    unittest.main()
