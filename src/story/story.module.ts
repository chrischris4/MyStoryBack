import { Module } from '@nestjs/common';
import { StoryService } from './story.service';
import { StoryController } from './story.controller';
import { PrismaModule } from 'src/prisma/prisma.module';
import { GeminiModule } from 'src/gemini/gemini.module';
import { ReplicateModule } from 'src/replicate/replicate.module';
import { ChallengeModule } from 'src/challenge/challenge.module';

@Module({
  imports: [PrismaModule, GeminiModule, ReplicateModule, ChallengeModule],
  controllers: [StoryController],
  providers: [StoryService],
})
export class StoryModule {}
