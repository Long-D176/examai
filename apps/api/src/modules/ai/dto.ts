import { Difficulty } from '@prisma/client';
import { QUESTION_LIMITS } from '../questions/question-rules';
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
  @IsInt({ message: 'Số câu phải là số nguyên' }) @Min(1, { message: 'Số câu từ 1 đến 20' }) @Max(20, { message: 'Số câu từ 1 đến 20' }) count!: number;
  @IsOptional() @IsArray() @ArrayUnique() @IsUUID('4', { each: true }) documentIds?: string[];
  /** @deprecated Chấp nhận tab cũ; server bỏ qua và luôn dùng THOROUGH. */
  @IsOptional() @IsIn(['FAST', 'THOROUGH']) quality?: 'FAST' | 'THOROUGH';
}

export class SubjectCheckDto {
  @IsUUID() documentId!: string;
  @IsUUID() subjectId!: string;
}

export class FeedbackDto {
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
  @IsOptional() @IsInt() @Min(1) revision?: number;
}
export class UpdateAiCandidateDto extends FeedbackDto {
  @IsString() @MinLength(2) @MaxLength(QUESTION_LIMITS.content) question!: string;
  @IsOptional() @IsString() @MaxLength(20000) questionHtml?: string;
  @IsOptional() @IsArray() @ArrayMinSize(4) @ArrayMaxSize(4)
  @IsString({ each: true }) @MaxLength(8000, { each: true }) optionsHtml?: string[];
  @IsOptional() @IsString() @MaxLength(20000) explanationHtml?: string;
  @IsArray()
  @ArrayMinSize(4)
  @ArrayMaxSize(4)
  @IsString({ each: true })
  @MaxLength(QUESTION_LIMITS.option, { each: true })
  options!: string[];
  @IsInt() @Min(0) @Max(3) answer!: number;
  @IsOptional() @IsString() @MaxLength(QUESTION_LIMITS.explanation) explanation?: string;
}
