import { Type } from 'class-transformer';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { CLIENT_EVENT_TYPES } from './catalog';

export class ProctorEventDto {
  @IsUUID() clientEventId!: string;
  @IsString() @IsIn(CLIENT_EVENT_TYPES, { message: 'Loại sự kiện giám sát không hợp lệ' }) type!: string;
  @IsDateString() clientTime!: string;
  @IsOptional() @IsObject() metadata?: Record<string, unknown>;
}

export class ProctorBatchDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => ProctorEventDto) events!: ProctorEventDto[];
}

export class HeartbeatDto {
  @IsString() @MaxLength(64) clientInstanceId!: string;
  @IsOptional() @IsBoolean() claim?: boolean;
  @IsOptional() @IsBoolean() visible?: boolean;
  @IsOptional() @IsBoolean() focused?: boolean;
}

export class ProctoringPolicyDto {
  @ApiPropertyOptional({ type: String, format: 'date-time', description: 'updatedAt của kỳ thi, bắt buộc với bản nháp' })
  @IsOptional() @IsDateString({}, { message: 'Thời điểm cập nhật kỳ thi không hợp lệ' }) expectedUpdatedAt?: string;
  @IsOptional() @IsIn(['OFF', 'BASIC', 'STRICT']) level?: 'OFF' | 'BASIC' | 'STRICT';
  @IsOptional() @IsBoolean() requireFullscreen?: boolean;
  @IsOptional() @IsBoolean() blockCopyPaste?: boolean;
  /** 0 = không giới hạn */
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100) maxTabSwitches?: number;
  @IsOptional() @IsBoolean() autoSubmitOnLimit?: boolean;
  @IsOptional() @Type(() => Number) @IsInt() @Min(3) @Max(600) awayThresholdSec?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(15) @Max(1800) idleThresholdSec?: number;
  @IsOptional() @IsBoolean() idleNudge?: boolean;
  @IsOptional() @IsBoolean() singleDevice?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) @MaxLength(64, { each: true }) allowedCidrs?: string[];
}

export class ReviewDto {
  @IsIn(['NONE', 'CLEARED', 'CONFIRMED']) status!: 'NONE' | 'CLEARED' | 'CONFIRMED';
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
}
