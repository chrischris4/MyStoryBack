import {
  Controller,
  Delete,
  Get,
  UnauthorizedException,
} from '@nestjs/common';
import { UserService } from './user.service';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';

@Controller('user')
export class UserController {
  constructor(private readonly userService: UserService) {}

  /**
   * Récupère les informations de l'utilisateur connecté
   */
  @Get('me')
  async getMe(@CurrentUser() user: any) {
    if (!user.userId) {
      throw new UnauthorizedException('Utilisateur non authentifié');
    }
    return this.userService.findOne(user.userId);
  }

  /**
   * Supprime le compte de l'utilisateur connecté et toutes ses données
   */
  @Delete('me')
  async deleteMe(@CurrentUser() user: any) {
    if (!user.userId) {
      throw new UnauthorizedException('Utilisateur non authentifié');
    }
    return this.userService.deleteUser(user.userId);
  }
}
