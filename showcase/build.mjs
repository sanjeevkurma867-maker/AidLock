import {readFileSync, writeFileSync, copyFileSync, mkdirSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {landing} from '../judge/package.mjs';
import assert from 'node:assert/strict';
const output = 'site-output';
execFileSync(process.execPath,['check-demo.mjs','--match-pitch','--package'],{stdio:'inherit'});
const runs=JSON.parse(readFileSync('pitch-output/runs.json','utf8'));
const timelines=runs.map(r=>r.timeline);
const outcomes=timelines.map((rows,i)=>{
  const [available,reserved,paid,refund]=rows.at(-1).values;
  assert.deepEqual([available,reserved,paid,refund],i?['0','0','0','100']:['0','0','10','90']);
  const transfer=rows.find(r=>r.title===(i?'Full refund completed':'Payment released'));
  assert.ok(transfer.ok && Number.isSafeInteger(transfer.block));
  return {paid,refund,block:transfer.block};
});
const html=landing(readFileSync('showcase/index.html','utf8'),timelines)
  .replace('__OUTCOMES__',JSON.stringify(outcomes));
mkdirSync(output, {recursive:true});
execFileSync('unzip',['-oq','judge-output/AidLock-Judge-Demo.zip','-d',output+'/demo']);
for(const ext of ['mp4','srt'])copyFileSync('pitch-output/AidLock-Pitch.'+ext,output+'/AidLock-Pitch.'+ext);
copyFileSync('pitch-output/poster.jpg',output+'/poster.jpg');
writeFileSync(output+'/index.html',html);
writeFileSync(output+'/.nojekyll','');

const {artifact}=await import('../compile.mjs');
const styles=html.split('<style>')[1].split('</style>')[0];
const lab=readFileSync('showcase/lab.html','utf8')
  .replace('__STYLE__',()=>styles).replace('__ARTIFACT__',()=>JSON.stringify(artifact));
writeFileSync(output+'/lab.html',lab);
copyFileSync('showcase/lab.js',output+'/lab.js');
for(const file of ['ganache.min.js','ganache.min.js.LICENSE.txt'])
  copyFileSync('node_modules/ganache/dist/web/'+file,output+'/'+file);
copyFileSync('node_modules/ganache/LICENSE',output+'/ganache-LICENSE.txt');
