const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const root = process.cwd();
const out = 'docs/audit/20261114';
function files(dir) { return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()&&!['node_modules','.venv','__pycache__','dist'].includes(e.name)?files(path.join(dir,e.name)):e.isFile()?[path.join(dir,e.name).replaceAll('\\','/')]:[]); }
const all = ['apps/api/src','apps/web/src','apps/worker/src','packages/contracts','tests','scripts','ml/examai_ml','ml/tests'].flatMap(files);
const testFiles = all.filter(f=>/\.(spec|test)\.[cm]?[jt]sx?$|\/test_[^/]+\.py$/.test(f));
const endpoints=[];
const clean=s=>s.replaceAll('|','\\|').replace(/\r?\n/g,' ');
const decs=n=>(ts.canHaveDecorators(n)?ts.getDecorators(n)||[]:[]).map(d=>d.expression);
const named=(n,name)=>decs(n).find(d=>ts.isCallExpression(d)&&d.expression.getText()===name);
const args=d=>d?d.arguments.map(a=>a.getText().replace(/^['"]|['"]$/g,'')).join(', '):'';
let seq=0;
let md='# Kiểm kê chức năng từ mã nguồn\n\nNgày 2026-11-14. Trích xuất AST TypeScript; đây là bằng chứng **theo đọc mã**, không phải bằng chứng chạy hay xác nhận phủ hành vi. Liên kết test bên dưới là ứng viên theo tên module/chuỗi endpoint; chưa đo coverage. Không có ứng viên được ghi rõ.\n\n## Endpoint\n\nPrefix `/api/v1`. Global ThrottlerGuard (default 120/60s, network 6000/60s theo mặc định); ValidationPipe whitelist + forbidNonWhitelisted + transform. Guard lớp và phương thức được ghép dưới đây; Roles phương thức ghi đè lớp. Kiểm quyền đối tượng nằm trong service/controller, cần C7 xác minh.\n\n| Mã | Method / path | Vai trò | Guard / throttle riêng | Input | Nguồn | Test ứng viên |\n|---|---|---|---|---|---|---|\n';
for(const f of all.filter(f=>f.endsWith('.controller.ts'))) {
 const source=fs.readFileSync(f,'utf8'), sf=ts.createSourceFile(f,source,ts.ScriptTarget.Latest,true);
 for(const cls of sf.statements.filter(ts.isClassDeclaration)) {
  const c=named(cls,'Controller'); if(!c)continue;
  for(const m of cls.members.filter(ts.isMethodDeclaration)) {
   const verb=['Get','Post','Put','Patch','Delete'].find(v=>named(m,v)); if(!verb)continue;
   const route='/api/v1/'+[args(c),args(named(m,verb))].filter(Boolean).join('/');
   const id='F-'+String(++seq).padStart(3,'0');
   const line=sf.getLineAndCharacterOfPosition(m.getStart(sf)).line+1;
   const module=f.split('/')[4];
   const candidates=testFiles.filter(t=>!t.startsWith('tests/audit')&&(t.includes(module)||fs.readFileSync(t,'utf8').includes(route.replace('/api/v1',''))));
   const inputs=m.parameters.filter(p=>decs(p).some(d=>/^(Body|Query|Param|UploadedFile)\(/.test(d.getText()))).map(p=>p.getText()).join('; ')||'—';
   const e={id,verb:verb.toUpperCase(),route,roles:args(named(m,'Roles')||named(cls,'Roles'))||'Không khai báo role',guards:[args(named(cls,'UseGuards')),args(named(m,'UseGuards')),args(named(m,'Throttle'))].filter(Boolean).join('; '),inputs,source:f+':'+line,tests:candidates};endpoints.push(e);
   md+='| '+[id,e.verb+' '+route,e.roles,e.guards||'global throttle',inputs,e.source,candidates.join('<br>')||'Không tìm thấy test ứng viên'].map(clean).join(' | ')+' |\n';
  }
 }
}
md+='\n## DTO và validator (nguồn đầy đủ để truy vết)\n\n';
for(const f of all.filter(f=>/dto\.ts$|\/dto\/.*\.ts$/.test(f))) {
 md+='### '+f+'\n\n```typescript\n'+fs.readFileSync(f,'utf8')+'\n```\n\n';
}
md+='## Màn hình / route và điểm gọi API\n\nCác dòng dưới là mọi route khai báo và mọi điểm gọi `api`/`fetch` tìm thấy; một màn hình có nhiều dòng. Vai trò xác định qua nhóm route trong App.tsx. Cần đối chiếu thủ công endpoint động.\n\n| Mã | Nguồn | Khai báo |\n|---|---|---|\n';
for(const f of all.filter(f=>f.startsWith('apps/web/src')&&/\.[jt]sx?$/.test(f)))fs.readFileSync(f,'utf8').split(/\r?\n/).forEach((l,i)=>{if(/<Route\b|\b(?:api|fetch)(?:<[^>]*>)?\s*\(/.test(l))md+='| F-'+String(++seq).padStart(3,'0')+' | '+f+':'+(i+1)+' | '+clean(l.trim())+' |\n';});
md+='\n## Lệnh package.json\n\n| Mã | Package | Script | Lệnh |\n|---|---|---|---|\n';
for(const f of ['package.json','apps/api/package.json','apps/web/package.json','apps/worker/package.json','packages/contracts/package.json'])for(const [k,v] of Object.entries(JSON.parse(fs.readFileSync(f,'utf8')).scripts||{}))md+='| F-'+String(++seq).padStart(3,'0')+' | '+f+' | '+k+' | '+clean(v)+' |\n';
md+='\n## Script vận hành / CLI ML / worker\n\n| Mã | File | Điểm vào / chức năng đọc từ mã |\n|---|---|---|\n';
for(const f of all.filter(f=>f.startsWith('scripts/')&&!f.includes('codex-')&&/\.(ts|ps1)$/.test(f)||f==='ml/examai_ml/cli.py'||/^apps\/worker\/src\/(main|worker)\.ts$/.test(f))) {
 const lines=fs.readFileSync(f,'utf8').split(/\r?\n/).filter(l=>/add_parser|set_defaults|^export |^async function |^function |param\(|pg_dump|pg_restore|setInterval|process\.on/.test(l));
 md+='| F-'+String(++seq).padStart(3,'0')+' | '+f+' | '+clean(lines.join(' ; ')||'Cần đọc chi tiết; chưa phân loại toàn bộ side effect')+' |\n';
}
md+='\n## Danh mục test hiện có\n\n'+testFiles.filter(t=>!t.startsWith('tests/audit')).map(f=>'- '+f).join('\n')+'\n';
fs.writeFileSync(out+'/01-inventory.md',md);
fs.writeFileSync(out+'/endpoints.json',JSON.stringify(endpoints,null,2));
console.log(JSON.stringify({endpoints:endpoints.length,functionIds:seq,testFiles:testFiles.length}));
