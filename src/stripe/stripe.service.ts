import { Injectable } from '@nestjs/common';
import Stripe from 'stripe';

@Injectable()
export class StripeService {
  private stripe = new Stripe('sk_test_your_secret_key_here', {
    apiVersion: '2025-05-28.basil',
  });

  async createPaymentIntent(amount: number, currency: string = 'eur') {
    const paymentIntent = await this.stripe.paymentIntents.create({
      amount,
      currency,
      automatic_payment_methods: { enabled: true },
    });
    return paymentIntent.client_secret;
  }
}