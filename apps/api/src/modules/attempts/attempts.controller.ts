import { Body, Controller, Get, Header, Param, Post, Put, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { ApiTags } from '@nestjs/swagger';
import { CurrentUser, Roles } from '../../shared/auth.decorators';
import { AuthGuard } from '../../shared/auth.guard';
import type { AuthUser } from '../../shared/auth.types';
import { CsrfGuard } from '../../shared/csrf.guard';
import { RolesGuard } from '../../shared/roles.guard';
import { AttemptsService } from './attempts.service';
import { RecordQuestionTimeDto, SaveAnswerDto } from './dto';
import { attemptRequest } from './attempt-device';

export function studentAttempt(view: Awaited<ReturnType<AttemptsService['view']>>) {
  const { questions, ...metadata } = view;
  const question_count = questions.length;
  if (!view.proctoring.require_fullscreen) return { ...view, question_count };
  const answer_state = questions.map(({ attempt_question_id, selected_option_id, revision, flagged }) =>
    ({ attempt_question_id, selected_option_id, revision, flagged }));
  return { ...metadata, question_count, answer_state };
}

@ApiTags('attempts')
@Controller()
@UseGuards(AuthGuard, RolesGuard)
@Roles('STUDENT')
export class AttemptsController {
  constructor(private readonly attempts: AttemptsService) {}

  @Post('exams/:id/attempts')
  @UseGuards(CsrfGuard)
  async start(@Param('id') id: string, @CurrentUser() user: AuthUser, @Req() request: Request) {
    return studentAttempt(await this.attempts.start(id, user.id, attemptRequest(request)));
  }
  @Get('attempts/:id/state')
  @Header('Cache-Control', 'no-store')
  state(@Param('id') id: string, @CurrentUser() user: AuthUser, @Req() request: Request) {
    return this.attempts.state(id, user.id, attemptRequest(request));
  }
  @Get('attempts/:id')
  @Header('Cache-Control', 'no-store')
  async get(@Param('id') id: string, @CurrentUser() user: AuthUser, @Req() request: Request) {
    return studentAttempt(await this.attempts.view(id, user.id, attemptRequest(request)));
  }
  @Get('attempts/:id/questions')
  @Header('Cache-Control', 'no-store')
  questions(@Param('id') id: string, @CurrentUser() user: AuthUser, @Req() request: Request) {
    return this.attempts.questions(id, user.id, attemptRequest(request));
  }
  @Put('attempts/:id/answers/:questionId')
  @UseGuards(CsrfGuard)
  save(
    @Param('id') id: string,
    @Param('questionId') questionId: string,
    @Body() dto: SaveAnswerDto,
    @CurrentUser() user: AuthUser,
    @Req() request: Request,
  ) {
    return this.attempts.save(id, questionId, user.id, dto, attemptRequest(request));
  }
  @Post('attempts/:id/questions/:questionId/time')
  @UseGuards(CsrfGuard)
  recordTime(
    @Param('id') id: string,
    @Param('questionId') questionId: string,
    @Body() dto: RecordQuestionTimeDto,
    @CurrentUser() user: AuthUser,
    @Req() request: Request,
  ) {
    return this.attempts.recordTime(id, questionId, user.id, dto.seconds, attemptRequest(request));
  }
  @Post('attempts/:id/submit')
  @UseGuards(CsrfGuard)
  submit(@Param('id') id: string, @CurrentUser() user: AuthUser, @Req() request: Request) {
    return this.attempts.submit(id, user.id, false, attemptRequest(request));
  }
}
