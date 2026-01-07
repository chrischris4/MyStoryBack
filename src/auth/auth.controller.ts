import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { AuthService } from './auth.service';
import { CreateAuthDto } from './dto/create-auth.dto';
import { IsPublic } from 'src/common/decorators/is-public.decorator';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';
import { JwtRefreshGuard } from 'src/common/guards/jwt-refresh.guard';

@Controller('auth')
export class AuthController {
  constructor(private authService: AuthService) { }

  @IsPublic()
  @Post('register')
  register(@Body() dto: CreateAuthDto) {
    return this.authService.register(dto);
  }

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

}
