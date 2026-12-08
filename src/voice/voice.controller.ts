// 🔇 VOIX DÉSACTIVÉES : fichier commenté, à réactiver plus tard
/*
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';
import { VoiceService } from './voice.service';
import { NarrationService } from './narration.service';

@Controller()
@UseGuards(ThrottlerGuard)
export class VoiceController {
  constructor(
    private readonly voiceService: VoiceService,
    private readonly narrationService: NarrationService,
  ) {}

  @Get('voices')
  @Throttle({ default: { ttl: 60000, limit: 60 } })
  list(@CurrentUser() user: any) {
    return this.voiceService.listForUser(user.userId);
  }

  @Post('voices/clone')
  @Throttle({ default: { ttl: 3600000, limit: 5 } })
  @UseInterceptors(FileInterceptor('audio', { limits: { fileSize: 10 * 1024 * 1024 } }))
  clone(
    @CurrentUser() user: any,
    @UploadedFile() file: Express.Multer.File,
    @Body('name') name: string,
    @Body('consent') consent: string,
  ) {
    return this.voiceService.cloneVoice(user.userId, name, consent === 'true', file);
  }

  @Post('voices/:id/preview')
  @Throttle({ default: { ttl: 60000, limit: 20 } })
  preview(@CurrentUser() user: any, @Param('id', ParseIntPipe) id: number) {
    return this.voiceService.getPreview(id, user.userId);
  }

  @Delete('voices/:id')
  @Throttle({ default: { ttl: 60000, limit: 20 } })
  remove(@CurrentUser() user: any, @Param('id', ParseIntPipe) id: number) {
    return this.voiceService.deleteClonedVoice(id, user.userId);
  }

  @Post('audio/pages/:pageId')
  @Throttle({ default: { ttl: 60000, limit: 60 } })
  pageAudio(
    @CurrentUser() user: any,
    @Param('pageId', ParseIntPipe) pageId: number,
    @Body('narratorVoiceId') narratorVoiceId?: number,
  ) {
    const narrator = Number(narratorVoiceId);
    return this.narrationService.getPageAudio(pageId, user.userId, Number.isInteger(narrator) && narrator > 0 ? narrator : undefined);
  }
}

*/
