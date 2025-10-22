import { Controller, Post, Body } from '@nestjs/common';
import { GeminiService } from './gemini.service';

@Controller('gemini')
export class GeminiController {
  constructor(private readonly geminiService: GeminiService) {}

  @Post('generate')
  async generateStory(@Body() body: { prompt: string; numberOfPages: number }) {
    const { prompt, numberOfPages } = body;
    return this.geminiService.generateStoryWithPages(prompt, numberOfPages);
  }
}
