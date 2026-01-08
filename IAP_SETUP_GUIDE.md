# 🛒 Guide de Configuration des Achats In-App (IAP)

Ce guide t'explique comment configurer et utiliser le système de vérification des achats in-app côté backend.

## 📋 Ce qui a été implémenté

✅ **Backend NestJS** :
- Service de vérification des reçus Apple (iOS)
- Service de vérification des achats Google Play (Android)
- Endpoint sécurisé pour vérifier et activer les abonnements
- Protection contre les doublons de transactions
- Base de données mise à jour avec les champs IAP

## 🔧 Configuration requise

### 1. Mettre à jour la base de données

```bash
npx prisma generate
npx prisma db push
```

### 2. Variables d'environnement à ajouter dans `.env`

```env
# Apple App Store (optionnel, pour les subscriptions auto-renouvelables)
APPLE_SHARED_SECRET=ton_shared_secret_ici

# Google Play (requis pour Android)
GOOGLE_PLAY_ACCESS_TOKEN=ton_access_token_ici
# OU configure l'authentification OAuth2 (voir plus bas)
```

#### Comment obtenir le Apple Shared Secret :
1. Va sur [App Store Connect](https://appstoreconnect.apple.com)
2. Mon App → Fonctionnalités → Achats intégrés
3. Shared Secret de l'app → Afficher / Générer

#### Comment obtenir le Google Play Access Token :
**Option 1 : Token manuel (pour tests uniquement)**
- Non recommandé en production car le token expire

**Option 2 : Service Account OAuth2 (RECOMMANDÉ)**
1. Va sur [Google Cloud Console](https://console.cloud.google.com)
2. Crée un Service Account
3. Télécharge le fichier JSON des credentials
4. Installe `google-auth-library` :
   ```bash
   npm install google-auth-library
   ```
5. Implémente la méthode `getGooglePlayAccessToken()` dans [subscription.service.ts](src/subscription/subscription.service.ts:214)

## 🎯 Comment ça fonctionne

### Flux complet d'un achat

```
1. User clique "Acheter Premium" dans l'app React Native
   ↓
2. react-native-iap déclenche l'achat via App Store/Play Store
   ↓
3. User paie avec Apple/Google
   ↓
4. L'app reçoit un reçu (receipt pour iOS, purchaseToken pour Android)
   ↓
5. L'app envoie le reçu à ton backend : POST /subscription/verify-purchase
   ↓
6. Ton backend vérifie le reçu directement auprès d'Apple/Google
   ↓
7. Si valide : l'abonnement est créé et user.isPremium = true
   ↓
8. L'app reçoit la confirmation et débloque les fonctionnalités premium
```

### Endpoint principal : `/subscription/verify-purchase`

**Requête POST :**

```typescript
// Pour iOS
{
  "platform": "ios",
  "planId": 1,
  "productId": "premium_monthly",
  "receipt": "base64_receipt_from_apple",
  "transactionId": "1000000123456789"
}

// Pour Android
{
  "platform": "android",
  "planId": 1,
  "productId": "premium_monthly",
  "purchaseToken": "token_from_google_play",
  "packageName": "com.mystoryapp"
}
```

**Réponse (succès) :**

```json
{
  "id": 1,
  "userId": 5,
  "planId": 1,
  "startDate": "2026-01-08T12:00:00Z",
  "endDate": "2026-02-08T12:00:00Z",
  "isActive": true,
  "isVerified": true,
  "platform": "ios",
  "transactionId": "1000000123456789",
  "productId": "premium_monthly"
}
```

**Réponse (erreur) :**

```json
{
  "statusCode": 400,
  "message": "Reçu invalide: Le reçu n'a pas pu être authentifié",
  "error": "Bad Request"
}
```

## 🔐 Sécurité

### Ce qui est protégé :
✅ Vérification côté serveur (impossible de frauder)
✅ Protection contre les doublons de transactions
✅ Validation directe avec Apple/Google
✅ Reçus stockés en base pour audit

### Ce qu'il faut faire attention :
⚠️ **Ne JAMAIS faire confiance au frontend seul** - toujours vérifier côté serveur
⚠️ **Ne pas exposer les secrets dans le code** - utiliser les variables d'environnement
⚠️ **Gérer les erreurs réseau** - Apple/Google peuvent être temporairement indisponibles

## 📱 Intégration Frontend (React Native)

Voici un exemple de code frontend :

```typescript
import { purchaseProduct } from 'react-native-iap';
import { api } from '~/services/api';

async function handleBuyPremium() {
  try {
    // 1. Déclencher l'achat via react-native-iap
    const purchase = await purchaseProduct({
      sku: 'premium_monthly', // L'ID du produit configuré dans App Store/Play Store
    });

    // 2. Envoyer le reçu au backend pour vérification
    const platform = Platform.OS; // 'ios' ou 'android'

    const result = await api.post('/subscription/verify-purchase', {
      platform,
      planId: 1, // L'ID du plan dans ta base de données
      productId: purchase.productId,
      receipt: purchase.transactionReceipt, // Pour iOS
      transactionId: purchase.transactionId, // Pour iOS
      purchaseToken: purchase.purchaseToken, // Pour Android
      packageName: 'com.mystoryapp', // Pour Android
    });

    // 3. Achat vérifié et validé !
    console.log('✅ Premium activé !', result);

    // 4. Mettre à jour l'état de l'app
    await refreshUserProfile(); // Récupérer le nouveau statut isPremium

  } catch (error) {
    console.error('❌ Erreur lors de l'achat:', error);
    Alert.alert('Erreur', 'Impossible de valider votre achat');
  }
}
```

## 🧪 Tests

### Test en environnement Sandbox (iOS)
1. Crée un compte sandbox dans App Store Connect
2. Utilise ce compte dans l'app
3. Les achats ne seront pas facturés
4. Le backend détectera automatiquement les reçus sandbox

### Test en environnement Test (Android)
1. Ajoute des comptes testeurs dans Google Play Console
2. Utilise ces comptes dans l'app
3. Les achats ne seront pas facturés

### Tester l'endpoint manuellement

```bash
# Test iOS
curl -X POST http://localhost:3000/subscription/verify-purchase \
  -H "Authorization: Bearer YOUR_ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "platform": "ios",
    "planId": 1,
    "productId": "premium_monthly",
    "receipt": "base64_receipt_here"
  }'

# Test Android
curl -X POST http://localhost:3000/subscription/verify-purchase \
  -H "Authorization: Bearer YOUR_ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "platform": "android",
    "planId": 1,
    "productId": "premium_monthly",
    "purchaseToken": "token_here",
    "packageName": "com.mystoryapp"
  }'
```

## 📊 Gestion des abonnements

### Vérifier le statut d'un abonnement

```typescript
GET /subscription
```

Retourne tous les abonnements de l'utilisateur connecté.

### Annuler un abonnement

```typescript
POST /subscription/cancel
{
  "subscriptionId": 1
}
```

**Note :** Ceci annule l'abonnement dans TON système, mais ne l'annule pas automatiquement chez Apple/Google. L'utilisateur doit le faire manuellement dans les paramètres de son appareil.

## 🚨 Gestion des erreurs courantes

### iOS : "invalid signature"
- Le reçu est invalide ou a été modifié
- Solution : Redemander le reçu à `react-native-iap`

### iOS : Status 21007
- Reçu sandbox envoyé en production
- Le backend bascule automatiquement sur sandbox

### Android : 401 Unauthorized
- Le token d'accès Google est expiré
- Solution : Régénérer un token OAuth2

### Transaction déjà enregistrée
- Le backend retourne l'abonnement existant
- Pas d'erreur, comportement normal

## 🔄 Webhooks (optionnel mais recommandé)

Pour gérer les renouvellements automatiques et les annulations, tu devrais implémenter des webhooks :

### Apple Server-to-Server Notifications
- Configure les notifications dans App Store Connect
- Crée un endpoint `POST /webhooks/apple` pour recevoir les événements
- Types d'événements : RENEWAL, CANCEL, REFUND, etc.

### Google Play Real-time Developer Notifications
- Configure les notifications dans Google Play Console
- Crée un endpoint `POST /webhooks/google` pour recevoir les événements via Pub/Sub
- Types d'événements : SUBSCRIPTION_RENEWED, SUBSCRIPTION_CANCELED, etc.

## 📚 Ressources

- [Apple Receipt Validation](https://developer.apple.com/documentation/appstorereceipts/verifyreceipt)
- [Google Play Developer API](https://developers.google.com/android-publisher)
- [react-native-iap Documentation](https://github.com/dooboolab-community/react-native-iap)

## ✅ Checklist finale

Avant de passer en production :

- [ ] Tester les achats en sandbox/test
- [ ] Configurer les variables d'environnement
- [ ] Implémenter l'authentification OAuth2 pour Google (si Android)
- [ ] Tester la gestion des erreurs
- [ ] Implémenter les webhooks (optionnel mais recommandé)
- [ ] Vérifier que les transactions en double sont bien gérées
- [ ] Tester l'annulation d'abonnement
- [ ] Documenter le processus pour l'équipe

---

**Créé le 2026-01-08**
Système de vérification IAP backend pour MyStoryBack
