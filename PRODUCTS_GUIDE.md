# 🛍️ Guide des Produits et Packs de Coins

## 📦 Système complet d'achats

Ton backend supporte maintenant **deux types d'achats** :

### 1. **Abonnements** (SubscribePlan)
Accès premium récurrent avec renouvellement automatique

| Plan | Prix | Durée | Avantages |
|------|------|-------|-----------|
| Premium Monthly | 4.99€ | 30 jours | Accès illimité |
| Premium Yearly | 49.99€ | 365 jours | 2 mois gratuits |

### 2. **Produits** (Product)
Achats ponctuels de packs de StoryCoins

| Produit | Prix | Coins | Product ID (exemple) |
|---------|------|-------|---------------------|
| Pack 5 Coins | 0.99€ | 5 | `coins_pack_5` |
| Pack 10 Coins | 1.99€ | 10 | `coins_pack_10` |
| Pack 20 Coins | 3.99€ | 20 | `coins_pack_20` |

## 🏗️ Architecture de la base de données

```prisma
model Product {
  id              Int
  name            String        // "Pack 5 Coins"
  description     String?
  price           Float
  storyCoins      Int           // Nombre de coins donnés
  appleProductId  String?       // ID App Store
  googleProductId String?       // ID Google Play
  isActive        Boolean
  transactions    Transaction[]
}

model Transaction {
  id              Int
  purchaseType    PurchaseType  // SUBSCRIPTION ou PRODUCT

  // Relations
  subscription    Subscription? // Si type = SUBSCRIPTION
  product         Product?      // Si type = PRODUCT

  // Infos du store
  platform        String
  transactionId   String @unique
  storeProductId  String
  amount          Float
  status          TransactionStatus
}

enum PurchaseType {
  SUBSCRIPTION  // Abonnement
  PRODUCT       // Produit consommable
}
```

## 🎯 Endpoints API

### 1. Récupérer tous les produits disponibles

```http
GET /product
```

**Public** (pas besoin d'authentification)

**Réponse** :
```json
[
  {
    "id": 1,
    "name": "Pack 5 Coins",
    "description": "Obtenez 5 StoryCoins pour créer vos histoires",
    "price": 0.99,
    "storyCoins": 5,
    "appleProductId": "com.mystory.coins5",
    "googleProductId": "coins_pack_5",
    "isActive": true
  },
  {
    "id": 2,
    "name": "Pack 10 Coins",
    "description": "Obtenez 10 StoryCoins",
    "price": 1.99,
    "storyCoins": 10,
    "appleProductId": "com.mystory.coins10",
    "googleProductId": "coins_pack_10",
    "isActive": true
  }
]
```

### 2. Acheter un produit (pack de coins)

```http
POST /product/purchase
Authorization: Bearer <accessToken>

{
  "platform": "ios",
  "productId": "com.mystory.coins5",
  "receipt": "base64_receipt..."
}
```

**Réponse** :
```json
{
  "success": true,
  "coinsAdded": 5
}
```

### 3. Acheter un abonnement

```http
POST /subscription/verify-purchase
Authorization: Bearer <accessToken>

{
  "platform": "ios",
  "planId": 1,
  "productId": "com.mystory.premium_monthly",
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

### 4. Historique des transactions

```http
GET /transaction
Authorization: Bearer <accessToken>
```

**Réponse** :
```json
[
  {
    "id": 1,
    "purchaseType": "PRODUCT",
    "product": {
      "name": "Pack 5 Coins",
      "storyCoins": 5
    },
    "amount": 0.99,
    "status": "COMPLETED",
    "purchaseDate": "2026-01-08T12:00:00Z"
  },
  {
    "id": 2,
    "purchaseType": "SUBSCRIPTION",
    "subscription": {
      "plan": {
        "name": "Premium Monthly"
      }
    },
    "amount": 4.99,
    "status": "COMPLETED",
    "purchaseDate": "2026-01-07T10:00:00Z"
  }
]
```

## 💻 Intégration Frontend

### Afficher les produits disponibles

```typescript
import { useEffect, useState } from 'react';
import { api } from '~/services/api';

export function StoreScreen() {
  const [products, setProducts] = useState([]);

  useEffect(() => {
    loadProducts();
  }, []);

  const loadProducts = async () => {
    // Pas besoin d'être authentifié pour voir les produits
    const data = await api.get('/product');
    setProducts(data);
  };

  return (
    <View>
      {products.map(product => (
        <View key={product.id}>
          <Text>{product.name}</Text>
          <Text>{product.storyCoins} coins - {product.price}€</Text>
          <Button onPress={() => buyProduct(product)} title="Acheter" />
        </View>
      ))}
    </View>
  );
}
```

### Acheter un pack de coins

```typescript
import { purchaseProduct } from 'react-native-iap';

async function buyProduct(product: Product) {
  try {
    // 1. Acheter via react-native-iap
    const platform = Platform.OS; // 'ios' ou 'android'
    const productId = platform === 'ios'
      ? product.appleProductId
      : product.googleProductId;

    const purchase = await purchaseProduct({ sku: productId });

    // 2. Vérifier et créditer les coins côté backend
    const result = await api.post('/product/purchase', {
      platform,
      productId,
      receipt: purchase.transactionReceipt, // iOS
      transactionId: purchase.transactionId, // iOS
      purchaseToken: purchase.purchaseToken, // Android
      packageName: 'com.mystoryapp', // Android
    });

    // 3. Afficher le succès
    Alert.alert(
      'Achat réussi !',
      `${result.coinsAdded} coins ont été ajoutés à votre compte`
    );

    // 4. Rafraîchir le solde de l'utilisateur
    await refreshUserProfile();

  } catch (error) {
    console.error('Erreur lors de l\'achat:', error);
    Alert.alert('Erreur', 'Impossible de valider votre achat');
  }
}
```

## 🔧 Configuration App Store / Google Play

### App Store Connect (iOS)

1. **Créer les produits consommables** :
   - Aller dans : Mon app → Fonctionnalités → Achats intégrés
   - Cliquer sur "+" → Type : **Consommable**
   - ID du produit : `com.mystory.coins5`
   - Prix : 0.99€
   - Nom : "Pack 5 Coins"
   - Description : "Obtenez 5 StoryCoins"

2. **Créer les abonnements** :
   - Type : **Abonnement auto-renouvelable**
   - ID du produit : `com.mystory.premium_monthly`
   - Groupe d'abonnement : "Premium"
   - Prix : 4.99€ / mois

### Google Play Console (Android)

1. **Créer les produits gérés** :
   - Aller dans : Monétisation → Produits → Produits in-app
   - ID du produit : `coins_pack_5`
   - Type : **Produit géré**
   - Prix : 0.99€
   - Nom : "Pack 5 Coins"

2. **Créer les abonnements** :
   - Aller dans : Monétisation → Produits → Abonnements
   - ID : `premium_monthly`
   - Prix : 4.99€ / mois

## 🗄️ Seeding de la base de données

Pour ajouter les produits dans ta base de données, crée un script de seed :

```typescript
// prisma/seed.ts
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  // Créer les plans d'abonnement
  await prisma.subscribePlan.createMany({
    data: [
      {
        name: 'Premium Monthly',
        price: 4.99,
        duration: 30,
        description: 'Accès illimité pendant 1 mois',
        appleProductId: 'com.mystory.premium_monthly',
        googleProductId: 'premium_monthly',
      },
      {
        name: 'Premium Yearly',
        price: 49.99,
        duration: 365,
        description: 'Accès illimité pendant 1 an',
        appleProductId: 'com.mystory.premium_yearly',
        googleProductId: 'premium_yearly',
      },
    ],
  });

  // Créer les produits (packs de coins)
  await prisma.product.createMany({
    data: [
      {
        name: 'Pack 5 Coins',
        description: 'Obtenez 5 StoryCoins',
        price: 0.99,
        storyCoins: 5,
        appleProductId: 'com.mystory.coins5',
        googleProductId: 'coins_pack_5',
        isActive: true,
      },
      {
        name: 'Pack 10 Coins',
        description: 'Obtenez 10 StoryCoins',
        price: 1.99,
        storyCoins: 10,
        appleProductId: 'com.mystory.coins10',
        googleProductId: 'coins_pack_10',
        isActive: true,
      },
      {
        name: 'Pack 20 Coins',
        description: 'Obtenez 20 StoryCoins',
        price: 3.99,
        storyCoins: 20,
        appleProductId: 'com.mystory.coins20',
        googleProductId: 'coins_pack_20',
        isActive: true,
      },
    ],
  });

  console.log('✅ Seed terminé');
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
```

Puis dans `package.json` :
```json
{
  "prisma": {
    "seed": "ts-node prisma/seed.ts"
  }
}
```

Exécuter :
```bash
npx prisma db seed
```

## 🚀 Prochaines étapes

1. **Appliquer les migrations Prisma** :
   ```bash
   npx prisma generate
   npx prisma db push
   ```

2. **Seeder la base de données** avec les produits

3. **Configurer les produits** dans App Store Connect et Google Play Console

4. **Tester les achats** en sandbox/test

5. **Implémenter l'UI** de la boutique dans le frontend

---

**Créé le 2026-01-08**
Système complet d'achats pour MyStoryBack
