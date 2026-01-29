import {
  Controller,
  Get,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { ChallengeService } from './challenge.service';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';
import { Public } from 'src/common/decorators/public.decorator';

@Controller('challenge')
export class ChallengeController {
  constructor(private readonly challengeService: ChallengeService) {}

  /**
   * Liste tous les challenges avec le progrès de l'utilisateur
   */
  @Get()
  findAll(@CurrentUser() user: any) {
    if (!user.userId) throw new UnauthorizedException('Utilisateur non authentifié');
    return this.challengeService.findAllForUser(user.userId);
  }

  /**
   * Seed les challenges (à appeler une fois pour initialiser)
   * Route publique pour faciliter l'initialisation
   */
  @Public()
  @Post('seed')
  seed() {
    return this.challengeService.seedChallenges();
  }
}
