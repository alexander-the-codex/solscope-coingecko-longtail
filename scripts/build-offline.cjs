const fs=require('node:fs');const vm=require('node:vm');const path=require('node:path');
const root=path.resolve(__dirname,'..');const context=vm.createContext({Intl,TextEncoder,TextDecoder,atob,btoa,URL,document:{createElement:()=>({innerHTML:''})}});
for(const file of ['src/replay-core.js','src/provider.js','src/library.js','app.js']) vm.runInContext(fs.readFileSync(path.join(root,file),'utf8'),context,{filename:file});
const html=vm.runInContext('snapshotHTML(FULL_RECORDED)',context);
const dest=path.join(root,'evidence','synthetic.html');
if(process.argv.includes('--check')){require('node:assert/strict').equal(fs.readFileSync(dest,'utf8'),html+'\n','Prebuilt offline export differs from generated export');}
else fs.writeFileSync(dest,html+'\n');
