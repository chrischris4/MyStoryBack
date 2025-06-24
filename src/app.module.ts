import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { StoryModule } from './story/story.module';
import { AuthModule } from './auth/auth.module';
import { PageModule } from './page/page.module';
import { PrismaModule } from './prisma/prisma.module';
import { OpenAiModule } from './openai/openai.module';
import { ComfyModule } from './comfy/comfy.module';
import { StabilityModule } from './stability/stability.module';
import { ProfilModule } from './profil/profil.module';
import { FavoriteStoryModule } from './favorite-story/favorite-story.module';
import { StripeModule } from './stripe/stripe.module';

@Module({
  imports: [StoryModule, AuthModule, PageModule, PrismaModule, OpenAiModule, ComfyModule, StabilityModule, ProfilModule, FavoriteStoryModule, StripeModule],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
