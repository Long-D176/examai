import { Module } from '@nestjs/common';
import { KnowledgeController } from './knowledge.controller';
import { UploadRetentionService } from './upload-retention';
@Module({ controllers: [KnowledgeController], providers: [UploadRetentionService] })
export class KnowledgeModule {}
