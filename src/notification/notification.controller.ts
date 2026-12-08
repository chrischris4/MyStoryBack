import { Controller, Post, Get, Patch, Delete, Param, Body, ParseIntPipe } from '@nestjs/common';
import { NotificationService } from './notification.service';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';
import { RegisterPushTokenDto, UpdateNotificationSettingsDto } from './dto/create-notification.dto';

@Controller('notifications')
export class NotificationController {
  constructor(private readonly notificationService: NotificationService) {}

  @Post('register')
  registerPushToken(@CurrentUser() user: any, @Body() dto: RegisterPushTokenDto) {
    return this.notificationService.registerPushToken(user.userId, String(dto.pushToken), dto.language);
  }

  @Delete('register')
  unregisterPushToken(@CurrentUser() user: any) {
    return this.notificationService.unregisterPushToken(user.userId);
  }

  @Get('settings')
  getSettings(@CurrentUser() user: any) {
    return this.notificationService.getSettings(user.userId);
  }

  @Patch('settings')
  updateSettings(@CurrentUser() user: any, @Body() dto: UpdateNotificationSettingsDto) {
    return this.notificationService.updateSettings(user.userId, dto.enabled === true);
  }

  @Get()
  getMyNotifications(@CurrentUser() user: any) {
    return this.notificationService.getUserNotifications(user.userId);
  }

  @Get('unread-count')
  getUnreadCount(@CurrentUser() user: any) {
    return this.notificationService.getUnreadCount(user.userId);
  }

  @Patch('read-all')
  markAllAsRead(@CurrentUser() user: any) {
    return this.notificationService.markAllAsRead(user.userId);
  }

  @Patch(':id/read')
  markAsRead(@CurrentUser() user: any, @Param('id', ParseIntPipe) id: number) {
    return this.notificationService.markAsRead(id, user.userId);
  }

  @Delete()
  deleteAll(@CurrentUser() user: any) {
    return this.notificationService.deleteAll(user.userId);
  }
}
