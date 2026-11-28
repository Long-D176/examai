import { Body, Controller, Get, Post, Query, Res, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import type { AuthUser } from '../../shared/auth.types';
import { downloadHeaders } from '../../shared/documents/write';
import { CurrentUser } from '../../shared/auth.decorators';
import { OwnerGuard } from '../../shared/owner.guard';
import { OwnerCsrfGuard } from '../../shared/csrf.guard';
import { AccountImportService } from '../users/account-import.service';
import { ImportOptionsDto, CommitImportDto, TemplateQueryDto } from '../users/account-import.dto';
@ApiTags('owner-users')
@Controller('owner')
@UseGuards(OwnerGuard, OwnerCsrfGuard)
export class OwnerAccountImportController {
  constructor(private readonly importer: AccountImportService) {}
  @Post('users/import/preview') @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', required: ['file'], properties: {
    file: { type: 'string', format: 'binary' }, sectionId: { type: 'string', format: 'uuid' },
    emailDomain: { type: 'string' }, roleOverrides: { type: 'string', description: 'JSON ánh xạ số dòng sang STUDENT hoặc LECTURER' },
  } } })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: Number(process.env.MAX_UPLOAD_BYTES ?? 10_485_760) } }))
  preview(@UploadedFile() file: Express.Multer.File, @Body() options: ImportOptionsDto) {
    return this.importer.preview(file, options);
  }
  @Post('users/import/commit')
  commit(@Body() dto: CommitImportDto, @CurrentUser() actor: AuthUser) {
    return this.importer.commit(dto, actor);
  }
  @Get('users/import/template')
  async template(@Query() query: TemplateQueryDto, @Res({ passthrough: true }) res: Response) {
    const file = await this.importer.template(query);
    res.set(downloadHeaders(file, 'Mau danh sach tai khoan'));
    return new StreamableFile(file.buffer);
  }

}
