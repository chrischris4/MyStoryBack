import { Controller, Post, Body, Get, UnauthorizedException } from '@nestjs/common';
import { SubscriptionService } from './subscription.service';
import { CreateSubscriptionDto } from './dto/create-subscription.dto';
import { CancelSubscriptionDto } from './dto/cancel-subscription.dto';
import { VerifyPurchaseDto } from './dto/verify-purchase.dto';
import { Subscription } from '../../generated/prisma';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';
import { IsPublic } from 'src/common/decorators/is-public.decorator';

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
    if (!user || !user.userId) throw new UnauthorizedException('Utilisateur non connecté');

    const { planId } = dto;
    return this.subscriptionService.subscribe(user.userId, planId);
  }

  /**
   * Annule un abonnement actif pour l'utilisateur connecté
   */
  @Post('cancel')
  async cancel(
    @CurrentUser() user: any,
    @Body() dto: CancelSubscriptionDto
  ): Promise<Subscription> {
    if (!user || !user.userId) throw new UnauthorizedException('Utilisateur non connecté');

    const { subscriptionId } = dto;
    return this.subscriptionService.cancelSubscription(user.userId, subscriptionId);
  }

  /**
   * Récupère tous les abonnements de l'utilisateur connecté
   */
  @Get()
  async getSubscriptions(@CurrentUser() user: any): Promise<Subscription[]> {
    if (!user || !user.userId) throw new UnauthorizedException('Utilisateur non connecté');

    return this.subscriptionService.getUserSubscriptions(user.id);
  }

  /**
   * Vérifie un achat In-App (iOS ou Android) et crée l'abonnement si valide
   * C'est l'endpoint PRINCIPAL pour les achats in-app
   */
  @Post('verify-purchase')
  async verifyPurchase(
    @CurrentUser() user: any,
    @Body() dto: VerifyPurchaseDto
  ): Promise<Subscription> {
    if (!user || !user.userId) throw new UnauthorizedException('Utilisateur non connecté');

    return this.subscriptionService.verifyAndCreateSubscription(user.userId, dto);
  }

  /**
   * Webhook Google Play (Pub/Sub Real-time Developer Notifications)
   * URL à configurer dans Google Cloud Console → Pub/Sub → Push endpoint
   */
  @IsPublic()
  @Post('google-webhook')
  async googleWebhook(@Body() body: any): Promise<void> {
    await this.subscriptionService.handleGoogleWebhook(body);
  }
}
