import {
  IsInt,
  Min,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsOptional,
  IsEmail,
  IsString,
  IsUUID,
  MinLength,
  MaxLength,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiPropertyOptional, IntersectionType } from '@nestjs/swagger';

class RecordVersionDto {
  @ApiPropertyOptional({ type: String, format: 'date-time', description: 'updatedAt của danh mục đang sửa' })
  @IsOptional() @IsDateString({}, { message: 'Thời điểm cập nhật danh mục không hợp lệ' }) expectedUpdatedAt?: string;
}

export class QuestionBankMetadataQuery {
  @IsOptional() @IsIn(['DRAFT', 'PENDING', 'APPROVED', 'ARCHIVED']) status?: 'DRAFT' | 'PENDING' | 'APPROVED' | 'ARCHIVED';
  @IsOptional() @IsIn(['EASY', 'MEDIUM', 'HARD', 'UNKNOWN']) difficulty?: 'EASY' | 'MEDIUM' | 'HARD' | 'UNKNOWN';
  @Type(() => Number) @IsInt() @Min(1) page: number = 1;
}

export class CreateSubjectDto {
  @IsString() @MinLength(2) @MaxLength(50) code!: string;
  @IsString() @MinLength(2) @MaxLength(200) name!: string;
}
export class UpdateSubjectDto extends IntersectionType(CreateSubjectDto, RecordVersionDto) {}

export class DeleteAcademicDto {
  @IsString() @MinLength(1) confirmation!: string;
  @IsString() @MinLength(3) @MaxLength(1000) reason!: string;
}
export class CreateClassDto {
  @IsUUID() subjectId!: string;
  @IsOptional() @IsUUID() lecturerId?: string;
  @IsOptional() @IsUUID() semesterId?: string;
  @IsOptional() @IsString() code?: string;
  @IsString() @MinLength(2) @MaxLength(200) name!: string;
  @IsOptional() @IsString() @MinLength(2) term?: string;
}
export class UpdateClassDto extends RecordVersionDto {
  @IsString() @MinLength(2) @MaxLength(50) code!: string;
  @IsString() @MinLength(2) @MaxLength(200) name!: string;
  @IsUUID() lecturerId!: string;
}
export class SetMembersDto {
  @IsArray() @ArrayUnique() @IsUUID('4', { each: true }) studentIds!: string[];
  /** Admin đã xem cảnh báo sinh viên học trùng môn trong cùng học kỳ và vẫn muốn lưu. */
  @IsOptional() @IsBoolean() confirmConflicts?: boolean;
}
export class AddMemberDto {
  @IsEmail() @MaxLength(254) email!: string;
  @IsOptional() @IsBoolean() confirmConflicts?: boolean;
}

export class CreateSemesterDto {
  @IsString() @MinLength(2) @MaxLength(50) code!: string;
  @IsString() @MinLength(2) @MaxLength(200) name!: string;
  @IsString() @MinLength(4) academicYear!: string;
  @IsDateString() startsAt!: string;
  @IsDateString() endsAt!: string;
}
export class UpdateSemesterDto extends IntersectionType(CreateSemesterDto, RecordVersionDto) {}

export class SetStudentProfileDto {
  @IsString() @MinLength(2) studentCode!: string;
}

export class SetEnrollmentDto {
  @IsUUID() studentId!: string;
  @IsIn(['ENROLLED', 'WITHDRAWN', 'COMPLETED']) status!: 'ENROLLED' | 'WITHDRAWN' | 'COMPLETED';
  @IsOptional() @IsBoolean() confirmConflicts?: boolean;
}

export class CreateTopicDto {
  @IsString() @MinLength(2) @MaxLength(200) name!: string;
}
export class UpdateTopicDto extends IntersectionType(CreateTopicDto, RecordVersionDto) {}
