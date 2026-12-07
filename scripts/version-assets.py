#!/usr/bin/env python3
"""Give each local entry-point asset a cache key derived from its contents."""
import argparse
from hashlib import sha256
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
ENTRY = ROOT / 'index.html'
ASSET = re.compile(r'(<(?:script|link)\b[^>]*?\b(?:src|href)=")((?:js/|data/)[\w-]+\.js|styles\.css)(?:\?v=[0-9a-f]+)?(")')


def version(match):
    prefix, path, quote = match.groups()
    digest = sha256((ROOT / path).read_bytes()).hexdigest()[:12]
    return f'{prefix}{path}?v={digest}{quote}'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true')
    text = ENTRY.read_text(encoding='utf-8')
    updated = ASSET.sub(version, text)
    if parser.parse_args().check:
        if updated != text:
            parser.error('Обновите версии ресурсов: python3 scripts/version-assets.py')
    else:
        ENTRY.write_text(updated, encoding='utf-8')


if __name__ == '__main__':
    main()
