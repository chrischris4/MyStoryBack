import { Injectable } from '@nestjs/common';
import { OpenAI } from 'openai';

@Injectable()
export class OpenAiService {
  private openai = new OpenAI({
    apiKey: process.env.OPENAI_API_KEY,
  });

  async generateText(prompt: string): Promise<string> {
    const response = await this.openai.chat.completions.create({
      model: 'gpt-3.5-turbo',
      messages: [
        { role: 'system', content: 'Tu es un auteur de histoires pour enfants de 5 à 8 ans, avec un vocabulaire simple et un ton positif.' },
        { role: 'user', content: prompt }
      ], temperature: 0.7,
    });
    console.log('Tokens used:', response.usage?.total_tokens);


    const content = response.choices[0].message.content;

    if (!content) {
      throw new Error('No content returned from OpenAI');
    }

    return content;
  }


  async generateImage(prompt: string): Promise<string> {
    const response = await this.openai.images.generate({
      model: 'dall-e-3',
      prompt,
      n: 1,
      size: '1024x1024',
    });

    const image = response.data?.[0];

    if (!image?.url) {
      throw new Error('No image URL returned from OpenAI');
    }

    return image.url;
  }

}

