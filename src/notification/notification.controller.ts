import { Controller, Post, Get, Patch, Param, Body, ParseIntPipe } from '@nestjs/common';
import { NotificationService } from './notification.service';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';

@Controller('notifications')
export class NotificationController {
  constructor(private readonly notificationService: NotificationService) {}

  @Post('register')
  registerPushToken(
    @CurrentUser() user: any,
    @Body('pushToken') pushToken: string,
  ) {
    return this.notificationService.registerPushToken(user.userId, pushToken);
  }

  @Get()
  getMyNotifications(@CurrentUser() user: any) {
    return this.notificationService.getUserNotifications(user.userId);
  }

  @Patch(':id/read')
  markAsRead(
    @CurrentUser() user: any,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.notificationService.markAsRead(id, user.userId);
  }

  @Patch('read-all')
  markAllAsRead(@CurrentUser() user: any) {
    return this.notificationService.markAllAsRead(user.userId);
  }
}
