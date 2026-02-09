import { Module } from '@nestjs/common';
import { StoryService } from './story.service';
import { StoryController } from './story.controller';
import { PrismaModule } from 'src/prisma/prisma.module';
import { ChallengeModule } from 'src/challenge/challenge.module';
import { ReplicateModule } from 'src/replicate/replicate.module';

@Module({
  imports: [PrismaModule, ReplicateModule, ChallengeModule],
  controllers: [StoryController],
  providers: [StoryService],
})
export class StoryModule {}
