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
  Min,
  MinLength,
} from 'class-validator';
export class CreateAiJobDto {
  @IsUUID() subjectId!: string;
  @IsEnum(Difficulty) difficulty!: Difficulty;
  @IsInt() @Min(1) @Max(20) count!: number;
  @IsOptional() @IsArray() @ArrayUnique() @IsUUID('4', { each: true }) documentIds?: string[];
  /** FAST: bỏ bước kiểm từng phương án sai (đo 2026-11-19: 5,1 so với 8,7 s/câu); THOROUGH (mặc định): kiểm đủ. */
  @IsOptional() @IsIn(['FAST', 'THOROUGH']) quality?: 'FAST' | 'THOROUGH';
}

export class UpdateAiCandidateDto {
  @IsString() @MinLength(2) question!: string;
  @IsArray()
  @ArrayMinSize(4)
  @ArrayMaxSize(4)
  @ArrayUnique()
  @IsString({ each: true })
  options!: string[];
  @IsInt() @Min(0) @Max(3) answer!: number;
  @IsOptional() @IsString() explanation?: string;
}
