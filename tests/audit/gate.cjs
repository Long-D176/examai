const {spawn}=require('node:child_process');const fs=require('node:fs'),path=require('node:path');
const name=process.argv[2],command=process.argv.slice(3).join(' ');
const url='postgresql://examai:examai@localhost:5432/examai_audit_test?schema=public';
const db=new URL(url).pathname.slice(1);if(!db.endsWith('_test'))throw Error('TEST_DATABASE_REQUIRED');
console.log('Database target: '+db);
const start=Date.now();const cwd=path.resolve('test-results/audit/workspace');
const env={...process.env,DATABASE_URL:url,PLAYWRIGHT_CHANNEL:'chrome',AI_PROVIDER:'mock',AI_ALLOW_REMOTE:'false',UPLOAD_DIR:path.resolve('test-results/audit/uploads'),PYTHONDONTWRITEBYTECODE:'1'};
delete env.AI_E2E_BASE_URL;delete env.AI_API_KEY;
const child=spawn('powershell.exe',['-NoProfile','-Command',command],{cwd,env,windowsHide:true});let output='';
child.stdout.on('data',b=>output+=b);child.stderr.on('data',b=>output+=b);
child.on('close',code=>{
 const lines=output.replace(/\x1b\[[0-9;]*m/g,'').split(/\r?\n/);
 // Persist only gate summaries/location diagnostics, never request bodies, assertion values or credentials.
 const safe=lines.filter(l=>/Test Files|Tests\s|passed|failed|skipped|Duration|warning|error TS|error [A-Z]|ERR_|Error:|Error \d|problem|built in|modules transformed|Migration|migration|seed|generated|Prisma Client|collected|=+.*seconds|=+.* in .*s|FAIL |PASS |RUN |×|✓|^\s*\d+\)|Timeout|expect\(|getBy|locator\(/i.test(l)&&!/(password|cookie|csrf|correct|answer|options|content|context|explanation|postgresql|token|Demo\d)/i.test(l));
 const record={name,command,database:db,started:new Date(start).toISOString(),seconds:Math.round((Date.now()-start)/100)/10,exitCode:code,summary:safe};
 fs.writeFileSync(path.resolve('docs/audit/20261114',name+'.json'),JSON.stringify(record,null,2));console.log(JSON.stringify(record,null,2));
 process.exitCode=code;
});
