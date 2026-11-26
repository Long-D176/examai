import { Module } from '@nestjs/common';
import { StudentRosterController } from './student-roster.controller';
import { UsersController } from './users.controller';

@Module({ controllers: [StudentRosterController, UsersController] })
export class UsersModule {}
