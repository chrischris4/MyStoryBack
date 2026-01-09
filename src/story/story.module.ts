import { Module } from '@nestjs/common';
import { StoryService } from './story.service';
import { StoryController } from './story.controller';
import { PrismaModule } from 'src/prisma/prisma.module';
import { GeminiModule } from 'src/gemini/gemini.module';
import { ReplicateModule } from 'src/replicate/replicate.module';

@Module({
  imports: [PrismaModule, GeminiModule, ReplicateModule],
  controllers: [StoryController],
  providers: [StoryService],
})
export class StoryModule {}
