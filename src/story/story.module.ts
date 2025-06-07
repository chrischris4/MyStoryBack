import { Module } from '@nestjs/common';
import { StoryService } from './story.service';
import { StoryController } from './story.controller';
import { PrismaModule } from 'src/prisma/prisma.module';
import { OpenAiModule } from 'src/openai/openai.module';
import { StabilityModule } from 'src/stability/stability.module';
@Module({
    imports: [PrismaModule, OpenAiModule, StabilityModule],
  controllers: [StoryController],
  providers: [StoryService],
})
export class StoryModule {}
