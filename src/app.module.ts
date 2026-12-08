import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { ThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { StoryModule } from './story/story.module';
import { AuthModule } from './auth/auth.module';
import { PageModule } from './page/page.module';
import { PrismaModule } from './prisma/prisma.module';
import { ProfilModule } from './profil/profil.module';
import { FavoriteStoryModule } from './favorite-story/favorite-story.module';
import { SubscriptionModule } from './subscription/subscription.module';
import { TransactionModule } from './transaction/transaction.module';
import { ProductModule } from './product/product.module';
import { NotificationModule } from './notification/notification.module';
import { ScheduleModule } from '@nestjs/schedule';
// import { VoiceModule } from './voice/voice.module'; // 🔇 voix désactivées
import { ReplicateModule } from './replicate/replicate.module';
import { OpenAIModule } from './openai/openai.module';
import { GroupModule } from './group/group.module';
import { UserModule } from './user/user.module';
import { CharacterModule } from './character/character.module';
import { ChallengeModule } from './challenge/challenge.module';
import { ReportModule } from './report/report.module';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { R2Module } from './r2/r2.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ThrottlerModule.forRoot([{ ttl: 60000, limit: 10 }]),
    ScheduleModule.forRoot(),
    R2Module, StoryModule, AuthModule, PageModule, PrismaModule, ProfilModule, FavoriteStoryModule, SubscriptionModule, TransactionModule, ProductModule, ReplicateModule, OpenAIModule, GroupModule, UserModule, CharacterModule, ChallengeModule, ReportModule, NotificationModule /* , VoiceModule */],
  controllers: [AppController],
  providers: [
    AppService,
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
  ],
})
export class AppModule {}
