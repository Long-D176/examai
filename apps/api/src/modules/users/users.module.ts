import { AccountImportService } from './account-import.service';
import { Module } from '@nestjs/common';
import { StudentRosterController } from './student-roster.controller';
import { UsersController } from './users.controller';

@Module({ providers: [AccountImportService], exports: [AccountImportService], controllers: [StudentRosterController, UsersController] })
export class UsersModule {}
