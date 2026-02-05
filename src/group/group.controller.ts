import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  ParseIntPipe,
  UnauthorizedException,
} from '@nestjs/common';
import { GroupService } from './group.service';
import { CreateGroupDto } from './dto/create-group.dto';
import { UpdateGroupDto } from './dto/update-group.dto';
import { InviteUserDto } from './dto/invite-user.dto';
import { ShareStoryDto } from './dto/share-story.dto';
import { CurrentUser } from '../common/decorators/current-user.decorator';

@Controller('group')
export class GroupController {
  constructor(private readonly groupService: GroupService) { }


  @Get(':id/members')
  getMembers(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: any) {
    if (!user.userId) throw new UnauthorizedException('Utilisateur non authentifié');
    return this.groupService.getMembers(id, user.userId);
  }
  /**
   * Créer un nouveau groupe
   */
  @Post()
  create(@CurrentUser() user: any, @Body() dto: CreateGroupDto) {
    if (!user.userId) throw new UnauthorizedException('Utilisateur non authentifié');
    return this.groupService.create(user.userId, dto);
  }

  /**
   * Récupérer tous les groupes de l'utilisateur
   */
  @Get()
  findAll(@CurrentUser() user: any) {
    if (!user.userId) throw new UnauthorizedException('Utilisateur non authentifié');
    return this.groupService.findAllByUser(user.userId);
  }


  /**
   * Récupérer toutes les histoires d'un grp
   */
  @Get(':id/stories')
  getGroupStories(
    @Param('id', ParseIntPipe) groupId: number,
    @CurrentUser() user: any,
  ) {
    if (!user.userId) throw new UnauthorizedException('Utilisateur non authentifié');
    return this.groupService.getGroupStories(groupId, user.userId);
  }


  /**
   * Récupérer les invitations reçues
   */
  @Get('invitations')
  getInvitations(@CurrentUser() user: any) {
    if (!user.userId) throw new UnauthorizedException('Utilisateur non authentifié');
    return this.groupService.getReceivedInvitations(user.userId);
  }

  /**
   * Récupérer un groupe par son ID
   */
  @Get(':id')
  findOne(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: any) {
    if (!user.userId) throw new UnauthorizedException('Utilisateur non authentifié');
    return this.groupService.findOne(id, user.userId);
  }

  /**
   * Mettre à jour un groupe
   */
  @Patch(':id')
  update(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: any,
    @Body() dto: UpdateGroupDto,
  ) {
    if (!user.userId) throw new UnauthorizedException('Utilisateur non authentifié');
    return this.groupService.update(id, user.userId, dto);
  }

  /**
   * Supprimer un groupe
   */
  @Delete(':id')
  remove(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: any) {
    if (!user.userId) throw new UnauthorizedException('Utilisateur non authentifié');
    return this.groupService.remove(id, user.userId);
  }


  /**
   * Inviter un utilisateur dans le groupe
   */
  @Post(':id/invite')
  inviteUser(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: any,
    @Body() dto: InviteUserDto,
  ) {
    if (!user.userId) throw new UnauthorizedException('Utilisateur non authentifié');
    return this.groupService.inviteUser(id, user.userId, dto);
  }

  /**
   * Accepter une invitation
   */
  @Post('invitation/:id/accept')
  acceptInvitation(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: any) {
    if (!user.userId) throw new UnauthorizedException('Utilisateur non authentifié');
    return this.groupService.acceptInvitation(id, user.userId);
  }

  /**
   * Refuser une invitation
   */
  @Post('invitation/:id/decline')
  declineInvitation(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: any) {
    if (!user.userId) throw new UnauthorizedException('Utilisateur non authentifié');
    return this.groupService.declineInvitation(id, user.userId);
  }

  /**
   * Partager une histoire dans le groupe
   */
  @Post(':id/share')
  shareStory(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: any,
    @Body() dto: ShareStoryDto,
  ) {
    if (!user.userId) throw new UnauthorizedException('Utilisateur non authentifié');
    return this.groupService.shareStory(id, user.userId, dto.storyId);
  }

  /**
   * Retirer une histoire partagée du groupe
   */
  @Delete(':id/share')
  unshareStory(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: any,
    @Body() dto: ShareStoryDto,
  ) {
    if (!user.userId) throw new UnauthorizedException('Utilisateur non authentifié');
    return this.groupService.unshareStory(id, user.userId, dto.storyId);
  }

  /**
   * Quitter un groupe
   */
  @Post(':id/leave')
  leaveGroup(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: any) {
    if (!user.userId) throw new UnauthorizedException('Utilisateur non authentifié');
    return this.groupService.leaveGroup(id, user.userId);
  }

  /**
   * Exclure un membre du groupe
   */
  @Delete(':id/members/:memberId')
  removeMember(
    @Param('id', ParseIntPipe) id: number,
    @Param('memberId', ParseIntPipe) memberId: number,
    @CurrentUser() user: any,
  ) {
    if (!user.userId) throw new UnauthorizedException('Utilisateur non authentifié');
    return this.groupService.removeMember(id, user.userId, memberId);
  }
}
