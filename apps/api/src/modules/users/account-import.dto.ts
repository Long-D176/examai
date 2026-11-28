import { BadRequestException } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, MaxLength, ValidateNested } from 'class-validator';
import type { ImportRole } from './student-import';
const MAX_ROWS = 2000;

export class ImportOptionsDto {
  @IsOptional() @IsUUID() sectionId?: string;
  @IsOptional() @IsString() @MaxLength(120) emailDomain?: string;
  /** Vai trò Admin chọn tay ở bước xem trước, dạng JSON `{ "<số dòng>": "STUDENT" | "LECTURER" }`; ghi đè cột Vai trò của tệp. */
  @IsOptional() @IsString() @MaxLength(100_000) roleOverrides?: string;
}

/** Đọc `roleOverrides` an toàn: chỉ nhận số dòng nguyên dương và hai vai trò được phép. */
export function parseRoleOverrides(value?: string): Map<number, ImportRole> {
  const out = new Map<number, ImportRole>();
  if (!value) return out;
  let parsed: unknown;
  try { parsed = JSON.parse(value); } catch { throw new BadRequestException('Danh sách vai trò không hợp lệ'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new BadRequestException('Danh sách vai trò không hợp lệ');
  for (const [key, role] of Object.entries(parsed as Record<string, unknown>)) {
    const row = Number(key);
    if (!Number.isInteger(row) || row < 1 || (role !== 'STUDENT' && role !== 'LECTURER')) throw new BadRequestException('Danh sách vai trò không hợp lệ');
    out.set(row, role);
  }
  return out;
}
class ImportRowDto {
  @IsInt() rowNumber!: number;
  @IsString() @MaxLength(60) studentCode!: string;
  @IsString() @MaxLength(200) displayName!: string;
  @IsString() @MaxLength(260) email!: string;
  @IsString() @MaxLength(60) classCode!: string;
  /** Bắt buộc: dòng chưa có vai trò không được gửi lên để nhập. */
  @IsIn(['STUDENT', 'LECTURER']) role!: ImportRole;
}
export class CommitImportDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(MAX_ROWS) @ValidateNested({ each: true }) @Type(() => ImportRowDto) rows!: ImportRowDto[];
  @IsOptional() @IsUUID() sectionId?: string;
  @IsOptional() @IsBoolean() confirmConflicts?: boolean;
}
export class TemplateQueryDto {
  @IsIn(['csv', 'xlsx']) format!: 'csv' | 'xlsx';
}

