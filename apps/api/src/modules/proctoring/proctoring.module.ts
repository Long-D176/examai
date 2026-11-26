import { Module } from '@nestjs/common';
import { AttemptsModule } from '../attempts/attempts.module';
import { ProctoringController } from './proctoring.controller';
import { ProctoringService } from './proctoring.service';

@Module({ imports: [AttemptsModule], controllers: [ProctoringController], providers: [ProctoringService] })
export class ProctoringModule {}
