const {spawn,spawnSync}=require('node:child_process'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const root=path.resolve(__dirname,'..'), children=[];const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'solscope-check-'));
const port=()=>new Promise((resolve,reject)=>{const s=net.createServer().once('error',reject).listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p));});});
const sync=(file,args)=>{const r=spawnSync(file,args,{cwd:root,stdio:'inherit'});if(r.status!==0)throw Error(file+' failed: '+(r.error||r.status));};
async function ready(url){for(let i=0;i<60;i++){try{if((await fetch(url,{signal:AbortSignal.timeout(300)})).ok)return;}catch{}await new Promise(r=>setTimeout(r,100));}throw Error('Not ready: '+url);}
(async()=>{try{
 const node=process.execPath;sync(node,['--test','tests/minute-replay.cjs']);sync(node,['scripts/build-offline.cjs','--check']);sync(node,['scripts/build-dist.cjs']);
 const bin=process.env.CHROME_BIN||['google-chrome','chromium','chromium-browser'].find(x=>spawnSync(x,['--version'],{stdio:'ignore'}).status===0);if(!bin)throw Error('Install Chrome/Chromium or set CHROME_BIN');
 const [http,cdp]=await Promise.all([port(),port()]), base=`http://127.0.0.1:${http}/`, dev=`http://127.0.0.1:${cdp}`;
 children.push(spawn('python3',['-m','http.server',String(http),'--bind','127.0.0.1','--directory',path.join(root,'dist')],{stdio:'ignore'}));
 const args=['--headless','--disable-dev-shm-usage','--disable-background-networking',`--remote-debugging-port=${cdp}`,`--user-data-dir=${tmp}`,'about:blank'];if(process.env.CHROME_NO_SANDBOX==='1')args.unshift('--no-sandbox');children.push(spawn(bin,args,{stdio:'ignore'}));
 children.forEach(c=>c.on('error',e=>console.error(e.message)));await Promise.all([ready(base),ready(dev+'/json/list')]);
 const run=spawnSync(node,['tests/browser-smoke.cjs'],{cwd:root,stdio:'inherit',env:{...process.env,BASE_URL:base,CDP_URL:dev}});if(run.status!==0)throw Error('Browser smoke failed');
 }finally{await Promise.all(children.map(c=>new Promise(r=>{if(c.exitCode!==null||c.signalCode!==null||!c.pid)return r();c.once('exit',r);c.kill();})));await new Promise(r=>setTimeout(r,350));fs.rmSync(tmp,{force:true,recursive:true,maxRetries:15,retryDelay:180});}})().catch(e=>{console.error(e);process.exitCode=1;});
