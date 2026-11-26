import { Module } from '@nestjs/common';
import { AttemptSignals } from '../proctoring/attempt-signals';
import { AttemptsController } from './attempts.controller';
import { AttemptsService } from './attempts.service';

@Module({ controllers: [AttemptsController], providers: [AttemptsService, AttemptSignals], exports: [AttemptsService, AttemptSignals] })
export class AttemptsModule {}
