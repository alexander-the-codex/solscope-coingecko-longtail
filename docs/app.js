/* SolScope - a live snapshot of Solana's token-launch landscape.
   Data: CoinGecko API (market data) + GeckoTerminal API (CoinGecko onchain API, Solana network).
   The browser uses public endpoints only; no credential is read or sent. */

/* All API data is untrusted input: escape before injecting into HTML. */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const fmtUSD = (n) => {
  if (n == null || isNaN(n)) return '-';
  if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
  if (n >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
  if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
  return '$' + n.toFixed(0);
};
const pct = (n) => (n == null || isNaN(n)) ? '-' : (n >= 0 ? '+' : '') + n.toFixed(1) + '%';
const median = (arr) => {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const ageHours = (iso) => typeof iso==='string' && Date.parse(iso)<=Date.now() ? (Date.now()-Date.parse(iso))/36e5 : NaN;
const numeric = x => (typeof x==='number'||(typeof x==='string'&&x.trim()))&&Number.isFinite(Number(x))?Number(x):null;
const nonnegative = x => {const n=numeric(x);return n!=null&&n>=0?n:null;};
const fmtAge = (h) => !Number.isFinite(h) ? 'n/a' : h < 1 ? Math.round(h * 60) + 'm' : h < 48 ? Math.round(h) + 'h' : Math.round(h / 24) + 'd';

/* ---------- generic count-histogram SVG ---------- */
function histoSVG(rows, colorFor, description='Distribution') {
  // rows: [{label, count, sub}]
  const W = 1000, H = 250, padL = 44, padB = 42, padT = 26;
  const plotW = W - padL - 20, plotH = H - padT - padB;
  const maxC = Math.max(...rows.map(r => r.count), 1);
  const barW = plotW / rows.length * 0.55;
  let bars = '', labels = '', axis = '';
  rows.forEach((r, i) => {
    const x = padL + (plotW / rows.length) * i + (plotW / rows.length - barW) / 2;
    const h = plotH * (r.count / maxC);
    const y = padT + plotH - h;
    bars += `<rect x="${x}" y="${y}" width="${barW}" height="${Math.max(h, r.count ? 3 : 0)}" rx="6" fill="${colorFor(i, r)}" opacity="0.9"><title>${esc(r.label)}: ${r.count}</title></rect>`;
    bars += `<text x="${x + barW / 2}" y="${y - 8}" text-anchor="middle" fill="#d7e0ea" font-size="15" font-weight="700">${r.count}</text>`;
    labels += `<text x="${x + barW / 2}" y="${H - 22}" text-anchor="middle" fill="#7d8a99" font-size="13">${esc(r.label)}</text>`;
    if (r.sub) labels += `<text x="${x + barW / 2}" y="${H - 7}" text-anchor="middle" fill="#55606c" font-size="11">${esc(r.sub)}</text>`;
  });
  for (let g = 0; g <= 4; g++) {
    const y = padT + plotH - (plotH * g / 4);
    axis += `<line x1="${padL}" y1="${y}" x2="${W - 20}" y2="${y}" stroke="#1e2630" stroke-width="1"/>`;
    axis += `<text x="${padL - 8}" y="${y + 4}" text-anchor="end" fill="#55606c" font-size="11">${Math.round(maxC * g / 4)}</text>`;
  }
  return `<svg viewBox="0 0 ${W} ${H}" aria-hidden="true" focusable="false">${axis}${bars}${labels}</svg><details class="histogram-values"><summary>${esc(description)}: counts by range</summary><ul>${rows.map(r=>`<li>${esc(r.label)}${r.sub?` (${esc(r.sub)})`:""}: ${r.count}</li>`).join("")}</ul></details>`;
}

function narrativeSVG(cats) {
  const W = 1000, rowH = 40, padL = 210, padR = 90, padT = 10;
  const H = padT * 2 + cats.length * rowH;
  const maxAbs = Math.max(...cats.map(c => Math.abs(c.chg)), 5) * 1.15;
  const zeroX = padL + (W - padL - padR) / 2;
  const scale = (W - padL - padR) / 2 / maxAbs;
  let out = `<line x1="${zeroX}" y1="${padT}" x2="${zeroX}" y2="${H - padT}" stroke="#2c3745" stroke-width="1"/>`;
  cats.forEach((c, i) => {
    const y = padT + i * rowH + 6;
    const w = Math.abs(c.chg) * scale;
    const x = c.chg >= 0 ? zeroX : zeroX - w;
    const color = c.chg >= 0 ? '#14f195' : '#ff5c5c';
    out += `<text x="${padL - 12}" y="${y + 16}" text-anchor="end" fill="#d7e0ea" font-size="13">${esc(c.name)}</text>`;
    out += `<rect x="${x}" y="${y}" width="${Math.max(w, 1.5)}" height="${rowH - 14}" rx="4" fill="${color}" opacity="0.85"><title>${esc(c.name)}: ${pct(c.chg)}</title></rect>`;
    const tx = c.chg >= 0 ? x + w + 8 : x - 8;
    const anchor = c.chg >= 0 ? 'start' : 'end';
    out += `<text x="${tx}" y="${y + 16}" text-anchor="${anchor}" fill="${color}" font-size="13" font-weight="700">${pct(c.chg)}</text>`;
  });
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Sector snapshot">${out}</svg>`;
}

/* ---------- data loaders ---------- */
async function loadNewPools(fresh=false) {
  const pools=[]; let returned=0; const started=Date.now(); let pages=0,requested=0; const keys=[];let partial=false,partialReason=null;
  for (let p = 1; p <= 3; p++) {
    if (p > 1 && Date.now()-started>6500){partial=true;partialReason='time budget reached';break;}
    if (p > 1) await sleep(700); // stay well under GeckoTerminal's free rate limit
    try {
      const url=`${GT_BASE}/networks/solana/new_pools?page=${p}`;requested++;
      const j = await fetchJSON(url,false,fresh);
      const rows = j.data || []; pages++;
      if (!rows.length) break;
      returned+=rows.length;
      const usable=rows.map(d=>({name:d.attributes?.name,ageH:ageHours(d.attributes?.pool_created_at),liq:nonnegative(d.attributes?.reserve_in_usd),vol24:nonnegative(d.attributes?.volume_usd?.h24)})).filter(r=>Number.isFinite(r.ageH)&&r.liq!=null);
      if(usable.length){keys.push('solscope:'+url);pools.push(...usable);}
      if (rows.length < 20) break;
    } catch (e) {
      if (returned) {partial=true;partialReason=String(e.message).includes('429')?'provider rate limited the next page':'the next page could not be loaded';break;}
      throw e;
    }
  }
  return {pools,pages,requested,keys,partial,partialReason,returned};
}

const TREND_URL=`${GT_BASE}/networks/solana/trending_pools?include=dex`;
const TREND_KEY='solscope:'+TREND_URL;
async function loadTrending(fresh=false) {return trendingRows(await fetchJSON(TREND_URL,false,fresh));}
function trendingRows(j) {
  if(!j || !Array.isArray(j.data)) return [];
  const included = Array.isArray(j.included)?j.included:[];
  const dexName = (id) => {
    const inc = included.find(x => x.type === 'dex' && x.id === id);
    return inc ? (inc.attributes?.name || id.replace(/^solana_/, '')) : (id || '').replace(/^solana_/, '');
  };
  return j.data.filter(d=>d?.attributes&&typeof d.attributes.name==='string').slice(0,10).map(d => ({
    name: distinctPoolName(d.attributes.name,d.attributes.address),
    rawName: d.attributes.name,
    address: d.attributes.address || '',
    dex: dexName(d.relationships?.dex?.data?.id),
    chg24: numeric(d.attributes.price_change_percentage?.h24),
    liq: nonnegative(d.attributes.reserve_in_usd),
    vol24: nonnegative(d.attributes.volume_usd?.h24),
    ageH: ageHours(d.attributes.pool_created_at),
  }));
}

/* Global sectors (worldwide market caps, not Solana-only) that Solana
   traders commonly watch. Shown as global figures, labelled as such. */
const WATCHED_SECTORS = new Set([
  'solana-ecosystem', 'solana-meme-coins', 'meme-token', 'depin', 'artificial-intelligence',
  'real-world-assets-rwa', 'payment-solutions', 'decentralized-finance-defi', 'gaming',
  'solana-payments', 'ai-meme-coins', 'decentralized-science-desci',
]);

async function loadSectors(fresh=false) {
  const j = await fetchJSON(`${CG_BASE}/coins/categories`,false,fresh);
  return (j || [])
    .filter(c => WATCHED_SECTORS.has(c.id) && c.market_cap > 0)
    .map(c => ({ name: c.name, chg: c.market_cap_change_24h ?? 0, mcap: c.market_cap }))
    .sort((a, b) => b.mcap - a.mcap)
    .slice(0, 8);
}

async function loadSolanaTokens(fresh=false) {
  const j = await fetchJSON(`${CG_BASE}/coins/markets?vs_currency=usd&category=solana-ecosystem&order=market_cap_desc&per_page=250&page=1&sparkline=false`,false,fresh);
  return (j || []).map(c => ({
    symbol: (c.symbol || '').toUpperCase(),
    name: c.name,
    mcap: c.market_cap || 0,
    athChg: c.ath_change_percentage,
  })).filter(c => c.mcap > 0 && typeof c.athChg === 'number');
}

/* ---------- interactive pool checker ---------- */
let lastFreshLiqs = [];
let lastFreshLiqsAt = 0;
let freshReadyResolve;
const freshReady = new Promise(r => { freshReadyResolve = r; });

function matchingPoolRecord(data,address){
  return data?.id===`solana_${address}` && (data.attributes?.address==null || data.attributes.address===address);
}
const mismatchedPoolAddresses=new Set();
const mismatchError=()=>new Error('pool identity mismatch');
const isPoolMismatch=error=>error?.message==='pool identity mismatch';
async function loadPool(address) {
  if(mismatchedPoolAddresses.has(address))throw mismatchError();
  const url = `${GT_BASE}/networks/solana/pools/${address}`;
  const response=await providerFetch(url,{cache:'no-store'});
  if(!response.ok) throw Error('HTTP '+response.status);
  const j=await response.json(), fetchedAt=Date.now();
  const included = j.included || [];
  const dexRel = j.data?.relationships?.dex?.data?.id;
  const inc = included.find(x => x.type === 'dex' && x.id === dexRel);
  const a = j.data?.attributes || {};
  if (!matchingPoolRecord(j.data,address)){mismatchedPoolAddresses.add(address);throw mismatchError();}
  const created=Date.parse(a.pool_created_at);const valid=Number.isFinite(created) && created<=fetchedAt;
  const buys=nonnegative(a.transactions?.h24?.buys), sells=nonnegative(a.transactions?.h24?.sells);
  return {
    name: distinctPoolName(a.name||'(unnamed pool)',address), sourceName:a.name||'(unnamed pool)',
    dex: inc ? (inc.attributes?.name || '') : (dexRel || '').replace(/^solana_/, ''),
    fetchedAt,
    address,
    createdAt: valid ? created/1000 : null,
    ageH: valid ? (fetchedAt-created)/36e5 : NaN,
    liq: nonnegative(a.reserve_in_usd),
    vol1: nonnegative(a.volume_usd?.h1),
    vol6: nonnegative(a.volume_usd?.h6),
    vol24: nonnegative(a.volume_usd?.h24),
    chg24: numeric(a.price_change_percentage?.h24),
    buys24: buys, sells24: sells, txns24: buys!=null&&sells!=null?buys+sells:null,
  };
}

/* Derived metrics. turnover = trailing-24h volume per USD of liquidity (capital activity).
   buyShare = share of trailing-24h trades that were buys. */
const turnover = (p) => p.liq > 0 && p.vol24!=null ? p.vol24 / p.liq : null;
const buyShare = (p) => p.txns24 > 0 ? p.buys24 / p.txns24 * 100 : null;

let payoffPool = null;
function payoffVerdict(p) {
  if (p.liq==null || !lastFreshLiqs.length) return '';
  const at=lastFreshLiqsAt?new Date(lastFreshLiqsAt).toISOString().slice(0,16).replace('T',' ')+' UTC':'an unknown time';
  if (lastFreshLiqs.length < 10)
    return `This browser’s newest-pools snapshot from ${at} holds only ${lastFreshLiqs.length} pool${lastFreshLiqs.length===1?'':'s'} — too few for a meaningful liquidity ranking, so none is shown.`;
  const below = lastFreshLiqs.filter(l => l.liq < p.liq).length;
  const share = Math.round(below / lastFreshLiqs.length * 100);
  return `In this browser’s newest-pools snapshot from ${at}, it held more liquidity than <b>${share}%</b> of the ${lastFreshLiqs.length} pools in that snapshot (cross-section at that moment, not a forecast).`;
}
function updatePayoffVerdict() {
  const box = document.querySelector('#pool-result .payoff');
  if (!box || !payoffPool || !box.contains(document.querySelector('#pool-result .payoff-grid'))) return;
  const text = payoffVerdict(payoffPool);
  let el = box.querySelector('.verdict');
  if (!text) { el?.remove(); return; }
  if (!el) { el = document.createElement('p'); el.className = 'verdict'; box.querySelector('.mnote').after(el); }
  if (el.innerHTML !== text) el.innerHTML = text;
}
function renderPayoff(p) {
  payoffPool = p;
  const verdict = payoffVerdict(p);
  document.getElementById('pool-result').innerHTML = `
    <div class="payoff">
      <h3>${esc(p.name)} <span class="badge">${esc(p.dex || 'unknown DEX')}</span></h3>
      <div class="payoff-grid">
        <div class="kv"><div class="k">Liquidity</div><div class="v">${fmtUSD(p.liq)}</div></div>
        <div class="kv"><div class="k">Age</div><div class="v">${fmtAge(p.ageH)}</div></div>
        <div class="kv"><div class="k">24h volume</div><div class="v">${fmtUSD(p.vol24)}</div></div>
        <div class="kv"><div class="k">24h trades</div><div class="v">${p.txns24?.toLocaleString('en-US') ?? 'n/a'}</div></div>
        <div class="kv"><div class="k">24h price</div><div class="v ${p.chg24 >= 0 ? 'pos' : 'neg'}">${pct(p.chg24)}</div></div>
        <div class="kv"><div class="k">Turnover</div><div class="v">${fmtTurnover(turnover(p))}</div></div>
        <div class="kv"><div class="k">Buy share</div><div class="v">${buyShare(p) == null ? '-' : buyShare(p).toFixed(0) + '%'}</div></div>
      </div>
      <p class="mnote">On-chain data provided by GeckoTerminal · pool data fetched ${p.fetchedAt?new Date(p.fetchedAt).toISOString().slice(0,16).replace('T',' ')+' UTC':'at an unknown time'}. Turnover: trailing-24h volume per USD of liquidity. Buy share: share of trailing-24h trades that were buys.${isFinite(p.ageH)&&p.ageH<24?` This pool is only ${fmtAge(p.ageH)} old, so the 24h metrics cover its whole lifetime, not a full day.`:''} One pool alone: no first-hour comparison — add Pool B to compare.</p>
      ${verdict ? `<p class="verdict">${verdict}</p>` : ''}
    </div>`;
}
freshReady.then(updatePayoffVerdict);

function fmtTurnover(t) { return t == null ? '-' : t.toFixed(1) + 'x'; }

function metricRow(label, unit, va, vb, fmt, higherIs) {
  const av = fmt(va), bv = fmt(vb);
  let la = '', lb = '';
  if (higherIs != null && va != null && vb != null && isFinite(va) && isFinite(vb) && va !== vb) {
    const aWins = higherIs ? va > vb : va < vb;
    la = aWins ? ' class="lead"' : '';
    lb = aWins ? '' : ' class="lead"';
  }
  return `<tr><th scope="row">${label}<span class="munit">${unit}</span></th><td${la}>${av}</td><td${lb}>${bv}</td></tr>`;
}

/* Compare the first hour of full candles, aligned by pool age, not wall clock. */
function partialSpan(a,b,aa,bb){
  const prefix=x=>x.coverage?.length===60?(x.coverage.includes(false)?x.coverage.indexOf(false):60):null;
  const first=prefix(aa),second=prefix(bb);
  if(first===null||second===null)return {through:null,headline:'Shared span unknown',detail:`No minute-by-minute coverage map is available for ${[first===null?a.name:null,second===null?b.name:null].filter(Boolean).map(esc).join(' and ')}.`};
  const through=Math.min(first,second);
  return {through,headline:through?`Comparable through minute ${through}`:'No shared start',detail:through?`Both pools have an uninterrupted start through minute ${through}. Minute ${through+1} is the first gap in either pool.`:'At least one pool is missing minute 1.'};
}
function sparsePanel(a,b,aa,bb,interactive=false,live=false) {
  if(aa.count===60 && bb.count===60) return '';
  const {through,headline,detail}=partialSpan(a,b,aa,bb);
  const scope=`${through===null?'The exact shared span is unavailable. ':''}${detail}`;
  const checkpoint=[60,30,15].find(n=>through>=n&&aa.totals?.[[15,30,60].indexOf(n)]!=null&&bb.totals?.[[15,30,60].indexOf(n)]!=null);
  const usd=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
  const values=checkpoint?`<div class="partial-checkpoint"><h3>At ${checkpoint} min · gross USD volume</h3><dl>${[[a,aa],[b,bb]].map(([pool,x])=>`<div><dt>${esc(pool.name)}</dt><dd>${usd.format(x.totals[[15,30,60].indexOf(checkpoint)])}</dd></div>`).join('')}</dl></div>`:'';
  const pool=(p,x)=>`<section><h4>${esc(p.name)}</h4><p>${x.count==null?'Coverage not available':`${x.count} of 60 usable bars`}${x.note?' · '+noteHTML(x.note,live):''}</p>${historyReceipt(p,x)}${x.coverage?.length===60?historyMap(x.coverage):x.count!=null?'<p>This saved finding keeps the bar count and available checkpoints, not individual gap locations.</p>':''}${x.rejectedCoverage&&x.attempt?.coverage?`<div class="attempt-map"><p><b>Latest response, not retained</b></p>${historyMap(x.attempt.coverage)}</div>`:''}</section>`;
  return `<section class="story-panel sparse-cover" aria-label="First-hour coverage"><p class="story-kicker">FIRST-HOUR COVERAGE</p><h2>${headline}</h2><div class="coverage-proof"><p>${scope} No full-hour leader: coverage is incomplete.</p></div>${values}<p class="coverage-method">Coverage by pool, not a volume ranking. Each position is a minute since that pool’s first full minute. A missing bar isn’t zero volume.</p><div class="sparse-grid">${pool(a,aa)}${pool(b,bb)}</div><p>Checkpoints below are pool-specific and require every minute through that checkpoint. No full-hour leader or lead changes are reported.${interactive?' Open the synthetic example to see a complete comparison.':''}</p>${interactive?'<a class="btn ghost sparse-next" href="?replay=recorded">Open complete synthetic example</a>':''}</section>`;
}
// Preview: chart the signed difference, not the two nearly overlapping totals.
function replayDesk(a,b,data,money){
  const {delta,flips,centsA,centsB}=data;
  const axisFormat=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',notation:'compact',maximumFractionDigits:2});
  const name=i=>delta[i]===0?'Tied':delta[i]>0?esc(a.name):esc(b.name);
  const amount=i=>money.format(Math.abs(delta[i])/100);
  const names=[esc(a.name),esc(b.name)];
  const tag=(x,y,t,kind)=>`<span class="${kind}" data-x="${(x/3.2).toFixed(3)}" data-y="${(y/1.8).toFixed(3)}">${t}</span>`;
  function plot(end,zoom){
    const series=delta.slice(0,end), peak=Math.max(100,...series.map(Math.abs));
    const unit=10**Math.floor(Math.log10(peak));
    const max=Math.ceil(peak/unit*2)*unit/2, axis=axisFormat.format(max/100);
    const x=i=>37+i*269/Math.max(1,end-1), y=v=>84-63*v/max;
    const labels=[];
    const paths=series.slice(1).map((v,j)=>{const i=j+1,prev=series[j],xx=x(i).toFixed(2),yy=y(v).toFixed(2),py=y(prev).toFixed(2);return `<path class="lead-series ${prev>=0?'line-a':'line-b'}" d="M${x(j).toFixed(2)} ${py}H${xx}"/><path class="lead-series ${v>=0?'line-a':'line-b'}" d="M${xx} ${py}V${yy}"/>`;}).join('');
    const ticks=(zoom?[1,Math.ceil(end/2),end]:[1,15,30,45,60]);
    return `<div class="lead-view${zoom?' lead-detail':''}" ${zoom?'hidden':''}>
      <div class="lead-pool-axis"><span><i></i>${names[0]} leads above $0</span><span><i></i>${names[1]} leads below $0</span></div>
      <div class="lead-plot"><svg viewBox="0 0 320 180" preserveAspectRatio="none" role="img" aria-label="${zoom?'Early detail':'Full hour'}, minutes 1 to ${end}, vertical scale plus or minus ${axis}. Gross cumulative USD difference, ${names[0]} minus ${names[1]}. Use lead-change controls or exact table for values.">
        <path class="lead-grid" d="M33 21H315 M33 147H315"/><path class="lead-mid" d="M33 84H315"/>

        ${paths}
        ${flips.filter(([m])=>m<=end).map(([m],i)=>{const xx=x(m-1), yy=y(delta[m-1]), numbered=flips.length<=12, lx=zoom?xx:Math.max(42,Math.min(303,xx+(i%3-1)*8)), ly=[44,116,57,128][i%4];if(numbered)labels.push([lx,ly,i+1]);return ` ${numbered?`<path class="flip-stem" d="M${xx.toFixed(2)} ${yy.toFixed(2)}L${lx.toFixed(2)} ${ly-4}"/>`:""}<circle class="lead-flip" ${zoom?'':`data-change-minute="${m}"`} cx="${xx.toFixed(2)}" cy="${yy.toFixed(2)}" r="2.7"/>`;}).join('')}
        ${series.map((v,i)=>`<circle class="lead-cursor" data-chart-minute="${i+1}" ${i===14?'':'hidden'} cx="${x(i).toFixed(2)}" cy="${y(v).toFixed(2)}" r="3.75"/>`).join('')}
      </svg><div class="plot-labels" aria-hidden="true">${[[30,21,'+'+axis],[30,84,'$0'],[30,147,'−'+axis]].map(([x,y,t])=>tag(x,y,t,'plot-y')).join('')}${ticks.map(m=>tag(x(m-1),169,m+'m','plot-x')).join('')}${labels.map(([x,y,t])=>tag(x,y,t,'plot-flip')).join('')}</div></div></div>`;
  }
  const detailEnd=flips.length&&flips[flips.length-1][0]<43?Math.max(15,flips[flips.length-1][0]+2):null;
  const checkpoint=m=>`<button type="button" data-replay-minute="${m}" aria-pressed="${m===15}"><span>MINUTE ${m}</span><b>${name(m-1)}</b><span>${delta[m-1]===0?'Equal cumulative volume':`<span class="amt">${amount(m-1)}</span> ahead`}</span></button>`;
  return `<div class="replay-desk" data-replay-desk>
    <div class="lead-board"><div class="lead-board-heading"><h3>Cumulative lead</h3><p>Gross cumulative USD at each minute close. No within-minute movements or net flows.</p></div>
    ${detailEnd?`<div class="plot-views" role="group" aria-label="Chart scale"><button type="button" data-chart-view="full" aria-pressed="true">Full hour</button><button type="button" data-chart-view="detail" aria-pressed="false">Zoom detail · 1–${detailEnd}m</button></div><p class="range-note" role="status" hidden><span></span> <button type="button" class="btn ghost" data-show-full>Show full hour</button></p>`:''}
    ${plot(60,false)}${detailEnd?plot(detailEnd,true):''}
    <label class="fallback-slider">Inspect a minute <input type="range" min="1" max="60" value="15" aria-valuetext="Minute 15: ${name(14)} ${delta[14]===0?'':'ahead by '+amount(14)}"></label>
    <div class="slider-actions"><button type="button" class="btn ghost" data-slider-full hidden>Show full hour</button><button type="button" class="btn ghost" data-slider-values>Read selected minute values</button></div>
    <div class="replay-inspect">${flips.length?`<div class="crossing-nav" role="group" aria-label="Lead changes"><div><b>Lead changes</b><output data-crossing-position></output></div><button type="button" class="btn ghost" data-prev-crossing>Previous change</button><button type="button" class="btn ghost" data-next-crossing>Next change</button></div>`:''}
    <div class="minute-receipt">${delta.map((v,i)=>`<dl data-minute-receipt="${i+1}" ${i===14?'':'hidden'}><div><dt>At minute ${i+1}</dt><dd>${name(i)}${v===0?'':' · +<span class="amt">'+amount(i)+'</span>'}</dd></div><div><dt>${names[0]}</dt><dd><span class="amt">${money.format(centsA[i]/100)}</span></dd></div><div><dt>${names[1]}</dt><dd><span class="amt">${money.format(centsB[i]/100)}</span></dd></div></dl>`).join('')}</div>
    </div></div>
    <div class="replay-ledger" role="group" aria-label="Checkpoint leaders">${[15,60].map(checkpoint).join('')}</div>
    <details class="method-note more-minutes"><summary>Other minutes${flips.length?' and all lead changes':''}</summary>
    <div class="replay-ledger">${checkpoint(30)}</div>
    ${flips.length?`<ol class="change-select">${flips.map(([m],i)=>`<li><button type="button" data-replay-minute="${m}" aria-pressed="false"><span>Change ${i+1} · Min ${m}</span><b>${name(m-1)}</b><span><span class="amt">${amount(m-1)}</span> ahead</span></button></li>`).join('')}</ol>`:''}</details>
    <details class="method-note"><summary>Method note</summary><p>The zero line is a tie. Numbers mark changes at minute closes; the chart does not estimate what happened within a minute. Each pool’s cumulative gross volume is rounded to cents. A tie does not count as a lead change.</p></details>
  </div>`;
}
function wireReplayDesk(root){
  for(const desk of root.querySelectorAll('[data-replay-desk]')){
    desk.querySelectorAll('.plot-labels span').forEach(el=>{el.style.left=el.dataset.x+'%';el.style.top=el.dataset.y+'%';});
    const slider=desk.querySelector('input'), buttons=[...desk.querySelectorAll('[data-replay-minute]')];
    const receipts=[...desk.querySelectorAll('[data-minute-receipt]')], dots=[...desk.querySelectorAll('[data-chart-minute]')];
    const views=[...desk.querySelectorAll('[data-chart-view]')];
    const setView=detail=>{desk.querySelector('.lead-view').hidden=detail;const v=desk.querySelector('.lead-detail');if(v)v.hidden=!detail;views.forEach(b=>b.setAttribute('aria-pressed',String((b.dataset.chartView==='detail')===detail)));};
    const note=desk.querySelector('.range-note'), lower=desk.querySelector('[data-slider-full]');
    const detailLimit=()=>desk.querySelectorAll('.lead-detail [data-chart-minute]').length||60;
    const updateNote=()=>{ if(!note) return; const detail=views.length&&views[1].getAttribute('aria-pressed')==='true'; const m=+slider.value;
      if(lower)lower.hidden=!(detail&&m>detailLimit());
      if(detail&&m>detailLimit()){note.hidden=false;note.querySelector('span').textContent=`Minute ${m} is selected; the detail view ends at minute ${detailLimit()}.`;} else note.hidden=true; };
    const full=()=>{setView(false);views.find(b=>b.dataset.chartView==='full')?.focus();updateNote();};
    note?.querySelector('[data-show-full]').addEventListener('click',full);lower?.addEventListener('click',full);
    desk.querySelector('[data-slider-values]')?.addEventListener('click',()=>{const value=desk.querySelector('.minute-receipt dl:not([hidden])');if(value){value.tabIndex=-1;jumpToReplay(value);}});
    views.forEach(b=>b.addEventListener('click',()=>{setView(b.dataset.chartView==='detail');updateNote();}));
    const changes=[...desk.querySelectorAll('[data-change-minute]')].map(n=>+n.dataset.changeMinute);
    const prev=desk.querySelector('[data-prev-crossing]'), next=desk.querySelector('[data-next-crossing]'), position=desk.querySelector('[data-crossing-position]');
    const adjacent=m=>[changes.findLast(c=>c<m),changes.find(c=>c>m)];
    const go=(m,announce=false)=>{
      slider.value=m;
      buttons.forEach(b=>b.setAttribute('aria-pressed',String(+b.dataset.replayMinute===m)));
      receipts.forEach((r,i)=>r.hidden=i+1!==m);dots.forEach(d=>d.toggleAttribute('hidden',+d.dataset.chartMinute!==m));
      for(const row of root.querySelectorAll('[data-replay-row]')){if(+row.dataset.replayRow===m)row.setAttribute('aria-current','true');else row.removeAttribute('aria-current');}
      const selected=`Minute ${m}: ${receipts[m-1].querySelector('dd').textContent}`;
      slider.setAttribute('aria-valuetext',selected);
      updateNote();
      if(position){
        const change=changes.indexOf(m), [before,after]=adjacent(m);
        prev.setAttribute('aria-disabled',String(before===undefined)); next.setAttribute('aria-disabled',String(after===undefined));
        position.textContent=(change<0?`Minute ${m} · ${changes.length} changes`:`Change ${change+1} of ${changes.length} · minute ${m}`)+(announce?` · ${receipts[m-1].querySelector('dd').textContent}`:'');
      }
    };
    buttons.forEach(b=>b.addEventListener('click',()=>go(+b.dataset.replayMinute)));
    slider.addEventListener('input',()=>go(+slider.value));
    prev?.addEventListener('click',()=>{const [m]=adjacent(+slider.value); if(m!==undefined) go(m,true);});
    next?.addEventListener('click',()=>{const [,m]=adjacent(+slider.value); if(m!==undefined) go(m,true);});
    go(+slider.value);
  }
}
function wireMinuteTables(root){
  for(const box of root.querySelectorAll('.minute-table')){
    if(box.dataset.wired)return;
    box.dataset.wired='1';
    for(const [i,row] of [...box.querySelectorAll('tbody tr')].entries())if(!row.dataset.replayRow){row.dataset.replayRow=i+1;if(i===14)row.setAttribute('aria-current','true');}
    const paint=()=>{
      if(!box.clientWidth)return;
      if(matchMedia('(max-width:510px)').matches){box.querySelectorAll('.amount-clipped').forEach(x=>x.classList.remove('amount-clipped'));return;}
      const left=Math.max(box.getBoundingClientRect().left,box.querySelector('thead th:first-child').getBoundingClientRect().right), right=Math.min(left+box.clientWidth,box.querySelector('thead th:last-child').getBoundingClientRect().left);
      for(const cell of box.querySelectorAll('tbody td:not(:last-child),thead th:nth-child(2),thead th:nth-child(3)')){
        const range=document.createRange();range.selectNodeContents(cell);const r=range.getBoundingClientRect();
        cell.classList.toggle('amount-clipped',r.left<left-1||r.right>right+1);
      }
    };
    const controls=document.createElement('div');controls.className='minute-columns';controls.setAttribute('role','group');controls.setAttribute('aria-label','Show exact USD column');
    controls.innerHTML='<button type="button" class="btn ghost" data-col="2">Pool A</button><button type="button" class="btn ghost" data-col="3">Pool B</button><button type="button" class="btn ghost" data-col="4">Lead margin</button>';
    box.before(controls);
    const choose=i=>{box.dataset.visibleColumn=i;for(const button of controls.querySelectorAll('button'))button.setAttribute('aria-pressed',String(button.dataset.col===i));};
    choose('2');controls.addEventListener('click',e=>{if(e.target.dataset.col)choose(e.target.dataset.col);});
    box.addEventListener('scroll',paint,{passive:true});box.closest('details')?.addEventListener('toggle',paint);
    if(typeof ResizeObserver==='function'){const observer=new ResizeObserver(()=>{if(!box.isConnected){observer.disconnect();return;}paint();});observer.observe(box);}paint();
  }
}
function minuteLeadPanel(a,b,aa,bb,interactive=false) {
  const data=minuteLeads(aa,bb);
  if(!data) return '<p class="minute-unavailable"><b>Checkpoints only.</b> The capture reports 60 usable bars per pool, but this replay only stores totals at 15, 30 and 60 minutes. The saved values cannot establish lead changes between checkpoints.</p>';
  const {delta,flips,counts,centsA,centsB}=data;
  const money=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
  const name=d=>esc(d>0?a.name:b.name);
  const line=d=>d===0?'Tie':`<span class="lead-name">${name(d)} · </span><span class="lead-side" data-short="${d>0?'A':'B'}">Pool ${d>0?'A':'B'}</span><span class="lead-amount">${money.format(Math.abs(d)/100)}</span><span class="lead-name"> ahead</span>`;
  const title=flips.length===1?`${name(flips[0][1])} took the lead at minute ${flips[0][0]}`:flips.length?`${flips.length} lead changes in the first hour`:'No lead change at the close of a minute';
  return `<section class="story-panel minute-leads" aria-label="Minute-by-minute lead"><p class="story-kicker">MATCHED FIRST HOUR · GROSS USD VOLUME</p><h2>${title}</h2><p>${esc(a.name)} led ${counts[2]} closes · ${esc(b.name)} led ${counts[0]} · ${counts[1]} tied.</p>${interactive?replayDesk(a,b,data,money):''}${flips.length?`<ol class="story-swings">${flips.map(([m,d])=>`<li><span>Min ${m}</span><strong>${name(d)}</strong><span>${money.format(Math.abs(d)/100)} ahead</span></li>`).join('')}</ol>`:''}<p>Each pool's cumulative volume is rounded to cents before comparing minute closes. A tie isn't a lead change; after a tie, the next leader is compared with the last leader before it.</p><details class="story-method"><summary>See all 60 minute closes</summary><div class="table-wrap minute-table" tabindex="0" role="region" aria-label="Gross USD cumulative totals by minute"><table class="cmp mono"><thead><tr><th scope="col">Minute</th><th scope="col">${esc(a.name)}</th><th scope="col">${esc(b.name)}</th><th scope="col" class="minute-margin">Lead margin</th><th scope="col" aria-label="Cumulative lead"><span class="lead-name">Cumulative lead</span><span class="lead-side" data-short="Lead">Lead</span></th></tr></thead><tbody>${delta.map((d,i)=>`<tr><th scope="row">${i+1}</th><td>${money.format(centsA[i]/100)}</td><td>${money.format(centsB[i]/100)}</td><td class="minute-margin">${money.format(Math.abs(d)/100)}</td><td>${line(d)}</td></tr>`).join('')}</tbody></table></div></details></section>`;
}
function storyPanel(story) {
  const fmt = x => new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(x);
  const [a,,b] = story.example;
  return `<section class="story-panel" aria-label="Inside the recorded story">
    <p class="story-kicker">${story.kicker}</p>
    <h2>${story.headline}</h2>
    <p>${story.intro}</p>
    <ol class="story-swings">${story.swings.map(([minute,delta])=>`<li><span>Min ${minute}</span><strong>${delta>0?esc(a.name):esc(b.name)}</strong><span>ahead by ${fmt(Math.abs(delta)/100)}</span></li>`).join('')}</ol>
    <p>${story.closing} ${story.timeInLead} Gross USD traded, not net inflow, price direction or a claim about who traded.</p>
    <details class="story-method"><summary>How to reproduce this</summary><p>Use each pool’s history query below. Sort the returned one-minute rows by UTC candle open within that pool’s first 60 complete minutes. Sum USD volume through each minute, subtract ${esc(b.name)} from ${esc(a.name)}, and round each pool’s cumulative total to cents before comparing. The table shows the leader at the end of each minute, not changes within a minute. Missing minutes invalidate the sequence.</p></details>
  </section>`;
}
function recordedStory(s) {
  return RECORDED_STORIES.find(story => s.d===story.date &&
    JSON.stringify(s.p)===JSON.stringify(packReplay(story.example[0],story.example[2],story.example[1],story.example[3],story.date).p)) || null;
}
function storySequenceOK(story, sequence) {
  if (!sequence || sequence.length !== 60) return false;
  let current = story.prefix.sign;
  for (let m = 1; m <= 60; m++) {
    const swing = story.swings.find(([mm]) => mm === m);
    if (swing) {
      if (sequence[m-1] !== swing[1]) return false;
      current = Math.sign(swing[1]);
    } else {
      const want = m <= story.prefix.until ? story.prefix.sign : current;
      if (want < 0 ? sequence[m-1] >= 0 : sequence[m-1] <= 0) return false;
    }
  }
  return true;
}
function launchGuide(a, b, aa, bb) {
  const leader = (i) => {
    const av = aa.totals?.[i], bv = bb.totals?.[i];
    if (aa.count!==60 || bb.count!==60 || av == null || bv == null) return 'unavailable';
    const diff = Math.round(av*100)-Math.round(bv*100);
    if (diff === 0) return 'tied';
    return diff > 0 ? a.name : b.name;
  };
  const counts = [[a,aa],[b,bb]].map(([p,x]) => `${esc(p.name)} ${x.note ? 'unavailable' : `${x.count}/60`}`).join(' · ');
  return `<div class="launch-guide" aria-label="How to read this finding">
    <div><b>Measured</b><span>Gross USD traded in the first 60 complete one-minute bars from each pool's own opening minute. Bars: ${counts}.</span></div>
    <div><b>Checkpoint leaders</b><span>${aa.count===60&&bb.count===60?`15m ${esc(leader(0))} · 30m ${esc(leader(1))} · 60m ${esc(leader(2))}`:'Not ranked: at least one pool has an incomplete hour.'}</span></div>
    <div><b>Boundary</b><span>Early trading activity only. It is not a price call, safety score, holder-quality check or forecast, and gross volume can include wash or bot trading; missing bars stay unavailable, never zero.</span></div>
  </div>`;
}
function launchAudit(a, b, aa, bb, live=false) {
  const cents = (v) => v == null ? 'unavailable' : new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(v);
  const item = (p, x) => {
    const w = Number.isFinite(p.createdAt) ? launchWindow(p.createdAt) : null;
    const query = w ? `${GT_BASE}/networks/solana/pools/${p.address}/ohlcv/minute?aggregate=1&amp;before_timestamp=${w.end-1}&amp;limit=60&amp;currency=usd&amp;include_empty_intervals=true` : null;
    const exact = [0,1,2].map(i => `${[15,30,60][i]}m ${cents(x.totals?.[i])}`).join(' · ');
    return `<li><b>${esc(p.name)}</b><span>${w ? `${new Date(w.start*1000).toISOString()} to ${new Date(w.end*1000).toISOString()} UTC` : 'Window unavailable'} · ${x.note ? noteHTML(x.note,live) : `${x.count}/60 usable bars`} · ${exact}</span>${query ? `<a href="${query}">Open the live provider query for this pool</a>` : ''}</li>`;
  };
  return `<details class="launch-audit"><summary>Audit the numbers</summary><p>Method: use only rows in the UTC window, reject duplicate or non-numeric minute rows, then sum returned USD volume at 15, 30 and 60 minutes. The query asks for USD values and explicitly returned empty intervals; an absent or unusable bar is not counted as zero.</p><ul>${item(a,aa)}${item(b,bb)}</ul></details>`;
}
function historyMap(map){return `<div class="coverage-track" aria-hidden="true">${map.map(ok=>`<i class="${ok?'available':'missing'}"></i>`).join('')}</div><p><b>Usable minutes:</b> ${coverageRanges(map,true)} · <b>Missing or unusable:</b> ${coverageRanges(map,false)}</p>`;}
function historyReceipt(p,x){
  if(!x.observedAt&&!x.attempt)return '';
  const age=x.fetchedAt===undefined?null:Math.max(0,Math.floor((Date.now()-x.fetchedAt)/60000));
  const when=t=>new Date(t).toISOString().replace('T',' ').replace('Z',' UTC');
  const origin=x.cached?'Browser cache':'Provider response';
  const evidence=x.fetchedAt?`${origin} at ${when(x.fetchedAt)} (${age<1?'less than 1 min':`${age} min`} old)`:`No usable provider history${x.observedAt?' recorded at '+when(x.observedAt):''}`;
  const attempt=x.attempt;const liveNote=note=>note&&RETRY_ATTEMPT_NOTES[note]?noteHTML(note,true):esc(note||'');const latest=attempt?.at?`${when(attempt.at)} · ${liveNote(attempt.label)}.`:attempt?.cached?'Loaded from browser cache. No history request.':`No new history request${attempt?.label?' · '+liveNote(attempt.label):''}.`;
  return `<div class="history-receipt"><p><b>Evidence:</b> ${evidence}.</p><p><b>Last attempt:</b> ${latest}${x.retained?' Earlier evidence kept.':''}</p></div>`;
}
function renderLaunch(out, a, b, aa, bb, story = null, interactive=true,analyst=false,live=false) {
  const read = (p, x) => `${esc(p.name)}: ${x.note || `${x.count}/60 usable bars`}${x.w ? ` · starts +${x.w.offset}s` : ''}${x.cached?' · from this browser’s cache':''}`;
  const row = (n,i) => metricRow(`at ${n} min`, 'cumulative volume, USD', aa.totals?.[i],bb.totals?.[i],v => v == null ? '<abbr title="Unavailable" aria-label="Unavailable">n/a</abbr>' : new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(v),null);
  const v = aa.totals?.[2], u = bb.totals?.[2];
  const deltas = [0,1,2].map(i => aa.totals?.[i] == null || bb.totals?.[i] == null ? null : Math.round(aa.totals[i]*100) - Math.round(bb.totals[i]*100));
  const reversal = v != null && u != null && deltas[2] !== 0
    ? deltas.slice(0,2).findIndex(d => d != null && d !== 0 && Math.sign(d) !== Math.sign(deltas[2])) : -1;
  const first = i => esc(deltas[i] > 0 ? a.name : b.name);
  let take = v == null || u == null ? '<b>First-hour comparison unavailable.</b> No first-hour leader is reported. A checkpoint is shown only when that pool has every required minute. Missing bars are not zero.' :
    deltas[2] === 0 ? `Both pools recorded ${fmtUSD(v)} over their matched hour.` :
    `<b>${first(2)}</b> recorded ${new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(Math.abs(deltas[2])/100)} more volume over the matched hour.`;
  if (reversal >= 0) take = `<b>${first(reversal)}</b> led at ${(reversal+1)*15} min. By 60 min, <b>${first(2)}</b> was ahead by ${new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(Math.abs(deltas[2])/100)}.`;
  if (v != null && u != null) take += ' Volume is gross trading activity, not net inflow.';
  const incomplete=v==null||u==null;
  out.innerHTML = `${story ? `<p class="launch-sample">Recorded example · ${story.source} · ${story.date} UTC · not a live request</p>` : ''}${incomplete?'':`<p class="launch-take">${take}</p><p class="launch-read">${read(a,aa)}<br>${read(b,bb)}</p>${aa.attempt||bb.attempt?`<details class="method-note history-receipts"><summary>First-hour data receipts</summary><div class="sparse-grid">${[[a,aa],[b,bb]].map(([p,x])=>`<section><h4>${esc(p.name)}</h4>${historyReceipt(p,x)}</section>`).join('')}</div></details>`:''}`}${story?storyPanel(story):aa.count===60&&bb.count===60?minuteLeadPanel(a,b,aa,bb,interactive):sparsePanel(a,b,aa,bb,interactive,live)}${launchGuide(a,b,aa,bb)}
    <div class="table-wrap launch-checkpoints" tabindex="0" role="region" aria-label="Cumulative volume at the 15, 30 and 60 minute checkpoints"><table class="cmp mono"><thead><tr><th>elapsed</th><th>${esc(a.name)}</th><th>${esc(b.name)}</th></tr></thead><tbody>${[15,30,60].map(row).join('')}</tbody></table></div>${launchAudit(a,b,aa,bb,live)}
    <p class="launch-method"><a href="https://www.geckoterminal.com/">${story||analyst?'On-chain data provided by GeckoTerminal':'On-chain data provided by GeckoTerminal'}</a> · USD OHLCV volume (even when quote tokens differ); 60 one-minute bars from each first full minute. We skip the opening partial minute (less than 60 seconds) and count zero only when the API explicitly returns a zero-volume bar. No extrapolation.</p>`;
  if(interactive)wireReplayDesk(out);
}
/* Share only public pool IDs and the launch comparison itself, never browser state. */
function bareURL() {
  const u = new URL(location.href); u.hash=''; u.search=''; return u;
}
function replayURL(a,b, snapshot) {
  const u=bareURL(); u.hash=snapshot ? SHARE_PREFIX+encodeReplay(snapshot) : new URLSearchParams({a,b}).toString(); return u.href;
}
function withoutPoolSuffix(name,address){return name.endsWith(' · …'+address.slice(-4))?name.slice(0,-8):name;}
function pairLabels(a,b){
  const plain=p=>p.rawName??p.sourceName??p.name;
  const comparable=p=>normalizePoolName(withoutPoolSuffix(plain(p),p.address));
  return comparable(a)===comparable(b)?[a,b].map((p,i)=>({...p,rawName:plain(p),name:`${withoutPoolSuffix(plain(p),p.address)} · ${i?'B':'A'}${p.dex?' · '+p.dex:''} …${p.address.slice(-6)}`})):[a,b];
}
function snapshotData(s) {
  const unpack = ([address,name,createdAt,offset,count,totals,note],i) => [{name:distinctPoolName(name,address),sourceName:name,address,createdAt}, {coverage:s.v===3?s.c[i]:null,w:offset===null?null:{offset},count,totals,note,cents:s.v===2?s.m[i]:null}];
  const [a,aa,b,bb]=s.p.flatMap(unpack);const [pa,pb]=pairLabels(a,b);return [pa,aa,pb,bb];
}
function replaySummary(s, url) {
  if(!isFullRecorded(s)) return "";
  const [a,aa,b,bb]=snapshotData(s);
  const money=(v)=>v==null?'unavailable':new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(v);
  const exact=(p,x)=>`${p.name}: 15m ${money(x.totals?.[0])}; 30m ${money(x.totals?.[1])}; 60m ${money(x.totals?.[2])}`;
  const av=aa.totals?.[2], bv=bb.totals?.[2];
  const finding=av==null||bv==null?'The first-hour comparison is incomplete; missing bars are unavailable, not zero.':av===bv?`Both pools recorded ${money(av)} over the matched hour.`:`${av>bv?a.name:b.name} recorded ${money(Math.abs(av-bv))} more gross USD volume over the matched hour.`;
  
  const sparse=s.p.some(row=>row[4]!==60), kind=sparse?'coverage record':'finding';
  return `SolScope synthetic example (fictional numbers)
${finding}${recordedStory(s)?.summaryLine||(s.v===2?` Lead changes at minute closes: ${minuteLeads(aa,bb)?.flips.map(([m])=>m).join(', ')||'none'}.`:'')}
${exact(a,aa)}
${exact(b,bb)}
Method: first 60 complete one-minute USD bars from each pool's own opening minute; the opening partial minute is skipped. Gross trading volume is not net inflow, price direction or a forecast.
Open the frozen ${kind} for the example table: ${url}
Synthetic example only. No provider data. `;
}
function manualCopy(button, text, kind) {
  const region = button.closest('.share-tools')||button.closest('.share-received,.compare')?.querySelector('.share-tools');
  if(region?.closest('details')) region.closest('details').open=true;
  const field = region.querySelector('.share-manual');
  const i = field.querySelector('textarea');
  field.hidden = false; i.value=text; i.focus(); i.select(); i.setSelectionRange(0,i.value.length);
  region.querySelector('.share-status').textContent=`Automatic copy unavailable. Copy the selected ${kind}.`;
}
function homeLink() { return bareURL().href; }
function renderSavedPairs() {
  const el=document.getElementById('saved-pairs'); if(!el) return;
  const rows=readSavedPairs();
  el.hidden=false;
  el.innerHTML=`<details ${rows.length?'open':''}><summary>Saved comparisons <span>${rows.length}/5</span></summary><p>Keep distinct dated findings and live pairs on this browser. Notes stay out of shared links, summaries and finding files. The downloaded backup contains your notes in plain text. Keep that file private.</p>
    <div class="desk-actions"><button type="button" class="btn ghost" data-library-export ${rows.length?'':'disabled'}>Download library backup</button><button type="button" class="btn ghost" data-library-import>Preview backup import</button><input type="file" accept=".json,application/json" hidden></div>
    <p class="desk-status" role="status">${rows.length?'':'Nothing saved yet.'}</p><div class="library-preview"></div>
    ${rows.map((x,i)=>`<details class="library-item"><summary>${esc(x.an)} vs ${esc(x.bn)} <span>${x.snapshot?'Saved finding · '+esc(x.snapshot.d.slice(0,10))+' UTC':'Live pair'}</span></summary><div class="desk-actions"><button type="button" class="btn ghost saved-pair" data-saved="${i}">${x.snapshot?'Open saved finding':'Run comparison'}</button><button type="button" class="btn ghost" data-remove="${i}">Remove from library</button></div><label>Private note (optional)<textarea rows="2" maxlength="240" data-note="${i}">${esc(x.note)}</textarea></label><button type="button" class="btn ghost" data-note-save="${i}">Save note</button></details>`).join('')}</details>`;
  const msg=el.querySelector('.desk-status');
  el.querySelectorAll('[data-saved]').forEach(btn=>btn.addEventListener('click',()=>{
    const x=rows[Number(btn.dataset.saved)];
    if(x.snapshot){location.href=replayURL(x.a,x.b,x.snapshot);return;}
    document.getElementById('pool-input').value=x.a;document.getElementById('pool-input-b').value=x.b;comparePools(x.a,x.b,true);
  }));
  el.querySelectorAll('[data-note-save]').forEach(btn=>btn.addEventListener('click',()=>{
    const idx=Number(btn.dataset.noteSave), latest=readSavedPairs(), current=latest.find(x=>savedKey(x)===savedKey(rows[idx]));
    try { if(!current) throw Error(); current.note=el.querySelector(`[data-note="${idx}"]`).value.slice(0,240); writeSaved(latest); msg.textContent='Private note saved.'; }
    catch (_) { msg.textContent='Could not save the note in this browser.'; }
  }));
  el.querySelectorAll('[data-remove]').forEach(btn=>btn.addEventListener('click',()=>{
    if(btn.dataset.confirm!=='yes'){btn.dataset.confirm='yes'; btn.textContent='Confirm removal'; return;}
    try {writeSaved(readSavedPairs().filter(x=>savedKey(x)!==savedKey(rows[Number(btn.dataset.remove)])));renderSavedPairs();}
    catch (_) {msg.textContent='Could not remove this item.';}
  }));
  el.querySelector('[data-library-export]').addEventListener('click',()=>{
    const url=URL.createObjectURL(new Blob([JSON.stringify({format:'solscope-library',version:1,items:readSavedPairs()},null,2)],{type:'application/json'}));
    const link=document.createElement('a'); link.href=url;link.download='solscope-library-private.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),3000);
    msg.textContent='Backup downloaded. It includes your private notes; keep it to yourself unless you mean to share them.';
  });
  const file=el.querySelector('input'); const preview=el.querySelector('.library-preview'); let importRun=0;
  el.querySelector('[data-library-import]').addEventListener('click',()=>file.click());
  file.addEventListener('change',async()=>{
    const run=++importRun;preview.replaceChildren();const selected=file.files?.[0];file.value='';if(!selected) return;
    try {
      if(selected.size>32768) throw Error();const pack=JSON.parse(await selected.text());if(run!==importRun)return;
      if(pack?.format!=='solscope-library'||pack.version!==1||!Array.isArray(pack.items)||!pack.items.length||pack.items.length>5) throw Error();
      const incoming=pack.items.map(cleanSaved);if(incoming.includes(null)||new Set(incoming.map(savedKey)).size!==incoming.length)throw Error();
      const additions=()=>{const existing=readSavedPairs();return {existing,newRows:incoming.filter(x=>!existing.some(y=>savedKey(y)===savedKey(x)))};};
      const {existing,newRows}=additions();
      if(!newRows.length){msg.textContent='No new items. Existing notes were not replaced.';return;}
      if(existing.length+newRows.length>5){msg.textContent='Not enough space. Remove items first, then try the import again. Nothing was changed.';return;}
      msg.textContent=`Preview: ${newRows.length} new ${newRows.length===1?'item':'items'}. Existing items and notes will stay as they are. Any notes in the backup will be stored in this browser.`;
      const list=document.createElement('ul');newRows.forEach(x=>{const li=document.createElement('li');li.textContent=x.an+' vs '+x.bn+(x.note?' (has a private note)':'');list.append(li);});
      const commit=document.createElement('button');commit.type='button';commit.className='btn ghost';commit.textContent='Import these items';
      commit.addEventListener('click',()=>{try {const {existing,newRows}=additions();if(existing.length+newRows.length>5)throw Error();writeSaved([...existing,...newRows]);renderSavedPairs();document.querySelector('#saved-pairs .desk-status').textContent=`Imported ${newRows.length} item(s). Existing notes were kept.`;} catch (_) {msg.textContent='Could not import. Nothing was replaced.';}});
      preview.append(list,commit);
    } catch (_) {if(run===importRun)msg.textContent='Not a supported SolScope library backup. Nothing was changed.';}
  });
}
function readReference() {
  try {const x=localStorage.getItem(REFERENCE_KEY);return poolId(x)?x:null;}catch(_){return null;}
}
function wireDesk() {
  const box=document.getElementById('launch-desk'), message=box.querySelector('#desk-status'), results=box.querySelector('#desk-results'), load=box.querySelector('#desk-load'), pin=box.querySelector('#pin-reference'), reference=box.querySelector('#desk-reference');
  const inputA=document.getElementById('pool-input'), inputB=document.getElementById('pool-input-b');
  const refreshPin=()=>{const ref=readReference();pin.textContent=ref?'Replace reference with Pool A':'Pin Pool A as reference';reference.replaceChildren();reference.append(ref?'Pinned reference: ':'No reference pool pinned.');
    if(ref){const id=document.createElement('code');id.textContent=ref;const use=document.createElement('button');use.type='button';use.className='btn ghost';use.textContent='Use reference in Pool A';use.addEventListener('click',()=>{inputA.value=ref;selectionEdited();inputA.focus();});const clear=document.createElement('button');clear.type='button';clear.className='btn ghost';clear.textContent='Unpin';clear.addEventListener('click',()=>{try{localStorage.removeItem(REFERENCE_KEY);results.replaceChildren();message.textContent='Reference unpinned.';refreshPin();}catch(_){message.textContent='Could not unpin in this browser.';}});reference.append(id,use,clear);}
  };refreshPin();
  pin.addEventListener('click',()=>{const id=parsePoolInput(inputA.value);if(!poolId(id)){message.textContent='Enter a Pool A address or GeckoTerminal pool link first.';return;}try{localStorage.setItem(REFERENCE_KEY,id);results.replaceChildren();message.textContent='Reference pinned to this browser. Use Find trending candidates to choose what to compare.';refreshPin();}catch(_){message.textContent='This browser could not save the reference.';}});
  let run=0;
  load.addEventListener('click',async()=>{
    if(pausedPoolAction())return;
    const n=++run;load.disabled=true;results.replaceChildren();message.textContent='Requesting a trending snapshot…';
    try {
      const snapshot=await readDeskCandidates();if(n!==run)return;
      const ref=readReference();const target=ref||parsePoolInput(inputA.value);
      const rows=snapshot.rows.filter(x=>x.id!==target);
      message.textContent=rows.length?'Fetched '+snapshot.at+' UTC. Trending is the provider’s list, not a recommendation. Age does not guarantee historical data.':'No usable candidates in the provider’s latest trending response.';
      const table=document.createElement('ul');table.className='desk-candidates';
      for(const item of rows){const li=document.createElement('li');li.innerHTML=`<b>${esc(item.name)}</b><code>${esc(item.id)}</code><span>${esc(item.hint)}</span>`;const use=document.createElement('button');use.type='button';use.className='btn ghost';use.textContent='Use as Pool B';use.addEventListener('click',()=>{
          if (readReference()!==ref) {message.textContent='The reference changed. Fetch the candidates again.';return;}
          if(ref && inputA.value.trim() && parsePoolInput(inputA.value)!==ref){message.textContent='Pool A differs from the pinned reference. Choose Use reference in Pool A or unpin first.';return;}
          if(parsePoolInput(inputA.value)===item.id){message.textContent='That pool is already in Pool A.';return;}
          if(inputB.value.trim() && parsePoolInput(inputB.value)!==item.id){message.textContent='Pool B is already filled. Clear it before adding a different candidate.';return;}
          if(ref&&!inputA.value.trim())inputA.value=ref;inputB.value=item.id;selectionEdited();message.textContent='Candidate set. Choose Compare when both fields are ready.';inputB.focus();
        });li.append(use);table.append(li);}
      if(rows.length)results.append(table);
    }catch(e){if(n===run)message.textContent=e.message==='rate'?'Provider rate limited the request. No candidate list was substituted. Try later.':'The trending feed is unavailable. You can still paste a pool address or open a saved finding.';}
    finally{if(n===run)gateOnCooldown(load,'Find trending candidates');}
  });
}
async function readDeskCandidates() {
  const res=await providerFetch(`${GT_BASE}/networks/solana/trending_pools?include=dex`,{cache:'no-store'});
  if(res.status===429)throw Error('rate');if(!res.ok)throw Error('unavailable');const d=await res.json();if(!Array.isArray(d.data))throw Error('unavailable');
  const now=Date.now();const at=new Date(now).toISOString().replace('T',' ').slice(0,19);const seen=new Set();const rows=[];
  for(const x of d.data){const a=x?.attributes,id=a?.address;if(!poolId(id)||x?.id!==`solana_${id}`||seen.has(id))continue;seen.add(id);const date=Date.parse(a.pool_created_at);const w=launchWindow(date/1000);const hint=!w||date>now?'Creation time unconfirmed':w.end*1000>now?'First full hour ends '+new Date(w.end*1000).toISOString().replace('T',' ').slice(0,19)+' UTC':'First hour elapsed · history not checked';rows.push({id,name:safeLabel(a.name??''),hint});if(rows.length===9)break;}
  return {at,rows};
}
function makeQuickCopy(link,kind,share){
  const wrap=document.createElement('div');wrap.className='replay-quick';
  const btn=document.createElement('button');btn.type='button';btn.className='btn primary';btn.textContent='Copy '+kind;
  const status=document.createElement('p');status.className='share-status';status.setAttribute('role','status');
  const manual=document.createElement('label');manual.className='share-manual';manual.hidden=true;
  manual.innerHTML='Link to copy<textarea readonly rows="3" spellcheck="false"></textarea>';
  btn.addEventListener('click',async()=>{
    try{ if(!navigator.clipboard?.writeText) throw new Error(); await navigator.clipboard.writeText(link);
      status.textContent=kind[0].toUpperCase()+kind.slice(1)+' copied.'; manual.hidden=true;
    }catch(_){ manual.hidden=false; const i=manual.querySelector('textarea'); i.value=link; i.focus(); i.select(); i.setSelectionRange(0,i.value.length);
      status.textContent='Automatic copy unavailable. Copy the selected '+kind+'.'; }
  });
  const download=share?.querySelector('[data-export]');
  if(download){
    const exportBtn=document.createElement('button');exportBtn.type='button';exportBtn.className='btn ghost';exportBtn.textContent='Download offline HTML';
    const explain=document.createElement('p');explain.className='quick-share-explain';explain.textContent='Replay link needs the app. HTML works offline. Neither checks live data.';
    wrap.setAttribute('role','group');wrap.setAttribute('aria-label','Keep this saved result');
    exportBtn.addEventListener('click',()=>{download.click();status.textContent='Offline HTML download requested.';manual.hidden=true;});
    wrap.append(explain,btn,exportBtn,status,manual);
  }else wrap.append(btn,status,manual);
  return wrap;
}
function shareTools(a,b,snapshot) {
  if(!isFullRecorded(snapshot||{})) snapshot=null;
  const controls = document.createElement('div'); controls.className='share-tools';
  const sparse=snapshot?.p.some(row=>row[4]!==60);
  const exportLabel=sparse?'Download coverage HTML':'Download offline HTML';
  controls.innerHTML=`<p class="share-title">Share this analysis</p><div class="share-actions"><button type="button" class="btn ghost" data-live>Copy live link</button><button type="button" class="btn ghost" data-save>Save on this device</button>${snapshot?'<button type="button" class="btn ghost" data-frozen>Copy replay link</button>':''}${snapshot?`<button type="button" class="btn ghost" data-summary>Copy summary</button><button type="button" class="btn ghost" data-export>${exportLabel}</button>`:''}</div><p class="share-explain">Live link reruns these two pool addresses with current data.${snapshot?` Replay link replays this dated ${sparse?'coverage record':'finding'} in the app without provider requests. Copy summary gives the recipient paste-ready text. ${exportLabel} downloads a standalone HTML copy that opens fully offline.`:' This preview shares live pair links only. The synthetic example can be saved as a replay.'}</p><p class="share-status" role="status"></p><label class="share-manual" hidden>Link or text to copy<textarea readonly rows="3" spellcheck="false"></textarea></label>`;
  const copy=(query,kind,link)=>controls.querySelector(query)?.addEventListener('click',async(e)=>{
    const trigger=e.currentTarget;
    try { if (!navigator.clipboard?.writeText) throw new Error(); await navigator.clipboard.writeText(link);
      (trigger.closest('.replay-quick')?.querySelector('.share-status')||controls.querySelector('.share-status')).textContent=`${kind[0].toUpperCase()+kind.slice(1)} copied.`; controls.querySelector('.share-manual').hidden=true;
    } catch (_) {manualCopy(trigger,link,kind);}
  });
  copy('[data-live]','live link',replayURL(a.address,b.address));
  controls.querySelector('[data-save]')?.addEventListener('click',()=>{const status=controls.querySelector('.share-status'); try{status.textContent=saveComparison(a,b,snapshot)?'Saved only in this browser.':'Library full. No saved finding was replaced.';}catch(_){status.textContent='Could not save to this browser. Use Save finding for an offline copy if available.';}});
  if(snapshot) {
    const frozenURL=replayURL(a.address,b.address,snapshot);
    copy('[data-frozen]','frozen link',frozenURL);
    copy('[data-summary]','summary',replaySummary(snapshot,frozenURL));
    controls.querySelector('[data-export]')?.addEventListener('click',()=>{
      const element=document.createElement('a');
      const url=URL.createObjectURL(new Blob([snapshotHTML(snapshot)],{type:'text/html;charset=utf-8'}));
      element.href=url; element.download=`solscope-${sparse?'coverage':'finding'}-${snapshot.d.slice(0,10)}.html`; element.click();
      setTimeout(()=>URL.revokeObjectURL(url),3000);
      controls.querySelector('.share-status').textContent=`Standalone ${sparse?'coverage report':'finding'} saved. It reads offline.`;
    });
  }
  return controls;
}
function fullRecordedURL() {return replayURL(FULL_RECORDED.p[0][0],FULL_RECORDED.p[1][0],FULL_RECORDED);}
function replayAuditCard(){return `<details class="evidence-receipt" id="capture-receipt" tabindex="-1"><summary>How this example was made</summary><p>Fictional pools and numbers generated in the app. No API calls or real trading activity. Each pool has 60 example minutes. Real first-hour windows are measured separately in Compare.</p></details>`;}
function replayTitle(a,b,aa,bb){
  const gap=i=>aa.totals?.[i]==null||bb.totals?.[i]==null?null:Math.round(aa.totals[i]*100)-Math.round(bb.totals[i]*100);
  const d15=gap(0),d60=gap(2), usd=d=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(Math.abs(d)/100);
  if(d15==null||d60==null) return 'First-hour comparison unavailable';
  const line=(minute,d)=>d===0?`${minute} min: tied`:`${minute} min: ${esc(d>0?a.name:b.name)} <span class="amt">+${usd(d)}</span>`;
  return `<span>${line(15,d15)}</span> <span>${line(60,d60)}</span>`;
}
function jumpToReplay(target){
  if(target.matches('details')) target.open=true;
  const bar=target.closest('.share-received,.payoff')?.querySelector('.replay-jumps')||document.querySelector('.replay-jumps');
  if(bar) target.style.scrollMarginTop=(bar.getBoundingClientRect().height+8)+'px';
  const focus=target.matches('details')?target.querySelector('summary'):target;
  focus.focus({preventScroll:true}); target.scrollIntoView({block:'start'});
  if(target.id==='replay-table'){const row=target.querySelector('[aria-current=true]'), box=target.querySelector('.minute-table');if(row&&box)box.scrollTop=row.offsetTop-box.clientHeight/2;}
}
function mountReplayNav(holder){
  const minute=holder.querySelector('.minute-leads'), table=holder.querySelector('.minute-leads .story-method');
  const jumpNav=document.createElement('nav'); jumpNav.className='replay-jumps'; jumpNav.setAttribute('aria-label','Replay sections');
  jumpNav.innerHTML=`<a href="#recipient-heading">Summary</a>${minute?'<a href="#replay-chart">Chart</a> <a href="#replay-table">60-min table</a>':''}<a href="#capture-receipt">Receipt</a>`;
  holder.querySelector('#recipient-heading').after(jumpNav);
  for(const anchor of jumpNav.querySelectorAll('a')) anchor.addEventListener('click',e=>{e.preventDefault();const target=document.getElementById(anchor.hash.slice(1));if(target)jumpToReplay(target);});
  if(!minute||!table) return;
  const chart=minute.querySelector('.lead-board');chart.id='replay-chart';chart.tabIndex=-1;
  const block=document.createElement('section');block.id='replay-table';block.tabIndex=-1;block.className='replay-table-view';block.setAttribute('aria-labelledby','replay-table-heading');
  block.innerHTML='<h2 id="replay-table-heading">All 60 minute closes</h2><p>Simulated cumulative USD at each minute close. Pool A is the first amount column; Pool B is the second. The selected minute is marked.</p><p class="live-scroll-hint" id="replay-table-scroll-hint">Choose a column for exact amounts. Scroll the table horizontally for more columns. Every view keeps the minute and leader.</p>';
  const minuteWrap=table.querySelector('.minute-table');
  minuteWrap.setAttribute('aria-describedby','replay-table-scroll-hint');
  block.append(minuteWrap); table.replaceWith(block);
  for(const [i,row] of Array.from(block.querySelectorAll('tbody tr')).entries()){row.dataset.replayRow=i+1;if(i===14)row.setAttribute('aria-current','true');}
}
function replayProvenance(){return '<aside class="share-provenance" id="provenance"><h2>Provenance</h2><p>Generated example only. No real pools, CoinGecko data or live requests.</p></aside>';}
function exactValues(s) {
  const exact = s.p.map(([id,name,,, ,values])=>`<li>${esc(distinctPoolName(name,id))}: ${values.map((v,i)=>`${[15,30,60][i]}m ${v===null?'unavailable':new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(v)}`).join(' · ')}</li>`).join('');
  return `<section class="share-exact" id="exact-totals"><h2>Exact cumulative USD totals</h2><ul>${exact}</ul></section>`;
}
function snapshotHTML(s) {
  if(!isFullRecorded(s)) throw new Error("Only the synthetic example can be exported");
  const box=document.createElement('div'); const [a,aa,b,bb]=snapshotData(s); renderLaunch(box,a,b,aa,bb,null,false,false);
  const found='100% fictional. This offline file does not request provider data.';
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title>SolScope · Frozen launch finding</title><style>body{background:#0b1115;color:#ecf4f7;font:16px/1.5 system-ui;margin:0;padding:24px}main{margin:auto;max-width:780px}.offline-verdict span{display:block}.offline-verdict .amt{display:inline-block;white-space:nowrap;overflow-wrap:normal}h1{margin:0;font-size:clamp(28px,6vw,48px)}a{color:#91cef6}.offline-brand{display:flex;flex-wrap:wrap;align-items:center;gap:7px}.offline-brand a{display:inline-flex;padding:5px 7px;background:#fff;border-radius:4px}.offline-brand img{display:block;height:20px;width:auto}.label{color:#53e3b4;font-weight:700;letter-spacing:.08em}.story-panel{border:1px solid #426578;border-radius:6px;padding:12px;margin:12px 0}.story-panel h3{margin:.35em 0}.coverage-track{display:grid;grid-template-columns:repeat(60,minmax(0,1fr));gap:1px;margin:8px 0;background:#0b1115;padding:4px;border:1px solid #426578;border-radius:3px}.coverage-track i{display:block;height:12px;background:#374d5a}.coverage-track i.available{background:#55dcab}.coverage-proof{border-left:3px solid #f0b35e;padding-left:.65rem;margin:.6rem 0}.sparse-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}.sparse-grid section{border:1px solid #426578;border-radius:6px;padding:10px;overflow-wrap:anywhere}@media(max-width:560px){.sparse-grid{grid-template-columns:1fr}}.story-swings{padding-left:1.3em}.story-swings li>*{margin-right:.5em}.story-kicker{color:#80d4ef;font-size:.85em}.story-method summary{color:#91cef6;cursor:pointer}.launch-take{font-size:1.2em}.launch-incomplete{border-left:3px solid #f0b35e;padding-left:.65rem}.launch-guide{display:grid;gap:8px;margin:8px 0}.launch-guide>div{border:1px solid #344b54;border-radius:4px;padding:8px}.launch-guide b{display:block;color:#53e3b4;font-size:.78em;letter-spacing:.08em;text-transform:uppercase;margin-bottom:3px}.launch-guide span{display:block;color:#b8c7d0;font-size:.86em;line-height:1.45}.launch-audit{border:1px dashed #536978;border-radius:4px;padding:8px 10px;margin:8px 0;color:#b8c7d0;font-size:.86em}.launch-audit summary{color:#53e3b4;cursor:pointer}.launch-audit li span{display:block;overflow-wrap:anywhere}.partial-checkpoint dl{display:grid;gap:.4rem}.partial-checkpoint dl div{padding:.4rem;background:#122329}.partial-checkpoint dd{margin:0;font-weight:700;white-space:nowrap}.scroll-hint{display:none}@media(max-width:480px){.scroll-hint{display:block;color:#b2c4cc;font-size:.8em;margin:.4rem 0}.minute-table table{min-width:520px}}.table-wrap{overflow:auto}.launch-checkpoints td{white-space:nowrap}table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}th,td{text-align:left;padding:10px 7px;border-bottom:1px solid #344b54}.munit,li code,li span{display:block;color:#b2c4cc;font-size:.81em}code{overflow-wrap:anywhere}.share-provenance{margin-top:24px;border-top:1px solid #344b54}li{margin:.4rem 0}.offline-nav{font-size:.9em;margin:.3rem 0 1rem}#exact-totals:target{outline:2px solid #53e3b4}.minute-margin{display:none}.minute-table th:last-child,.minute-table td:last-child{position:sticky;right:0;background:#122329;}</style><main><p class="label">SOLSCOPE · SYNTHETIC EXAMPLE</p><h1 class="offline-verdict">${replayTitle(a,b,aa,bb)}</h1><p>${found}</p><nav class="offline-nav" aria-label="In this file"><a href="#finding-body">Finding</a> · <a href="#exact-totals">Exact totals</a> · <a href="#provenance">Provenance</a></nav><div id="finding-body">${box.innerHTML.replace(/<details class="launch-audit"[\s\S]*?<\/details>/,'').replace(/<p class="launch-method"[\s\S]*?<\/p>/,'').replace('<div class="table-wrap minute-table"','<p class="scroll-hint">Scroll the table sideways to see all amounts.</p><div class="table-wrap minute-table"')}</div>${exactValues(s)}${replayProvenance(s)}</main></html>`;
}
function openShared() {
  const hash=location.hash.slice(1); if (!hash) return false;
  const result=document.getElementById('pool-result');
  if(/^(?:replay)(?:=|&|$)/.test(hash)) {
    document.body.classList.add('replay-recipient');
    try {
      const [token,...extra]=hash.slice(SHARE_PREFIX.length).split('&');
      const s=decodeReplay(token); if(!isFullRecorded(s)) throw new Error("Only the synthetic example is supported in this preview"); const [a,aa,b,bb]=snapshotData(s);
      const minuteArgs=new URLSearchParams(extra.join('&')).getAll('m');const m=minuteArgs.length===1?minuteArgs[0]:null;const wantedMinute=m&&/^\d{1,2}$/.test(m)&&+m>=1&&+m<=60?+m:null;
      document.getElementById('main-title').closest('.panel-head').remove();
      const title=replayTitle(a,b,aa,bb);
      result.innerHTML=`<section class="payoff launch-block share-received"><p class="share-kicker">SYNTHETIC EXAMPLE · SIMULATED USD VOLUME</p><h1 tabindex="-1" id="recipient-heading">${title}</h1><div id="launch-out"></div></section>`;
      const holder=result.firstElementChild, launch=holder.querySelector('#launch-out');
      renderLaunch(launch,a,b,aa,bb,recordedStory(s));
      const chart=launch.querySelector('.minute-leads');
      if(minuteArgs.length&&(!wantedMinute||!chart))holder.querySelector('#recipient-heading').insertAdjacentHTML('afterend',`<p class="minute-link-notice" id="minute-link-notice">${chart?'Invalid or repeated minute in this link. Opened the saved replay at minute 15.':'This replay has checkpoints only and cannot open at a selected minute.'}</p>`);
      if(chart){const desk=chart.querySelector('.replay-desk');const h=desk.querySelector('.lead-board-heading h3');const chartHeading=document.createElement('h2');chartHeading.textContent=h.textContent;h.replaceWith(chartHeading);}
      for(const el of launch.querySelectorAll(':scope > .launch-take,:scope > .launch-read,:scope > .launch-sample,:scope > .launch-audit,:scope > .launch-method')) el.remove();
      if(chart) for(const el of launch.querySelectorAll(':scope > .launch-guide,:scope > .table-wrap')) el.remove();
      if(chart){chart.querySelector('.story-swings')?.remove();chart.querySelector(':scope > p:last-of-type')?.remove();}
      holder.insertAdjacentHTML('beforeend',replayAuditCard(s));
      mountReplayNav(holder);wireMinuteTables(holder);
      const back=document.createElement('a'); back.href=homeLink(); back.className='btn ghost'; back.textContent='Open live Compare';
      const share=shareTools(a,b,s);
      const quick=makeQuickCopy(replayURL(a.address,b.address,s),'replay link',share);
      const coverage=holder.querySelector('.sparse-cover')||holder.querySelector('.partial-checkpoint')||holder.querySelector('.coverage-proof');
      if(coverage)coverage.after(quick);else holder.querySelector('.replay-jumps').after(quick);
      const shareMore=document.createElement('details');shareMore.className='method-note';shareMore.innerHTML='<summary>Other ways to save or share</summary>';shareMore.append(share);
      holder.append(shareMore,back);syncProviderControls();if(cooldownUntil()>Date.now())gateOnCooldown(verify,'Check against live source');
      const desk=holder.querySelector('[data-replay-desk]');
      if(desk){
        const slider=desk.querySelector('input[type=range]');
        const minuteLink=document.createElement('button');minuteLink.type='button';minuteLink.className='btn ghost';minuteLink.dataset.minuteLink='1';minuteLink.textContent='Copy link to selected minute';
        const status=document.createElement('p');status.className='share-status';status.dataset.minuteStatus='1';status.setAttribute('role','status');
        const manual=document.createElement('label');manual.className='share-manual';manual.hidden=true;manual.innerHTML='Minute link to copy<textarea readonly rows="3"></textarea>';
        let copyRun=0;
        minuteLink.addEventListener('click',async()=>{
          const run=++copyRun, m=slider.value, url=replayURL(a.address,b.address,s)+'&m='+m, field=manual.querySelector('textarea');
          manual.hidden=true;field.value='';status.textContent='';
          try{if(!navigator.clipboard?.writeText)throw new Error();await navigator.clipboard.writeText(url);if(run===copyRun)status.textContent=`Link to minute ${m} copied.`;}
          catch(_){if(run!==copyRun)return;manual.hidden=false;field.value=url;status.textContent=`Automatic copy unavailable. Copy the selected link to minute ${m}.`;field.focus();field.select();}
        });
        desk.querySelector('.slider-actions')?.append(minuteLink,status,manual);
        if(wantedMinute&&slider){slider.value=wantedMinute;slider.dispatchEvent(new Event('input'));const rc=desk.querySelector(`[data-minute-receipt="${wantedMinute}"]`);if(rc){rc.tabIndex=-1;rc.focus({preventScroll:true});rc.scrollIntoView({block:'start'});}}
      }
      document.querySelector('.skip-link').href='#recipient-heading';
      if(!wantedMinute||!desk){const message=holder.querySelector('#minute-link-notice')||holder.querySelector('#recipient-heading');message.tabIndex=-1;message.focus({preventScroll:true});}
     } catch (_) { document.getElementById('main-title')?.closest('.panel-head').remove(); result.innerHTML='<section class="error-box broken-replay" aria-labelledby="broken-title"><h1 id="broken-title" tabindex="-1">Can’t open this frozen finding</h1><p>This preview opens only its synthetic example links. Nothing was checked live.</p><a class="btn ghost" href="?replay=recorded">Open the complete synthetic example</a> <a class="btn ghost" href="./#pool-input">Back to Compare</a></section>'; document.querySelector('.skip-link').href='#broken-title'; result.querySelector('h1').focus(); }
    return true;
  }
  if (!/^(a|b)(?:=|&|$)/.test(hash)) return false;
  const q=new URLSearchParams(hash);
  const vals=k=>q.getAll(k).map(v=>v.trim()).filter(Boolean);
  const aVals=vals('a'), bVals=vals('b');
  const a=aVals[0]||'', b=bVals[0]||'';
  document.body.classList.add('live-recipient');
  if(new Set(aVals).size>1||new Set(bVals).size>1){
    const side=new Set(aVals).size>1?'A':'B';
    const conflicting=[...new Set(side==='A'?aVals:bVals)];
    const other=side==='A'?bVals[0]||'':aVals[0]||'';
    document.getElementById('main-title')?.closest('.panel-head').remove();
    result.innerHTML=`<section class="error-box"><h1 id="broken-live" tabindex="-1">Conflicting live comparison link</h1><p>This link carries two different addresses for Pool ${side}. No lookup ran. Pick the one you meant — nothing is chosen for you — or ask for the original link.</p><p>Pool ${side}: ${conflicting.map(v=>`<code>${esc(v.slice(0,5))}…${esc(v.slice(-6))}</code>`).join(' vs ')}</p>${conflicting.map(v=>ADDR_RE.test(v)?`<button type="button" class="btn ghost" data-pick-side="${esc(v)}">Use ${esc(v.slice(0,5))}…${esc(v.slice(-6))}</button>`:'').join(' ')} <a class="btn ghost" href="./#pool-input">Back to Compare</a></section>`;
    result.querySelector('a').href=homeLink()+'#pool-input';
    for(const btn of result.querySelectorAll('[data-pick-side]'))btn.addEventListener('click',()=>{
      const chosen=btn.dataset.pickSide;
      if(side==='A'){document.getElementById('pool-input').value=chosen;document.getElementById('pool-input-b').value=ADDR_RE.test(other)?other:'';}
      else{document.getElementById('pool-input-b').value=chosen;document.getElementById('pool-input').value=ADDR_RE.test(other)?other:'';}
      const field=document.getElementById(side==='A'?'pool-input':'pool-input-b');field.focus();field.select();
      announcePool(`Pool ${side} set to the address you picked. No lookup ran yet — choose Compare when ready.`);
    });
    document.querySelector('.skip-link').href='#broken-live';result.querySelector('h1').focus();return true;
  }
  const paramCount=aVals.length+bVals.length, validA=ADDR_RE.test(a), validB=ADDR_RE.test(b);
  const recovered=paramCount===1&&(validA||validB)?(a||b):paramCount===2&&validA!==validB?(validA?a:b):null;
  if(recovered){
    const field=document.getElementById('pool-input');field.value=recovered;
    result.innerHTML='<section class="link-recovery" aria-labelledby="recover-heading"><h2 id="recover-heading" tabindex="-1">One pool address recovered</h2><p>No lookup ran. Check this pool alone, or enter a second address in Pool B to compare.</p><button type="button" class="btn ghost" data-check-one>Check this pool alone</button> <button type="button" class="btn ghost" data-add-second>Add a second pool</button></section>';
    result.querySelector('[data-check-one]').onclick=()=>{if(pausedPoolAction('pool-feedback'))return;document.getElementById('pool-input-b').value='';document.querySelector('.skip-link').href='#pool-result';document.getElementById('pool-btn').click();};
    result.querySelector('[data-add-second]').onclick=()=>document.getElementById('pool-input-b').focus();
    document.querySelector('.skip-link').href='#recover-heading';result.querySelector('h2').focus();return true;
  }
  if (paramCount !== 2 || !validA || !validB || a===b) {
    document.getElementById('main-title')?.closest('.panel-head').remove();result.innerHTML='<section class="error-box"><h1 id="broken-live" tabindex="-1">Invalid live comparison link</h1><p>Use two distinct Solana pool addresses. No lookup ran.</p><a class="btn ghost" href="./#pool-input">Back to Compare</a></section>';result.querySelector('a').href=homeLink()+'#pool-input';document.querySelector('.skip-link').href='#broken-live';result.querySelector('h1').focus();return true;
  }
  document.getElementById('pool-input').value=a;
  document.getElementById('pool-input-b').value=b;
  if(pausedPoolAction()){result.innerHTML='<div class="error-box" tabindex="-1">Provider paused. Your pair is ready in the fields. Compare again after the countdown.</div>';focusPoolOutcome(result);}else comparePools(a,b,true); return true;
}

function cooldownUntil(){return hostCooldown.get(new URL(GT_BASE).origin)||0;}
function gateOnCooldown(btn,label,host=new URL(GT_BASE).origin){
  if(!btn)return;
  btn.textContent=label;btn.dataset.pauseLabel=label;btn.dataset.pauseHost=host;
  const isPaused=(hostCooldown.get(host)||0)>Date.now();
  btn.disabled=isPaused;
  if(isPaused){btn.dataset.paused='true';const note=btn.id==='launch-load'?document.getElementById('launch-pause-note'):document.getElementById('replay-pause-note')||document.getElementById('provider-pause-note');if(note)btn.setAttribute('aria-describedby',note.id);}
  else if(btn.dataset.paused){delete btn.dataset.paused;btn.removeAttribute('aria-describedby');}
}
function syncProviderControls(){
  const gt=new URL(GT_BASE).origin, cg=new URL(CG_BASE).origin;
  const host=(hostCooldown.get(cg)||0)>(hostCooldown.get(gt)||0)?cg:gt;
  const paused=cooldownUntil()>Date.now();
  const native=[['#pool-btn','Compare first hour',gt],['#retry-trending','Refresh live data',host],['#desk-load','Find trending candidates',gt],['[data-rerun]','Rerun the live pair',gt],['#launch-example-live','Try the live comparison',gt],['[data-retry-pair]',null,gt],['.verify-row .verify-live','Check against live source',gt],['#launch-load',null,gt]];
  for(const [sel,label,h] of native){const el=document.querySelector(sel);if(el&&!el.hidden&& !el.closest('#launch-out')?.dataset.activeHistory && (!(sel==='#launch-load')||!document.querySelector('#launch-out')?.dataset.activeHistory) && (el.dataset.paused||(hostCooldown.get(h)||0)>Date.now()))gateOnCooldown(el,label||el.dataset.pauseLabel||el.textContent,h);}
  const localNote=document.getElementById('launch-pause-note');
  if(localNote){localNote.hidden=!paused||document.getElementById('launch-load').hidden;const text=paused?poolPauseMessage():'';if(localNote.textContent!==text)localNote.textContent=text;}
  if(!paused)for(const id of ['pool-pick-feedback','market-pick-feedback']){const el=document.getElementById(id);if(el&&el.textContent)el.textContent='';}
  for(const el of document.querySelectorAll('[data-attempt-note]')){const t=attemptDisplay(el.dataset.attemptNote);if(el.textContent!==t)el.textContent=t;}
  for(const el of document.querySelectorAll('#cmp-top2,#pool-examples button,[data-market-pick]')){
    if(paused)el.setAttribute('aria-disabled','true');else el.removeAttribute('aria-disabled');
  }
  for(const [id,providers] of [['provider-pause-note',[gt,cg]],['replay-pause-note',[gt]]]){
    const note=document.getElementById(id);if(!note)continue;
    const active=providers.filter(h=>(hostCooldown.get(h)||0)>Date.now());note.hidden=!active.length;
    const sig=active.map(h=>h+hostPauseReason.get(h)).join('|');
    if(note.dataset.signature!==sig){note.dataset.signature=sig;note.replaceChildren();if(active.length){const text=document.createElement('span');text.textContent=active.map(h=>`${h===gt?'GeckoTerminal':'CoinGecko'} ${hostPauseReason.get(h)==='opaque'?'response unreadable':'rate limit'}`).join(' · ')+'. Retry when the pause ends. Saved replays and copying still work.';note.append(text);const count=document.createElement('span');count.setAttribute('aria-hidden','true');note.append(count);}}
    if(active.length){const count=note.lastElementChild;const text=` ~${Math.ceil((Math.max(...active.map(h=>hostCooldown.get(h)))-Date.now())/1000)}s remaining.`;if(count.textContent!==text)count.textContent=text;}
  }
}
const RETRY_ATTEMPT_NOTES = {
  'Provider rate limited; try later': 'Last attempt: provider rate limited',
  'History request failed; try later': 'Last attempt: history request failed',
  'History service could not be reached; try later': 'Last attempt: history service could not be reached',
  'No readable response from the provider; cause unknown; try later': 'Last attempt: no readable response from the provider; cause unknown',
};
// While the pause is still on, the raw note ('try later') matches the current state.
// Once it ends, the note is about the last attempt only; the current state is that a retry is available.
function attemptDisplay(note){
  const past = RETRY_ATTEMPT_NOTES[note];
  if (!past || cooldownUntil() > Date.now()) return note;
  return `${past}; the pause has ended, retry is available now`;
}
function noteHTML(note, live){
  if (!note) return '';
  return live ? `<span data-attempt-note="${esc(note)}">${esc(attemptDisplay(note))}</span>` : esc(note);
}
function poolPauseMessage(){const left=Math.max(1,Math.ceil((cooldownUntil()-Date.now())/1000));const reason=hostPauseReason.get(new URL(GT_BASE).origin)==='opaque'?'response unreadable':'rate limit';return `GeckoTerminal paused (${reason}). Try again in ~${left}s.`;}
function pausedPoolAction(feedbackId){if(cooldownUntil()<=Date.now())return false;syncProviderControls();if(feedbackId){const el=document.getElementById(feedbackId);el.replaceChildren(document.createTextNode(poolPauseMessage()));}return true;}
const prefersReducedMotion=()=>{try{return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches??false;}catch(_){return false;}};
function focusPoolOutcome(result){const target=result.querySelector('.error-box h3')||result.querySelector('h3,.error-box')||result;target.tabIndex=-1;document.getElementById('pool-jump').hidden=false;target.focus();}
function wireLaunch(a,b, autoHistory=false) {
  const btn = document.getElementById('launch-load');
  const out = document.getElementById('launch-out');
  let previous=[], retryNote=null, lastSnapshot=null, evidenceKey=null;
  let pools=[a,b];
  const origin=poolRun, names=['Pool A','Pool B'];
  const mismatchSides=new Set(); // a mismatched side can never advance by retrying; it needs an edited address
  const retryTargets=()=>{
    return [0,1].filter(i=>previous[i]?.count!==60&&!mismatchSides.has(i));
  };
  const retryLabel=()=>`Retry launch history for ${retryTargets().map(i=>names[i]).join(' and ')}`;
  const syncHistory=()=>{if(origin===poolRun&&!btn.hidden&&!out.dataset.activeHistory&&cooldownUntil()>Date.now())gateOnCooldown(btn,previous.length?retryLabel():'Load launch history');};
  const watch=e=>{if(!btn.isConnected){document.removeEventListener('solscope:provider-pause',watch);return;}syncHistory();};
  document.addEventListener('solscope:provider-pause',watch);
  btn.addEventListener('click', async () => {
    if(origin!==poolRun||out.dataset.activeHistory)return;
    const existing=previous.length>0;
    if(cooldownUntil()>Date.now()){gateOnCooldown(btn,existing?retryLabel():'Load launch history');return;}
    btn.setAttribute('aria-disabled','true');out.dataset.activeHistory='true';
    const targets=existing?retryTargets():[0,1];
    if(!existing)out.innerHTML = '<p data-pending-history>Loading launch history…</p>';
    else announcePool(`Retrying launch history for ${targets.map(i=>names[i]).join(' and ')}. Previous evidence stays visible.`);
    const requestedAt=Date.now();
    const fetched=await Promise.all(pools.map(async(p,i)=>{
      const prior=previous[i];
      if(!targets.includes(i))return {...prior,attempt:{label:'Complete evidence kept'},retained:!!(prior&&(prior.count>0||(prior.values||[]).some(v=>v!=null)||(prior.coverage||[]).some(Boolean)))};
      if(existing&&!Number.isFinite(p.createdAt)){
        try{p=await loadPool(p.address);pools[i]=p;}catch(error){if(isPoolMismatch(error))mismatchSides.add(i);const hadPrior=!!(prior&&(prior.count>0||(prior.values||[]).some(v=>v!=null)||(prior.coverage||[]).some(Boolean)));return {...prior,retained:hadPrior,attempt:{label:isPoolMismatch(error)?'Provider returned a different pool address; no history was requested':'Pool details request could not be completed'}};}
      }
      const next=await fetchLaunch(p,existing);
      const attempt={at:next.attemptedAt,cached:next.cached,label:next.note||`${next.count??0} usable bars`,coverage:next.coverage};
      const unchanged=prior&&prior.count===next.count&&JSON.stringify(prior.values??null)===JSON.stringify(next.values??null)&&prior.w?.offset===next.w?.offset;
      const keepsPrior=prior?.coverage?.length===60&&(!next.coverage||prior.coverage.some((ok,j)=>ok&&!next.coverage[j]));
      const hadUsable=!!(prior&&(prior.count>0||(prior.values||[]).some(v=>v!=null)||(prior.coverage||[]).some(Boolean)));
      if(keepsPrior||unchanged)return {...prior,attempt,retained:hadUsable,rejectedCoverage:!!keepsPrior};
      return {...next,observedAt:next.fetchedAt||next.attemptedAt||requestedAt,attempt,retained:false};
    }));
    const [aa,bb]=fetched;
    [a,b]=pairLabels(...pools);
    previous=fetched;
    if(!out.isConnected||origin!==poolRun) return;
    delete out.dataset.activeHistory;btn.removeAttribute('aria-disabled');renderLaunch(out,a,b,aa,bb,null,true,false,true);wireMinuteTables(out);
    const context=out.closest('.compare').querySelector('.context-24');
    if(context&&(aa.totals?.[2]==null||bb.totals?.[2]==null)) {context.open=true; context.querySelector('summary').textContent='24-hour market context · not first-hour data';}
    const retryStatus=existing?targets.map(i=>`${names[i]}: ${attemptDisplay(fetched[i].attempt.label)}${fetched[i].retained?'; earlier evidence kept':''}.`).join(' '):'';
    const resultStatus=aa.totals?.[2]==null||bb.totals?.[2]==null?'First-hour comparison unavailable.':'First-hour comparison ready.';
    if(existing)out.insertAdjacentHTML('afterbegin',`<p tabindex="-1" class="history-result" data-history-result>${esc(retryStatus+' '+resultStatus)}</p>`);
    announcePool(existing?'':resultStatus);
    const digest=packReplay(a,b,{...aa,note:null},{...bb,note:null},'2000-01-01');
    const currentKey=JSON.stringify(digest);
    const fullEvidence=JSON.stringify([currentKey,aa.values,bb.values]);
    if(fullEvidence!==evidenceKey){lastSnapshot=packReplay(a,b,aa,bb,new Date().toISOString());evidenceKey=fullEvidence;}
    const snapshot=lastSnapshot;
    const share=shareTools(a,b,snapshot);
    out.closest('.compare').querySelector('.share-tools')?.remove();
    out.after(share);
    

    if(aa.count!==60 || bb.count!==60) out.insertAdjacentHTML('beforeend',`<p><a class="btn ghost" href="${esc(fullRecordedURL())}">Open the full synthetic replay</a></p>`);
    if (aa.count!==60 || bb.count!==60) {
      if(!retryNote){retryNote=document.createElement('p');retryNote.className='retry-note';document.getElementById('launch-pause-note').after(retryNote);}
      if(!retryTargets().length && mismatchSides.size){
        // Every pending side is an identity conflict: a history retry cannot advance it.
        btn.hidden=true;
        const sides=[...mismatchSides].map(i=>names[i]).join(' and ');
        retryNote.textContent=`${sides} returned a different pool address from the provider, so its history cannot be retried with this address. Edit ${sides} above to compare a different pool; the other side’s evidence stays on this page. `;
        const edit=document.createElement('button');edit.type='button';edit.className='btn ghost';edit.textContent=`Edit ${sides}`;
        edit.addEventListener('click',()=>{const f=document.getElementById(mismatchSides.has(0)?'pool-input':'pool-input-b');f.focus();f.select();});
        retryNote.append(edit);
      } else {
        btn.hidden=false;gateOnCooldown(btn,retryLabel());syncProviderControls();
        const pending=retryTargets();
        const side=i=>previous[i]?.count==null?`${names[i]} has no usable history yet`:`${names[i]} is incomplete`;
        retryNote.textContent=pending.some(i=>!Number.isFinite(pools[i].createdAt))?'Retry looks up any missing creation time before requesting that pool’s history.':pending.length===1?'Retry checks only the side named above and keeps the other side.':pending.map(side).join('; ')+'. Retry checks these histories only, without looking up the pools again.';
      }
      if(cooldownUntil()>Date.now())gateOnCooldown(document.getElementById('pool-btn'),'Compare first hour');
    } else { btn.hidden=true;out.closest('.launch-block').querySelector('#launch-pause-note').hidden=true;retryNote?.remove();retryNote=null; }
    if(existing)out.querySelector('[data-history-result]').focus();
  });
  if(autoHistory) btn.click();
}

const RECORDED_STORIES = [];
function renderCompare(a, b, autoHistory=false) {
  [a,b]=pairLabels(a,b);
  // Unequal windows: when either side is younger than 24h its trailing metrics
  // cover its whole lifetime, not a full day. Keep the actual figures, but call
  // no leader on trailing-24h activity metrics. Liquidity is a current snapshot
  // and stays directly comparable.
  const hasAge = p => Number.isFinite(p.ageH) && p.ageH >= 0;
  const partial = [a, b].some(p => !hasAge(p) || p.ageH < 24);
  const coverage = p => hasAge(p) ? Math.min(1, p.ageH / 24) : null;
  const act = partial ? null : true;
  const rows = [
    metricRow('liquidity', 'USD parked in the pool, now', a.liq, b.liq, fmtUSD, true),
    metricRow('volume', 'USD traded, trailing 24h', a.vol24, b.vol24, fmtUSD, act),
    metricRow('turnover', 'trailing-24h volume ÷ liquidity measured now', turnover(a), turnover(b), fmtTurnover, act),
    metricRow('trades', 'count, trailing 24h', a.txns24, b.txns24, (v) => v?.toLocaleString('en-US') ?? 'n/a', act),
    metricRow('buy share', '% of 24h trades that were buys', buyShare(a), buyShare(b), (v) => v == null ? '-' : v.toFixed(0) + '%', act),
    metricRow('price', 'change, trailing 24h', a.chg24, b.chg24, pct, null),
    metricRow('age', 'since onchain creation', a.ageH, b.ageH, fmtAge, null),
    metricRow('24h coverage', 'share of the trailing-24h window the pool has existed', coverage(a), coverage(b), (v) => v == null ? '-' : Math.floor(v * 100) + '%', null),
  ].join('');
  const sourceTime = t => t ? new Date(t).toISOString().slice(0,16).replace('T',' ') + ' UTC' + (Date.now() - t > CACHE_TTL_MS ? ' (cached)' : '') : 'fetch time unavailable';
  const take = [];
  if (!partial) {
    if (turnover(a) != null && turnover(b) != null && turnover(a) !== turnover(b)) {
      const hi = turnover(a) > turnover(b) ? a : b, lo = turnover(a) > turnover(b) ? b : a;
      take.push(`<b>${esc(hi.name)}</b> trades more per dollar of liquidity (${fmtTurnover(turnover(hi))} vs ${fmtTurnover(turnover(lo))}).`);
    }
    if (buyShare(a) != null && buyShare(b) != null && buyShare(a) !== buyShare(b)) {
      const hi = buyShare(a) > buyShare(b) ? a : b;
      take.push(`<b>${esc(hi.name)}</b> has the higher buy share today.`);
    }
  }
  if (isFinite(a.ageH) && isFinite(b.ageH) && Math.abs(a.ageH - b.ageH) > 24) {
    const old = a.ageH > b.ageH ? a : b;
    take.push(`<b>${esc(old.name)}</b> is the older pool (${fmtAge(Math.max(a.ageH, b.ageH))} vs ${fmtAge(Math.min(a.ageH, b.ageH))}); read its numbers against a longer track record.`);
  }
  const young = [a, b].filter(p => isFinite(p.ageH) && p.ageH < 24);
  const full = [a, b].filter(p => isFinite(p.ageH) && p.ageH >= 24);
  const coverPct = (p) => Math.floor(Math.min(1, p.ageH / 24) * 100);
  const warn = [a, b].some(p => !hasAge(p)) ? `<div class="cmp-warn">⚠ Coverage could not be verified for ${[a, b].filter(p => !hasAge(p)).map(p => `<b>${esc(p.name)}</b>`).join(" and ")}. The activity figures are shown without rankings. Liquidity is a current snapshot.</div>` : young.length ? `<div class="cmp-warn">⚠ Unequal windows: ${young.map(p => `<b>${esc(p.name)}</b> has only ${p.ageH >= 23 ? `${Math.floor(p.ageH)}h ${Math.floor((p.ageH%1)*60)}m` : fmtAge(p.ageH)} of history (${coverPct(p)}% of a full day)`).join('; ')}${full.length ? `, while ${full.map(p => `<b>${esc(p.name)}</b>`).join(' and ')} cover${full.length > 1 ? '' : 's'} a full day` : ''}. Figures below are the actual numbers, but no leader is called on trailing-24h activity (volume, turnover, trades, buy share). Only liquidity, a current snapshot, is compared directly.</div>` : '';
  document.getElementById('pool-result').innerHTML = `
    <div class="payoff compare">
      <h3 tabindex="-1">${esc(a.name)} <span class="vs">vs</span> ${esc(b.name)}</h3>
      <section class="launch-block" aria-labelledby="launch-title">
        <div><h3 id="launch-title">Replay the first hour</h3><p>Compare gross USD trading volume over the first 60 complete minutes of each pool.</p></div>
        <button id="launch-load" class="btn ghost" type="button">Load launch history</button><p id="launch-pause-note" hidden></p>
        <div id="launch-out" aria-live="polite"></div>
      </section>
      <details class="context-24"><summary>24-hour market context</summary>
      <p class="mnote">Same units on both sides; coverage may differ: a pool younger than 24h shows its whole lifetime, not a full day (see the warning and the 24h coverage row). On-chain data provided by GeckoTerminal. Pool A: ${sourceTime(a.fetchedAt)} · Pool B: ${sourceTime(b.fetchedAt)}. This is a comparison, not a risk verdict or advice.</p>
      ${warn}
      ${take.length ? `<p class="verdict">${take.join(' ')}</p>` : ''}
      <div class="table-wrap"><table class="cmp mono">
        <thead><tr><th>metric</th><th>${esc(a.name)}</th><th>${esc(b.name)}</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div></details>
    </div>`;
  document.querySelector('#pool-result .compare').append(shareTools(a,b));
  wireLaunch(a,b,autoHistory);
}

async function checkPool(address, run=++poolRun) {
  const result = document.getElementById('pool-result');
  const btn = document.getElementById('pool-btn');
  const clean = (address || '').trim();
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(clean)) {
    result.innerHTML = '<div class="error-box">That does not look like a Solana address (base58, 32-44 characters).</div>';
    return;
  }
  btn.disabled = true;
  result.innerHTML = '<div class="check-examples" data-pending-pools role="status">Checking onchain data...</div>';
  try {
    const pool = await loadPool(clean);
    // The report renders as soon as the pool's own metadata is here. The liquidity
    // verdict is filled in by updatePayoffVerdict if the reference snapshot exists
    // or arrives later; it never blocks the report and never renders empty.
    if(run===poolRun) {renderPayoff(pool);focusPoolOutcome(result);}
  } catch (e) {
    if(run===poolRun){result.innerHTML = `<div class="error-box" role="alert">${poolError(e)}</div>`;focusPoolOutcome(result);}
  } finally { if(run===poolRun) gateOnCooldown(btn,'Compare first hour'); }
}

function parsePoolInput(value) {
  const text=(value||'').trim();
  if(!text || ADDR_RE.test(text)) return text;
  try {
    const u=new URL(text);
    const match=u.pathname.match(/^\/(?:[a-z]{2}\/)?solana\/pools\/([1-9A-HJ-NP-Za-km-z]{32,44})\/?$/);
    if (u.protocol==='https:' && ['www.geckoterminal.com','geckoterminal.com'].includes(u.hostname) && !u.username && !u.password && !u.port && match) return match[1];
  } catch (_) {}
  return null;
}
function poolError(error) {
  const message=String(error?.message);
  if(isPoolMismatch(error))return 'GeckoTerminal returned a different pool address than requested. No history was requested. Check the pool link, use another address, or open the synthetic replay.';
  if(error?.cause==='opaque')return 'The browser could not read a response from the provider. The cause is unknown. Wait before retrying, or open the synthetic example.';
  if(message.includes('429')) {
    const until=hostCooldown.get(new URL(GT_BASE).origin)||0, left=Math.max(0,Math.ceil((until-Date.now())/1000));
    return `The data provider is rate limiting requests. Try again${left?` in ~${left}s`:' later'}, or open the synthetic example.`;
  }
  if(message==='HTTP 404') return 'GeckoTerminal did not find that Solana pool. Check that you entered the pool address, not a token mint.';
  return 'Could not reach the pool data. Try again, or open the synthetic example.';
}
function updateTrendingAge(){
  const el=document.getElementById('trend-age'), ts=lastFetch[TREND_KEY];
  if(!el) return;
  const cached=!!ts&&lastFetchKind[TREND_KEY]==='cache', failed=cached&&lastFetchFailed[TREND_KEY];
  const age=ts?Math.max(0,Math.floor((Date.now()-ts)/60000)):null;
  const empty=!lastTrending.length;
  el.textContent=empty?'NO SNAPSHOT':cached?(age===0?'CACHED <1M OLD':`CACHED · ${age}M OLD`):age===0?'UPDATED <1M AGO':`UPDATED ${age}M AGO`;
  el.classList.toggle('nostamp',empty);
  el.classList.toggle('cached',!empty&&cached);
  if(failed&&!empty)el.textContent='REFRESH FAILED · CACHE';
  el.title=empty?'No selectable pools in the latest trending response':cached?'Showing the last saved provider response: the latest refresh failed or has not run yet':'Age of this browser’s provider response or cache, not upstream market time';
}
function normalizePoolName(value){return value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();}
function poolNameMatches(value){
  const text=value.trim(), suffix=text.match(/ · ([1-9A-HJ-NP-Za-km-z]{32,44})$/);
  const source=lastTrending.length?lastTrending:trendingRows(readCache(TREND_KEY,false));
  const rows=[...new Map(source.filter(r=>poolId(r.address)).map(r=>[r.address,r])).values()];
  const key=normalizePoolName(text), raw=r=>r.rawName??r.name;
  const exact=rows.filter(r=>suffix?r.address===suffix[1]&&(r.name===text.slice(0,suffix.index)||raw(r)===text.slice(0,suffix.index)):normalizePoolName(raw(r))===key);
  const short=rows.filter(r=>key&&normalizePoolName(raw(r).split('/')[0]).trim()===key);
  return {snapshot:rows,matches:exact.length?exact:short};
}
function selectedPool(value){
  const direct=parsePoolInput(value);
  if(direct!==null)return direct;
  const {matches}=poolNameMatches(value);
  return matches.length===1?matches[0].address:matches.length>1?'ambiguous':null;
}
function updateNameScope(){
  const el=document.getElementById('name-scope');if(!el)return;
  const n=new Map(lastTrending.filter(r=>poolId(r.address)).map(r=>[r.address,r])).size;
  el.textContent=n?`Name search covers the ${n} trending pool${n===1?'':'s'} loaded in this browser, not every Solana pool.`:'Name search needs a trending snapshot; paste a pool link or address in the meantime.';
}
function showNameChoices(id,raw,which,opts={}){
  const box=document.getElementById('pool-name-choices');box.replaceChildren();box.hidden=true;
  const {matches,snapshot}=poolNameMatches(raw);
  const key=normalizePoolName(raw);
  const exact=!opts.list&&matches.length>1;
  const suggestions=opts.list??(exact?matches:snapshot.filter(r=>key.length>=2&&normalizePoolName(r.name).startsWith(key)).slice(0,4));
  if(!suggestions.length)return;
  const heading=document.createElement('p');heading.textContent=opts.heading??(exact?`Choose the exact pool for ${which}:`:`Similar names for ${which} (trending only):`);
  box.append(heading);
  for(const row of suggestions){
    const pick=document.createElement('button');pick.type='button';pick.className='btn ghost pick-identity';
    pick.innerHTML=`<span>${esc(withoutPoolSuffix(row.name,row.address))}${row.dex?' · '+esc(row.dex):''} · ${esc(row.address.slice(0,5))}…${esc(row.address.slice(-6))}</span><code>${esc(row.address)}</code><span class="pick-meta">${esc(fmtAge(row.ageH))} · liquidity ${esc(fmtUSD(row.liq))} · GeckoTerminal</span>`;
    pick.addEventListener('click',()=>{const field=document.getElementById(id);field.value=row.address;selectionEdited();announcePool(`${which}: selected ${row.name} (${row.address.slice(0,5)}…${row.address.slice(-6)}). Choose Compare to load this selection.`);field.focus();});
    box.append(pick);
  }
  box.hidden=false;
  box.onkeydown=e=>{if(e.key==='Escape'){e.preventDefault();clearPoolErrors();document.getElementById(id)?.focus();}};
  if(exact||opts.focus)setTimeout(()=>{const first=box.querySelector('button');if(first&&!box.hidden)first.focus();},0);
}
function clearPoolErrors(){const choices=document.getElementById('pool-name-choices');if(choices){choices.hidden=true;choices.replaceChildren();}for(const id of ['pool-input','pool-input-b']){const field=document.getElementById(id),msg=document.getElementById(id+'-error');field.removeAttribute('aria-invalid');msg.hidden=true;msg.textContent='';}}
function poolInputError(id,text,withLink=false){ const field=document.getElementById(id), msg=document.getElementById(id+'-error');field.setAttribute('aria-invalid','true');msg.hidden=false;msg.textContent=text;
  if(withLink){msg.append(' ');const a=document.createElement('a');a.href='https://www.geckoterminal.com/solana/pools';a.target='_blank';a.rel='noopener noreferrer';a.textContent='Find it on GeckoTerminal';msg.append(a,', then paste its link or address.');}
  markStaleResult();field.focus(); }
function shortRef(v){const t=(v||'').trim();if(!t)return 'empty';if(ADDR_RE.test(t))return '…'+t.slice(-6);return t.length>24?t.slice(0,24)+'…':t;}
function chooseReplace(question,actions){
  document.getElementById('pool-chooser')?.remove();
  const before=document.activeElement;
  const box=document.createElement('div');box.id='pool-chooser';box.className='pool-chooser';box.setAttribute('role','group');
  const q=document.createElement('p');q.id='pool-chooser-q';q.tabIndex=-1;q.textContent=question;box.append(q);
  box.setAttribute('aria-labelledby','pool-chooser-q');
  box.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();box.querySelector('[data-keep]')?.click();}});
  for(const [label,apply] of actions){const btn=document.createElement('button');btn.type='button';btn.className='btn ghost';btn.textContent=label;
    btn.addEventListener('click',()=>{apply();box.remove();selectionEdited();document.getElementById('pool-btn').click();});box.append(btn);}
  const keep=document.createElement('button');keep.type='button';keep.className='btn ghost';keep.dataset.keep='true';keep.textContent='Keep my pools';keep.addEventListener('click',()=>{box.remove();if(before?.isConnected&&before!==document.body)before.focus();else document.getElementById('pool-input').focus();});box.append(keep);
  clearPoolErrors(); announcePool('');document.getElementById('pool-feedback').after(box);q.focus();
}
function markStaleResult(){
  const result=document.getElementById('pool-result');
  if(!result.firstElementChild || result.querySelector('.stale-flag')) return;
  const flag=document.createElement('p');flag.className='stale-flag';flag.id='previous-result-note';
  const pair=result.querySelector('.compare > h3')?.textContent.trim();
  const previousError=result.firstElementChild.matches('[role=alert],.error-box');
  const canShare=result.querySelector('.replay-quick button,[data-frozen],[data-live],[data-save],[data-summary],[data-export]');
  flag.textContent=`Previous ${previousError?'attempt':'result'}${pair?`: ${pair}`:''}. This does not reflect the current fields.${previousError?' The error below is for the earlier selection.':canShare?' Share actions here apply only to the previous result.':''}`;
  for(const button of result.querySelectorAll('.replay-quick button,[data-frozen],[data-live],[data-save],[data-summary],[data-export]')) {
    button.setAttribute('aria-describedby',flag.id);
    button.textContent=button.textContent.startsWith('Copy ')?button.textContent.replace('Copy ','Copy previous '):button.textContent+' (previous result)';
  }
  result.prepend(flag);
}
function selectionEdited(){
  ++poolRun;
  clearPoolErrors();document.getElementById('pool-chooser')?.remove();
  const result=document.getElementById('pool-result');
  const pending=result.querySelector('[data-pending-pools],[data-pending-history]');
  pending?.remove();
  if(pending?.matches('[data-pending-history]'))result.querySelector('.share-tools')?.remove();
  const history=result.querySelector('#launch-load');if(history){history.disabled=true;history.hidden=true;}
  markStaleResult();
  const jump=document.getElementById('pool-jump');jump.hidden=true;
  gateOnCooldown(document.getElementById('pool-btn'),'Compare first hour');
  if(pending||result.querySelector('[data-active-history]'))announcePool('Selection changed. The earlier request will not update this view. Choose Compare to check the current fields.');
  else if(result.firstElementChild)announcePool('Fields changed. What is shown below belongs to the previous selection. Choose Compare to check the current fields.');
  else announcePool('');
}
function announcePool(text) { document.getElementById('pool-feedback').textContent=text; }
let poolRun=0;
let lastTrending = [];

const poolSessionCache = new Map(); // session-only evidence of pools already loaded, keyed by address
function renderOneSided(good, goodA, reason, a, b, autoHistory=false) {
  const result = document.getElementById('pool-result');
  const badSide = goodA ? 'B' : 'A', mismatch = isPoolMismatch(reason);
  result.innerHTML = `<div class="error-box" role="alert">Pool ${badSide} could not be loaded: ${poolError(reason)} <p>Pool A: <code>${esc(a)}</code><br>Pool B: <code>${esc(b)}</code></p>${mismatch?`<button type="button" class="btn ghost" data-edit-side>Edit Pool ${badSide}</button>`:''} <a class="btn ghost" href="${esc(fullRecordedURL())}">Open the full synthetic replay</a> ${mismatch?'':`<button type="button" class="btn ghost" data-retry-pair>Retry pool details for Pool ${badSide}</button>`}</div>
      <div class="payoff compare partial-one"><h3 tabindex="-1">${esc(good.name)} <span class="vs">· Pool ${goodA?'A':'B'} only</span></h3>
      <p class="mnote">Individual data for the side that loaded; no comparison and no leader. On-chain data provided by GeckoTerminal · ${good.fetchedAt?new Date(good.fetchedAt).toISOString().slice(0,16).replace('T',' ')+' UTC':'fetch time unavailable'}.</p>
      <div class="table-wrap"><table class="cmp mono"><thead><tr><th>metric</th><th>${esc(good.name)}</th></tr></thead><tbody>${[
        ['liquidity','USD parked in the pool, now',fmtUSD(good.liq)],
        ['volume','USD traded, trailing 24h',fmtUSD(good.vol24)],
        ['turnover','trailing-24h volume ÷ liquidity measured now',fmtTurnover(turnover(good))],
        ['trades','count, trailing 24h',good.txns24==null?'n/a':good.txns24.toLocaleString('en-US')],
        ['buy share','% of 24h trades that were buys',buyShare(good)==null?'-':buyShare(good).toFixed(0)+'%'],
        ['price','change, trailing 24h',pct(good.chg24)],
        ['age','since onchain creation',fmtAge(good.ageH)],
      ].map(([l,u,v])=>`<tr><th scope="row">${l}<span class="munit">${u}</span></th><td>${v}</td></tr>`).join('')}</tbody></table></div></div>`;
  if(mismatch){result.querySelector('[data-edit-side]')?.addEventListener('click',()=>{const f=document.getElementById(goodA?'pool-input-b':'pool-input');f.focus();f.select();});}
  else result.querySelector('[data-retry-pair]')?.addEventListener('click',async()=>{
    if(pausedPoolAction())return;
    const run=++poolRun, bad=goodA?b:a;
    announcePool(`Retrying pool details for Pool ${badSide} only; Pool ${goodA?'A':'B'} evidence stays.`);
    try{
      const fixed=await loadPool(bad);
      if(run!==poolRun)return;
      poolSessionCache.set(bad,fixed);
      renderCompare(goodA?good:fixed, goodA?fixed:good, autoHistory);
      document.getElementById('pool-jump').hidden=false;
      result.querySelector('h3')?.focus();
    }catch(e){
      if(run!==poolRun)return;
      if(isPoolMismatch(e))mismatchedPoolAddresses.add(bad);
      renderOneSided(good,goodA,e,a,b,autoHistory);
    }
  });
  syncProviderControls();focusPoolOutcome(result);announcePool(`Pool ${badSide} could not be loaded. Pool ${goodA?'A':'B'} is shown as individual data; no comparison was run.`);
}
async function comparePools(addrA, addrB, autoHistory=false) {
  const result = document.getElementById('pool-result');
  const btn = document.getElementById('pool-btn');
  if(cooldownUntil()>Date.now()){gateOnCooldown(btn,'Compare first hour');return;}
  const run=++poolRun;
  const a = parsePoolInput(addrA), b = parsePoolInput(addrB);
  announcePool('');
  if (!ADDR_RE.test(a)) { result.innerHTML = '<div class="error-box">Pool A does not look like a Solana pool address or a GeckoTerminal Solana pool link.</div>'; return; }
  if (b===null || (b && !ADDR_RE.test(b))) { result.innerHTML = '<div class="error-box">Pool B does not look like a Solana pool address or a GeckoTerminal Solana pool link.</div>'; return; }
  if (b && a === b) { result.innerHTML = '<div class="error-box">That is the same pool twice. Pick two different pools to compare.</div>'; return; }
  if (!b) return checkPool(a,run); // single-pool report
  btn.disabled = true;
  // A side already known to return a different pool address cannot be fixed by
  // asking again: show the conflict and the way back to its field, and keep the
  // valid side's evidence from this session instead of requesting it again.
  if (mismatchedPoolAddresses.has(a) !== mismatchedPoolAddresses.has(b)) {
    const cachedGood = poolSessionCache.get(mismatchedPoolAddresses.has(a) ? b : a);
    if (cachedGood) { renderOneSided(cachedGood, !mismatchedPoolAddresses.has(a), mismatchError(), a, b, autoHistory); return; }
  }
  result.innerHTML = '<div class="check-examples" data-pending-pools role="status">Fetching both pools...</div>';
  try {
    const [ra, rb] = await Promise.allSettled([loadPool(a), loadPool(b)]);
    if(run!==poolRun) return;
    if(ra.status==='fulfilled') poolSessionCache.set(a, ra.value);
    if(rb.status==='fulfilled') poolSessionCache.set(b, rb.value);
    if(ra.status==='fulfilled'&&rb.status==='fulfilled') { renderCompare(ra.value, rb.value, autoHistory); announcePool(autoHistory?'Pool details loaded. Loading first-hour history.':'Pool details loaded. First-hour history not yet checked.'); document.getElementById('pool-jump').hidden=false; result.querySelector('h3')?.focus(); }
    else if(ra.status!==rb.status) {
      renderOneSided(ra.status==='fulfilled'?ra.value:rb.value, ra.status==='fulfilled', ra.status==='fulfilled'?rb.reason:ra.reason, a, b, autoHistory);
    }
    else {
      result.innerHTML=`<section class="error-box" role="alert"><h3>Pool details not loaded</h3><p>Pool A <code>${esc(a)}</code>: ${esc(poolError(ra.reason))}</p><p>Pool B <code>${esc(b)}</code>: ${esc(poolError(rb.reason))}</p>${isPoolMismatch(ra.reason)||isPoolMismatch(rb.reason)?'':'<button type="button" class="btn ghost" data-retry-pair>Retry pool details</button>'} <a class="btn ghost" href="${esc(fullRecordedURL())}">Open the full synthetic replay</a></section>`;
      result.querySelector('[data-retry-pair]')?.addEventListener('click',()=>{if(!pausedPoolAction())comparePools(a,b,autoHistory);});syncProviderControls();focusPoolOutcome(result);
    }
  } catch (e) {
    if(run===poolRun) result.innerHTML = `<div class="error-box" role="alert">${poolError(e)} <p>Pool A: <code>${esc(a)}</code><br>Pool B: <code>${esc(b)}</code></p><a class="btn ghost" href="${esc(fullRecordedURL())}">Open the full synthetic replay</a> <a class="btn ghost" href="${esc(replayURL(a,b))}">Link to the attempted pair</a></div>`;
  } finally { if(run===poolRun) gateOnCooldown(btn,'Compare first hour'); }
}

function wirePoolChecker() {
  document.addEventListener('solscope:provider-pause',syncProviderControls);
  if(typeof window!=='undefined'){window.addEventListener('storage',e=>{if(e.key===PAUSE_KEY){restoreProviderPauses();document.dispatchEvent(new CustomEvent('solscope:provider-pause'));}});setInterval(syncProviderControls,1000);}
  syncProviderControls();
  const input = document.getElementById('pool-input');
  const inputB = document.getElementById('pool-input-b');
  const go = () => {
    const submit=document.getElementById('pool-btn');
    if(submit.disabled) return;
    if(cooldownUntil()>Date.now()){gateOnCooldown(submit,'Compare first hour');announcePool(hostPauseReason.get(new URL(GT_BASE).origin)==='opaque'?'The browser could not read the provider response. Wait for the retry timer or open the synthetic replay.':'The provider is rate limiting requests. Wait for the retry timer or open the synthetic replay.');return;}
    clearPoolErrors(); announcePool('');
    document.getElementById('pool-chooser')?.remove();
    const firstToken=r=>normalizePoolName((r.rawName??r.name).split('/')[0]).trim();
    const resolveField=field=>{
      const direct=parsePoolInput(field.value);
      if(direct!==null)return {addr:direct};
      const {matches,snapshot}=poolNameMatches(field.value);
      const info={matches,snapshot,addr:matches.length===1?matches[0].address:matches.length>1?'ambiguous':null};
      if(matches.length===1){
        const base=firstToken(matches[0]);
        info.alternatives=snapshot.filter(r=>r.address!==matches[0].address&&firstToken(r)===base&&base);
      }
      return info;
    };
    const infoA=resolveField(input), infoB=resolveField(inputB);
    const a=infoA.addr, b=infoB.addr;
    const fail=(id,v,which,raw)=>{
      if(v==='ambiguous'){poolInputError(id,`Several trending pools match ${which}. Choose the exact pool below or paste its address.`);showNameChoices(id,raw,which);return;}
      if(/^https?:\/\/\S+$/i.test(raw.trim())) return poolInputError(id,`That link format isn't supported for ${which}. Paste the GeckoTerminal pool page: https://www.geckoterminal.com/solana/pools/<pool address>.`);
      if(!poolNameMatches(raw).snapshot.length) return poolInputError(id,`The trending snapshot is unavailable, so name search can't check ${which}. Paste a GeckoTerminal Solana pool link or pool address.`);
      poolInputError(id,`${which} was not found in the ${poolNameMatches(raw).snapshot.length} trending pools covered by name search.`,true);showNameChoices(id,raw,which);
    };
    document.getElementById('pool-jump').hidden=true;
    if(!ADDR_RE.test(a||'')){if(!input.value.trim())poolInputError('pool-input','Enter a name, link or address for Pool A.');else fail('pool-input',a,'Pool A',input.value);return;}
    if(b===null||b==='ambiguous'){fail('pool-input-b',b,'Pool B',inputB.value);return;}
    if(a===b){poolInputError('pool-input-b','Pool B is the same as Pool A. Choose a different pool.');return;}
    const withAlt=[['pool-input',infoA,'Pool A'],['pool-input-b',infoB,'Pool B']].find(([,info])=>info.alternatives?.length);
    if(withAlt){const [id,info,which]=withAlt;
      showNameChoices(id,document.getElementById(id).value,which,{list:[...info.matches,...info.alternatives],heading:`One exact match for ${which}; similar trending pools exist. Pick one or paste an address:`,focus:true});
      return;}
    comparePools(a,b,true);
  };
  [input,inputB].forEach(field=>{
    field.addEventListener('input',selectionEdited);
    field.addEventListener('keydown',e=>{if(e.key!=='Escape')return;const names=document.getElementById('pool-name-choices'), chooser=document.getElementById('pool-chooser');if(chooser||!names.hidden){e.preventDefault();chooser?.remove();clearPoolErrors();field.focus();}});
  });
  document.getElementById('pool-jump').addEventListener('click',e=>{e.preventDefault();const result=document.getElementById('pool-result');result.focus({preventScroll:true});result.scrollIntoView({block:'start'});});
  document.getElementById('retry-trending').addEventListener('click',async e=>{e.currentTarget.disabled=true;try{await refresh(false,true);}finally{const b=document.getElementById('retry-trending'), host=[new URL(GT_BASE).origin,new URL(CG_BASE).origin].sort((a,b)=>(hostCooldown.get(b)||0)-(hostCooldown.get(a)||0))[0];gateOnCooldown(b,'Refresh live data',host);}});
  document.getElementById('pool-btn').addEventListener('click', go);
  const recordedFull=document.getElementById('example-recipient-full');
  if(recordedFull) recordedFull.href=fullRecordedURL();
  const pasteBtn = document.getElementById('paste-btn');
  const feedback = document.getElementById('pool-feedback');
  if (pasteBtn && navigator.clipboard?.readText) {
    pasteBtn.addEventListener('click', async () => {
      const target = input.value.trim() && !inputB.value.trim() ? inputB : input;
      try {
        const t = (await navigator.clipboard.readText()).trim();
        if (t && target.value.trim()) { feedback.textContent = 'Both fields are filled. Select the address you want to replace, then paste directly.'; }
        else if (t) { target.value = t; selectionEdited();feedback.textContent = 'Pasted. Select Compare when the addresses are ready.'; }
        else { feedback.textContent = 'Clipboard is empty. Paste the pool address into the field.'; }
      } catch (_) { feedback.textContent = 'Clipboard access unavailable. Paste directly into the selected field.'; }
      target.focus();
    });
  } else if (pasteBtn) { pasteBtn.addEventListener('click',()=>{ (input.value.trim()&&!inputB.value.trim()?inputB:input).focus(); feedback.textContent='Paste the address directly into the selected field.'; }); }
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  if (inputB) inputB.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  const top2 = document.getElementById('cmp-top2');
  if (top2) top2.addEventListener('click', () => {
    if(pausedPoolAction('pool-pick-feedback'))return;
    const t = lastTrending.filter(x => x.address).slice(0, 2);
    if (t.length !== 2) return;
    const aVal=input.value.trim(), bVal=inputB.value.trim();
    const same=aVal===t[0].address && bVal===t[1].address;
    if (same || (!aVal && !bVal)) { input.value=t[0].address; inputB.value=t[1].address; document.getElementById('pool-btn').click(); return; }
    chooseReplace(`Use the top 2 trending pools (${t[0].name} vs ${t[1].name})?`,[['Replace both fields',()=>{input.value=t[0].address;inputB.value=t[1].address;}]]);
  });
  const legacy = new URLSearchParams(location.hash.slice(1));
  const m = ADDR_RE.test(legacy.get('pool') || '') ? [null,legacy.get('pool')] : null;
  const mb = ADDR_RE.test(legacy.get('vs') || '') ? [null,legacy.get('vs')] : null;
  if (m) {
    input.value = m[1];
    if (mb && inputB) { inputB.value = mb[1]; comparePools(m[1], mb[1]); }
    else checkPool(m[1]);
  }
}

function tickerUnavailable() {
  const el = document.getElementById('ticker');
  if (!el) return;
  el.textContent = 'Trending feed unavailable';
  el.classList.add('static');
}
function fillTicker(trending) {
  const el = document.getElementById('ticker');
  if (!el || !trending.length) return;
  el.classList.remove('static');
  const items = trending.map(t =>
    `<span class="ticker-item"><b>${esc(t.name)}</b> <span class="${t.chg24 >= 0 ? 'pos' : 'neg'}">${pct(t.chg24)}</span> liq ${fmtUSD(t.liq)} · ${fmtAge(t.ageH)}</span>`
  ).join('<span class="ticker-item dim">·</span>');
  el.innerHTML = items;
}

function fillExamples(trending) {
  const el = document.getElementById('pool-examples');
  const chips = trending.filter(t => t.address).slice(0, 3)
    .map(t => `<button type="button" data-addr="${esc(t.address)}" title="${esc(t.address)} · GeckoTerminal snapshot"><span>${esc(withoutPoolSuffix(t.name,t.address))}${t.dex?` · ${esc(t.dex)}`:''} · …${esc(t.address.slice(-6))}</span><span class="chip-meta">${esc(fmtAge(t.ageH))} · liq ${esc(fmtUSD(t.liq))}</span></button>`).join('');
  if (chips) {
    el.innerHTML = 'try one trending now: ' + chips;
    el.querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
      const A = document.getElementById('pool-input'), B = document.getElementById('pool-input-b');
      const addr=b.dataset.addr, aVal=A.value.trim(), bVal=B.value.trim(), go=()=>document.getElementById('pool-btn').click();
      if (pausedPoolAction('pool-pick-feedback')||document.getElementById('pool-btn').disabled) return;
      if (!aVal){if(selectedPool(bVal)===addr){checkPool(addr);return;}A.value=addr;go();return;}
      if (selectedPool(aVal)===addr || selectedPool(bVal)===addr){go();return;}
      if (!bVal) { B.value=addr; go(); return; }
      chooseReplace(`Both fields are filled. Replace one with ${b.textContent}?`,[
        [`Replace Pool A (${shortRef(aVal)})`,()=>{A.value=addr;}],[`Replace Pool B (${shortRef(bVal)})`,()=>{B.value=addr;}]]);
    }));
  } else el.textContent='Not enough trending pools are available. Enter addresses or open the synthetic replay.';
}

async function loadSolPrice(fresh=false) {
  const j = await fetchJSON(`${CG_BASE}/simple/price?ids=solana&vs_currencies=usd&include_24hr_change=true`,false,fresh);
  return j.solana;
}

function srcFail(id, source, err) {
  const el=document.getElementById(id);
  if (el) el.textContent=err?.message==='No usable rows'?`Source: ${source} · response had no usable rows`:`Source: ${source} · update failed (${String(err?.message||'unavailable')}) · no new data shown`;
}
function showError(id, msg) {
  const el = document.getElementById(id);
  if (el) el.innerHTML = `<div class="${msg==='No usable rows'?'mnote':'error-box'}">${msg==='No usable rows'?'The provider returned no usable rows for this section.':`Could not load this section (${esc(msg)}).`} <a href="${esc(fullRecordedURL())}">Open the synthetic replay</a>.</div>`;
}

/* ---------- refresh ---------- */
async function refresh(automatic=false,fresh=false) {
  if(refresh.active || (automatic&&manualResumeHosts.size)) return;
  refresh.active=true;
  try {
  const note=document.getElementById('refresh-note');
  const used={};
  const clear=(...ids)=>ids.forEach(id=>document.getElementById(id).replaceChildren());

  const settle=promise=>promise.then(value=>({value}),error=>({error}));
  const solRun=settle(loadSolPrice(fresh)), newRun=settle(loadNewPools(fresh)), trendRun=settle(loadTrending(fresh)), catRun=settle(loadSectors(fresh)), tokRun=settle(loadSolanaTokens(fresh));
  const drawPrice=solRun.then(({value:sol,error})=>{
  if(error&&String(error.message).includes('429'))used.rate=(used.rate||0)+1;
  const priceOK=used.price=Number.isFinite(sol?.usd);
  document.getElementById('sol-price').textContent=priceOK?`SOL $${sol.usd.toFixed(2)} (${pct(sol.usd_24h_change)})`:'SOL price unavailable';
  });
  const drawFresh=newRun.then(fresh=>{const newPools=fresh.value?.pools||[];used.fresh=newPools.length>0;used.partial=fresh.value?.partial;
  if(fresh.value?.partialReason?.includes('rate limited')||(fresh.error&&String(fresh.error.message).includes('429')))used.rate=(used.rate||0)+1;
  if(!newPools.length){lastFreshLiqs=[];lastFreshLiqsAt=0;updatePayoffVerdict();for(const id of ['stat-pools','stat-dead','stat-medliq'])document.getElementById(id).textContent='n/a';clear('fresh-insight');srcFail('src-fresh','GeckoTerminal',fresh.error||Error('No usable rows'));showError('fresh-chart',fresh.error?.message||'No usable rows');}


  if (newPools && newPools.length) {
    lastFreshLiqs = newPools.map(p => ({ liq: p.liq }));
    lastFreshLiqsAt = Date.now();
    freshReadyResolve();
    updatePayoffVerdict();
    const dist = [
      { label: '< $1K', count: 0, sub: 'minimal' },
      { label: '$1K-$10K', count: 0, sub: 'low' },
      { label: '$10K-$100K', count: 0, sub: 'moderate' },
      { label: '$100K-$1M', count: 0, sub: 'solid' },
      { label: '> $1M', count: 0, sub: 'deep' },
    ];
    for (const p of newPools) {
      const i = p.liq < 1e3 ? 0 : p.liq < 1e4 ? 1 : p.liq < 1e5 ? 2 : p.liq < 1e6 ? 3 : 4;
      dist[i].count++;
    }
    document.getElementById('fresh-chart').innerHTML = histoSVG(dist,
      (i) => ['#ff5c5c', '#f0883e', '#f0b35e', '#3fb950', '#14f195'][i], 'Newest pools by liquidity');
    const low = dist[0].count, total = newPools.length;
    const med = median(newPools.map(p => p.liq));
    const maxAge = Math.max(...newPools.map(p => p.ageH));
    document.getElementById('stat-pools').textContent = total;
    document.getElementById('stat-dead').textContent = Math.round(low / total * 100) + '%';
    document.getElementById('stat-medliq').textContent = fmtUSD(med);
    document.getElementById('fresh-insight').innerHTML =
      `Snapshot: of the <b>${total}</b> most recently created pools on Solana DEXes ` +
      `(all created within roughly the last ${fmtAge(maxAge)}), <b>${Math.round(low / total * 100)}%</b> currently hold ` +
      `under $1,000 of liquidity and <b>${dist[4].count}</b> hold over $1M. Median pool liquidity: <b>${fmtUSD(med)}</b>. ` +
      `This is a cross-section of the newest pools at this moment, not a survival rate: the board does not track these pools forward in time.`;
    srcNote('src-fresh', 'GeckoTerminal', fresh.value.keys);
    document.getElementById('src-fresh').append(` · ${fresh.value.partial?`Partial snapshot: ${fresh.value.partialReason} · `:''}${total}/${fresh.value.returned} usable rows · ${fresh.value.pages} ${fresh.value.pages===1?'page':'pages'} returned${fresh.value.pages!==fresh.value.requested?` of ${fresh.value.requested} attempted`:''}`);
  }

  });
  const drawTrend=trendRun.then(trend=>{const trending=[...new Map((trend.value||[]).filter(p=>poolId(p.address)).map(p=>[p.address,p])).values()];used.trend=trending.length>0;
   if(trend.error&&String(trend.error.message).includes('429'))used.rate=(used.rate||0)+1;
   if(!trending.length){clear('src-survivor','survivor-insight');srcFail('src-trending','GeckoTerminal',trend.error||Error('No usable rows'));lastTrending=[];updateNameScope();document.getElementById('trending-names').replaceChildren();updateTrendingAge();document.getElementById('cmp-top2').disabled=true;document.getElementById('stat-winner-age').textContent='n/a';tickerUnavailable();showError('survivor-chart',trend.error?.message||'No usable rows');document.querySelector('#trending-table tbody').innerHTML='<tr><td colspan="6">No trending pools available.</td></tr>';document.getElementById('pool-examples').textContent=trend.error?.message.includes('429')?'Trending suggestions are rate limited. Enter addresses or open the synthetic replay.':'Trending suggestions are unavailable. Enter addresses or open the synthetic replay.';}
  if (trending.length) {
    const ages = [
      { label: '< 1 day', count: 0 },
      { label: '1-7 days', count: 0 },
      { label: '1-4 weeks', count: 0 },
      { label: '> 4 weeks', count: 0 },
    ];
    for (const t of trending.filter(t=>Number.isFinite(t.ageH))) {
      const d = t.ageH / 24;
      const i = d < 1 ? 0 : d < 7 ? 1 : d < 28 ? 2 : 3;
      ages[i].count++;
    }
    document.getElementById('survivor-chart').innerHTML = histoSVG(ages,
      (i) => ['#f0b35e', '#3fb950', '#14f195', '#58a6ff'][i], 'Trending pools by age');
    const agesH = trending.map(t => t.ageH).filter(isFinite);
    const medAge = median(agesH);
    document.getElementById('stat-winner-age').textContent = fmtAge(medAge);
    document.getElementById('survivor-insight').innerHTML =
      !agesH.length?'No verified creation times were returned.':`The <b>${agesH.length}</b> of ${trending.length} trending pools with usable creation times range in age from ` +
      `<b>${fmtAge(Math.min(...agesH))}</b> to <b>${fmtAge(Math.max(...agesH))}</b> (median <b>${fmtAge(medAge)}</b>). ` +
      `Trending status reflects current trading activity; by itself this snapshot says nothing about how long any individual pool will last.`;
    lastTrending = trending;
    updateNameScope();
    document.getElementById('trending-names').replaceChildren(...trending.filter(t=>poolId(t.address)).map(t=>{const option=document.createElement('option');option.value=`${t.name} · ${t.address}`;option.label=t.dex||'Solana pool';return option;}));
    updateTrendingAge();
    document.getElementById('cmp-top2').disabled=trending.filter(x=>x.address).length<2;
    fillExamples(trending);
    fillTicker(trending);
    srcNote('src-survivor', 'GeckoTerminal', ['solscope:'+GT_BASE+'/networks/solana/trending_pools?include=dex']);
    srcNote('src-trending', 'GeckoTerminal', ['solscope:'+GT_BASE+'/networks/solana/trending_pools?include=dex']);
    document.querySelector('#trending-table tbody').innerHTML = trending.map(r => `
      <tr data-addr="${esc(r.address)}">
        <td><button type="button" class="market-pick" data-market-pick aria-label="Use ${esc(r.name)}${r.dex?' · '+esc(r.dex):''} · ${esc(r.address)}">${esc(r.name)}</button></td>
        <td><span class="badge">${esc(r.dex || '-')}</span></td>
        <td class="mono ${r.chg24 >= 0 ? 'pos' : 'neg'}">${pct(r.chg24)}</td>
        <td class="mono">${fmtUSD(r.liq)}</td>
        <td class="mono">${fmtUSD(r.vol24)}</td>
        <td>${fmtAge(r.ageH)}</td>
      </tr>`).join('');
  }

  document.querySelectorAll('#trending-table tbody tr[data-addr]').forEach(row => {
    const go = () => {
      const a = row.dataset.addr;
      if (!a||pausedPoolAction('market-pick-feedback')) return;
      const A = document.getElementById('pool-input');
      const B = document.getElementById('pool-input-b');
      const aVal=A.value.trim(), bVal=B.value.trim();
      const launch=()=>{selectionEdited();document.querySelector('.pool-checker').scrollIntoView({ behavior: prefersReducedMotion() ? 'instant' : 'smooth', block: 'start' });document.getElementById('pool-btn').click();};
      if (!aVal && selectedPool(bVal)===a){checkPool(a);return;}
      if (!aVal) { A.value=a; launch(); return; }
      if (selectedPool(aVal)===a || selectedPool(bVal)===a) { launch(); return; }
      if (!bVal) { B.value=a; launch(); return; }
      const identity=`${withoutPoolSuffix(row.cells[0]?.textContent.trim()||'this pool',a)}${row.cells[1]?.textContent.trim()?' · '+row.cells[1].textContent.trim():''} · …${a.slice(-6)}`;
      chooseReplace(`Use ${identity} from the Market list? Both fields are filled.`,[
        [`Replace Pool A (${shortRef(aVal)})`,()=>{A.value=a;}],['Replace Pool B ('+shortRef(bVal)+')',()=>{B.value=a;}]]);
    };
    row.addEventListener('click', go);
    syncProviderControls();
  });

  });
  const drawCat=catRun.then(cat=>{
  try { const cats=cat.value; if(!cats?.length)throw Error(cat.error?.message||'No usable rows');
    document.getElementById('narrative-chart').innerHTML = narrativeSVG(cats);
    used.cat=true;srcNote('src-narrative', 'CoinGecko (global, not Solana-only)', ['solscope:'+CG_BASE+'/coins/categories']);
  } catch (e) { if(String(e?.message).includes('429'))used.rate=(used.rate||0)+1; clear('src-narrative');showError('narrative-chart', e.message); }
  });

  const drawTok=tokRun.then(tok=>{
  try { const toks=tok.value; if(!toks?.length)throw Error(tok.error?.message||'No usable rows');
    const dd = [
      { label: '< 25% down', count: 0, sub: 'near ATH' },
      { label: '25-60% down', count: 0 },
      { label: '60-90% down', count: 0 },
      { label: '> 90% down', count: 0 },
    ];
    for (const t of toks) {
      const d = -t.athChg;
      const i = d < 25 ? 0 : d < 60 ? 1 : d < 90 ? 2 : 3;
      dd[i].count++;
    }
    document.getElementById('ath-chart').innerHTML = histoSVG(dd,
      (i) => ['#14f195', '#f0b35e', '#f0883e', '#ff5c5c'][i], 'Tokens by distance from all-time high');
    const deep = dd[2].count + dd[3].count;
    document.getElementById('ath-insight').innerHTML =
      `As of now, <b>${Math.round(deep / toks.length * 100)}%</b> of the <b>${toks.length}</b> largest Solana-ecosystem tokens ` +
      `listed on CoinGecko trade more than 60% below their all-time high. A current snapshot, not a prediction.`;
    used.tok=true;srcNote('src-ath', 'CoinGecko', ['solscope:'+CG_BASE+'/coins/markets?vs_currency=usd&category=solana-ecosystem&order=market_cap_desc&per_page=250&page=1&sparkline=false']);
  } catch (e) { if(String(e?.message).includes('429'))used.rate=(used.rate||0)+1; clear('src-ath','ath-insight');showError('ath-chart', e.message); }

  });
  await Promise.all([drawPrice,drawFresh,drawTrend,drawCat,drawTok]);
  freshReadyResolve();
  const panels=['price','fresh','trend','cat','tok'].filter(k=>used[k]).length;
  note.textContent=`Data available: ${panels}/5 sections${used.partial?' · partial newest-pool sample':''}${used.rate?` · provider rate limited ${used.rate} section${used.rate>1?'s':''}`:''}. Individual source ages below.`;
  } finally {refresh.active=false;}
}
