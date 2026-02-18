import { Controller, Post, Get, Body, Query, ParseIntPipe } from '@nestjs/common';
import { ReportService } from './report.service';
import { CreateReportDto } from './dto/create-report.dto';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';

@Controller('report')
export class ReportController {
  constructor(private readonly service: ReportService) {}

  @Post()
  async create(@Body() dto: CreateReportDto, @CurrentUser() user: any) {
    return this.service.create(user.userId, dto);
  }

  @Get('check')
  async hasReported(
    @Query('storyId', ParseIntPipe) storyId: number,
    @CurrentUser() user: any,
  ) {
    const hasReported = await this.service.hasReported(user.userId, storyId);
    return { hasReported };
  }
}
