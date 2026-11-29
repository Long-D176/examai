import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { hash } from 'argon2';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { ApiExceptionFilter } from '../../shared/api-exception.filter';

const load = createRequire(__filename);
load('ts-node/register/transpile-only');
const { AppModule } = load('../../app.module.ts');
const db = new PrismaClient();
const tag = `ls-${Date.now()}`;
const users: string[] = [];
const subjects: string[] = [];
const sessions: Record<string, { cookie: string; csrf: string; actorId: string }> = {};
let app: INestApplication;
let sequence = 0;
const password = 'OnlyTest123!';
beforeAll(async () => {
  if (!new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test')) throw new Error('Only *_test databases');
  const passwordHash = await hash(password);
  for (const role of ['TECHNICIAN', 'OWNER'] as const) {
    const user = await db.user.create({ data: { email: `${role}-${tag}@test.local`, displayName: tag, role, passwordHash } });
    users.push(user.id);
    if (role === 'OWNER') await db.ownerTotp.create({ data: { userId: user.id, secretEnc: 'integration-unused', confirmedAt: new Date() } });
    const token = randomBytes(32).toString('hex'), csrf = randomBytes(24).toString('hex');
    await db.session.create({ data: { userId: user.id, audience: role === 'OWNER' ? 'OWNER' : 'APP', tokenHash: createHash('sha256').update(token).digest('hex'), expiresAt: new Date(Date.now() + 3600000) } });
    const prefix = role === 'OWNER' ? 'examai_owner' : 'examai';
    sessions[role] = { cookie: `${prefix}_session=${token}; ${prefix}_csrf=${csrf}`, csrf, actorId: user.id };
  }
  for (let i = 0; i < 3; i++) subjects.push((await db.subject.create({ data: { code: `${tag}-${i}`, name: `${tag} môn ${i}` } })).id);
  app = await NestFactory.create(AppModule, { logger: false });
  app.setGlobalPrefix('api/v1'); app.use(cookieParser());
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.useGlobalFilters(new ApiExceptionFilter()); await app.init();
});
afterAll(async () => {
  await db.auditLog.deleteMany({ where: { actorId: { in: users } } });
  await db.user.deleteMany({ where: { OR: [{ id: { in: users } }, { email: { contains: tag } }] } });
  await db.subject.deleteMany({ where: { id: { in: subjects } } });
  await app?.close(); await db.$disconnect();
});
function http(role: string, path: string) {
  return request(app.getHttpServer()).post(`/api/v1${path}`).set('Cookie', sessions[role].cookie).set('x-csrf-token', sessions[role].csrf);
}
describe.each(['TECHNICIAN', 'OWNER'])('%s creation with subjects', role => {
  const path = role === 'OWNER' ? '/owner/users' : '/users';
  it.each([true, false])('creates lecturer atomically, subjects=%s', async withSubjects => {
    const response = await http(role, path).send({ email: `create-${++sequence}-${tag}@test.local`, displayName: tag, password, role: 'LECTURER', ...(withSubjects ? { subjectIds: subjects.slice(0, 2) } : {}) }).expect(201);
    users.push(response.body.id);
    expect(response.body.subjectCount).toBe(withSubjects ? 2 : 0);
    expect(await db.lecturerSubject.count({ where: { lecturerId: response.body.id } })).toBe(withSubjects ? 2 : 0);
    const audit = await db.auditLog.findFirstOrThrow({ where: { entityId: response.body.id, action: 'Tạo tài khoản' } });
    if (withSubjects) expect(audit.diff).toEqual({ subjectIds: subjects.slice(0, 2) });
  });
  it.each(['student', 'missing', 'duplicate', 'malformed'])('rejects %s without creating user', async invalid => {
    const email = `deny-${++sequence}-${tag}@test.local`;
    await http(role, path).send({ email, displayName: tag, password, role: invalid === 'student' ? 'STUDENT' : 'LECTURER', subjectIds: invalid === 'missing' ? [randomUUID()] : invalid === 'duplicate' ? [subjects[0], subjects[0]] : invalid === 'malformed' ? ['invalid'] : [subjects[0]] }).expect(400);
    expect(await db.user.count({ where: { email } })).toBe(0);
  });
});

describe.each(['TECHNICIAN', 'OWNER'])('%s imports subjects', role => {
  const root = role === 'OWNER' ? '/owner/users/import' : '/admin/students/import';
  const preview = (csv: string, fields: Record<string,string> = {}) => {
    let call = http(role, root + '/preview');
    for (const [key, value] of Object.entries(fields)) call = call.field(key, value);
    return call.attach('file', Buffer.from(csv), 'lecturers.csv');
  };
  const commitRows = (rows: {rowNumber:number;studentCode:string;displayName:string;email:string;role:string;subjects:{id:string}[]}[]) => rows.map(row => ({ rowNumber: row.rowNumber, studentCode: row.studentCode, displayName: row.displayName, email: row.email, role:row.role, subjectIds: row.subjects.map(s => s.id) }));
  it('adds subjects for two new and one existing lecturer, keeps old subjects and is idempotent', async () => {
    const existing = await http(role, role === 'OWNER' ? '/owner/users' : '/users').send({ email: 'existing-' + role + '-' + tag + '@test.local', displayName: tag, password, role: 'LECTURER', subjectIds: [subjects[0]] }).expect(201);
    users.push(existing.body.id);
    const target = await db.subject.findUniqueOrThrow({where:{id:subjects[1]}});
    const csv = ['Họ tên,Email,Vai trò,Môn phụ trách', ...['first', 'second', 'existing'].map(name => [tag + ' ' + name, name + '-' + role + '-' + tag + '@test.local', 'LECTURER', target.code].join(','))].join('\n');
    const pre = await preview(csv).expect(201);
    expect(pre.body.summary.subjectAssignments).toBe(3);
    const done = await http(role, root + '/commit').send({rows:commitRows(pre.body.rows)}).expect(201);
    expect(done.body).toMatchObject({created:2,existing:1,assignedSubjects:3,lecturersWithSubjects:3});
    expect(done.body.credentials.every((item: {subjects:string[]}) => item.subjects.join() === target.code)).toBe(true);
    expect(await db.lecturerSubject.count({where:{lecturerId:existing.body.id}})).toBe(2);
    const audit = await db.auditLog.findFirstOrThrow({where:{actorId:sessions[role].actorId,action:'Nhập danh sách tài khoản'},orderBy:{createdAt:'desc'}});
    expect(audit.diff).toMatchObject({subjectAssignments:3,lecturersWithSubjects:3});
    expect(JSON.stringify(audit.diff)).not.toContain('password');
    const again = await preview(csv).expect(201);
    expect(again.body.summary.subjectAssignments).toBe(0);
    const repeated = await http(role, root + '/commit').send({rows:commitRows(again.body.rows)}).expect(201);
    expect(repeated.body).toMatchObject({created:0,assignedSubjects:0,lecturersWithSubjects:0});
  });
  it('rejects student subject IDs and nonexistent IDs before writing any row', async () => {
    for (const invalid of ['student', 'missing']) {
      const email = 'rollback-' + role + '-' + invalid + '-' + tag + '@test.local';
      const rows = [ {rowNumber:2,studentCode:'',displayName:tag,email,role:'LECTURER',subjectIds:[subjects[0]]}, {rowNumber:3,studentCode:'SV-' + tag,displayName:tag,email:'invalid-' + email,role:invalid === 'student' ? 'STUDENT' : 'LECTURER',subjectIds: invalid === 'student' ? [subjects[0]] : [randomUUID()]} ];
      await http(role, root + '/commit').send({rows}).expect(400);
      expect(await db.user.count({where:{email:{in:rows.map(row=>row.email)}}})).toBe(0);
    }
  });
  it('reports ambiguous subjects until explicit UUID override and rejects unresolved input at commit', async () => {
    const duplicate = await db.subject.create({data:{code:'amb-' + role + '-' + tag,name:tag + ' môn 1'}}); subjects.push(duplicate.id);
    const csv = 'Họ tên,Email,Vai trò,Môn phụ trách\nTeacher Amb,amb-' + role + '-' + tag + '@test.local,LECTURER,' + tag + ' môn 1';
    const pre = await preview(csv).expect(201);
    expect(pre.body.summary.ambiguousSubjects).toBeGreaterThan(0);
    await http(role, root + '/commit').send({rows:[{rowNumber:2,studentCode:'',displayName:tag,email:'amb-' + role + '-' + tag + '@test.local',role:'LECTURER',subjectIds:[tag + ' môn 1']}]}).expect(400);
    const fixed = await preview(csv,{subjectOverrides:JSON.stringify({2:[subjects[1]]})}).expect(201);
    expect(fixed.body.summary.ambiguousSubjects).toBe(0);
    expect(fixed.body.rows[0].subjects.map((item:{id:string})=>item.id)).toEqual([subjects[1]]);
    await preview(csv,{subjectOverrides:'{"2":["bad"]}'}).expect(400);
  });
});
it('exports subject codes and imports the exported roster without new assignments', async () => {
  const session = sessions.TECHNICIAN;
  const exported = await request(app.getHttpServer()).get('/api/v1/users/export').query({format:'csv',search:tag}).set('Cookie', session.cookie).expect(200);
  expect(exported.text).toContain('Môn phụ trách');
  const pre = await http('TECHNICIAN','/admin/students/import/preview').attach('file', Buffer.from(exported.text), 'export.csv').expect(201);
  expect(pre.body.hasSubjectColumn).toBe(true);
  expect(pre.body.summary.subjectAssignments).toBe(0);
  const rows = pre.body.rows.filter((row:{role:string;action:string})=>row.role === 'LECTURER' && row.action === 'EXISTING').map((row:{rowNumber:number;studentCode:string;displayName:string;email:string;role:string;subjects:{id:string}[]})=>({rowNumber:row.rowNumber,studentCode:row.studentCode,displayName:row.displayName,email:row.email,role:row.role,subjectIds:row.subjects.map(s=>s.id)}));
  expect(rows.length).toBeGreaterThan(0);
  const result = await http('TECHNICIAN','/admin/students/import/commit').send({rows}).expect(201);
  expect(result.body.assignedSubjects).toBe(0);
});

it('documents inherited subject IDs and nested import rows in runtime OpenAPI', () => {
  const document = SwaggerModule.createDocument(app, new DocumentBuilder().setTitle('Test').setVersion('1').build());
  const schemas = document.components!.schemas!;
  for (const name of ['TechnicianCreateUserDto', 'OwnerCreateUserDto', 'ImportRowDto']) expect(schemas[name]).toMatchObject({ properties: { subjectIds: { type: 'array', maxItems: 50, uniqueItems: true } } });
  expect(schemas.CommitImportDto).toMatchObject({ properties: { rows: { items: { $ref: '#/components/schemas/ImportRowDto' } } } });
  expect(schemas.ImportOptionsDto).toMatchObject({ properties: { subjectOverrides: { type: 'string', maxLength: 100000 }, bulkSubjectIds: { type: 'string', maxLength: 100000 } } });
});
