import { Body, Controller, Get, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { CurrentUser, Roles } from '../../shared/auth.decorators';
import { AuthGuard } from '../../shared/auth.guard';
import type { AuthUser } from '../../shared/auth.types';
import { CsrfGuard } from '../../shared/csrf.guard';
import { RolesGuard } from '../../shared/roles.guard';
import { HeartbeatDto, ProctorBatchDto, ProctorEventDto, ProctoringPolicyDto, ReviewDto } from './dto';
import { attemptRequest } from '../attempts/attempt-device';
import { ProctoringService } from './proctoring.service';

@ApiTags('proctoring')
@Controller()
@UseGuards(AuthGuard, RolesGuard)
export class ProctoringController {
  constructor(private readonly proctoring: ProctoringService) {}

  /** Một sự kiện (giữ tương thích); client mới gửi theo lô. */
  @Post('attempts/:id/events') @Roles('STUDENT') @UseGuards(CsrfGuard)
  async ingestOne(@Param('id') id: string, @Body() dto: ProctorEventDto, @CurrentUser() user: AuthUser, @Req() request: Request) {
    const result = await this.proctoring.ingest(id, user.id, [dto], attemptRequest(request));
    return { ...result, accepted: true, accepted_count: result.accepted };
  }

  @Post('attempts/:id/events/batch') @Roles('STUDENT') @UseGuards(CsrfGuard)
  ingest(@Param('id') id: string, @Body() dto: ProctorBatchDto, @CurrentUser() user: AuthUser, @Req() request: Request) {
    return this.proctoring.ingest(id, user.id, dto.events, attemptRequest(request));
  }

  @Post('attempts/:id/heartbeat') @Roles('STUDENT') @UseGuards(CsrfGuard)
  heartbeat(@Param('id') id: string, @Body() dto: HeartbeatDto, @CurrentUser() user: AuthUser, @Req() request: Request) {
    return this.proctoring.heartbeat(id, user.id, dto, attemptRequest(request));
  }

  @Get('exams/:id/events') @Roles('TECHNICIAN', 'LECTURER')
  list(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.proctoring.rawEvents(id, user);
  }

  @Get('exams/:id/proctoring') @Roles('TECHNICIAN', 'LECTURER')
  policy(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.proctoring.policy(id, user);
  }

  @Put('exams/:id/proctoring') @Roles('TECHNICIAN', 'LECTURER') @UseGuards(CsrfGuard)
  updatePolicy(@Param('id') id: string, @Body() dto: ProctoringPolicyDto, @CurrentUser() user: AuthUser) {
    return this.proctoring.updatePolicy(id, user, dto);
  }

  @Get('exams/:id/integrity') @Roles('TECHNICIAN', 'LECTURER')
  integrity(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.proctoring.integrity(id, user);
  }

  @Get('exams/:id/integrity/pair') @Roles('TECHNICIAN', 'LECTURER')
  pair(@Param('id') id: string, @Query('a') a: string, @Query('b') b: string, @CurrentUser() user: AuthUser) {
    return this.proctoring.comparePair(id, a, b, user);
  }

  @Get('exams/:id/integrity/attempts/:attemptId') @Roles('TECHNICIAN', 'LECTURER')
  timeline(@Param('id') id: string, @Param('attemptId') attemptId: string, @CurrentUser() user: AuthUser) {
    return this.proctoring.timeline(id, attemptId, user);
  }

  @Put('exams/:id/integrity/attempts/:attemptId/review') @Roles('TECHNICIAN', 'LECTURER') @UseGuards(CsrfGuard)
  review(@Param('id') id: string, @Param('attemptId') attemptId: string, @Body() dto: ReviewDto, @CurrentUser() user: AuthUser) {
    return this.proctoring.review(id, attemptId, user, dto);
  }
}
