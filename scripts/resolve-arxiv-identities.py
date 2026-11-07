#!/usr/bin/env python3
"""Resolve ambiguous OpenAlex/arXiv links conservatively against arXiv metadata."""
import json
import collections
import re
import sys
import time
import unicodedata
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET

NS = {"atom": "http://www.w3.org/2005/Atom"}


def normalized_title(value):
    return ''.join(c for c in unicodedata.normalize('NFKC', value).casefold() if c.isalnum())


def resolve(row, titles):
    matches = [ident for ident in row['arxiv_ids']
               if titles.get(ident) and normalized_title(titles[ident]) == normalized_title(row['title'])]
    return {**row, 'verified_arxiv_id': matches[0] if len(matches) == 1 else None,
            'identity_status': 'verified_title' if len(matches) == 1 else 'unresolved',
            'arxiv_titles': {ident: titles.get(ident) for ident in row['arxiv_ids']}}


def main():
    if len(sys.argv) != 3:
        raise SystemExit('Usage: resolve-arxiv-identities.py prepared.jsonl audit.jsonl')
    with open(sys.argv[1], encoding='utf-8') as source:
        rows = [json.loads(line) for line in source if line.strip()]
    if rows and all('identity_status' in row for row in rows):
        results = rows
    else:
        results = fetch_and_resolve(rows)
    counts = collections.Counter(row['verified_arxiv_id'] for row in results if row['verified_arxiv_id'])
    for row in results:
        if row['verified_arxiv_id'] and counts[row['verified_arxiv_id']] > 1:
            row['verified_arxiv_id'] = None
            row['identity_status'] = 'duplicate_arxiv_id'
    with open(sys.argv[2], 'x', encoding='utf-8') as output:
        for row in results:
            output.write(json.dumps(row, ensure_ascii=False) + '\n')
    print('verified:', sum(row['verified_arxiv_id'] is not None for row in results),
          'unresolved:', sum(row['verified_arxiv_id'] is None for row in results))


def fetch_and_resolve(rows):
    ids = sorted({ident for row in rows for ident in row['arxiv_ids']})
    titles = {}
    for start in range(0, len(ids), 100):
        if start:
            time.sleep(3)
        query = urllib.parse.urlencode({'id_list': ','.join(ids[start:start + 100]), 'max_results': 100})
        request = urllib.request.Request('https://export.arxiv.org/api/query?' + query,
                                         headers={'User-Agent': 'Sunlight/1.0 (arXiv identity audit)'})
        with urllib.request.urlopen(request, timeout=45) as response:
            feed = ET.parse(response)
        for entry in feed.findall('atom:entry', NS):
            url = entry.findtext('atom:id', '', NS)
            ident = re.sub(r'v\d+$', '', url.rsplit('/abs/', 1)[-1], flags=re.I).lower()
            title = ' '.join(entry.findtext('atom:title', '', NS).split())
            if ident in ids and title:
                titles[ident] = title
    if len(titles) != len(ids):
        raise SystemExit(f'Incomplete arXiv response: {len(titles)}/{len(ids)}')
    return [resolve(row, titles) for row in rows]


if __name__ == '__main__':
    main()
