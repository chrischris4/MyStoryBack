import { Body, Controller, Post } from '@nestjs/common';
import { AuthService } from './auth.service';
import { CreateAuthDto } from './dto/create-auth.dto';
import { IsPublic } from 'src/common/decorators/is-public.decorator';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';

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
  refresh(@Body('refreshToken') token: string, @CurrentUser() user: any) {
    return this.authService.refreshTokens(user.userId, token);
  }

  @Post('logout')
  logout(@CurrentUser() user: any) {
    return this.authService.logout(user.userId);
  }

}
