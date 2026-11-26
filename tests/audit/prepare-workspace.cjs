const fs=require('node:fs'),path=require('node:path');
const base=process.cwd(),dest=path.resolve('test-results/audit/workspace');
fs.mkdirSync(dest,{recursive:true});
const exclude=new Set(['node_modules','dist','.venv','__pycache__','.pytest_cache']);
function cp(src,dst){if(src.replaceAll('\\','/')==='tests/audit')return;const s=fs.statSync(src);if(s.isDirectory()){fs.mkdirSync(dst,{recursive:true});for(const n of fs.readdirSync(src))if(!exclude.has(n))cp(path.join(src,n),path.join(dst,n));}else if(!/\.(log|tsbuildinfo|pyc)$/.test(src))fs.copyFileSync(src,dst);}
for(const d of ['apps','packages','prisma','ml','tests','scripts'])cp(d,path.join(dest,d));
for(const f of ['data/mcq_unified.jsonl','data/derived/eval/20261113-user-trial/candidates.json']){fs.mkdirSync(path.dirname(path.join(dest,f)),{recursive:true});cp(f,path.join(dest,f));}
for(const f of fs.readdirSync(base))if(/\.(json|yaml|yml|[cm]?ts|[cm]?js)$/.test(f))cp(f,path.join(dest,f));
for(const d of ['','apps/api','apps/web','apps/worker','packages/contracts']){const src=path.join(base,d,'node_modules'),dst=path.join(dest,d,'node_modules');if(fs.existsSync(src)&&!fs.existsSync(dst))fs.symlinkSync(src,dst,'junction');}
// B runs retain assertions but suppress screenshots/trace: those can contain answers or session tokens.
for(const name of ['isolated','academic','ai']){const f=path.join(dest,`playwright.${name}.config.ts`);let t=fs.readFileSync(f,'utf8');t=t.replace("trace: 'retain-on-failure'","trace: 'off'");fs.writeFileSync(f,t);}
function suppress(dir){for(const e of fs.readdirSync(dir,{withFileTypes:true})){const f=path.join(dir,e.name);if(e.isDirectory())suppress(f);else if(f.endsWith('.ts')){let t=fs.readFileSync(f,'utf8');t=t.replace(/^.*await .*\.screenshot\(.*$/gm,'// Audit: screenshot suppressed to avoid recording answers.');fs.writeFileSync(f,t);}}}
suppress(path.join(dest,'tests'));
console.log('Isolated audit workspace prepared; no .env copied.');
