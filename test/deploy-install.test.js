import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,existsSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawnSync} from 'node:child_process';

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
  const migrations=['catalog-v4','identity-v1','metadata-v1','web-capture-v2','ink-v1','ink-style-v1','reading-list-v1','user-settings-v1','folder-tree-v1','folder-suggestion-v1','saved-link-v1','folder-background-v1','folder-suggestion-status-v1','summary-keyword-v1','folder-suggestion-dismissed-drop-v1'];
  const first='backup\n'+'migrate\n'.repeat(migrations.length);
  assert.equal(readFileSync(log,'utf8'),first);assert.equal(run().status,0);
  assert.equal(readFileSync(log,'utf8'),first);
  rmSync(join(srv,'state/releases/sunlight/metadata-v1'));assert.equal(run().status,0);
  assert.equal(readFileSync(log,'utf8'),first+'backup\nmigrate\n');
 } finally {rmSync(root,{recursive:true,force:true});}
});
