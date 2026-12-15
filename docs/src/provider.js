const GT_BASE = 'https://api.geckoterminal.com/api/v2';
const CG_BASE = 'https://api.coingecko.com/api/v3';
const LOW_LIQ_USD = 1000;
const CACHE_TTL_MS = 10 * 60 * 1000;
const REFRESH_MS = 180 * 1000;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const lastFetchKind = {};
const lastFetchFailed = {};
const lastFetch = {}; // cacheKey -> ms timestamp of the data actually shown

function srcNote(id, source, keys) {
  const el = document.getElementById(id);
  if (!el) return;
  let ts = null;
  for (const k of keys) {
    if (lastFetch[k]) ts = ts===null?lastFetch[k]:Math.min(ts,lastFetch[k]);
  }
  const age = ts ? Math.max(0, Math.round((Date.now() - ts) / 1000)) : null;
  const cached = keys.some(k=>lastFetchKind[k]==='cache');
  const stale = ts && Date.now() - ts > CACHE_TTL_MS;
  el.textContent = age == null
    ? `Source: ${source}`
    : `Source: ${source} · oldest client fetch ${age < 60 ? age + 's' : Math.round(age / 60) + 'min'} ago${cached ? stale?' (older browser cache)':' (recent browser cache)' : ' (provider response)'} · upstream data timestamp not supplied`;
}

const viewCache=new Map();
function readCache(cacheKey) {
  const cached=viewCache.get(cacheKey);
  if(cached && Date.now()-cached.ts<CACHE_TTL_MS)return cached.data;
  viewCache.delete(cacheKey);return null;
}

const hostCooldown = new Map();
const hostPauseReason = new Map();
const manualResumeHosts = new Set();
const PAUSE_KEY='solscope:provider-pause';
function restoreProviderPauses(){
  try{for(const [host,end,reason] of JSON.parse(localStorage.getItem(PAUSE_KEY)||'[]')){
    if(![new URL(GT_BASE).origin,new URL(CG_BASE).origin].includes(host)||!Number.isFinite(end)||end<=Date.now())continue;
    if((hostCooldown.get(host)||0)>=end)continue;
    hostCooldown.set(host,end);hostPauseReason.set(host,reason==='opaque'?'opaque':'rate');
    if(reason==='opaque')manualResumeHosts.add(host);
  }}catch(_){}
}
restoreProviderPauses();
const OPAQUE_MESSAGE='No readable response from the provider; cause unknown';
function providerPause(host, duration, reason){
  const active=hostCooldown.get(host)>Date.now();
  if(reason==='rate'||!active||hostPauseReason.get(host)!=='rate')hostPauseReason.set(host,reason);
  hostCooldown.set(host,Math.max(hostCooldown.get(host)||0,Date.now()+duration));
  try{localStorage.setItem(PAUSE_KEY,JSON.stringify([...hostCooldown].filter(([,end])=>end>Date.now()).map(([h,end])=>[h,end,hostPauseReason.get(h)])));}catch(_){}
  if(typeof document!=='undefined'&&typeof CustomEvent!=='undefined')document.dispatchEvent?.(new CustomEvent('solscope:provider-pause',{detail:{host}}));
}
function unreadableProvider(host){
  manualResumeHosts.add(host);
  providerPause(host,15000,'opaque');
  return new Error(OPAQUE_MESSAGE, {cause:'opaque'});
}
async function providerFetch(url,opts={}) {
  const host=new URL(url).origin;
  if ((hostCooldown.get(host)||0)>Date.now()) {
    if(hostPauseReason.get(host)==='opaque')throw new Error(OPAQUE_MESSAGE+' (retry pause)',{cause:'opaque'});
    throw Error('HTTP 429 (provider cooldown)');
  }
  let res;
  try {res=await fetch(url,{signal:AbortSignal.timeout(6000),headers:{Accept:'application/json'},...opts});}
  catch(e){if(e?.name==='TypeError'||e?.name==='TimeoutError'||e?.name==='AbortError')throw unreadableProvider(host);throw e;}
  if(res.status===0)throw unreadableProvider(host);
  if(res.status===429){
    const retry=res.headers?.get('Retry-After');const seconds=Number(retry);
    const delay=retry && Number.isFinite(seconds)?seconds*1000:retry?Date.parse(retry)-Date.now():60000;
    providerPause(host,Math.max(1000,Number.isFinite(delay)?delay:60000),'rate');
  }else if(res.ok&&!((hostCooldown.get(host)||0)>Date.now()))manualResumeHosts.delete(host);
  return res;
}
async function fetchJSON(url,interactive=false,fresh=false) {
  const key='solscope:'+url;
  const cached=fresh?null:readCache(key);
  lastFetchFailed[key]=false;
  const mark=()=>{try {lastFetch[key]=viewCache.get(key).ts;lastFetchKind[key]='cache';} catch (_) {delete lastFetch[key];}};
  if(cached){mark();return cached;}
  try {
    const res=await providerFetch(url,{cache:'no-store'});
    if(!res.ok) throw Error('HTTP '+res.status);
    const data=await res.json();const ts=Date.now();lastFetch[key]=ts;lastFetchKind[key]='network';
    try {viewCache.set(key,{ts,data});} catch (_) {}
    return data;
  }catch(e){
    delete lastFetch[key];throw e;
  }
}

async function fetchLaunch(pool, fresh=false) {
  const w = launchWindow(pool.createdAt);
  if (!w) return {note:'Creation time unavailable'};
  if (Date.now() / 1000 < w.end) return {w, note:'First full hour not finished'};
  const url = `${GT_BASE}/networks/solana/pools/${pool.address}/ohlcv/minute?aggregate=1&before_timestamp=${w.end-1}&limit=60&currency=usd&include_empty_intervals=true`;
  // An on-demand fetch per pool, no automatic retries that compete with the dashboard.
  const key = 'solscope:launch:' + url;
  let attemptedAt=null;
  try {
    const cached = fresh ? null : readCache(key);
    if (cached) return {w, ...launchTotals(cached, w.start), cached:true,fetchedAt:viewCache.get(key).ts};
    attemptedAt=Date.now();
    const res = await providerFetch(url, {cache:'no-store'});
    if (res.status === 429) return {w,attemptedAt,note:'Provider rate limited; try later',cause:'rate'};
    if ([401,403,404].includes(res.status)) return {w,attemptedAt,note:'Launch history unavailable from this endpoint'};
    if (!res.ok) return {w,attemptedAt,note:'History request failed; try later'};
    const j = await res.json(), rows = j.data?.attributes?.ohlcv_list;
    if(!Array.isArray(rows))return {w,attemptedAt,note:'Invalid provider response: missing candle list',cause:'format'};
    const fetchedAt=Date.now();
    const values = launchTotals(rows, w.start);
    if (!fresh && values.count === LAUNCH_SIZE) {
      try { viewCache.set(key,{ts:Date.now(),data:rows}); } catch (_) {}
    }
    return {w,attemptedAt,...values,fetchedAt};
  } catch (e) { if(e.cause==='opaque')return {w,attemptedAt,note:OPAQUE_MESSAGE+'; try later',cause:'opaque'};return e.message.includes('429')?{w,attemptedAt,note:'Provider rate limited; try later',cause:'rate'}:{w,attemptedAt,note:'History service could not be reached; try later'}; }
}
