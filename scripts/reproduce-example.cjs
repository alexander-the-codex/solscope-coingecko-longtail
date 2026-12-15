const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const code = fs.readFileSync(path.join(root, 'src/replay-core.js'), 'utf8');
const result = vm.runInNewContext(code + `
  (() => {
    const replay=FULL_RECORDED;
    const a={count:60,cents:replay.m[0]}, b={count:60,cents:replay.m[1]};
    const comparison=minuteLeads(a,b);
    const checkpoint=m=>({minute:m,a_cumulative_cents:a.cents[m-1],b_cumulative_cents:b.cents[m-1],a_minus_b_cents:comparison.delta[m-1]});
    const start=launchWindow(replay.p[0][2]).start;
    const slots=Array.from({length:60},(_,i)=>[start+i*60,0,0,0,0,0]);
    slots.splice(59,1);
    const incomplete=launchTotals(slots,start);
    return JSON.stringify({
      evidence_kind:'synthetic', unit:'integer USD cents', provider_calls:0,
      checkpoints:[15,60].map(checkpoint),
      lead_changes:comparison.flips.map(([minute,delta])=>({minute,a_minus_b_cents:delta})),
      missing_bar_check:{usable_bars:incomplete.count, provider_stated_zero_at_15:incomplete.totals[0], checkpoint_60:incomplete.totals[2], first_hour_verdict:minuteLeads(a,incomplete)}
    });
  })()
`);
const out = JSON.parse(result);
const index = JSON.parse(fs.readFileSync(path.join(root,'EVALUATION.json'),'utf8'));
assert.deepEqual(out.checkpoints.map(x=>x.a_minus_b_cents), Object.values(index.modes.synthetic_replay.expected_signed_margins_usd_cents));
assert.deepEqual(out.lead_changes.map(x=>x.minute), index.modes.synthetic_replay.expected_change_minutes);
assert.deepEqual(out.missing_bar_check, {usable_bars:59, provider_stated_zero_at_15:0, checkpoint_60:null, first_hour_verdict:null});
console.log(JSON.stringify(out,null,2));
