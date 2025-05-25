import { Controller, Post, Body } from '@nestjs/common';
import { OpenAiService } from './openai.service';

@Controller('openai')
export class OpenAiController {
  constructor(private readonly openAiService: OpenAiService) {}

  // @Post('/text')
  // async generateText(@Body('prompt') prompt: string) {
  //   const content = await this.openAiService.generateText(prompt);
  //   return { content };
  // }

  @Post('/image')
  async generateImage(@Body('prompt') prompt: string) {
    const imageUrl = await this.openAiService.generateImage(prompt);
    return { imageUrl };
  }

    @Post('generate')
  async generateStory(@Body() body: { prompt: string; numberOfPages: number }) {
    const { prompt, numberOfPages } = body;
    return this.openAiService.generateStoryWithPages(prompt, numberOfPages);
  }
}
