#!/usr/bin/env python3
"""Actions에서는 SDK 설치·테스트·빌드 없이 게시된 완료 기록만 확인한다."""
import argparse
import json
import logging
import os
from pathlib import Path
import sys
from ci_common import POLICY, Registry, source_digest, verify_envelope


def main():
    logging.basicConfig(level=logging.INFO, format='%(levelname)s: %(message)s')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--commit', default='HEAD')
    parser.add_argument('--promote', help='검증된 이미지를 이 main SHA로 재태깅 (재빌드 없음)')
    parser.add_argument('--root', type=Path, default=Path(__file__).resolve().parents[1])
    args = parser.parse_args()
    root = args.root
    policy = json.loads((root / POLICY).read_text())
    digest = source_digest(root, args.commit)
    envelope = Registry(policy['attestations']).envelope(digest)
    payload = verify_envelope(envelope, root, digest)
    if args.promote:
        for ref in payload['artifacts'].values():
            Registry(ref.split('@')[0], push=True).promote(ref, args.promote)
    output = os.environ.get('GITHUB_OUTPUT')
    if output:
        with open(output, 'a') as handle:
            for name, ref in payload['artifacts'].items():
                handle.write(f'{name}={ref}\n')
    print(f'로컬 CI 완료 확인: {digest} (PC: {payload["key_id"]})')


if __name__ == '__main__':
    try:
        main()
    except (RuntimeError, ValueError, KeyError, OSError) as error:
        print(f'ERROR: {error}\n해당 소스에서 ./scripts/ci.sh run --publish 를 실행한 뒤 Actions를 재실행하세요.', file=sys.stderr)
        sys.exit(1)
