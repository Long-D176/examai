import { ArrayMaxSize, IsArray, IsDateString, IsIn, IsOptional, IsString, IsUUID, Length, MaxLength, MinLength } from 'class-validator';
import { CreateUserDto } from '../users/dto';

export class OwnerChallengeDto {
  @IsString() @Length(43, 43) challenge!: string;
  @IsString() @MinLength(6) @MaxLength(24) code!: string;
}
export class OwnerCreateUserDto extends CreateUserDto {
  @IsIn(['TECHNICIAN', 'LECTURER', 'STUDENT']) declare role: 'TECHNICIAN' | 'LECTURER' | 'STUDENT';
}
export class OwnerUpdateUserDto {
  @IsOptional() @IsIn(['ACTIVE', 'LOCKED']) status?: 'ACTIVE' | 'LOCKED';
  @IsOptional() @IsString() @Length(2, 120) displayName?: string;
  @IsOptional() @IsString() @Length(6, 6) totpCode?: string;
}
export class OwnerResetPasswordDto {
  @IsString() @MinLength(8) newPassword!: string;
  @IsOptional() @IsString() @Length(6, 6) totpCode?: string;
}
export class OwnerRoleChangePreviewDto {
  @IsIn(['TECHNICIAN', 'LECTURER', 'STUDENT']) targetRole!: 'TECHNICIAN' | 'LECTURER' | 'STUDENT';
  @IsOptional() @IsString() @MinLength(2) @MaxLength(50) studentCode?: string;
  @IsOptional() @IsUUID() administrativeClassId?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(100) @IsUUID('all', { each: true }) subjectIds?: string[];
}
export class OwnerRoleChangeDto extends OwnerRoleChangePreviewDto {
  @IsString() @MinLength(5) @MaxLength(500) reason!: string;
  @IsDateString() expectedUpdatedAt!: string;
  @IsString() @Length(6, 6) totpCode!: string;
}
