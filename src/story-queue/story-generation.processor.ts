// ============================================================
// ⚠️ DÉSACTIVÉ — BullMQ remplacé par async fire-and-forget dans story.service.ts
// Réactiver si besoin de queue Redis à l'avenir (gros volume, multi-serveur)
// ============================================================

/*
import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { PrismaService } from 'src/prisma/prisma.service';
import { ReplicateService } from 'src/replicate/replicate.service';
import { ChallengeService } from 'src/challenge/challenge.service';
import { STORY_GENERATION_QUEUE } from './constants';
import { StoryStyles, AgeGroup, StoryStatus } from '../../generated/prisma';

export interface StoryGenerationJobData {
  storyId: number;
  userId: number;
  title: string;
  prompt: string;
  numberOfPages: number;
  style: StoryStyles;
  language: string;
  ageGroup: AgeGroup;
  providedCharacters?: { name: string; description: string }[];
  isFirstStory: boolean;
}

@Processor(STORY_GENERATION_QUEUE, {
  concurrency: 1,
  drainDelay: 60000,
  stalledInterval: 300000,
})
export class StoryGenerationProcessor extends WorkerHost {
  private readonly logger = new Logger(StoryGenerationProcessor.name);

  constructor(
    private prisma: PrismaService,
    private replicateService: ReplicateService,
    private challengeService: ChallengeService,
  ) {
    super();
  }

  async process(job: Job<StoryGenerationJobData>): Promise<any> {
    const {
      storyId, userId, prompt, numberOfPages,
      style, title, language, providedCharacters,
      ageGroup, isFirstStory,
    } = job.data;

    this.logger.log(`🚀 Traitement story #${storyId} pour user #${userId}`);

    await this.prisma.story.update({
      where: { id: storyId },
      data: { status: StoryStatus.GENERATING },
    });

    try {
      await job.updateProgress(10);

      const result = await this.replicateService.generateStory(
        prompt, numberOfPages, storyId, style, title, language,
        providedCharacters && providedCharacters.length > 0 ? providedCharacters : undefined,
        ageGroup,
      );

      await job.updateProgress(80);

      await this.prisma.story.update({
        where: { id: storyId },
        data: { coverUrl: result.coverUrl, description: result.description },
      });

      const validPagesToSave = result.pages.filter((page) => {
        if (!page || typeof page !== 'object') return false;
        if (!page.page || typeof page.page !== 'number') return false;
        if (!page.text || typeof page.text !== 'string') return false;
        if (!page.imageUrl || typeof page.imageUrl !== 'string') return false;
        return true;
      });

      if (validPagesToSave.length === 0) {
        throw new Error('Aucune page valide générée.');
      }

      await this.prisma.page.createMany({
        data: validPagesToSave.map((page) => ({
          storyId, imageUrl: page.imageUrl || '', pageIndex: page.page, text: page.text,
        })),
      });

      await job.updateProgress(90);

      await this.prisma.story.update({
        where: { id: storyId },
        data: { status: StoryStatus.COMPLETED },
      });

      if (isFirstStory) {
        await this.challengeService.checkAndUnlockChallenges(userId);
      }

      await job.updateProgress(100);
      this.logger.log(`✅ Story #${storyId} terminée avec succès`);

      return { storyId, pagesGenerated: validPagesToSave.length };
    } catch (error) {
      this.logger.error(`❌ Story #${storyId} erreur: ${error.message}`);
      throw error;
    }
  }

  @OnWorkerEvent('failed')
  async onFailed(job: Job<StoryGenerationJobData>, error: Error) {
    if (job.attemptsMade >= (job.opts.attempts || 1)) {
      const { storyId, userId } = job.data;
      this.logger.error(`❌ Story #${storyId} échouée définitivement`);

      await this.prisma.story.update({
        where: { id: storyId },
        data: { status: StoryStatus.FAILED, failureReason: error.message?.substring(0, 500) },
      });

      await this.prisma.user.update({
        where: { id: userId },
        data: { storyCoin: { increment: 1 } },
      });
    }
  }
}
*/
