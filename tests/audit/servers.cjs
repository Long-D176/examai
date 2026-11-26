const fs=require('node:fs'),path=require('node:path'),{spawn}=require('node:child_process');
const db='postgresql://examai:examai@localhost:5432/examai_audit_test?schema=public';
console.log('Database target: '+new URL(db).pathname.slice(1));if(!new URL(db).pathname.endsWith('_test'))throw Error('TEST_DATABASE_REQUIRED');
const root=process.cwd();const pidFile=path.join(root,'docs/audit/20261114/server-pids.json');
if(process.argv[2]==='stop'){
 const records=JSON.parse(fs.readFileSync(pidFile,'utf8'));for(const r of records){try{process.kill(r.pid);console.log('Stopped PID '+r.pid);}catch{console.log('PID already exited '+r.pid);}}process.exit();
}
const env={...process.env,DATABASE_URL:db,PORT:'3005',APP_ORIGIN:'http://127.0.0.1:5178',API_PROXY_TARGET:'http://127.0.0.1:3005',THROTTLE_LOGIN_LIMIT:'1000',NODE_ENV:'development',AI_PROVIDER:process.argv[2]||'mock',AI_BASE_URL:'http://127.0.0.1:11434/v1',AI_MODEL:'qwen3:4b-instruct-2507-q4_K_M',AI_ALLOW_REMOTE:'false',AI_API_KEY:'',UPLOAD_DIR:path.join(root,'test-results/audit/uploads')};
const records=[];function start(name,args,cwd){const p=spawn(process.execPath,args,{cwd,env,detached:true,windowsHide:true,stdio:'ignore'});records.push({name,pid:p.pid,started:new Date().toISOString()});p.unref();}
start('api',[path.join(root,'node_modules/ts-node/dist/bin.js'),'--transpile-only','src/main.ts'],path.join(root,'apps/api'));
if(process.argv[2]!=='load'){
 start('worker',[path.join(root,'node_modules/ts-node/dist/bin.js'),'--transpile-only','src/main.ts'],path.join(root,'apps/worker'));
 start('web',[path.join(root,'apps/web/node_modules/vite/bin/vite.js'),'--host','127.0.0.1','--port','5178','--strictPort'],path.join(root,'apps/web'));
}
fs.writeFileSync(pidFile,JSON.stringify(records,null,2));console.log(JSON.stringify(records));
