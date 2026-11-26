import { Module } from '@nestjs/common';
import { ExamsModule } from '../exams/exams.module';
import { AdminReportsController, ReportsController, ResultsController } from './reports.controller';
@Module({ imports: [ExamsModule], controllers: [AdminReportsController, ReportsController, ResultsController] })
export class ReportsModule {}
