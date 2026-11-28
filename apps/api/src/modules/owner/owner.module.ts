import { UsersModule } from '../users/users.module';
import { OwnerAccountImportController } from './owner-account-import.controller';
import { Module } from '@nestjs/common';
import { AuthService } from '../auth/auth.service';
import { OwnerAuthController } from './owner-auth.controller';
import { OwnerAuthService } from './owner-auth.service';
import { OwnerUsersController } from './owner-users.controller';
import { RoleChangeService } from './role-change.service';

@Module({ imports: [UsersModule], controllers: [OwnerAccountImportController, OwnerAuthController, OwnerUsersController], providers: [OwnerAuthService, AuthService, RoleChangeService] })
export class OwnerModule {}
