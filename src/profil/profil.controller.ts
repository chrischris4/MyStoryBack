// src/profil/profil.controller.ts
import { Controller, Get, Patch, Body, UseInterceptors, UploadedFile } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ProfilService } from './profil.service';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';
import { UpdateProfilDto } from './dto/update-profil.dto';

@Controller('profile')
export class ProfilController {
  constructor(private readonly profilService: ProfilService) {}

  @Get('me')
  getMyProfile(@CurrentUser() user: any) {
    return this.profilService.getMe(user.userId);
  }

  @Patch()
  @UseInterceptors(FileInterceptor('image'))
  updateProfile(
    @CurrentUser() user: any,
    @Body() body: UpdateProfilDto,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    return this.profilService.update(user.userId, body, file);
  }
}
