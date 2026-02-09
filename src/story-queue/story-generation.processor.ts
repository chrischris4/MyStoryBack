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
  concurrency: 2,
  drainDelay: 30000,        // 30s entre chaque poll quand la queue est vide (défaut: 5s)
  stalledInterval: 120000,  // Check stalled jobs toutes les 2min (défaut: 30s)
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

    // Mettre le status à GENERATING
    await this.prisma.story.update({
      where: { id: storyId },
      data: { status: StoryStatus.GENERATING },
    });

    try {
      await job.updateProgress(10);

      // Générer l'histoire (texte + images) via Replicate
      const result = await this.replicateService.generateStory(
        prompt,
        numberOfPages,
        storyId,
        style,
        title,
        language,
        providedCharacters && providedCharacters.length > 0 ? providedCharacters : undefined,
        ageGroup,
      );

      await job.updateProgress(80);

      // Mettre à jour la story avec coverUrl + description
      await this.prisma.story.update({
        where: { id: storyId },
        data: {
          coverUrl: result.coverUrl,
          description: result.description,
        },
      });

      // Valider et insérer les pages (même logique que l'ancien service)
      const validPagesToSave = result.pages.filter((page) => {
        if (!page || typeof page !== 'object') {
          this.logger.warn(`⚠️ Page invalide détectée (non objet): ${JSON.stringify(page)}`);
          return false;
        }
        if (!page.page || typeof page.page !== 'number') {
          this.logger.warn(`⚠️ Page avec pageIndex invalide: ${JSON.stringify(page)}`);
          return false;
        }
        if (!page.text || typeof page.text !== 'string') {
          this.logger.warn(`⚠️ Page avec text invalide: ${JSON.stringify(page)}`);
          return false;
        }
        if (!page.imageUrl || typeof page.imageUrl !== 'string') {
          this.logger.warn(`⚠️ Page avec imageUrl invalide: ${JSON.stringify(page)}`);
          return false;
        }
        return true;
      });

      if (validPagesToSave.length === 0) {
        throw new Error('Aucune page valide générée. Impossible de créer l\'histoire.');
      }

      this.logger.log(`✅ Pages valides à sauvegarder: ${validPagesToSave.length}/${result.pages.length}`);

      await this.prisma.page.createMany({
        data: validPagesToSave.map((page) => ({
          storyId: storyId,
          imageUrl: page.imageUrl || '',
          pageIndex: page.page,
          text: page.text,
        })),
      });

      await job.updateProgress(90);

      // Marquer la story comme COMPLETED
      await this.prisma.story.update({
        where: { id: storyId },
        data: { status: StoryStatus.COMPLETED },
      });

      // Vérifier les challenges si c'est la première story
      let challengesUnlocked = 0;
      let coinsEarned = 0;
      if (isFirstStory) {
        const challengeResult = await this.challengeService.checkAndUnlockChallenges(userId);
        challengesUnlocked = challengeResult?.unlockedChallenges?.length || 0;
        coinsEarned = challengeResult?.totalReward || 0;
      }

      await job.updateProgress(100);

      this.logger.log(`✅ Story #${storyId} terminée avec succès (${validPagesToSave.length} pages)`);

      return {
        storyId,
        pagesGenerated: validPagesToSave.length,
        challengesUnlocked,
        coinsEarned,
      };
    } catch (error) {
      this.logger.error(`❌ Story #${storyId} erreur: ${error.message}`);
      throw error;
    }
  }

  @OnWorkerEvent('failed')
  async onFailed(job: Job<StoryGenerationJobData>, error: Error) {
    // Ne traiter que quand toutes les tentatives sont épuisées
    if (job.attemptsMade >= (job.opts.attempts || 1)) {
      const { storyId, userId } = job.data;
      this.logger.error(
        `❌ Story #${storyId} échouée définitivement après ${job.attemptsMade} tentatives: ${error.message}`,
      );

      // Marquer la story comme FAILED
      await this.prisma.story.update({
        where: { id: storyId },
        data: {
          status: StoryStatus.FAILED,
          failureReason: error.message?.substring(0, 500),
        },
      });

      // Rembourser le storyCoin
      await this.prisma.user.update({
        where: { id: userId },
        data: { storyCoin: { increment: 1 } },
      });

      this.logger.log(`💰 Remboursement 1 storyCoin pour user #${userId} (story #${storyId} échouée)`);
    }
  }
}
