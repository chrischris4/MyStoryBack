import { Module } from '@nestjs/common';
import { StabilityAiService } from './stability.service';
import { StabilityAiController } from './stability.controller';

@Module({
  controllers: [StabilityAiController],
  providers: [StabilityAiService],
  exports: [StabilityAiService],
})
export class StabilityModule {}
