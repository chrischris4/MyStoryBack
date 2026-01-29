import { Injectable } from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';

@Injectable()
export class ChallengeService {
  constructor(private prisma: PrismaService) {}

  /**
   * Récupère tous les challenges avec le statut de l'utilisateur
   */
  async findAllForUser(userId: number) {
    const challenges = await this.prisma.challenge.findMany({
      orderBy: { threshold: 'asc' },
      include: {
        unlockedBy: {
          where: { userId },
          select: { unlockedAt: true },
        },
      },
    });

    // Compter les stories partagées de l'utilisateur
    const sharedStoriesCount = await this.prisma.story.count({
      where: { userId, isShared: true },
    });

    return challenges.map((challenge) => ({
      id: challenge.id,
      title: challenge.title,
      description: challenge.description,
      imageUrl: challenge.imageUrl,
      threshold: challenge.threshold,
      reward: challenge.reward,
      isUnlocked: challenge.unlockedBy.length > 0,
      unlockedAt: challenge.unlockedBy[0]?.unlockedAt || null,
      progress: Math.min(sharedStoriesCount, challenge.threshold),
    }));
  }

  /**
   * Vérifie et débloque les nouveaux challenges après un partage de story
   * Retourne les challenges nouvellement débloqués
   */
  async checkAndUnlockChallenges(userId: number): Promise<{ unlockedChallenges: any[]; totalReward: number }> {
    // Compter les stories partagées
    const sharedStoriesCount = await this.prisma.story.count({
      where: { userId, isShared: true },
    });

    // Récupérer les challenges déjà débloqués par l'utilisateur
    const alreadyUnlocked = await this.prisma.userChallenge.findMany({
      where: { userId },
      select: { challengeId: true },
    });
    const unlockedIds = alreadyUnlocked.map((uc) => uc.challengeId);

    // Trouver les challenges éligibles non encore débloqués
    const eligibleChallenges = await this.prisma.challenge.findMany({
      where: {
        threshold: { lte: sharedStoriesCount },
        id: { notIn: unlockedIds },
      },
      orderBy: { threshold: 'asc' },
    });

    if (eligibleChallenges.length === 0) {
      return { unlockedChallenges: [], totalReward: 0 };
    }

    // Débloquer les challenges et calculer la récompense totale
    const totalReward = eligibleChallenges.reduce((sum, c) => sum + c.reward, 0);

    // Créer les UserChallenge en batch
    await this.prisma.userChallenge.createMany({
      data: eligibleChallenges.map((challenge) => ({
        userId,
        challengeId: challenge.id,
      })),
    });

    // Ajouter les storyCoins à l'utilisateur
    await this.prisma.user.update({
      where: { id: userId },
      data: { storyCoin: { increment: totalReward } },
    });

    return {
      unlockedChallenges: eligibleChallenges,
      totalReward,
    };
  }

  /**
   * Seed les challenges par défaut (à appeler une fois)
   */
  async seedChallenges() {
    const challenges = [
      { threshold: 5, reward: 1, title: 'Partageur débutant', description: 'Partage 5 histoires' },
      { threshold: 10, reward: 1, title: 'Conteur en herbe', description: 'Partage 10 histoires' },
      { threshold: 15, reward: 1, title: 'Narrateur confirmé', description: 'Partage 15 histoires' },
      { threshold: 20, reward: 1, title: 'Auteur passionné', description: 'Partage 20 histoires' },
      { threshold: 25, reward: 1, title: 'Écrivain prolifique', description: 'Partage 25 histoires' },
      { threshold: 30, reward: 1, title: 'Maître conteur', description: 'Partage 30 histoires' },
      { threshold: 35, reward: 1, title: 'Légende vivante', description: 'Partage 35 histoires' },
      { threshold: 40, reward: 1, title: 'Virtuose des mots', description: 'Partage 40 histoires' },
      { threshold: 45, reward: 1, title: 'Sage des histoires', description: 'Partage 45 histoires' },
      { threshold: 50, reward: 5, title: 'Légende ultime', description: 'Partage 50 histoires' },
    ];

    for (const challenge of challenges) {
      await this.prisma.challenge.upsert({
        where: { threshold: challenge.threshold },
        update: challenge,
        create: challenge,
      });
    }

    return { message: 'Challenges créés avec succès', count: challenges.length };
  }
}
