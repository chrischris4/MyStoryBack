import { Module } from '@nestjs/common';
import { ReplicateService } from './replicate.service';
import { ReplicateController } from './replicate.controller';
import { OpenAIModule } from '../openai/openai.module';

@Module({
  imports: [OpenAIModule],
  controllers: [ReplicateController],
  providers: [ReplicateService],
  exports: [ReplicateService],
})
export class ReplicateModule {}
