import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Role, UserStatus } from '@prisma/client';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEmail,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MinLength,
  MaxLength,
} from 'class-validator';

export class CreateUserDto {
  /** Môn phụ trách, chỉ dùng khi tạo giảng viên. */
  @ApiPropertyOptional({ type: [String], format: 'uuid', maxItems: 50, uniqueItems: true, description: 'Môn phụ trách, chỉ áp dụng cho giảng viên; không bắt buộc.' })
  @IsOptional() @IsArray() @ArrayUnique() @ArrayMaxSize(50) @IsUUID('4', { each: true }) subjectIds?: string[];
  @IsEmail() @MaxLength(254) email!: string;
  @IsString() @MinLength(2) @MaxLength(120) displayName!: string;
  @IsString() @MinLength(8) password!: string;
  @IsEnum(Role) role!: Role;
  /** Chỉ áp dụng cho STUDENT: tạo hồ sơ sinh viên cùng lúc với tài khoản. */
  @IsOptional() @IsString() @MinLength(2) @MaxLength(50) studentCode?: string;
}

export class TechnicianCreateUserDto extends CreateUserDto {
  @IsIn(['LECTURER', 'STUDENT']) declare role: Role;
}

export class UpdateUserDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(120) displayName?: string;
  @IsOptional() @IsEnum(UserStatus) status?: UserStatus;
  @IsOptional() @IsBoolean() canReviewQuestions?: boolean;
}

/** @deprecated Xếp lớp học phần thực hiện tại trang Lớp học phần; giữ cho client cũ. */
export class SetUserClassesDto {
  @IsArray() @ArrayUnique() @IsUUID('4', { each: true }) classIds!: string[];
  /** Admin đã xem cảnh báo học trùng môn trong cùng học kỳ và vẫn muốn lưu. */
  @IsOptional() @IsBoolean() confirmConflicts?: boolean;
}

export class ResetPasswordDto {
  @IsString() @MinLength(1) currentPassword!: string;
  @IsString() @MinLength(8) newPassword!: string;
}

export class SetLecturerSubjectsDto {
  @IsArray() @ArrayUnique() @IsUUID('4', { each: true }) subjectIds!: string[];
}

/** Chuyển các lớp học phần sang giảng viên này phụ trách (mỗi lớp luôn có đúng một giảng viên). */
export class AssignLecturerSectionsDto {
  @IsArray() @ArrayNotEmpty() @ArrayUnique() @IsUUID('4', { each: true }) sectionIds!: string[];
}

class BulkAccountsDto {
  @ApiProperty({ type: [String], format: 'uuid', minItems: 1, maxItems: 200, uniqueItems: true })
  @IsArray() @ArrayNotEmpty() @ArrayUnique() @ArrayMaxSize(200) @IsUUID('4', { each: true })
  userIds!: string[];
}

export class BulkReviewDto extends BulkAccountsDto {
  @ApiProperty()
  @IsBoolean() canReviewQuestions!: boolean;
}

export class BulkSubjectsDto extends BulkAccountsDto {
  @ApiProperty({ type: [String], format: 'uuid', minItems: 1, maxItems: 50, uniqueItems: true })
  @IsArray() @ArrayNotEmpty() @ArrayUnique() @ArrayMaxSize(50) @IsUUID('4', { each: true })
  subjectIds!: string[];
}

export class BulkClassesDto extends BulkAccountsDto {
  @ApiProperty({ type: [String], format: 'uuid', minItems: 1, maxItems: 50, uniqueItems: true })
  @IsArray() @ArrayNotEmpty() @ArrayUnique() @ArrayMaxSize(50) @IsUUID('4', { each: true })
  classIds!: string[];
  @ApiPropertyOptional()
  @IsOptional() @IsBoolean() confirmConflicts?: boolean;
}
