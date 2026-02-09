// ============================================================
// ⚠️ DÉSACTIVÉ — BullMQ remplacé par async fire-and-forget dans story.service.ts
// Réactiver si besoin de queue Redis à l'avenir (gros volume, multi-serveur)
// ============================================================

/*
import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { StoryGenerationProcessor } from './story-generation.processor';
import { ReplicateModule } from 'src/replicate/replicate.module';
import { ChallengeModule } from 'src/challenge/challenge.module';
import { STORY_GENERATION_QUEUE } from './constants';

@Module({
  imports: [
    BullModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        connection: {
          url: configService.get<string>('REDIS_URL'),
          maxRetriesPerRequest: null,
          enableReadyCheck: false,
          tls: {},
        },
      }),
    }),
    BullModule.registerQueue({
      name: STORY_GENERATION_QUEUE,
      defaultJobOptions: {
        attempts: 2,
        backoff: {
          type: 'exponential',
          delay: 5000,
        },
        removeOnComplete: true,
        removeOnFail: 50,
      },
    }),
    ReplicateModule,
    ChallengeModule,
  ],
  providers: [StoryGenerationProcessor],
  exports: [BullModule],
})
export class StoryQueueModule {}
*/
