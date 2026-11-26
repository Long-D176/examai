import { Module } from '@nestjs/common';
import { QuestionsModule } from '../questions/questions.module';
import { AiController } from './ai.controller';
@Module({ imports: [QuestionsModule], controllers: [AiController] })
export class AiModule {}
