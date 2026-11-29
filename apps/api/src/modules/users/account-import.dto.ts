import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BadRequestException } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, isUUID, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, MaxLength, ValidateNested } from 'class-validator';
import type { ImportRole } from './student-import';
const MAX_ROWS = 2000;

export class ImportOptionsDto {
  @ApiPropertyOptional({ type: String, maxLength: 100_000, description: 'JSON object số dòng nguyên dương → mảng tối đa 50 UUIDv4 môn; mảng rỗng là không thêm môn.' })
  @IsOptional() @IsString() @MaxLength(100_000) subjectOverrides?: string;
  @ApiPropertyOptional({ type: String, maxLength: 100_000, description: 'JSON mảng tối đa 50 UUIDv4 môn cộng thêm cho giảng viên không có override.' })
  @IsOptional() @IsString() @MaxLength(100_000) bulkSubjectIds?: string;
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
  @ApiPropertyOptional({ type: [String], format: 'uuid', maxItems: 50, uniqueItems: true, description: 'Chỉ các môn sẽ thêm cho dòng giảng viên; không nhận token/tên môn chưa giải quyết.' })
  @IsOptional() @IsArray() @ArrayUnique() @ArrayMaxSize(50) @IsUUID('4', { each: true }) subjectIds?: string[];
  @ApiProperty({ type: Number, description: 'Số dòng trong tệp' })
  @IsInt() rowNumber!: number;
  @ApiProperty({ type: String })
  @IsString() @MaxLength(60) studentCode!: string;
  @ApiProperty({ type: String })
  @IsString() @MaxLength(200) displayName!: string;
  @ApiProperty({ type: String })
  @IsString() @MaxLength(260) email!: string;
  /** Bắt buộc: dòng chưa có vai trò không được gửi lên để nhập. */
  @ApiProperty({ enum: ['STUDENT', 'LECTURER'] })
  @IsIn(['STUDENT', 'LECTURER']) role!: ImportRole;
}
export class CommitImportDto {
  @ApiProperty({ type: () => [ImportRowDto], minItems: 1, maxItems: MAX_ROWS })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(MAX_ROWS) @ValidateNested({ each: true }) @Type(() => ImportRowDto) rows!: ImportRowDto[];
  @IsOptional() @IsUUID() sectionId?: string;
  @IsOptional() @IsBoolean() confirmConflicts?: boolean;
}
export class TemplateQueryDto {
  @IsIn(['csv', 'xlsx']) format!: 'csv' | 'xlsx';
}


function subjectList(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 50 || value.some(id => typeof id !== 'string' || !isUUID(id, '4')) || new Set(value).size !== value.length) throw new BadRequestException('Danh sách môn không hợp lệ');
  return value;
}
function subjectJson(value: string): unknown {
  if (value.length > 100_000) throw new BadRequestException('Danh sách môn không hợp lệ');
  try { return JSON.parse(value); } catch { throw new BadRequestException('Danh sách môn không hợp lệ'); }
}
export function parseSubjectOverrides(value?: string): Map<number, string[]> {
  const out = new Map<number, string[]>();
  if (value === undefined) return out;
  const parsed = subjectJson(value);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new BadRequestException('Danh sách môn không hợp lệ');
  for (const [key, ids] of Object.entries(parsed)) {
    const row = Number(key);
    if (!/^[1-9]\d*$/.test(key) || !Number.isSafeInteger(row)) throw new BadRequestException('Danh sách môn không hợp lệ');
    out.set(row, subjectList(ids));
  }
  return out;
}
export function parseBulkSubjectIds(value?: string): string[] { return value === undefined ? [] : subjectList(subjectJson(value)); }
