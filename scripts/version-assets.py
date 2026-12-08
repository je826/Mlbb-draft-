#!/usr/bin/env python3
"""Give each local entry-point asset a cache key derived from its contents."""
import argparse
from hashlib import sha256
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
ENTRY = ROOT / 'index.html'
ASSET = re.compile(
    r'(<(?:script|link)\b[^>]*?\b(?:src|href)=)(["\'])'
    r'(?!https?:|//|data:)((?:js|data)/[\w./-]+\.js|[\w./-]+\.css)'
    r'(?:\?v=[^"\'&]*)?\2'
)


def version_html(text, root=ROOT):
    """Rewrite local asset URLs with SHA-256 content hashes and list changed paths."""
    stale = []

    def replace(match):
        prefix, quote, rel_path = match.groups()
        target = root / rel_path
        if not target.is_file():
            raise FileNotFoundError(f'Локальный ресурс не найден: {rel_path}')
        digest = sha256(target.read_bytes()).hexdigest()[:12]
        rewritten = f'{prefix}{quote}{rel_path}?v={digest}{quote}'
        if rewritten != match.group(0):
            stale.append((rel_path, match.group(0), digest))
        return rewritten

    updated = ASSET.sub(replace, text)
    return updated, stale


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true')
    parser.add_argument('--entry', type=Path, default=ENTRY)
    args = parser.parse_args()
    text = args.entry.read_text(encoding='utf-8')
    updated, stale = version_html(text, root=args.entry.parent)
    if args.check:
        if stale:
            items = ', '.join(f'{path} (ожидается v={digest})' for path, _, digest in stale)
            parser.error(f'Обновите версии ресурсов: python3 scripts/version-assets.py\nУстарели: {items}')
    else:
        args.entry.write_text(updated, encoding='utf-8')


if __name__ == '__main__':
    main()
