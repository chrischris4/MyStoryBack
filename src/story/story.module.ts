import { Module } from '@nestjs/common';
import { StoryService } from './story.service';
import { StoryController } from './story.controller';
import { PrismaModule } from 'src/prisma/prisma.module';
import { GeminiService } from 'src/gemini/gemini.service';
import { ReplicateService } from 'src/replicate/replicate.service';
@Module({
    imports: [PrismaModule],
  controllers: [StoryController],
  providers: [StoryService, GeminiService, ReplicateService ],
})
export class StoryModule {}
