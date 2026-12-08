import { Module } from '@nestjs/common';
import { CharacterService } from './character.service';
import { CharacterController } from './character.controller';
import { PrismaModule } from 'src/prisma/prisma.module';
// import { VoiceModule } from 'src/voice/voice.module'; // 🔇 voix désactivées

@Module({
  imports: [PrismaModule /* , VoiceModule */],
  controllers: [CharacterController],
  providers: [CharacterService],
  exports: [CharacterService],
})
export class CharacterModule {}
