import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as ethers from 'ethers';
import Ganache from 'ganache';
import {artifact} from '../compile.mjs';
const campaign=new Function(readFileSync(new URL('./lab.js',import.meta.url),'utf8')+';return campaign')();
for(const confirmed of [true,false])test('Browser campaign with delivery confirmation '+confirmed,async t=>{
  const log=[];
  const run=await campaign(Ganache,ethers,artifact,row=>log.push(row));
  t.after(()=>run.close());
  await run.challenge();
  assert.deepEqual(log.filter(r=>r.blocked).map(r=>r.reason),["already used","holder confirmation pending"]);
  assert.deepEqual(log.at(-1).values,[90,10,0,0]);
  await run.finish(confirmed);
  assert.deepEqual(log.at(-1).values,confirmed?[0,0,10,90]:[0,0,0,100]);
  assert.equal(new Set(log.map(r=>r.hash)).size,log.length);
});
