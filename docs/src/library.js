const SAVED_PAIRS_KEY = 'solscope:saved-comparisons';
const REFERENCE_KEY = 'solscope:reference-pool';
function poolId(x) { return typeof x==='string' && ADDR_RE.test(x); }
function safeLabel(s) { return String(s).replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,'').trim().slice(0,100) || '(unnamed pool)'; }
function cleanSaved(x) {
  if (!x || !poolId(x.a) || !poolId(x.b) || x.a===x.b || typeof x.an!=='string' || typeof x.bn!=='string' ||
      typeof x.at!=='string' || x.at.length>24 || !Number.isFinite(Date.parse(x.at))) return null;
  try {
    const snapshot=x.snapshot==null?null:decodeReplay(encodeReplay(x.snapshot));
    if(snapshot && !isFullRecorded(snapshot)) return null;
    if(snapshot && (snapshot.p[0][0]!==x.a || snapshot.p[1][0]!==x.b)) return null;
    return {a:x.a,b:x.b,an:safeLabel(x.an),bn:safeLabel(x.bn),at:x.at,snapshot,note:typeof x.note==='string'?x.note.slice(0,240):''};
  } catch (_) { return null; }
}
function readSavedPairs() {
  try { const rows=JSON.parse(localStorage.getItem(SAVED_PAIRS_KEY)||'[]');return Array.isArray(rows)?rows.map(cleanSaved).filter(Boolean).slice(0,5):[]; }
  catch (_) { return []; }
}
function savedKey(x) { return x.a+'|'+x.b+'|'+(x.snapshot?encodeReplay(x.snapshot):'live'); }
function writeSaved(rows) { localStorage.setItem(SAVED_PAIRS_KEY,JSON.stringify(rows)); }
function saveComparison(a,b,snapshot) {
  const item=cleanSaved({a:a.address,b:b.address,an:a.name,bn:b.name,at:new Date().toISOString(),snapshot});
  if(!item) throw Error('Invalid comparison');
  const rows=readSavedPairs(), existing=rows.find(x=>savedKey(x)===savedKey(item));
  if(existing) item.note=existing.note;
  if(!existing && rows.length>=5) return false;
  writeSaved([item,...rows.filter(x=>savedKey(x)!==savedKey(item))]);
  renderSavedPairs(); return true;
}
