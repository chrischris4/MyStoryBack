import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  ParseIntPipe,
  UnauthorizedException,
} from '@nestjs/common';
import { CharacterService } from './character.service';
import { CreateCharacterDto } from './dto/create-character.dto';
import { UpdateCharacterDto } from './dto/update-character.dto';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';

@Controller('character')
export class CharacterController {
  constructor(private readonly characterService: CharacterService) {}

  @Post()
  create(@CurrentUser() user: any, @Body() dto: CreateCharacterDto) {
    if (!user.userId) throw new UnauthorizedException('Utilisateur non authentifié');
    return this.characterService.create(user.userId, dto);
  }

  @Get()
  findAll(@CurrentUser() user: any) {
    if (!user.userId) throw new UnauthorizedException('Utilisateur non authentifié');
    return this.characterService.findAllByUser(user.userId);
  }

  @Get(':id')
  findOne(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: any) {
    if (!user.userId) throw new UnauthorizedException('Utilisateur non authentifié');
    return this.characterService.findOne(id, user.userId);
  }

  @Patch(':id')
  update(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: any,
    @Body() dto: UpdateCharacterDto,
  ) {
    if (!user.userId) throw new UnauthorizedException('Utilisateur non authentifié');
    return this.characterService.update(id, user.userId, dto);
  }

  @Delete(':id')
  remove(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: any) {
    if (!user.userId) throw new UnauthorizedException('Utilisateur non authentifié');
    return this.characterService.remove(id, user.userId);
  }
}
