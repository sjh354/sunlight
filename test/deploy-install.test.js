import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,existsSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawnSync} from 'node:child_process';

test('cutover requires a backup after stopping and keeps secrets out of output',{skip:process.platform!=='linux'},()=>{
 const root=mkdtempSync(join(tmpdir(),'sunlight-deploy-test-'));
 const bin=join(root,'bin'),srv=join(root,'srv'),infra=join(root,'infra');
 const write=(path,text)=>writeFileSync(path,text,{mode:0o700});
 try {
  for(const p of [bin,join(srv,'data/sunlight'),join(srv,'state/releases/sunlight'),join(srv,'state/locks'),join(srv,'secrets/db'),join(srv,'backups'),join(infra,'scripts')])mkdirSync(p,{recursive:true});
  write(join(srv,'state/releases/sunlight/current.env'),'IMAGE_APP=ghcr.io/sjh354/sunlight@sha256:abc\n');
  write(join(srv,'secrets/sunlight.env'),'EXISTING=preserved\n');
  write(join(bin,'flock'),'#!/bin/sh\nexit 0\n');
  write(join(bin,'docker'),`#!/bin/sh\ncase "$*" in\n *"service inspect"*) echo 0;;\n *"cat /data/.postgres-maintenance-start"*) echo "\${MOCK_STOP}";;\n *"psql"*) echo '';;\n *"tar -C /data"*) echo archive;;\n *"import-sqlite.js"*) echo imported;;\n *"migrate-identity.js"*) echo identity;;\n *"migrate-metadata.js"*) echo metadata;;\n *"migrate-web-capture.js"*) echo web;;\n *"migrate-ink.js"*) echo ink;;\n *"migrate-ink-style.js"*) echo inkstyle;;\n *"migrate-reading-list.js"*) echo reading;;\n *"migrate-user-settings.js"*) echo usersettings;;\n *"migrate-folder-tree.js"*) echo foldertree;;\n *) exit 1;;\nesac\n`);
  write(join(bin,'systemctl'),`#!/bin/sh\ncase "$*" in\n *"-p Result"*) echo success;;\n *"-p ExecMainStartTimestamp"*) echo '2026-01-01 00:00:01 UTC';;\n *"is-active"*) echo inactive;;\n *) exit 1;;\nesac\n`);
  write(join(infra,'scripts/backup.sh'),'#!/bin/sh\nexit 0\n');
  write(join(infra,'scripts/provision-db.sh'),`#!/bin/sh\nprintf 'ownerpass' > "$SRV_ROOT/secrets/db/sunlight_migrator.password"\nprintf 'apppass' > "$SRV_ROOT/secrets/db/sunlight_app.password"\n`);
  const env={...process.env,PATH:`${bin}:${process.env.PATH}`,SRV_ROOT:srv,INFRA_ROOT:infra};
  const run=stop=>spawnSync('bash',[resolve('server/deploy/install.sh'),'a'.repeat(40)],{env:{...env,MOCK_STOP:stop},encoding:'utf8'});
  assert.notEqual(run('9999999999').status,0);
  assert.equal(readFileSync(join(srv,'secrets/sunlight.env'),'utf8'),'EXISTING=preserved\n');
  const done=run('1');assert.equal(done.status,0,done.stderr);
  assert.doesNotMatch(done.stdout+done.stderr,/ownerpass|apppass/);
  assert.match(readFileSync(join(srv,'secrets/sunlight.env'),'utf8'),/DATABASE_URL=postgresql:\/\/sunlight_app:apppass@postgres:5432\/sunlight/);
  assert.equal(existsSync(join(srv,'state/releases/sunlight/postgres-imported')),true);
  assert.equal(run('9999999999').status,0);
 }finally{rmSync(root,{recursive:true,force:true});}
});

test('catalogue migration backs up before migration and runs once',{skip:process.platform!=='linux'},()=>{
 const root=mkdtempSync(join(tmpdir(),'sunlight-catalog-deploy-'));
 const bin=join(root,'bin'),srv=join(root,'srv'),infra=join(root,'infra'),log=join(root,'actions');
 const write=(path,text)=>writeFileSync(path,text,{mode:0o700});
 try {
  for(const p of [bin,join(srv,'state/releases/sunlight'),join(srv,'secrets/db'),join(infra,'scripts')])mkdirSync(p,{recursive:true});
  write(join(srv,'state/releases/sunlight/postgres-imported'),'done');
  write(join(srv,'state/releases/sunlight/current.env'),'IMAGE_APP=ghcr.io/sjh354/sunlight@sha256:abc\n');
  write(join(srv,'secrets/db/sunlight_migrator.password'),'test-secret');
  write(join(infra,'scripts/backup.sh'),`#!/bin/sh\necho backup >> "$ACTION_LOG"\n`);
  write(join(bin,'docker'),`#!/bin/sh\necho migrate >> "$ACTION_LOG"\n`);
  const env={...process.env,PATH:`${bin}:${process.env.PATH}`,SRV_ROOT:srv,INFRA_ROOT:infra,ACTION_LOG:log};
  const run=()=>spawnSync('bash',[resolve('server/deploy/install.sh'),'a'.repeat(40)],{env,encoding:'utf8'});
  const result=run();assert.equal(result.status,0,result.stderr);assert.doesNotMatch(result.stdout+result.stderr,/test-secret/);
  // Catalogue, identity, metadata, web, ink, ink style, reading list, user settings and folder tree migrations share one backup and each runs once.
  const first='backup\n'+'migrate\n'.repeat(9);
  assert.equal(readFileSync(log,'utf8'),first);assert.equal(run().status,0);
  assert.equal(readFileSync(log,'utf8'),first);
  rmSync(join(srv,'state/releases/sunlight/metadata-v1'));assert.equal(run().status,0);
  assert.equal(readFileSync(log,'utf8'),first+'backup\nmigrate\n');
 } finally {rmSync(root,{recursive:true,force:true});}
});
