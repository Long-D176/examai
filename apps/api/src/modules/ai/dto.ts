import { Difficulty } from '@prisma/client';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
export class CreateAiJobDto {
  @IsUUID() subjectId!: string;
  @IsEnum(Difficulty) difficulty!: Difficulty;
  @IsInt() @Min(1) @Max(20) count!: number;
  @IsOptional() @IsArray() @ArrayUnique() @IsUUID('4', { each: true }) documentIds?: string[];
  /** @deprecated Chấp nhận tab cũ; server bỏ qua và luôn dùng THOROUGH. */
  @IsOptional() @IsIn(['FAST', 'THOROUGH']) quality?: 'FAST' | 'THOROUGH';
}

export class SubjectCheckDto {
  @IsUUID() documentId!: string;
  @IsUUID() subjectId!: string;
}

export class UpdateAiCandidateDto {
  @IsString() @MinLength(2) question!: string;
  @IsOptional() @IsString() @MaxLength(20000) questionHtml?: string;
  @IsOptional() @IsArray() @ArrayMinSize(4) @ArrayMaxSize(4)
  @IsString({ each: true }) @MaxLength(8000, { each: true }) optionsHtml?: string[];
  @IsOptional() @IsString() @MaxLength(20000) explanationHtml?: string;
  @IsArray()
  @ArrayMinSize(4)
  @ArrayMaxSize(4)
  @IsString({ each: true })
  options!: string[];
  @IsInt() @Min(0) @Max(3) answer!: number;
  @IsOptional() @IsString() explanation?: string;
}
