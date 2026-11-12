import base64
import copy
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import ci_common as ci
import local_ci

ROOT = Path(__file__).resolve().parents[1]


class LocalCiTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        (self.root / '.github').mkdir()
        self.policy = json.loads((ROOT / ci.POLICY).read_text())
        (self.root / ci.POLICY).write_text(json.dumps(self.policy))
        ci.command([ci.openssl(), 'genpkey', '-algorithm', 'ED25519', '-out', str(self.root / 'key')], capture_output=True)
        public = ci.command([ci.openssl(), 'pkey', '-in', str(self.root / 'key'), '-pubout'], capture_output=True).stdout.decode()
        (self.root / ci.KEYS).write_text(json.dumps({'test-pc': public}))
        self.payload = {'schema': 'sunlight-ci/v1', 'repository': self.policy['repository'],
                        'source_digest': ci.sha(b'source'), 'policy_digest': ci.policy_digest(self.root),
                        'toolchain': self.policy['toolchain'], 'key_id': 'test-pc',
                        'checks': {name: 'passed' for name in self.policy['checks']},
                        'artifacts': {name: ref + '@sha256:' + 'a' * 64 for name, ref in self.policy['images'].items()}}

    def signed(self, payload=None):
        payload = self.payload if payload is None else payload
        (self.root / 'payload').write_bytes(ci.canonical(payload))
        result = ci.command([ci.openssl(), 'pkeyutl', '-sign', '-inkey', str(self.root / 'key'),
                             '-rawin', '-in', str(self.root / 'payload')], capture_output=True)
        return {'payload': copy.deepcopy(payload), 'signature': base64.b64encode(result.stdout).decode()}

    def verify(self, envelope):
        return ci.verify_envelope(envelope, self.root, self.payload['source_digest'])


    def test_registered_pc_and_old_timestamp_are_accepted_without_expiry(self):
        self.payload['created_at'] = '2020-01-01T00:00:00Z'
        self.assertEqual(self.verify(self.signed()), self.payload)

    def test_tampering_and_unknown_pc_are_rejected(self):
        envelope = self.signed()
        envelope['payload']['checks']['app'] = 'failed'
        with self.assertRaises(RuntimeError):
            self.verify(envelope)
        self.payload['key_id'] = 'other-pc'
        with self.assertRaisesRegex(RuntimeError, '등록되지'):
            self.verify(self.signed())

    def test_signed_wrong_source_policy_toolchain_or_missing_checks_are_rejected(self):
        for field, value in [('source_digest', ci.sha(b'other')), ('policy_digest', ci.sha(b'policy')),
                             ('toolchain', {}), ('checks', {'flutter': 'passed'}), ('artifacts', {})]:
            with self.subTest(field=field):
                payload = dict(self.payload, **{field: value})
                with self.assertRaises(RuntimeError):
                    self.verify(self.signed(payload))

    def test_other_registry_and_mutable_image_tags_are_rejected(self):
        for ref in ['ghcr.io/other/api@sha256:' + 'a' * 64, self.policy['images']['app'] + ':latest']:
            payload = copy.deepcopy(self.payload)
            payload['artifacts']['app'] = ref
            with self.assertRaises(RuntimeError):
                self.verify(self.signed(payload))

    def git(self, *args):
        return ci.git(self.root, *args).decode().strip()

    def commit(self, message='test'):
        self.git('add', '.')
        self.git('-c', 'user.name=CI', '-c', 'user.email=ci@example.test', 'commit', '-qm', message)

    def test_commit_metadata_is_ignored_but_content_and_mode_change_digest(self):
        self.git('init', '-q')
        self.commit()
        original = ci.source_digest(self.root)
        self.git('-c', 'user.name=CI', '-c', 'user.email=ci@example.test', 'commit', '--allow-empty', '-qm', 'new SHA')
        self.assertEqual(original, ci.source_digest(self.root))
        script = self.root / 'run.sh'
        script.write_text('true\n')
        self.commit()
        changed = ci.source_digest(self.root)
        self.assertNotEqual(original, changed)
        script.chmod(0o755)
        self.commit()
        self.assertNotEqual(changed, ci.source_digest(self.root))

    def test_planning_documents_do_not_change_digest(self):
        self.git('init', '-q')
        self.commit()
        original = ci.source_digest(self.root)
        (self.root / 'planning').mkdir()
        (self.root / 'planning/screens.md').write_text('screen\n')
        self.commit()
        self.assertEqual(original, ci.source_digest(self.root))
        (self.root / 'src/planning').mkdir(parents=True)
        (self.root / 'src/planning/view.js').write_text('code\n')
        self.commit()
        self.assertNotEqual(original, ci.source_digest(self.root))

    def test_snapshot_excludes_uncommitted_files_and_detects_mutation(self):
        self.git('init', '-q')
        self.commit()
        (self.root / 'untracked').write_text('private')
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory)
            local_ci.snapshot(self.root, 'HEAD', target)
            self.assertFalse((target / 'untracked').exists())
            (target / ci.POLICY).write_text('{}')
            with self.assertRaisesRegex(RuntimeError, '소스가 변경'):
                local_ci.verify_snapshot(self.root, 'HEAD', target)


    def test_oci_record_checks_manifest_and_blob_digests(self):
        envelope = self.signed()
        blob = ci.canonical(envelope)
        descriptor = {'digest': ci.sha(blob), 'size': len(blob), 'mediaType': ci.ARTIFACT}
        manifest = ci.canonical({'artifactType': ci.ARTIFACT, 'layers': [descriptor]})
        registry = object.__new__(ci.Registry)
        responses = [(manifest, {'Docker-Content-Digest': ci.sha(manifest)}), (blob, {})]
        with patch.object(registry, 'request', side_effect=responses):
            self.assertEqual(registry.envelope(self.payload['source_digest']), envelope)
        for responses in [[(manifest, {'Docker-Content-Digest': ci.sha(b'wrong')})],
                          [(manifest, {'Docker-Content-Digest': ci.sha(manifest)}), (blob + b' ', {})]]:
            with patch.object(registry, 'request', side_effect=responses), self.assertRaises(RuntimeError):
                registry.envelope(self.payload['source_digest'])

    def test_registry_redirect_does_not_forward_credentials_to_blob_host(self):
        import urllib.request
        request = urllib.request.Request('https://ghcr.io/v2/example/blobs/hash',
                                         headers={'Authorization': 'Bearer private'})
        redirected = ci.RegistryRedirect().redirect_request(request, None, 302, '', {},
                                                            'https://blob.example.test/data')
        self.assertFalse(redirected.has_header('Authorization'))

    def test_promote_preserves_manifest_bytes_without_rebuild(self):
        body = b'{"schemaVersion":2,"layers":[]}'
        registry = object.__new__(ci.Registry)
        with patch.object(registry, 'request', side_effect=[(body, {'Content-Type': ci.MEDIA}), (b'', {})]) as request:
            registry.promote('ghcr.io/example/image@' + ci.sha(body), 'a' * 40)
            self.assertEqual(request.call_args.args[:3], ('manifests/' + 'a' * 40, body, 'PUT'))


if __name__ == '__main__':
    unittest.main()
