import { Controller, Post, Body } from '@nestjs/common';
import { ComfyService } from './comfy.service';

@Controller('comfy')
export class ComfyController {
  constructor(private readonly comfyService: ComfyService) {}

  @Post('generate')
  async generateImage(@Body() body: any) {
    return this.comfyService.generateImage(body);
  }
}
