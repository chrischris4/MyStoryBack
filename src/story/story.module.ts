import { Module } from '@nestjs/common';
import { StoryService } from './story.service';
import { StoryController } from './story.controller';
import { PrismaModule } from 'src/prisma/prisma.module';
import { ReplicateModule } from 'src/replicate/replicate.module';
import { NotificationModule } from 'src/notification/notification.module';

@Module({
  imports: [PrismaModule, ReplicateModule, NotificationModule],
  controllers: [StoryController],
  providers: [StoryService],
})
export class StoryModule {}
