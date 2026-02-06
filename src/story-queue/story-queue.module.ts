import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { StoryGenerationProcessor } from './story-generation.processor';
import { ReplicateModule } from 'src/replicate/replicate.module';
import { ChallengeModule } from 'src/challenge/challenge.module';

export const STORY_GENERATION_QUEUE = 'story-generation';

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
        removeOnComplete: {
          age: 86400,
          count: 100,
        },
        removeOnFail: {
          age: 604800,
          count: 200,
        },
      },
    }),
    ReplicateModule,
    ChallengeModule,
  ],
  providers: [StoryGenerationProcessor],
  exports: [BullModule],
})
export class StoryQueueModule {}
