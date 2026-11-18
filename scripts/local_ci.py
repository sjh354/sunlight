#!/usr/bin/env python3
"""격리된 커밋 스냅샷을 검사하고 서명된 결과와 운영 이미지를 게시한다."""
import argparse
import base64
from contextlib import contextmanager
from datetime import datetime, timezone
import fcntl
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import tarfile
import tempfile
import time
import uuid
from ci_common import KEYS, POLICY, SCHEMA, Registry, canonical, command, git, openssl, policy_digest, sha, source_digest, verify_envelope

ROOT = Path(__file__).resolve().parents[1]
KEY_DIR = Path.home() / '.config/sunlight/local-ci'

def docker(*args, **kwargs):
    return command(['docker', *map(str, args)], **kwargs)

def native_platform():
    arch = docker('info', '--format', '{{.Architecture}}', capture_output=True).stdout.decode().strip()
    return 'linux/' + {'aarch64': 'arm64', 'x86_64': 'amd64'}.get(arch, arch)

def init_key(_):
    KEY_DIR.mkdir(parents=True, exist_ok=True, mode=0o700)
    key = KEY_DIR / 'key.pem'
    if not key.exists():
        command([openssl(), 'genpkey', '-algorithm', 'ED25519', '-out', str(key)], capture_output=True)
        key.chmod(0o600)
        command([openssl(), 'pkey', '-in', str(key), '-pubout', '-out', str(KEY_DIR / 'public.pem')], capture_output=True)
    public = (KEY_DIR / 'public.pem').read_text()
    key_id = sha(public.encode()).split(':')[1][:16]
    path = ROOT / KEYS
    keys = json.loads(path.read_text()); keys[key_id] = public
    path.write_text(json.dumps(keys, indent=2) + '\n')
    print(f'PC 공개 키 등록: {key_id}. 개인 키는 로컬에만 보관합니다.')
def verify_snapshot(root, commit, destination):
    for entry in git(root, 'ls-tree', '-rz', '--full-tree', commit).split(b'\0'):
        if not entry:
            continue
        metadata, name = entry.split(b'\t', 1)
        mode, kind, oid = metadata.split()
        path = destination / os.fsdecode(name)
        if kind != b'blob' or path.is_symlink() or not path.is_file():
            raise RuntimeError('스냅샷 파일이 커밋과 다릅니다: ' + os.fsdecode(name))
        data = path.read_bytes()
        algorithm = hashlib.sha1 if len(oid) == 40 else hashlib.sha256
        actual = algorithm(f'blob {len(data)}\0'.encode() + data).hexdigest().encode()
        if actual != oid or bool(path.stat().st_mode & 0o111) != (mode == b'100755'):
            raise RuntimeError('검사 중 소스가 변경됐습니다: ' + os.fsdecode(name))


def snapshot(root, commit, destination):
    data = git(root, 'archive', '--format=tar', commit)
    with tarfile.open(fileobj=io.BytesIO(data)) as archive:
        for member in archive:
            relative = Path(member.name)
            if relative.is_absolute() or '..' in relative.parts or not (member.isfile() or member.isdir()):
                raise RuntimeError('지원하지 않는 스냅샷 경로입니다.')
            target = destination / relative
            if member.isdir():
                target.mkdir(parents=True, exist_ok=True)
            else:
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(archive.extractfile(member).read())
                target.chmod(0o755 if member.mode & 0o111 else 0o644)
    verify_snapshot(root, commit, destination)


@contextmanager
def database(policy, network):
    name = 'sunlight-ci-db-' + uuid.uuid4().hex[:12]
    docker('run', '-d', '--name', name, '--platform', native_platform(), '--network', network,
           '--memory=512m', '--cpus=1', '--tmpfs', '/var/lib/postgresql/data:rw,size=512m',
           '-e', 'POSTGRES_PASSWORD=isolated-test-only', '-e', 'POSTGRES_DB=postgres',
           policy['toolchain']['postgres_image'], capture_output=True)
    try:
        for _ in range(60):
            if subprocess.run(['docker', 'exec', name, 'pg_isready', '-U', 'postgres'], capture_output=True, timeout=15).returncode == 0:
                break
            time.sleep(1)
        else:
            raise RuntimeError('격리 테스트 DB 준비 시간이 초과됐습니다.')
        yield f'postgresql://postgres:isolated-test-only@{name}:5432/postgres'
    finally:
        docker('rm', '-f', name, capture_output=True)

@contextmanager
def registry_login():
    token = os.environ.get('GH_TOKEN') or command(['gh', 'auth', 'token'], capture_output=True).stdout.decode().strip()
    host = os.environ.get('DOCKER_HOST') or docker('context', 'inspect', '--format', '{{.Endpoints.docker.Host}}', capture_output=True).stdout.decode().strip()
    previous = {name: os.environ.get(name) for name in ('DOCKER_CONFIG', 'DOCKER_HOST')}
    with tempfile.TemporaryDirectory(prefix='sunlight-ci-auth-') as directory:
        os.environ.update(DOCKER_CONFIG=directory, DOCKER_HOST=host)
        try:
            docker('login', 'ghcr.io', '-u', 'sjh354', '--password-stdin', input=token.encode(), capture_output=True)
            yield
        finally:
            for name, value in previous.items():
                if value is None: os.environ.pop(name, None)
                else: os.environ[name] = value

def publish(result, source, policy, directory):
    key = KEY_DIR / 'key.pem'; public = (KEY_DIR / 'public.pem').read_text()
    result['key_id'] = sha(public.encode()).split(':')[1][:16]
    if result['key_id'] not in json.loads((source / KEYS).read_text()):
        raise RuntimeError('이 PC의 공개 키가 검사한 커밋에 없습니다.')
    for name, local in list(result['artifacts'].items()):
        actual = docker('image', 'inspect', local, '--format', '{{.Id}}', capture_output=True).stdout.decode().strip()
        if actual != result['local_image_ids'][name]: raise RuntimeError('검사 후 이미지가 바뀌었습니다.')
        docker('push', local)
        digests = json.loads(docker('image', 'inspect', local, '--format', '{{json .RepoDigests}}', capture_output=True).stdout)
        result['artifacts'][name] = next(ref for ref in digests if ref.startswith(policy['images'][name] + '@'))
    (directory / 'payload.json').write_bytes(canonical(result))
    command([openssl(), 'pkeyutl', '-sign', '-inkey', str(key), '-rawin', '-in', str(directory / 'payload.json'), '-out', str(directory / 'signature')], capture_output=True)
    envelope = {'payload': result, 'signature': base64.b64encode((directory / 'signature').read_bytes()).decode()}
    verify_envelope(envelope, source, result['source_digest'])
    (directory / 'statement.json').write_bytes(canonical(envelope))
    print('완료 기록 게시: ' + Registry(policy['attestations'], push=True).publish(envelope))

def run(args):
    docker('buildx', 'version', capture_output=True)
    if git(ROOT, 'status', '--porcelain').strip(): raise RuntimeError('먼저 변경 사항을 커밋하세요.')
    node_version=command(['node','--version'],capture_output=True).stdout.decode().strip()
    if int(node_version.lstrip('v').split('.')[0])<24: raise RuntimeError('브라우저 검사는 Node.js 24 이상이 필요합니다.')
    commit = git(ROOT, 'rev-parse', 'HEAD').decode().strip(); digest = source_digest(ROOT, commit)
    policy = json.loads((ROOT / POLICY).read_text())
    if args.publish and not (KEY_DIR / 'key.pem').exists(): raise RuntimeError('먼저 ./scripts/ci.sh init-key를 실행하세요.')
    directory = ROOT / 'build/local-ci' / digest.split(':')[1]; directory.mkdir(parents=True, exist_ok=True)
    with (ROOT / 'build/local-ci/run.lock').open('w') as lock:
        try: fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError: raise RuntimeError('다른 로컬 CI가 실행 중입니다.') from None
        result = {'schema':SCHEMA,'repository':policy['repository'],'commit_sha':commit,
                  'source_digest':digest,'policy_digest':policy_digest(ROOT),'toolchain':policy['toolchain'],
                  'created_at':datetime.now(timezone.utc).isoformat(),'runner':socket.gethostname(),'browser_node':node_version,'checks':{},'artifacts':{}}
        with tempfile.TemporaryDirectory(prefix='source-', dir=directory) as temporary:
            source = Path(temporary); snapshot(ROOT, commit, source)
            # Browser tests run on the Mac with Chromium's sandbox enabled; no production environment is passed.
            with tempfile.TemporaryDirectory(prefix='browser-', dir=directory) as browser_dir:
                browser_source=Path(browser_dir);snapshot(ROOT,commit,browser_source)
                env={key:os.environ[key] for key in ('PATH','HOME','USER','TMPDIR') if key in os.environ};env['CI']='1'
                command(['npm','ci'],cwd=browser_source,env=env)
                command(['npx','playwright','install','chromium'],cwd=browser_source,env=env)
                command(['node','--test','test/pdf-reader.browser.test.js','test/web-capture.browser.test.js'],cwd=browser_source,env=env)
                verify_snapshot(ROOT,commit,browser_source)
            tool = 'sunlight-ci-test:' + sha((source / 'scripts/ci/Dockerfile').read_bytes()+canonical(policy['toolchain'])+native_platform().encode()).split(':')[1][:20]
            docker('buildx','build','--load','--platform',native_platform(),'--build-arg','NODE_IMAGE='+policy['toolchain']['node_image'],'-t',tool,'-f',source/'scripts/ci/Dockerfile',source/'scripts/ci')
            network='sunlight-ci-'+uuid.uuid4().hex[:12]; docker('network','create',network,capture_output=True)
            try:
                with database(policy,network) as url:
                    # 호스트 사용자로 실행해야 컨테이너가 만든 node_modules·dist를 정리 단계에서 지울 수 있다(Linux Docker).
                    docker('run','--rm','--network',network,'--memory=3g','--cpus=2','--user',f'{os.getuid()}:{os.getgid()}','-e','HOME=/tmp',
                           '-v',f'{source}:/workspace','-w','/workspace','-e','SUNLIGHT_TEST_POSTGRES='+url,'-e','SUNLIGHT_AI=false',tool,'bash','-ec',
                           "npm ci; node --test --test-skip-pattern='^(PDF selection|library (title|cards)|citation preview|region explanation|graph pinch|web capture (extension|translation|structure)|narrowing a wide page|user page|reader reopens|a newly imported paper|graph keeps|details panel keywords|papers added while|folder tree expands|reader paper info uses|a saved right notes panel|a folder lists its child folders|unfiled papers show a dashed folder suggestion|link collection adds pasted lines|the folder column header accepts|summary keywords jump|library pages through|paper tone and brightness|shared paper link)' ; python3 test/test_local_ci.py; python3 test/resolve-arxiv-identities.test.py; python3 test/resolve-arxiv-doi.test.py; npm run build")
                    result['checks']['tests']='passed'
                    image=policy['images']['app']+':source-'+digest.split(':')[1]
                    docker('buildx','build','--load','--provenance=false','--platform',policy['toolchain']['platform'],
                           '--label','io.sunlight.ci.source='+digest,'-t',image,source)
                    # Initialize a clean database for the runtime image, separate from the test databases.
                    admin='sunlight-ci-create-'+uuid.uuid4().hex[:12]
                    docker('run','--rm','--name',admin,'--network',network,'-e','PGPASSWORD=isolated-test-only',policy['toolchain']['postgres_image'],'createdb','-h',url.split('@')[1].split(':')[0],'-U','postgres','sunlight_runtime')
                    runtime_url=url.rsplit('/',1)[0]+'/sunlight_runtime'
                    docker('run','--rm','--network',network,'-e','DATABASE_URL='+runtime_url,image,'node','server/db/init.js')
                    app='sunlight-ci-app-'+uuid.uuid4().hex[:12]
                    docker('run','-d','--name',app,'--network',network,'-e','DATABASE_URL='+runtime_url,'-e','SUNLIGHT_AI=false',image,capture_output=True)
                    try:
                        for _ in range(30):
                            probe=subprocess.run(['docker','exec',app,'node','-e',"fetch('http://127.0.0.1:3001/api/auth/session').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"],capture_output=True,timeout=15)
                            if probe.returncode==0: break
                            time.sleep(1)
                        else: raise RuntimeError('운영 이미지 HTTP 검사가 실패했습니다.')
                    finally: docker('rm','-f',app,capture_output=True)
                    result['checks']['image']='passed';result['artifacts']['app']=image
            finally: docker('network','rm',network,capture_output=True)
            result['local_image_ids']={name:docker('image','inspect',ref,'--format','{{.Id}}',capture_output=True).stdout.decode().strip() for name,ref in result['artifacts'].items()}
            verify_snapshot(ROOT,commit,source)
            (directory/'result.json').write_bytes(canonical(result))
            if args.publish:
                with registry_login(): publish(result,source,policy,directory)
    print(f'로컬 CI 완료: {directory}')

def publish_existing(_):
    if git(ROOT,'status','--porcelain').strip(): raise RuntimeError('먼저 변경 사항을 커밋하세요.')
    digest=source_digest(ROOT);directory=ROOT/'build/local-ci'/digest.split(':')[1]
    result=json.loads((directory/'result.json').read_text());policy=json.loads((ROOT/POLICY).read_text())
    if result['source_digest']!=digest or result['policy_digest']!=policy_digest(ROOT) or result['checks']!={n:'passed' for n in policy['checks']}:
        raise RuntimeError('현재 소스의 전체 검사 결과가 없습니다.')
    with registry_login(): publish(result,ROOT,policy,directory)

def main():
    parser=argparse.ArgumentParser(description=__doc__);sub=parser.add_subparsers(dest='action',required=True)
    sub.add_parser('init-key');sub.add_parser('publish');run_parser=sub.add_parser('run');run_parser.add_argument('--publish',action='store_true')
    args=parser.parse_args();{'init-key':init_key,'publish':publish_existing,'run':run}[args.action](args)

if __name__=='__main__':
    try: main()
    except (RuntimeError,ValueError,KeyError,OSError,subprocess.TimeoutExpired) as error:
        print(f'ERROR: {error}',file=sys.stderr);sys.exit(1)
