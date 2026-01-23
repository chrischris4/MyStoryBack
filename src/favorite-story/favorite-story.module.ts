import { Module } from '@nestjs/common';
import { FavoriteStoryService } from './favorite-story.service';
import { FavoriteStoryController } from './favorite-story.controller';
import { PrismaModule } from '../prisma/prisma.module';
import { NotificationModule } from '../notification/notification.module';

@Module({
  imports: [PrismaModule, NotificationModule],
  controllers: [FavoriteStoryController],
  providers: [FavoriteStoryService],
})
export class FavoriteStoryModule {}
