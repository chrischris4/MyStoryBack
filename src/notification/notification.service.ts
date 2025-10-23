// import { Injectable } from '@nestjs/common';
// import * as admin from 'firebase-admin';
// import { join } from 'path';
// import { PrismaService } from 'src/prisma/prisma.service';

// @Injectable()
// export class NotificationService {
//   private firebaseApp: admin.app.App;

//   constructor(private readonly prisma: PrismaService) {
//     // Initialisation de Firebase seulement si ce n'est pas déjà fait
//     if (!admin.apps.length) {
//       this.firebaseApp = admin.initializeApp({
//         credential: admin.credential.cert(
//           join(__dirname, '../../firebase-service-account.json'),
//         ),
//       });
//     } else {
//       this.firebaseApp = admin.app();
//     }
//   }

//   /**
//    * Envoie une notification push via FCM
//    * @param fcmToken Token FCM de l'appareil
//    * @param title Titre de la notification
//    * @param body Corps de la notification
//    * @param data Données optionnelles en JSON
//    */
//   async sendPushNotification(
//     fcmToken: string,
//     title: string,
//     body: string,
//     data?: Record<string, string>,
//   ) {
//     try {
//       await this.firebaseApp.messaging().send({
//         token: fcmToken,
//         notification: { title, body },
//         data,
//       });
//     } catch (err) {
//       console.error('Erreur FCM:', err);
//     }
//   }

//   /**
//    * Crée une notification in-app dans la base de données
//    * @param userId ID de l'utilisateur
//    * @param title Titre de la notification
//    * @param body Corps de la notification
//    */
//   async createNotification(userId: number, title: string, body: string) {
//     return this.prisma.notification.create({
//       data: { userId, title, body },
//     });
//   }

//   /**
//    * Crée une notification in-app + envoie push si token disponible
//    */
//   async notifyUser(
//     userId: number,
//     title: string,
//     body: string,
//     fcmToken?: string,
//     data?: Record<string, string>,
//   ) {
//     // Stocker la notification dans la DB
//     await this.createNotification(userId, title, body);

//     // Envoyer la push notification si FCM token fourni
//     if (fcmToken) {
//       await this.sendPushNotification(fcmToken, title, body, data);
//     }
//   }
// }
