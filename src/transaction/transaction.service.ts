import { Injectable, Logger } from '@nestjs/common';
import { Transaction, TransactionStatus, PurchaseType } from '../../generated/prisma';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class TransactionService {
  private readonly logger = new Logger(TransactionService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Crée une nouvelle transaction
   */
  async createTransaction(data: {
    userId: number;
    purchaseType: PurchaseType;
    subscriptionId?: number;
    productIdRef?: number;
    platform: string;
    transactionId: string;
    originalTransactionId?: string;
    purchaseToken?: string;
    receipt?: string;
    storeProductId: string;
    amount: number;
    currency?: string;
    purchaseDate: Date;
    isVerified: boolean;
    status?: TransactionStatus;
  }): Promise<Transaction> {
    this.logger.log(`💰 Création d'une transaction ${data.purchaseType} pour user ${data.userId}`);

    return this.prisma.transaction.create({
      data: {
        userId: data.userId,
        purchaseType: data.purchaseType,
        subscriptionId: data.subscriptionId,
        productIdRef: data.productIdRef,
        platform: data.platform,
        transactionId: data.transactionId,
        originalTransactionId: data.originalTransactionId,
        purchaseToken: data.purchaseToken,
        receipt: data.receipt,
        storeProductId: data.storeProductId,
        amount: data.amount,
        currency: data.currency || 'EUR',
        purchaseDate: data.purchaseDate,
        isVerified: data.isVerified,
        status: data.status || TransactionStatus.COMPLETED,
      },
    });
  }

  /**
   * Récupère une transaction par son transactionId (Apple/Google)
   */
  async findByTransactionId(transactionId: string): Promise<Transaction | null> {
    return this.prisma.transaction.findUnique({
      where: { transactionId },
      include: {
        subscription: {
          include: {
            plan: true,
          },
        },
        product: true,
      },
    });
  }

  /**
   * Récupère toutes les transactions d'un utilisateur
   */
  async getUserTransactions(userId: number): Promise<Transaction[]> {
    return this.prisma.transaction.findMany({
      where: { userId },
      include: {
        subscription: {
          include: {
            plan: true,
          },
        },
        product: true,
      },
      orderBy: { purchaseDate: 'desc' },
    });
  }

  /**
   * Récupère les transactions d'un abonnement spécifique
   */
  async getSubscriptionTransactions(subscriptionId: number): Promise<Transaction[]> {
    return this.prisma.transaction.findMany({
      where: { subscriptionId },
      orderBy: { purchaseDate: 'desc' },
    });
  }

  /**
   * Met à jour le statut d'une transaction
   */
  async updateTransactionStatus(
    transactionId: string,
    status: TransactionStatus,
  ): Promise<Transaction> {
    this.logger.log(`🔄 Mise à jour du statut de la transaction ${transactionId} vers ${status}`);

    return this.prisma.transaction.update({
      where: { transactionId },
      data: { status },
    });
  }

  /**
   * Marque une transaction comme remboursée
   */
  async refundTransaction(transactionId: string): Promise<Transaction> {
    this.logger.log(`💸 Remboursement de la transaction ${transactionId}`);

    return this.updateTransactionStatus(transactionId, TransactionStatus.REFUNDED);
  }

  /**
   * Calcule le total dépensé par un utilisateur
   */
  async getUserTotalSpent(userId: number): Promise<number> {
    const result = await this.prisma.transaction.aggregate({
      where: {
        userId,
        status: TransactionStatus.COMPLETED,
      },
      _sum: {
        amount: true,
      },
    });

    return result._sum.amount || 0;
  }
}
