import { Injectable } from '@nestjs/common';
import axios from 'axios';
import * as https from 'https';

@Injectable()
export class ComfyService {
  private readonly comfyUrl = 'https://rude-wolves-sneeze.loca.lt/queue_prompt';

  async generateImage(prompt: any) {
    try {
      const response = await axios.post(this.comfyUrl, prompt, {
        headers: {
          'Content-Type': 'application/json',
        },
        httpsAgent: new https.Agent({
          rejectUnauthorized: false,
        }),
      });

      return response.data;
    } catch (error) {
      console.error('Erreur axios ComfyUI:', error.message);
      throw error;
    }
  }
}
