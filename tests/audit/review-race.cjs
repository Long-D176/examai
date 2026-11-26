require('../../apps/api/node_modules/reflect-metadata');
const fs=require('node:fs'),{PrismaClient}=require('@prisma/client');
const {QuestionsService}=require('../../apps/api/src/modules/questions/questions.service.ts');
const {QuestionsController}=require('../../apps/api/src/modules/questions/questions.controller.ts');
if(new URL(process.env.DATABASE_URL||'').pathname!=='/examai_audit_test')throw Error('TEST_DATABASE_REQUIRED');console.log('Database target: examai_audit_test');
const p=new PrismaClient();
async function run(){const user=await p.user.findUniqueOrThrow({where:{email:'lecturer@examai.local'}});const assignment=await p.lecturerSubject.findFirstOrThrow({where:{lecturerId:user.id}});const s=new QuestionsService(p);
 const dto={subjectId:assignment.subjectId,content:'Audit race question before review',difficulty:'EASY',source:'audit-race',options:[0,1,2,3].map(i=>({content:'Synthetic choice '+i,isCorrect:i===0}))};
 const q=await s.create(user.id,dto,'PENDING');let release,observed;const barrier=new Promise(r=>release=r),read=new Promise(r=>observed=r);const original=s.reviewable.bind(s);s.reviewable=async(...args)=>{const old=await original(...args);observed();await barrier;return old;};
 const c=new QuestionsController(s,p),pending=c.approve(q.id,user);await read;await s.update(q.id,user.id,{...dto,content:'Audit race question changed after review read'});release();await pending;
 const stored=await p.question.findUniqueOrThrow({where:{id:q.id},select:{id:true,status:true,version:true}});const result={database:'examai_audit_test',at:new Date().toISOString(),...stored,expected:'PENDING or conflict when version changed after reviewer read',result:stored.status==='APPROVED'?'đã chạy và trượt':'đã chạy và đạt',method:'deterministic scheduling barrier after reviewable SELECT; concurrent update through unmodified QuestionsService'};fs.writeFileSync('docs/audit/20261114/review-race.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result));}
run().catch(e=>{console.log('Probe failure: '+e.constructor.name);process.exitCode=1;}).finally(()=>p.$disconnect());
