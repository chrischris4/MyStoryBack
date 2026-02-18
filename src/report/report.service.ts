import { Injectable, ConflictException, NotFoundException, ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateReportDto } from './dto/create-report.dto';

@Injectable()
export class ReportService {
  constructor(private prisma: PrismaService) {}

  async create(userId: number, dto: CreateReportDto) {
    // Vérifier que la story existe
    const story = await this.prisma.story.findUnique({
      where: { id: dto.storyId },
    });

    if (!story) {
      throw new NotFoundException('Histoire introuvable');
    }

    // Un user ne peut pas signaler sa propre story
    if (story.userId === userId) {
      throw new ForbiddenException('Vous ne pouvez pas signaler votre propre histoire');
    }

    // Vérifier si déjà signalé
    const existing = await this.prisma.report.findUnique({
      where: { userId_storyId: { userId, storyId: dto.storyId } },
    });

    if (existing) {
      throw new ConflictException('Vous avez déjà signalé cette histoire');
    }

    return this.prisma.report.create({
      data: {
        userId,
        storyId: dto.storyId,
        reason: dto.reason,
        message: dto.message,
      },
    });
  }

  async hasReported(userId: number, storyId: number): Promise<boolean> {
    const report = await this.prisma.report.findUnique({
      where: { userId_storyId: { userId, storyId } },
    });
    return !!report;
  }
}
