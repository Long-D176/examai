import { Body, Controller, Get, Headers, Param, Post, Put, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { ApiTags } from '@nestjs/swagger';
import { CurrentUser, Roles } from '../../shared/auth.decorators';
import { AuthGuard } from '../../shared/auth.guard';
import type { AuthUser } from '../../shared/auth.types';
import { CsrfGuard } from '../../shared/csrf.guard';
import { RolesGuard } from '../../shared/roles.guard';
import { AttemptsService } from './attempts.service';
import { RecordQuestionTimeDto, SaveAnswerDto } from './dto';
import { requestMeta } from '../proctoring/net';

@ApiTags('attempts')
@Controller()
@UseGuards(AuthGuard, RolesGuard)
@Roles('STUDENT')
export class AttemptsController {
  constructor(private readonly attempts: AttemptsService) {}

  @Post('exams/:id/attempts')
  @UseGuards(CsrfGuard)
  start(@Param('id') id: string, @CurrentUser() user: AuthUser, @Req() request: Request) {
    return this.attempts.start(id, user.id, requestMeta(request));
  }
  @Get('attempts/:id/state')
  state(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.attempts.state(id, user.id);
  }
  @Get('attempts/:id')
  get(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.attempts.view(id, user.id);
  }
  @Put('attempts/:id/answers/:questionId')
  @UseGuards(CsrfGuard)
  save(
    @Param('id') id: string,
    @Param('questionId') questionId: string,
    @Body() dto: SaveAnswerDto,
    @CurrentUser() user: AuthUser,
    @Req() request: Request,
    @Headers('x-exam-client') clientInstanceId?: string,
  ) {
    return this.attempts.save(id, questionId, user.id, dto, requestMeta(request), clientInstanceId?.slice(0, 64) || undefined);
  }
  @Post('attempts/:id/questions/:questionId/time')
  @UseGuards(CsrfGuard)
  recordTime(
    @Param('id') id: string,
    @Param('questionId') questionId: string,
    @Body() dto: RecordQuestionTimeDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.attempts.recordTime(id, questionId, user.id, dto.seconds);
  }
  @Post('attempts/:id/submit')
  @UseGuards(CsrfGuard)
  submit(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.attempts.submit(id, user.id);
  }
}
