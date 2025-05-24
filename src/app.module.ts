import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { StoryModule } from './story/story.module';
import { AuthModule } from './auth/auth.module';
import { PageModule } from './page/page.module';
import { PrismaModule } from './prisma/prisma.module';
import { OpenaiModule } from './openai/openai.module';

@Module({
  imports: [StoryModule, AuthModule, PageModule, PrismaModule, OpenaiModule],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
