import { Module } from '@nestjs/common';
import { StoryService } from './story.service';
import { StoryController } from './story.controller';
import { PrismaModule } from 'src/prisma/prisma.module';
import { ChallengeModule } from 'src/challenge/challenge.module';
import { StoryQueueModule } from 'src/story-queue/story-queue.module';

@Module({
  imports: [PrismaModule, StoryQueueModule, ChallengeModule],
  controllers: [StoryController],
  providers: [StoryService],
})
export class StoryModule {}
