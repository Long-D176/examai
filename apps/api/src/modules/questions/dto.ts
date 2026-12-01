import { Difficulty } from '@prisma/client';
import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsObject,
  IsOptional,
  Min,
  IsString,
  IsUUID,
  MinLength,
  ValidateNested,
  MaxLength,
} from 'class-validator';
import { Type } from 'class-transformer';

export class OptionDto {
  @IsString() @MinLength(1) @MaxLength(2000) content!: string;
  @IsBoolean() isCorrect!: boolean;
  /** HTML rich text; API lọc lại và tự suy ra `content` chữ thuần. */
  @IsOptional() @IsString() @MaxLength(8000) contentHtml?: string;
  /** Giữ nguyên vị trí khi kỳ thi xáo phương án (vd. "Tất cả các đáp án trên"). */
  @IsOptional() @IsBoolean() fixedPosition?: boolean;
}

export class CreateQuestionDto {
  @IsUUID() subjectId!: string;
  @IsString() @MinLength(2) @MaxLength(5000) content!: string;
  @IsOptional() @IsString() @MaxLength(20000) contentHtml?: string;
  @IsOptional() @IsString() @MaxLength(5000) explanation?: string;
  @IsOptional() @IsString() @MaxLength(20000) explanationHtml?: string;
  @IsOptional() @IsString() @MaxLength(20000) context?: string;
  @IsEnum(Difficulty) difficulty!: Difficulty;
  @IsOptional() @IsString() @MaxLength(500) bloomLevel?: string;
  @IsOptional() @IsString() @MaxLength(500) source?: string;
  @IsOptional() @IsString() @MaxLength(500) sourceType?: string;
  @IsOptional() @IsString() @MaxLength(500) license?: string;
  @IsOptional() @IsString() @MaxLength(500) externalId?: string;
  @IsArray()
  @ArrayMinSize(4)
  @ArrayMaxSize(4)
  @ValidateNested({ each: true })
  @Type(() => OptionDto)
  options!: OptionDto[];
}

export class UpdateQuestionDto extends CreateQuestionDto {
  @ApiProperty({ type: Number, minimum: 1, description: 'Phiên bản của câu hỏi đang sửa' })
  @IsInt({ message: 'Phiên bản câu hỏi phải là số nguyên' }) @Min(1, { message: 'Phiên bản câu hỏi phải lớn hơn 0' }) version!: number;
}

export class RejectQuestionDto {
  @IsString() @MinLength(2) @MaxLength(1000) reason!: string;
  /** Phiên bản câu người duyệt đang xem; lệch với DB thì từ chối thao tác (409). */
  @IsOptional() @IsInt() @Min(1) version?: number;
}

/** Phiên bản câu hỏi mà người duyệt đang xem; lệch với DB thì từ chối duyệt. */
export class ApproveQuestionDto {
  @IsOptional() @IsInt() @Min(1) version?: number;
}

export class BulkApproveDto {
  @IsArray() @ArrayMinSize(1) @ArrayUnique() @IsUUID('4', { each: true }) ids!: string[];
  /** id → phiên bản đang hiển thị ở client. Kiểm tra giá trị trong controller. */
  @IsOptional() @IsObject() versions?: Record<string, number>;
}
