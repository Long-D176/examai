import { IsBoolean, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';

export class SaveAnswerDto {
  @IsOptional() @IsUUID() selected_option_id!: string | null;
  @IsInt() @Min(1) revision!: number;
  @IsBoolean() flagged!: boolean;
}

export class RecordQuestionTimeDto {
  @IsInt() @Min(1) @Max(60) seconds!: number;
}

export class EventDto {
  @IsUUID() clientEventId!: string;
  type!: string;
  clientTime!: string;
  metadata?: Record<string, unknown>;
}
