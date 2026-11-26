import { ApiProperty } from '@nestjs/swagger';
export class SimilarQuestionDto {
  @ApiProperty() questionId!: string;
  @ApiProperty({ minimum: 0, maximum: 1 }) score!: number;
  @ApiProperty({ enum: ['NEAR_DUPLICATE', 'SIMILAR'] }) level!: string;
  @ApiProperty() content!: string;
  @ApiProperty() status!: string;
  @ApiProperty() difficulty!: string;
  @ApiProperty() correctOption!: string;
}
export class SimilarQuestionsDto {
  @ApiProperty({ enum: ['lexical', 'embedding'] }) method!: string;
  @ApiProperty({ type: [SimilarQuestionDto] }) items!: SimilarQuestionDto[];
}
