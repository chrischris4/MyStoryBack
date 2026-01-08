import { Injectable, Logger } from '@nestjs/common';
import axios from 'axios';

/**
 * Service pour vérifier les reçus d'achat In-App (iOS et Android)
 */
@Injectable()
export class IAPVerificationService {
  private readonly logger = new Logger(IAPVerificationService.name);

  // URLs Apple
  private readonly APPLE_PRODUCTION_URL = 'https://buy.itunes.apple.com/verifyReceipt';
  private readonly APPLE_SANDBOX_URL = 'https://sandbox.itunes.apple.com/verifyReceipt';

  // URLs Google Play
  private readonly GOOGLE_PLAY_URL = 'https://androidpublisher.googleapis.com/androidpublisher/v3';

  /**
   * Vérifie un reçu iOS auprès d'Apple
   * @param receipt - Le reçu base64 retourné par l'App Store
   * @param sharedSecret - Le secret partagé de l'app (optionnel, pour les subscriptions auto-renouvelables)
   */
  async verifyAppleReceipt(
    receipt: string,
    sharedSecret?: string,
  ): Promise<{ isValid: boolean; data?: any; error?: string }> {
    try {
      this.logger.log('🍎 Vérification du reçu Apple...');

      // Créer le payload pour Apple
      const payload: any = {
        'receipt-data': receipt,
        'exclude-old-transactions': true,
      };

      if (sharedSecret) {
        payload.password = sharedSecret;
      }

      // Essayer d'abord en production
      let response = await axios.post(this.APPLE_PRODUCTION_URL, payload);

      // Si le statut est 21007, c'est un reçu sandbox
      if (response.data.status === 21007) {
        this.logger.log('🍎 Reçu sandbox détecté, tentative sur sandbox...');
        response = await axios.post(this.APPLE_SANDBOX_URL, payload);
      }

      const { status, receipt: receiptData, latest_receipt_info } = response.data;

      // Status codes Apple:
      // 0 = Succès
      // 21000-21010 = Erreurs diverses
      if (status === 0) {
        this.logger.log('✅ Reçu Apple valide');
        return {
          isValid: true,
          data: {
            receipt: receiptData,
            latestReceiptInfo: latest_receipt_info,
            transactionId: receiptData.in_app?.[0]?.transaction_id,
            originalTransactionId: receiptData.in_app?.[0]?.original_transaction_id,
            productId: receiptData.in_app?.[0]?.product_id,
            purchaseDate: receiptData.in_app?.[0]?.purchase_date_ms,
            expiresDate: receiptData.in_app?.[0]?.expires_date_ms,
          },
        };
      } else {
        this.logger.error(`❌ Erreur Apple status: ${status}`);
        return {
          isValid: false,
          error: this.getAppleErrorMessage(status),
        };
      }
    } catch (error) {
      this.logger.error('❌ Erreur lors de la vérification Apple:', error.message);
      return {
        isValid: false,
        error: 'Erreur de communication avec Apple',
      };
    }
  }

  /**
   * Vérifie un achat Android auprès de Google Play
   * @param packageName - Le package name de l'app (ex: "com.mystoryapp")
   * @param productId - L'ID du produit acheté
   * @param purchaseToken - Le token de l'achat
   * @param accessToken - Le token d'accès OAuth2 de Google
   */
  async verifyGooglePlayPurchase(
    packageName: string,
    productId: string,
    purchaseToken: string,
    accessToken: string,
  ): Promise<{ isValid: boolean; data?: any; error?: string }> {
    try {
      this.logger.log('🤖 Vérification de l\'achat Google Play...');

      // URL pour vérifier un achat unique (in-app purchase)
      const url = `${this.GOOGLE_PLAY_URL}/applications/${packageName}/purchases/products/${productId}/tokens/${purchaseToken}`;

      const response = await axios.get(url, {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });

      const purchaseData = response.data;

      // Vérifier que l'achat est valide
      // purchaseState: 0 = acheté, 1 = annulé, 2 = en attente
      // consumptionState: 0 = pas encore consommé, 1 = consommé
      if (purchaseData.purchaseState === 0) {
        this.logger.log('✅ Achat Google Play valide');
        return {
          isValid: true,
          data: {
            orderId: purchaseData.orderId,
            purchaseTimeMillis: purchaseData.purchaseTimeMillis,
            purchaseState: purchaseData.purchaseState,
            consumptionState: purchaseData.consumptionState,
            productId,
            purchaseToken,
          },
        };
      } else {
        this.logger.error(`❌ Achat Google Play invalide: purchaseState = ${purchaseData.purchaseState}`);
        return {
          isValid: false,
          error: 'Achat annulé ou en attente',
        };
      }
    } catch (error) {
      this.logger.error('❌ Erreur lors de la vérification Google Play:', error.message);
      return {
        isValid: false,
        error: 'Erreur de communication avec Google Play',
      };
    }
  }

  /**
   * Vérifie un abonnement Google Play (subscription)
   * @param packageName - Le package name de l'app
   * @param subscriptionId - L'ID de l'abonnement
   * @param purchaseToken - Le token de l'achat
   * @param accessToken - Le token d'accès OAuth2 de Google
   */
  async verifyGooglePlaySubscription(
    packageName: string,
    subscriptionId: string,
    purchaseToken: string,
    accessToken: string,
  ): Promise<{ isValid: boolean; data?: any; error?: string }> {
    try {
      this.logger.log('🤖 Vérification de l\'abonnement Google Play...');

      // URL pour vérifier un abonnement
      const url = `${this.GOOGLE_PLAY_URL}/applications/${packageName}/purchases/subscriptions/${subscriptionId}/tokens/${purchaseToken}`;

      const response = await axios.get(url, {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });

      const subscriptionData = response.data;

      // paymentState: 0 = en attente, 1 = reçu, 2 = essai gratuit, 3 = en attente de report
      // Vérifier que l'abonnement est actif (expiryTimeMillis dans le futur)
      const expiryTime = parseInt(subscriptionData.expiryTimeMillis);
      const now = Date.now();

      if (expiryTime > now) {
        this.logger.log('✅ Abonnement Google Play valide');
        return {
          isValid: true,
          data: {
            orderId: subscriptionData.orderId,
            startTimeMillis: subscriptionData.startTimeMillis,
            expiryTimeMillis: subscriptionData.expiryTimeMillis,
            autoRenewing: subscriptionData.autoRenewing,
            paymentState: subscriptionData.paymentState,
            subscriptionId,
            purchaseToken,
          },
        };
      } else {
        this.logger.error('❌ Abonnement Google Play expiré');
        return {
          isValid: false,
          error: 'Abonnement expiré',
        };
      }
    } catch (error) {
      this.logger.error('❌ Erreur lors de la vérification de l\'abonnement Google Play:', error.message);
      return {
        isValid: false,
        error: 'Erreur de communication avec Google Play',
      };
    }
  }

  /**
   * Retourne un message d'erreur lisible pour les codes d'erreur Apple
   */
  private getAppleErrorMessage(status: number): string {
    const errorMessages: Record<number, string> = {
      21000: 'L\'App Store n\'a pas pu lire le JSON fourni',
      21002: 'Les données du reçu sont malformées',
      21003: 'Le reçu n\'a pas pu être authentifié',
      21004: 'Le secret partagé ne correspond pas',
      21005: 'Le serveur de reçu n\'est pas disponible',
      21006: 'Le reçu est valide mais l\'abonnement a expiré',
      21007: 'Le reçu est un reçu sandbox mais envoyé en production',
      21008: 'Le reçu est un reçu production mais envoyé en sandbox',
      21009: 'Erreur interne',
      21010: 'Ce reçu n\'a pas pu être autorisé',
    };

    return errorMessages[status] || `Erreur inconnue (status: ${status})`;
  }
}
