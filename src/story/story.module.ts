import { Module } from '@nestjs/common';
import { StoryService } from './story.service';
import { StoryController } from './story.controller';
import { PrismaModule } from 'src/prisma/prisma.module';
import { OpenAiModule } from 'src/openai/openai.module';
@Module({
    imports: [PrismaModule, OpenAiModule],
  controllers: [StoryController],
  providers: [StoryService],
})
export class StoryModule {}
