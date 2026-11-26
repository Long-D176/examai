const fs=require('node:fs');
const base='http://127.0.0.1:3005';const demo=/hash\(['"]([^'"]+)['"]\)/.exec(fs.readFileSync('prisma/seed.ts','utf8'))[1];
const url=process.env.DATABASE_URL||'';if(new URL(url).pathname!=='/examai_audit_test')throw Error('TEST_DATABASE_REQUIRED');console.log('Database target: examai_audit_test');
const endpoints=JSON.parse(fs.readFileSync('docs/audit/20261114/endpoints.json','utf8'));const out={matrix:[],probes:[]};
async function auth(role){const r=await fetch(base+'/api/v1/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:role+'@examai.local',password:demo})});if(!r.ok)throw Error('LOGIN_FAILED_'+role);const cookies=r.headers.getSetCookie();const b=await r.json();out.probes.push({name:'cookie flags '+role,sessionHttpOnly:cookies.some(x=>x.startsWith('examai_session=')&&/HttpOnly/i.test(x)),sameSiteLax:cookies.every(x=>/SameSite=Lax/i.test(x)),secure:cookies.some(x=>/; Secure/i.test(x))});return{Cookie:cookies.map(c=>c.split(';')[0]).join('; '),'x-csrf-token':b.csrfToken,'Content-Type':'application/json'};}
async function run(){
 for(const role of ['anonymous','student','lecturer','admin']){
 const headers=role==='anonymous'?{'Content-Type':'application/json'}:await auth(role);
 for(const e of endpoints){if(e.route.includes('/auth/')||e.route.includes('['))continue;const route=e.route.replace(/:[A-Za-z]+/g,'00000000-0000-4000-8000-000000000001');
 const r=await fetch(base+route,{method:e.verb,headers,...(['GET','HEAD'].includes(e.verb)?{}:{body:'{}'})});
 const publicRoute=e.route.includes('/health/');const excluded=role!=='anonymous'&&!e.roles.includes(role.toUpperCase())&&e.roles!=='Không khai báo role';
 const expected=publicRoute?200:role==='anonymous'?401:excluded?403:null;
 out.matrix.push({id:e.id,method:e.verb,route:e.route,role,status:r.status,expected,result:expected===null?'chưa xác minh quyền đối tượng (ID tổng hợp/DTO rỗng)':r.status===expected?'đã chạy và đạt':'đã chạy và trượt'});
 }
 }
 const h=await auth('admin');delete h['x-csrf-token'];let r=await fetch(base+'/api/v1/users',{method:'POST',headers:h,body:'{}'});out.probes.push({name:'missing CSRF',status:r.status,expected:403});
 h['x-csrf-token']='invalid-audit-token';r=await fetch(base+'/api/v1/users',{method:'POST',headers:h,body:'{}'});out.probes.push({name:'wrong CSRF',status:r.status,expected:403});
 r=await fetch(base+'/api/v1/health/live',{headers:{Origin:'https://audit.invalid'}});out.probes.push({name:'CORS foreign origin',allowOrigin:r.headers.get('access-control-allow-origin'),blockedByBrowser:r.headers.get('access-control-allow-origin')!=='https://audit.invalid'});
 const l=await auth('lecturer');const form=new FormData();form.set('file',new Blob(['[{"question":"Audit synthetic","options":["a","b","c","d"],"correct_answer":"","id":"audit-empty-answer"}]'],{type:'application/json'}),'audit.json');delete l['Content-Type'];r=await fetch(base+'/api/v1/imports/preview',{method:'POST',headers:l,body:form});const b=await r.json();out.probes.push({name:'empty answer import',status:r.status,valid:b.valid,errors:b.errors?.map(e=>e.code),expected:'invalid_answer; valid=0'});
 fs.writeFileSync('docs/audit/20261114/C7-security.json',JSON.stringify(out,null,2));console.log(JSON.stringify({matrix:out.matrix.length,failures:out.matrix.filter(x=>x.result==='đã chạy và trượt').length,probes:out.probes}));
}
run().catch(e=>{console.log(e.constructor.name+': security probe interrupted');process.exitCode=1;});
