const ADDR_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const LAUNCH_STEP = 60;
const LAUNCH_SIZE = 60;
function launchWindow(createdAt) {
  if (!Number.isFinite(createdAt)) return null;
  const start = Math.ceil(createdAt / LAUNCH_STEP) * LAUNCH_STEP;
  return { start, end: start + LAUNCH_STEP * LAUNCH_SIZE, offset: Math.ceil(start - createdAt) };
}
function launchTotals(rows, start) {
  const byTime = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!Array.isArray(row) || !Number.isInteger(row[0])) continue;
    const usable = typeof row[5] === 'number' && Number.isFinite(row[5]) && row[5] >= 0;
    byTime.set(row[0], byTime.has(row[0]) || !usable ? null : row[5]);
  }
  const slots = Array.from({length: LAUNCH_SIZE}, (_, i) => byTime.get(start + i * LAUNCH_STEP));
  const totals = [15, 30, 60].map(n => slots.slice(0,n).every(x => typeof x === 'number')
    ? slots.slice(0,n).reduce((sum, v) => sum + v, 0) : null);
  const count=slots.filter(x=>typeof x==='number').length;
  let running=0;
  const series=count===LAUNCH_SIZE?slots.map(x=>(running+=x)):null;
  return {totals,count,series,values:slots.map(x=>typeof x==='number'?x:null),coverage:slots.map(x=>typeof x==='number')};
}
function lateLeadState(a,b,alreadyCents=false) {
  if(a?.length!==60 || b?.length!==60) return null;
  return a.map((v,i)=>alreadyCents?v-b[i]:Math.round(v*100)-Math.round(b[i]*100));
}
function minuteLeads(aa,bb) {
  if (aa.count !== 60 || bb.count !== 60) return null;
  const centsA=aa.cents||aa.series?.map(v=>Math.round(v*100));
  const centsB=bb.cents||bb.series?.map(v=>Math.round(v*100));
  const delta=lateLeadState(centsA,centsB,true);
  if (!delta || !delta.every(Number.isSafeInteger)) return null;
  const flips=[], counts=[0,0,0]; let previous=0;
  delta.forEach((d,i)=>{
    const sign=Math.sign(d); counts[sign+1]++;
    if (sign && previous && sign!==previous) flips.push([i+1,d]);
    if (sign) previous=sign;
  });
  return {delta,flips,counts,centsA,centsB};
}
function coverageRanges(map, wanted) {
  const ranges=[];
  for (let i=0;i<map.length;i++) {
    if(map[i]!==wanted) continue;
    const start=i+1;
    while(i+1<map.length && map[i+1]===wanted) i++;
    ranges.push(start===i+1?`${start}`:`${start}–${i+1}`);
  }
  return ranges.join(', ') || 'none';
}
const SHARE_SOURCE = 'https://www.geckoterminal.com/';
const SHARE_PREFIX = 'replay=';
const SHARE_REASONS = ['Creation time unavailable', 'Invalid provider response: missing candle list', 'First full hour not finished', 'Provider rate limited; try later', 'Launch history unavailable from this endpoint', 'History request failed; try later', 'History service could not be reached; try later', 'No readable response from the provider; cause unknown; try later'];
function packReplay(a, b, aa, bb, captured) {
  const pool = (p, x) => [p.address, String(p.rawName??p.sourceName??p.name).replace(/ \u00b7 \u2026[1-9A-HJ-NP-Za-km-z]{4,6}$/,'').replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,'').trim().slice(0,100) || '(unnamed pool)', p.createdAt ?? null, x.w?.offset ?? null, x.count ?? null,
    [0,1,2].map(i => x.totals?.[i] == null ? null : Math.round(x.totals[i]*100)/100),
    SHARE_REASONS.includes(x.note) ? x.note : null];
  const p=[pool(a,aa),pool(b,bb)];
  const cents=[aa,bb].map(x=>x.series?.map(v=>Math.round(v*100)));
  if (minuteLeads(aa,bb) && [a,b].every(x=>Number.isFinite(x.createdAt)) && [aa,bb].every(x=>Number.isInteger(x.w?.offset)) && cents.every(xs=>xs.every(x=>Number.isSafeInteger(x)&&x>=0)))
    return {v:2,n:'solana',d:captured,p,m:cents};
  const cov=[aa.coverage,bb.coverage];
  const covOK=c=>Array.isArray(c)&&c.length===60&&c.every(x=>typeof x==='boolean');
  if (cov.some(covOK)) return {v:3,n:'solana',d:captured,p,c:cov.map(c=>covOK(c)?c:null)};
  return {v:1,n:'solana',d:captured,p};
}
function encodeReplay(s) {
  return btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(s)))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
}
function decodeReplay(blob) {
  if (typeof blob !== 'string' || !/^[A-Za-z0-9_-]{1,4000}$/.test(blob)) throw new Error('Invalid snapshot format');
  const s = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(atob(blob.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0))));
  if (!s || ![1,2,3].includes(s.v) || s.n !== 'solana' || !/^20\d\d-\d\d-\d\d(?:T\d\d:\d\d:\d\d\.\d{3}Z)?$/.test(s.d) || !Number.isFinite(Date.parse(s.d)) ||
      (s.d.length === 10 ? new Date(s.d).toISOString().slice(0,10) : new Date(s.d).toISOString()) !== s.d || !Array.isArray(s.p) || s.p.length !== 2) throw new Error('Invalid snapshot metadata');
  for (const row of s.p) {
    if (!Array.isArray(row) || row.length !== 7) throw new Error('Invalid pool entry');
    const [id,name,created,offset,count,totals,note] = row;
    if (!ADDR_RE.test(typeof id === 'string' ? id : '') || typeof name !== 'string' || !name.trim() || name.length>100 || /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(name) ||
        (created !== null && (!Number.isFinite(created) || created<1.5e9 || created>4.2e9)) || (offset !== null && (!Number.isInteger(offset) || offset < 0 || offset > 60)) ||
        (created !== null && offset !== null && offset !== launchWindow(created).offset) || (count !== null && (!Number.isInteger(count) || count < 0 || count > 60)) ||
        (note !== null && (!SHARE_REASONS.includes(note) || count !== null)) || !Array.isArray(totals) || totals.length !== 3 ||
        totals.some((x,i)=>x !== null && (!Number.isFinite(x) || x<0 || x>1e15 || count < (i+1)*15 || (i>0 && (totals[i-1] === null || x<totals[i-1])))) ||
        (count === 60 && totals[2] === null)) throw new Error('Invalid snapshot values');
  }
  if (s.p[0][0] === s.p[1][0]) throw new Error('Invalid pair');
  if (s.v === 3) {
    if (!Array.isArray(s.c) || s.c.length!==2 || !s.c.some(x=>x!==null) || !s.c.every((c,i)=>{
      if (c===null) return true;
      return Array.isArray(c) && c.length===60 && c.every(x=>typeof x==='boolean') &&
        c.filter(Boolean).length===s.p[i][4] &&
        [15,30,60].every((n,k)=>c.slice(0,n).every(Boolean)===(s.p[i][5][k]!==null));
    })) throw new Error('Invalid coverage data');
    return {v:3,n:'solana',d:s.d,p:s.p,c:s.c};
  }
  if (s.v === 2) {
    if (!Array.isArray(s.m) || s.m.length!==2 || !s.m.every((xs,i)=>
      s.p[i][4]===60 && Number.isFinite(s.p[i][2]) && Number.isInteger(s.p[i][3]) &&
      Array.isArray(xs) && xs.length===60 && xs.every((x,j)=>Number.isSafeInteger(x) && x>=0 && (j===0 || x>=xs[j-1])) &&
      [14,29,59].every((j,k)=>Math.round(s.p[i][5][k]*100)===xs[j])
    )) throw new Error('Invalid minute data');
    return {v:2,n:'solana',d:s.d,p:s.p,m:s.m};
  }
  return {v:1,n:'solana',d:s.d,p:s.p};
}
// Original, deterministic demonstration. No provider data was used.
const FULL_RECORDED = (() => {
  const A=[], B=[];
  let a=0;
  for(let m=1;m<=60;m++) {
    a+=76000+((m*7919)%19000);
    const margin=m<17 ? 390*m : m<25 ? -700-510*(m-17) : m<37 ? 500+220*(m-25) : -560-575*(m-37);
    A.push(a);B.push(a-margin);
  }
  const row=(i,name,x)=>[i.repeat(32),name,1577836800+(i==='1'?0:3600),0,60,[14,29,59].map(j=>x[j]/100),null];
  return {v:2,n:'solana',d:'2020-01-01',p:[row('1','Demo Pool A',A),row('2','Demo Pool B',B)],m:[A,B]};
})();
function isFullRecorded(s) {
  return s.v===2 && s.d===FULL_RECORDED.d && JSON.stringify(s.p)===JSON.stringify(FULL_RECORDED.p) && JSON.stringify(s.m)===JSON.stringify(FULL_RECORDED.m);
}
function distinctPoolName(name){return name;}
