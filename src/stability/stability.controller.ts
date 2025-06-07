// stability-ai.controller.ts
import { Controller, Post, Body } from '@nestjs/common';
import { StabilityAiService } from './stability.service';

@Controller('stability')
export class StabilityAiController {
  constructor(private readonly stabilityAiService: StabilityAiService) {}

  @Post('generate')
  async generate(@Body('prompt') prompt: string) {
    const result = await this.stabilityAiService.generateImage(prompt);
    return result;
  }
}
