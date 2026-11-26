require('../../apps/api/node_modules/reflect-metadata');
const fs=require('node:fs');const {PrismaClient}=require('@prisma/client');
const {AttemptsService}=require('../../apps/api/src/modules/attempts/attempts.service.ts');
const url=process.env.DATABASE_URL||'';const db=new URL(url).pathname.slice(1);console.log('Database target: '+db);if(db!=='examai_audit_test')throw Error('TEST_DATABASE_REQUIRED');
const prisma=new PrismaClient(),service=new AttemptsService(prisma);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function run(){
 const suffix=Date.now();const teacher=await prisma.user.create({data:{email:`audit-gv-${suffix}@test.local`,displayName:'Audit GV',role:'LECTURER',passwordHash:'not-a-login-hash'}});
 const student=await prisma.user.create({data:{email:`audit-sv-${suffix}@test.local`,displayName:'Audit SV',role:'STUDENT',passwordHash:'not-a-login-hash'}});
 const subject=await prisma.subject.create({data:{code:`AUD-${suffix}`,name:'Audit tổng hợp'}});
 const opts=[0,1,2,3].map(position=>({position,content:`Lựa chọn thử ${position+1}`,isCorrect:position===0}));
 const q=await prisma.question.create({data:{ownerId:teacher.id,subjectId:subject.id,content:'Câu tổng hợp audit',source:'audit-synthetic',status:'APPROVED',difficulty:'EASY',options:{create:opts}}});
 const exam=await prisma.exam.create({data:{creatorId:teacher.id,subjectId:subject.id,title:`Audit deadline ${suffix}`,type:'CLASS_BASED',mode:'ASYNCHRONOUS',status:'PUBLISHED',opensAt:new Date(Date.now()-60000),closesAt:new Date(Date.now()+3600000),durationSeconds:120,maxAttempts:3,candidates:{create:{studentId:student.id}},questions:{create:{originalQuestionId:q.id,originalQuestionVersion:1,content:'Câu tổng hợp audit',difficultySnapshot:'EASY',weight:1,baseOrder:0,shuffleOptions:false,source:'audit-synthetic',options:{create:opts}}}}});
 const view=await service.start(exam.id,student.id);const id=view.attempt_id;const aq=view.questions[0];
 const deadline=new Date(Date.now()+1700);await prisma.attempt.update({where:{id},data:{deadlineAt:deadline}});
 let locked;const ready=new Promise(r=>locked=r);
 const blocker=prisma.$transaction(async tx=>{await tx.$queryRaw`SELECT id FROM "Attempt" WHERE id=${id}::uuid FOR UPDATE`;locked();await sleep(2600);},{timeout:8000});
 await ready;let first;try{await service.save(id,aq.attempt_question_id,student.id,{selected_option_id:aq.options[0].id,revision:1,flagged:false});first={accepted:true};}catch(e){first={accepted:false,httpStatus:e.getStatus?.()||500};}
 await blocker;const after=await prisma.attempt.findUnique({where:{id},select:{status:true}});
 const record={at:new Date().toISOString(),database:db,attemptId:id,K001:{...first,completedAfterDeadline:Date.now()>deadline.getTime(),state:after.status,expected:'reject save after waiting across deadline'},K002:{}};
 let status=200;try{await service.save(id,aq.attempt_question_id,student.id,{selected_option_id:null,revision:2,flagged:false});}catch(e){status=e.getStatus?.()||500;}
 record.K002={httpStatus:status,state:(await prisma.attempt.findUnique({where:{id},select:{status:true}})).status,expected:'AUTO_SUBMITTED after expired save even without worker'};
 fs.writeFileSync('docs/audit/20261114/deadline-reproduction.json',JSON.stringify(record,null,2));console.log(JSON.stringify(record,null,2));
}
run().catch(e=>{console.log('Probe failed: '+e.constructor.name);process.exitCode=1;}).finally(()=>prisma.$disconnect());
