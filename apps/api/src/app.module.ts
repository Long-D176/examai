import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { ipTracker, sessionOrIpTracker } from './shared/throttle-trackers';
import { AiModule } from './modules/ai/ai.module';
import { AdminModule } from './modules/admin/admin.module';
import { AcademicsModule } from './modules/academics/academics.module';
import { AttemptsModule } from './modules/attempts/attempts.module';
import { AuditModule } from './modules/audit/audit.module';
import { AuthModule } from './modules/auth/auth.module';
import { HealthModule } from './modules/health/health.module';
import { ExamsModule } from './modules/exams/exams.module';
import { ProctoringModule } from './modules/proctoring/proctoring.module';
import { ImportsModule } from './modules/imports/imports.module';
import { KnowledgeModule } from './modules/knowledge/knowledge.module';
import { QuestionsModule } from './modules/questions/questions.module';
import { ReportsModule } from './modules/reports/reports.module';
import { StudentExamsModule } from './modules/student-exams/student-exams.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { UsersModule } from './modules/users/users.module';
import { PrismaModule } from './prisma/prisma.module';
import { OwnerModule } from './modules/owner/owner.module';

@Module({ imports: [ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: 120, getTracker: sessionOrIpTracker }, { name: 'network', ttl: 60_000, limit: Number(process.env.THROTTLE_NETWORK_LIMIT ?? 6000), getTracker: ipTracker }]), PrismaModule, OwnerModule, HealthModule, AuthModule, UsersModule, AcademicsModule, QuestionsModule, ImportsModule, ExamsModule, AttemptsModule, StudentExamsModule, ReportsModule, ProctoringModule, AuditModule, KnowledgeModule, AiModule, AdminModule, NotificationsModule], providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }] })
export class AppModule {}
