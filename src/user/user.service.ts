import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { R2Service } from '../r2/r2.service';
// import { VoiceService } from '../voice/voice.service'; // 🔇 voix désactivées

@Injectable()
export class UserService {
  constructor(
    private prisma: PrismaService,
    private r2Service: R2Service,
    // private voiceService: VoiceService, // 🔇 voix désactivées
  ) {}

  /**
   * Récupère un utilisateur par son ID avec toutes ses relations
   */
  async findOne(userId: number) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        subscriptionPlan: true,
        storyCoin: true,
        sharedStories: true,
        createdAt: true,
        updatedAt: true,
        profil: true,
        subscriptions: true,
        transactions: true,
        notifications: { orderBy: { createdAt: 'desc' }, take: 50 },
        ownedGroups: { select: { id: true, name: true, imageUrl: true } },
        groupMemberships: { select: { groupId: true, role: true, joinedAt: true } },
      },
    });

    if (!user) {
      throw new NotFoundException(`Utilisateur avec l'ID ${userId} introuvable`);
    }

    return user;
  }

  /**
   * Supprime un utilisateur et toutes ses données associées
   * - FavoriteStories
   * - GroupStories (histoires partagées dans les groupes)
   * - GroupInvitations (envoyées et reçues)
   * - GroupMemberships
   * - Groups (groupes possédés - avec cascade sur membres, invitations, stories)
   * - Pages des stories
   * - Stories
   * - Notifications
   * - Transactions
   * - Subscriptions
   * - Profil
   * - User
   */
  async deleteUser(userId: number) {
    // Vérifier que l'utilisateur existe
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { profil: true },
    });

    if (!user) {
      throw new NotFoundException(`Utilisateur avec l'ID ${userId} introuvable`);
    }

    // Voix clonées : supprimées chez Fish Audio + audios générés avec (données biométriques)
    // await this.voiceService.deleteAllForUser(userId); // 🔇 voix désactivées
    const userStories = await this.prisma.story.findMany({ where: { userId }, select: { id: true } });

    // Utiliser une transaction pour garantir l'intégrité des données
    const result = await this.prisma.$transaction(async (tx) => {
      // 1. Supprimer les favoris
      await tx.favoriteStory.deleteMany({
        where: { userId },
      });

      // 2. Supprimer les histoires partagées dans les groupes par cet utilisateur
      await tx.groupStory.deleteMany({
        where: { sharedById: userId },
      });

      // 3. Supprimer les invitations envoyées et reçues
      await tx.groupInvitation.deleteMany({
        where: {
          OR: [{ inviterId: userId }, { inviteeId: userId }],
        },
      });

      // 4. Supprimer les memberships de groupes
      await tx.groupMember.deleteMany({
        where: { userId },
      });

      // 5. Supprimer les groupes possédés (les cascades supprimeront membres, invitations, groupStories)
      await tx.group.deleteMany({
        where: { ownerId: userId },
      });

      // 6. Récupérer les IDs des stories de l'utilisateur
      const stories = await tx.story.findMany({
        where: { userId },
        select: { id: true },
      });
      const storyIds = stories.map((s) => s.id);

      // 7. Supprimer les pages des stories
      if (storyIds.length > 0) {
        await tx.page.deleteMany({
          where: { storyId: { in: storyIds } },
        });

        // 8. Supprimer les favoris d'autres utilisateurs sur ces stories
        await tx.favoriteStory.deleteMany({
          where: { storyId: { in: storyIds } },
        });

        // 9. Supprimer les partages de ces stories dans les groupes
        await tx.groupStory.deleteMany({
          where: { storyId: { in: storyIds } },
        });
      }

      // 10. Supprimer les stories
      await tx.story.deleteMany({
        where: { userId },
      });

      // 11. Supprimer les notifications
      await tx.notification.deleteMany({
        where: { userId },
      });

      // 12. Supprimer les transactions
      await tx.transaction.deleteMany({
        where: { userId },
      });

      // 13. Supprimer les personnages
      await tx.character.deleteMany({
        where: { userId },
      });

      // 14. Supprimer les subscriptions
      await tx.subscription.deleteMany({
        where: { userId },
      });

      // 15. Supprimer le profil si existant
      if (user.profilId) {
        await tx.profil.delete({
          where: { id: user.profilId },
        });
      }

      // 16. Supprimer l'utilisateur
      await tx.user.delete({
        where: { id: userId },
      });

      return { message: `Utilisateur ${userId} et toutes ses données ont été supprimés` };
    });

    await Promise.all(userStories.map((s) => this.r2Service.deletePrefix(`story_${s.id}/`)));
    return result;
  }
}
