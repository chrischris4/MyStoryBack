# 💳 Guide du Modèle Transaction

## 📊 Architecture finale

Le système utilise maintenant **deux modèles séparés** :

### 1. **Subscription** (Abonnement)
Représente l'abonnement actif d'un utilisateur à un plan premium.

```prisma
model Subscription {
  id           Int
  userId       Int
  planId       Int
  startDate    DateTime
  endDate      DateTime
  isActive     Boolean
  transactions Transaction[]  // Historique des paiements
}
```

**Exemple** :
- User "John" a un abonnement Premium Monthly
- Actif du 01/01/2026 au 01/02/2026
- Renouvelé automatiquement chaque mois

### 2. **Transaction** (Historique des achats)
Enregistre **chaque paiement** effectué par l'utilisateur.

```prisma
model Transaction {
  id                    Int
  userId                Int
  subscriptionId        Int?

  // Infos plateforme
  platform              String         // "ios" ou "android"
  transactionId         String @unique // ID Apple/Google
  productId             String
  receipt               String?

  // Montant
  amount                Float
  currency              String         // "EUR", "USD", etc.

  // Statut
  status                TransactionStatus
  isVerified            Boolean
  purchaseDate          DateTime
}

enum TransactionStatus {
  PENDING      // En attente
  COMPLETED    // Complété
  FAILED       // Échoué
  REFUNDED     // Remboursé
  CANCELLED    // Annulé
}
```

**Exemple** :
- 01/01/2026 : Transaction #1 - 4.99€ (COMPLETED)
- 01/02/2026 : Transaction #2 - 4.99€ (COMPLETED) - Renouvellement
- 15/02/2026 : Transaction #3 - 4.99€ (REFUNDED) - Remboursement

## 🔄 Flux d'un achat

```
1. User achète Premium Monthly (4.99€)
   ↓
2. Backend vérifie le reçu auprès d'Apple/Google
   ↓
3. Si valide :
   a) Créer/Prolonger l'abonnement (Subscription)
   b) Créer une transaction (Transaction) avec le reçu vérifié
   c) Mettre user.isPremium = true
   ↓
4. Frontend affiche :
   - Statut premium débloqué
   - Historique des achats visible dans le profil
```

## 📱 Endpoints disponibles

### Créer un abonnement (avec vérification IAP)
```http
POST /subscription/verify-purchase
Authorization: Bearer <accessToken>

{
  "platform": "ios",
  "planId": 1,
  "productId": "premium_monthly",
  "receipt": "base64_receipt..."
}
```

**Réponse** :
```json
{
  "id": 5,
  "userId": 12,
  "planId": 1,
  "startDate": "2026-01-08T12:00:00Z",
  "endDate": "2026-02-08T12:00:00Z",
  "isActive": true
}
```

### Récupérer l'historique des transactions
```http
GET /transaction
Authorization: Bearer <accessToken>
```

**Réponse** :
```json
[
  {
    "id": 1,
    "userId": 12,
    "subscriptionId": 5,
    "platform": "ios",
    "transactionId": "1000000123456789",
    "productId": "premium_monthly",
    "amount": 4.99,
    "currency": "EUR",
    "status": "COMPLETED",
    "isVerified": true,
    "purchaseDate": "2026-01-08T12:00:00Z",
    "subscription": {
      "id": 5,
      "plan": {
        "id": 1,
        "name": "Premium Monthly",
        "price": 4.99
      }
    }
  },
  {
    "id": 2,
    "userId": 12,
    "subscriptionId": 5,
    "platform": "ios",
    "transactionId": "1000000234567890",
    "productId": "premium_monthly",
    "amount": 4.99,
    "currency": "EUR",
    "status": "COMPLETED",
    "isVerified": true,
    "purchaseDate": "2026-02-08T12:00:00Z"
  }
]
```

### Récupérer le total dépensé
```http
GET /transaction/total-spent
Authorization: Bearer <accessToken>
```

**Réponse** :
```json
{
  "totalSpent": 9.98,
  "currency": "EUR"
}
```

## 💡 Avantages de cette architecture

### ✅ Historique complet
- L'utilisateur peut voir tous ses achats passés
- Utile pour la comptabilité et les remboursements
- Conformité légale (obligation de conserver les preuves)

### ✅ Gestion des renouvellements
- Un abonnement peut avoir plusieurs transactions
- Facile de tracker les renouvellements automatiques
- Détection des échecs de paiement

### ✅ Support des remboursements
- Marquer une transaction comme `REFUNDED`
- Ne pas annuler tout l'abonnement
- Historique conservé pour audit

### ✅ Meilleure UX
- Afficher l'historique des paiements dans l'app
- Montrer le total dépensé
- Prouver les achats en cas de litige

## 🎨 Exemple d'UI Frontend

```typescript
// Écran : Historique des achats
import { useEffect, useState } from 'react';
import { api } from '~/services/api';

export function PurchaseHistoryScreen() {
  const [transactions, setTransactions] = useState([]);
  const [totalSpent, setTotalSpent] = useState(0);

  useEffect(() => {
    loadTransactions();
  }, []);

  const loadTransactions = async () => {
    const data = await api.get('/transaction');
    setTransactions(data);

    const total = await api.get('/transaction/total-spent');
    setTotalSpent(total.totalSpent);
  };

  return (
    <View>
      <Text>Total dépensé : {totalSpent}€</Text>

      <FlatList
        data={transactions}
        renderItem={({ item }) => (
          <View>
            <Text>{item.subscription.plan.name}</Text>
            <Text>{item.amount}€ - {item.status}</Text>
            <Text>{new Date(item.purchaseDate).toLocaleDateString()}</Text>
          </View>
        )}
      />
    </View>
  );
}
```

## 🔐 Sécurité

### Protection contre la fraude
✅ Chaque transaction est vérifiée côté serveur
✅ Le `transactionId` est unique (pas de doublon)
✅ Le statut est géré côté backend uniquement
✅ Les reçus sont stockés pour audit

### Gestion des remboursements
Quand Apple/Google notifie un remboursement via webhook :

```typescript
// Dans le webhook handler
async handleRefund(transactionId: string) {
  // Marquer la transaction comme remboursée
  await transactionService.refundTransaction(transactionId);

  // Optionnel : désactiver l'abonnement si nécessaire
  const transaction = await transactionService.findByTransactionId(transactionId);
  if (transaction.subscriptionId) {
    await subscriptionService.cancelSubscription(
      transaction.userId,
      transaction.subscriptionId
    );
  }
}
```

## 📚 Prochaines étapes

1. **Générer la base de données** :
   ```bash
   npx prisma generate
   npx prisma db push
   ```

2. **Tester les endpoints** avec des achats sandbox

3. **Implémenter l'UI d'historique** dans le frontend

4. **Configurer les webhooks** pour les renouvellements/remboursements

---

**Créé le 2026-01-08**
Système de gestion des transactions pour MyStoryBack
