const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const ctx=vm.createContext({Intl,TextEncoder,TextDecoder,atob,btoa,AbortSignal,URL,document:{getElementById(){return null},addEventListener(){},createElement:()=>({innerHTML:''})}});
for(const file of ['src/replay-core.js','src/provider.js','src/library.js','app.js']) vm.runInContext(fs.readFileSync(new URL('../'+file,'file://'+__filename),'utf8'),ctx,{filename:file});
const a={address:'1'.repeat(32),name:'Alpha',createdAt:1797093540};const b={address:'2'.repeat(32),name:'Beta',createdAt:1797093540};
const w=ctx.launchWindow(a.createdAt);
const calc=(v)=>({...ctx.launchTotals(Array.from({length:60},(_,i)=>[w.start+i*60,0,0,0,0,v(i+1)]),w.start),w});
const aa=calc(i=>i===1?10:i===8?30:i===16?10:0);
const bb=calc(i=>i===4?10:i===5?20:i===14?15:0);
const date='2026-12-13';
const v2=()=>ctx.packReplay(a,b,aa,bb,date);
const into=x=>JSON.parse(JSON.stringify(x));
test('reversals bridge ties; ties do not create new leaders; first non-tie is not a reversal',()=>{
 const x=into(ctx.minuteLeads(aa,bb));assert.deepEqual(x.flips,[[5,-2000],[8,1000],[14,-500],[16,500]]);assert.equal(x.counts[1],1);
});
test('only complete, valid series may produce a v2 finding; v1 stays decodable',()=>{
 const s=v2();assert.equal(s.v,2);assert.deepEqual(into(ctx.decodeReplay(ctx.encodeReplay(s))),into(s));
 for (const bad of [{...aa,count:59},{...aa,series:null}]) {const x=ctx.packReplay(a,b,bad,bb,date);assert.equal(x.v,3);}
 const rows=Array.from({length:17},(_,i)=>[w.start+i*60,0,0,0,0,i===0?10:0]);
 const sparse=()=>({...ctx.launchTotals(rows,w.start),w});
 const s3=ctx.packReplay(a,b,sparse(),sparse(),date);
 assert.equal(s3.v,3);assert.deepEqual(into(ctx.decodeReplay(ctx.encodeReplay(s3))),into(s3));
 const tampered=into(s3);tampered.c[0][17]=true;assert.throws(()=>ctx.decodeReplay(ctx.encodeReplay(tampered)),/Invalid coverage data/);
 assert.equal(ctx.packReplay(a,b,{...sparse(),coverage:null},{...sparse(),coverage:null},date).v,1);
 const oneSide=ctx.packReplay(a,b,sparse(),{w,note:'Provider rate limited; try later',cause:'rate'},date);
 assert.equal(oneSide.v,3);assert.equal(oneSide.c[1],null);assert.equal(oneSide.p[1][4],null);
 assert.deepEqual(into(ctx.decodeReplay(ctx.encodeReplay(oneSide))),into(oneSide));
 const badNull=into(oneSide);badNull.c=[null,null];assert.throws(()=>ctx.decodeReplay(ctx.encodeReplay(badNull)),/Invalid coverage data/);
 const legacy=into(s);delete legacy.m;legacy.v=1;assert.equal(ctx.decodeReplay(ctx.encodeReplay(legacy)).v,1);
});
test('reject inconsistent, decreasing or non-integer snapshots',()=>{
 for (const edit of [s=>s.m[0][14]++,s=>s.m[0][2]=0,s=>s.m[0][4]=1000.5,s=>s.m[0].pop()]) {const s=into(v2());edit(s);assert.throws(()=>ctx.decodeReplay(ctx.encodeReplay(s)),/Invalid minute data/);}
});
test('synthetic offline file has no provider links and rejects other snapshots',()=>{
 const s=vm.runInContext('FULL_RECORDED',ctx);
 const html=ctx.snapshotHTML(s);
 assert.match(html,/SYNTHETIC EXAMPLE/);
 assert.doesNotMatch(html,/https?:/);
 assert.throws(()=>ctx.snapshotHTML(v2()),/Only the synthetic example/);
 assert.equal(ctx.isFullRecorded(ctx.decodeReplay(ctx.encodeReplay(s))),true);
 assert.equal(ctx.isFullRecorded(v2()),false);
 for(const id of ['finding-body','exact-totals','provenance']) assert.ok(html.includes(`id="${id}"`)&&html.includes(`href="#${id}"`));
});
test('coverage keeps explicit zeros, excludes duplicates, and does not fill gaps',()=>{
 const rows=Array.from({length:15},(_,i)=>[w.start+i*60,0,0,0,0,0]);
 rows.push([w.start+20*60,0,0,0,0,'invalid'],[w.start+20*60,0,0,0,0,11],[w.start+23*60,0,0,0,0,13]);
 const result=ctx.launchTotals(rows,w.start);
 assert.equal(result.count,16);assert.equal(result.totals[0],0);assert.equal(result.totals[1],null);
 assert.equal(ctx.coverageRanges(result.coverage,true),'1–15, 24');
 assert.equal(ctx.coverageRanges(result.coverage,false),'16–23, 25–60');
 assert.match(ctx.sparsePanel(a,b,aa,result),/not a volume ranking/);
 assert.match(ctx.sparsePanel(a,b,aa,{...result,coverage:null},true),/exact shared span is unavailable/);
 const missingFirst=ctx.launchTotals(rows.filter(x=>x[0]!==w.start),w.start);
 assert.match(ctx.sparsePanel(a,b,result,missingFirst,true),/No shared start/);
 assert.match(ctx.sparsePanel(a,b,result,result,true),/through minute 15.*Minute 16 is the first gap in either pool/);
 assert.match(ctx.launchGuide(a,b,aa,result),/Not ranked/);
});
test('provider cooldown is isolated by host and does not retry a throttled request',async()=>{
 vm.runInContext('hostCooldown.clear()',ctx);
 let requests=[];
 ctx.fetch=async url=>{requests.push(url);return url.includes('geckoterminal')?{status:429,ok:false,headers:{get:()=>null}}:{status:200,ok:true,json:async()=>({ok:true})};};
 await assert.rejects(ctx.fetchJSON('https://api.geckoterminal.com/api/v2/test'),/429/);
 await assert.rejects(ctx.fetchJSON('https://api.geckoterminal.com/api/v2/test2'),/cooldown/);
 assert.deepEqual(await ctx.fetchJSON('https://api.coingecko.com/api/v3/test'),{ok:true});
 assert.equal(requests.length,2);
});
test('sender keeps provider-stated zero distinct from absent fields, and refuses a different pool',async()=>{
 vm.runInContext('hostCooldown.clear()',ctx);
 ctx.fetch=async()=>({status:200,ok:true,json:async()=>({data:{id:'solana_'+a.address,attributes:{pool_created_at:'2026-12-12T01:00:00Z',reserve_in_usd:'0',transactions:{h24:{buys:0}}}}})});
 const pool=await ctx.loadPool(a.address);assert.equal(pool.liq,0);assert.equal(pool.vol24,null);assert.equal(pool.txns24,null);
 await assert.rejects(ctx.loadPool(b.address),/identity mismatch/);
});
test('new-pool page with rows but no usable records does not contribute a source-age key',async()=>{
 vm.runInContext('hostCooldown.clear()',ctx);
 ctx.setTimeout=setTimeout;
 ctx.fetch=async url=>({ok:true,status:200,json:async()=>({data:url.endsWith('=1')?Array.from({length:20},()=>({attributes:{pool_created_at:'2026-12-12T22:00:00Z'}})):[{attributes:{pool_created_at:'2026-12-12T22:00:00Z',reserve_in_usd:'0'}}]})});
 const info=await ctx.loadNewPools();
 assert.equal(info.returned,21);assert.equal(info.pools.length,1);assert.equal(info.keys.length,1);assert.match(info.keys[0],/page=2$/);
});
