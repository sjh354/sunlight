#!/usr/bin/env python3
"""Resolve remaining identities only when the arXiv and OpenAlex DOI agree."""
import collections
import json
import re
import sys
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET

NS = {'atom': 'http://www.w3.org/2005/Atom', 'arxiv': 'http://arxiv.org/schemas/atom'}


def doi(value):
    return re.sub(r'^https?://(?:dx\.)?doi\.org/', '', str(value or ''), flags=re.I).strip().lower()


def apply_matches(rows, matches):
    pending = [r for r in rows if not r.get('verified_arxiv_id') and r.get('doi')]
    known = {r['verified_arxiv_id'] for r in rows if r.get('verified_arxiv_id')}
    proposals = {}
    for row in pending:
        candidates = [ident for ident in row['arxiv_ids'] if matches.get(ident) and matches[ident] == doi(row['doi'])]
        if len(candidates) == 1 and candidates[0] not in known:
            proposals[row['openalex_id']] = candidates[0]
    counts = collections.Counter(proposals.values())
    for row in rows:
        ident = proposals.get(row['openalex_id'])
        if ident and counts[ident] == 1:
            row['verified_arxiv_id'] = ident
            row['identity_status'] = 'verified_doi'
    return rows


def main():
    if len(sys.argv) != 3:
        raise SystemExit('Usage: resolve-arxiv-doi.py reviewed.jsonl output.jsonl')
    with open(sys.argv[1], encoding='utf-8') as f:
        rows = [json.loads(line) for line in f if line.strip()]
    pending = [r for r in rows if not r.get('verified_arxiv_id') and r.get('doi')]
    ids = sorted({ident for r in pending for ident in r['arxiv_ids']})
    matches = {}
    for start in range(0, len(ids), 100):
        if start:
            time.sleep(3)
        params = urllib.parse.urlencode({'id_list': ','.join(ids[start:start + 100]), 'max_results': 100})
        request = urllib.request.Request('https://export.arxiv.org/api/query?' + params,
                                         headers={'User-Agent': 'Sunlight/1.0 (arXiv DOI audit)'})
        with urllib.request.urlopen(request, timeout=45) as response:
            feed = ET.parse(response)
        for entry in feed.findall('atom:entry', NS):
            ident = re.sub(r'v\d+$', '', entry.findtext('atom:id', '', NS).rsplit('/abs/', 1)[-1], flags=re.I).lower()
            matches[ident] = doi(entry.findtext('arxiv:doi', '', NS))
    if len(matches) != len(ids):
        raise SystemExit(f'Incomplete arXiv response: {len(matches)}/{len(ids)}')
    apply_matches(rows, matches)
    with open(sys.argv[2], 'x', encoding='utf-8') as f:
        for row in rows:
            f.write(json.dumps(row, ensure_ascii=False) + '\n')
    print('DOI verified:', sum(r['identity_status'] == 'verified_doi' for r in rows),
          'remaining:', sum(not r.get('verified_arxiv_id') for r in rows))


if __name__ == '__main__':
    main()
