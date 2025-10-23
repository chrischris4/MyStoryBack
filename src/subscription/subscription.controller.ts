import { Controller, Post, Body, Get, UnauthorizedException } from '@nestjs/common';
import { SubscriptionService } from './subscription.service';
import { CreateSubscriptionDto } from './dto/create-subscription.dto';
import { CancelSubscriptionDto } from './dto/cancel-subscription.dto';
import { Subscription } from '../../generated/prisma';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';

@Controller('subscription')
export class SubscriptionController {
  constructor(private readonly subscriptionService: SubscriptionService) {}

  /**
   * Crée un nouvel abonnement pour l'utilisateur connecté
   */
  @Post()
  async subscribe(
    @CurrentUser() user: any,
    @Body() dto: CreateSubscriptionDto
  ): Promise<Subscription> {
    if (!user || !user.id) throw new UnauthorizedException('Utilisateur non connecté');

    const { planId } = dto;
    return this.subscriptionService.subscribe(user.id, planId);
  }

  /**
   * Annule un abonnement actif pour l'utilisateur connecté
   */
  @Post('cancel')
  async cancel(
    @CurrentUser() user: any,
    @Body() dto: CancelSubscriptionDto
  ): Promise<Subscription> {
    if (!user || !user.id) throw new UnauthorizedException('Utilisateur non connecté');

    const { subscriptionId } = dto;
    return this.subscriptionService.cancelSubscription(user.id, subscriptionId);
  }

  /**
   * Récupère tous les abonnements de l'utilisateur connecté
   */
  @Get()
  async getSubscriptions(@CurrentUser() user: any): Promise<Subscription[]> {
    if (!user || !user.id) throw new UnauthorizedException('Utilisateur non connecté');

    return this.subscriptionService.getUserSubscriptions(user.id);
  }
}
