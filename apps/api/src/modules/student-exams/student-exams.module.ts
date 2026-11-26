import { Module } from '@nestjs/common';
import { StudentExamsController } from './student-exams.controller';
@Module({ controllers: [StudentExamsController] })
export class StudentExamsModule {}
