import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { AuthService } from './auth.service';
import { CreateAuthDto } from './dto/create-auth.dto';
import { OAuthLoginDto } from './dto/oauth.dto';
import { ForgotPasswordDto, VerifyResetCodeDto, ResetPasswordDto } from './dto/forgot-password.dto';
import { IsPublic } from 'src/common/decorators/is-public.decorator';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';
import { JwtRefreshGuard } from 'src/common/guards/jwt-refresh.guard';

@UseGuards(ThrottlerGuard)
@Controller('auth')
export class AuthController {
  constructor(private authService: AuthService) { }

  @IsPublic()
  @Post('register')
  register(@Body() dto: CreateAuthDto) {
    return this.authService.register(dto);
  }

  @Throttle({ default: { ttl: 60000, limit: 5 } })
  @IsPublic()
  @Post('login')
  login(@Body() dto: CreateAuthDto) {
    return this.authService.login(dto);
  }

  @IsPublic()
  @Post('refresh')
  async refresh(@Body() body: { refreshToken: string }) {
    // Vérifier et décoder le refreshToken
    const decoded = await this.authService.verifyRefreshToken(body.refreshToken);
    return this.authService.refreshTokens(decoded.sub, body.refreshToken);
  }

  @Post('logout')
  logout(@CurrentUser() user: any) {
    return this.authService.logout(user.userId);
  }

  /**
   * OAuth Login - Google
   * Le frontend envoie le token OAuth obtenu du provider
   */
  @IsPublic()
  @Post('oauth')
  oauthLogin(@Body() dto: OAuthLoginDto) {
    return this.authService.oauthLogin(dto);
  }

  /**
   * Demande de réinitialisation de mot de passe
   * Envoie un code à 6 chiffres par email
   */
  @Throttle({ default: { ttl: 600000, limit: 3 } })
  @IsPublic()
  @Post('forgot-password')
  forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.authService.forgotPassword(dto);
  }

  /**
   * Vérifie si un code de réinitialisation est valide
   */
  @IsPublic()
  @Post('verify-reset-code')
  verifyResetCode(@Body() dto: VerifyResetCodeDto) {
    return this.authService.verifyResetCode(dto);
  }

  /**
   * Réinitialise le mot de passe avec un code valide
   */
  @IsPublic()
  @Post('reset-password')
  resetPassword(@Body() dto: ResetPasswordDto) {
    return this.authService.resetPassword(dto);
  }

}
