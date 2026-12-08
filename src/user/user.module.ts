import { Module } from '@nestjs/common';
import { UserService } from './user.service';
import { UserController } from './user.controller';
import { PrismaModule } from 'src/prisma/prisma.module';
// import { VoiceModule } from 'src/voice/voice.module'; // 🔇 voix désactivées

@Module({
  imports: [PrismaModule /* , VoiceModule */],
  controllers: [UserController],
  providers: [UserService],
  exports: [UserService],
})
export class UserModule {}
