import { Module } from '@nestjs/common';
import { QuestionsModule } from '../questions/questions.module';
import { ImportsController } from './imports.controller';

@Module({ imports: [QuestionsModule], controllers: [ImportsController] })
export class ImportsModule {}
