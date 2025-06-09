// src/profil/profil.controller.ts
import { Controller, Get, Patch, Body } from '@nestjs/common';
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
updateProfile(
  @CurrentUser() user: any,
  @Body() body: UpdateProfilDto,
) {
  return this.profilService.update(user.userId, body);
}
}
