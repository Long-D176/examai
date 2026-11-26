import { IsBoolean } from 'class-validator';
export class PublishResultsDto {
  @IsBoolean() showScore!: boolean;
  @IsBoolean() showAnswers!: boolean;
  @IsBoolean() showExplanations!: boolean;
}
