import { Controller, Get, UnauthorizedException } from '@nestjs/common';
import { TransactionService } from './transaction.service';
import { Transaction } from '../../generated/prisma';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';

@Controller('transaction')
export class TransactionController {
  constructor(private readonly transactionService: TransactionService) {}

  /**
   * Récupère l'historique complet des transactions de l'utilisateur connecté
   */
  @Get()
  async getUserTransactions(@CurrentUser() user: any): Promise<Transaction[]> {
    if (!user || !user.id) throw new UnauthorizedException('Utilisateur non connecté');

    return this.transactionService.getUserTransactions(user.id);
  }

  /**
   * Récupère le total dépensé par l'utilisateur
   */
  @Get('total-spent')
  async getTotalSpent(@CurrentUser() user: any): Promise<{ totalSpent: number; currency: string }> {
    if (!user || !user.id) throw new UnauthorizedException('Utilisateur non connecté');

    const totalSpent = await this.transactionService.getUserTotalSpent(user.id);

    return {
      totalSpent,
      currency: 'EUR',
    };
  }
}
