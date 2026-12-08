import { Module } from '@nestjs/common';
import { SubscriptionService } from './subscription.service';
import { SubscriptionController } from './subscription.controller';
import { IAPVerificationService } from './iap-verification.service';
import { PrismaModule } from 'src/prisma/prisma.module';
import { TransactionModule } from 'src/transaction/transaction.module';
import { NotificationModule } from 'src/notification/notification.module';

@Module({
  imports: [PrismaModule, TransactionModule, NotificationModule],
  controllers: [SubscriptionController],
  providers: [SubscriptionService, IAPVerificationService],
  exports: [IAPVerificationService], // Exporter pour que ProductModule puisse l'utiliser
})
export class SubscriptionModule { }
