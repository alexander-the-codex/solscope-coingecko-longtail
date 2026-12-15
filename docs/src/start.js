// Browser-only entry point; separate from reusable rendering and replay logic.
function startSolScope(){
try {localStorage.removeItem('CG_DEMO_KEY');} catch (_) {}
setInterval(()=>{for(const key of viewCache.keys())readCache(key);},60_000);
const clearLocal=document.getElementById('clear-local');
clearLocal.addEventListener('click',()=>{
  if(clearLocal.dataset.confirm!=='yes'){clearLocal.dataset.confirm='yes';clearLocal.textContent='Confirm: clear local SolScope data';return;}
  try {
    Object.keys(localStorage).filter(k=>k.startsWith('solscope:')||k==='CG_DEMO_KEY').forEach(k=>localStorage.removeItem(k));
    clearLocal.dataset.confirm='';clearLocal.textContent='Clear SolScope data on this browser';renderSavedPairs();
    viewCache.clear();
    document.getElementById('desk-reference').textContent='No reference pool pinned.';
    document.getElementById('desk-results').replaceChildren();
    document.getElementById('pin-reference').textContent='Pin Pool A as reference';
    document.getElementById('clear-local-status').textContent='Saved pairs, notes, reference and cache cleared. New lookups can create a new cache.';
  } catch (_) {document.getElementById('clear-local-status').textContent='Browser storage could not be cleared.';}
});
wirePoolChecker();
wireDesk();
renderSavedPairs();
if (new URLSearchParams(location.search).get('replay')==='recorded' && !location.hash) {
  history.replaceState(null,'',fullRecordedURL());
}
const currentHash=location.hash;
window.addEventListener('hashchange',()=>{const h=location.hash.slice(1); const reserved=x=>/^(replay|a|b)(?:=|&|$)/.test(x); if(location.hash!==currentHash && (reserved(h)||reserved(currentHash.slice(1)))) location.reload();});
document.querySelector('.skip-link').addEventListener('click',e=>{
  e.preventDefault();
  let target=document.getElementById(e.currentTarget.hash.slice(1));
  if(!target){const result=document.getElementById('pool-result');target=result?.querySelector('h1,h2,h3,.error-box')||document.getElementById('main-title');}
  if(target){if(target.tabIndex<0)target.tabIndex=-1;target.focus({preventScroll:true});target.scrollIntoView({block:'start'});}
});
document.querySelectorAll('a[href="#pool-input"],a[href="./#pool-input"]').forEach(a=>a.addEventListener('click',e=>{
  if(!document.body.classList.contains('replay-recipient')){e.preventDefault();document.getElementById('pool-input').focus();}
}));
if (!openShared()) {
  document.querySelectorAll('.ticker, .header-stats').forEach(el=>{el.hidden=false;});
  setInterval(()=>refresh(true), REFRESH_MS);
  setInterval(updateTrendingAge, 15000);
  if(location.hash==='#pool-input') document.getElementById('pool-input').focus();
  if(location.hash==='#stat-cards') document.getElementById('stat-cards').focus();
  refresh();
}

document.documentElement.dataset.solscopeReady='true';

}

const legalGate=document.getElementById('visitor-gate');
const liveApp=document.getElementById('live-app');
const TERMS_VERSION='solscope:visitor-agreement:2026-12';
function enterLive(){
  legalGate.hidden=true;
  liveApp.hidden=false;
  startSolScope();
}
function acceptedHere(){
  try{return sessionStorage.getItem(TERMS_VERSION)==='accepted';}catch(_){return false;}
}
document.getElementById('leave-live').addEventListener('click',()=>{
  try{sessionStorage.removeItem(TERMS_VERSION);}catch(_){}
  location.reload();
});
const agreeLive=document.getElementById('agree-live');
if(acceptedHere()) enterLive();
else agreeLive.addEventListener('click',()=>{
  try{sessionStorage.setItem(TERMS_VERSION,'accepted');}catch(_){}
  enterLive();
  if(!location.hash)document.getElementById('main-title')?.focus();
},{once:true});

agreeLive.disabled=false;
document.documentElement.dataset.visitorGateReady='true';
