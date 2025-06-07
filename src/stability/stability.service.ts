import { Injectable, HttpException } from '@nestjs/common';
import axios from 'axios';
import FormData from 'form-data';

@Injectable()
export class StabilityAiService {
  private readonly apiKey = process.env.STABILITY_API_KEY;
  private readonly apiUrl = 'https://api.stability.ai/v2beta/stable-image/generate/core';

  async generateImage(prompt: string): Promise<Buffer> {
    try {
      const payload = {
        prompt,
        output_format: 'png', // ou 'webp', 'jpeg' selon tes besoins
      };

      const formData = new FormData();
      // axios.toFormData permet de transformer un objet en FormData (disponible dans axios v1+)
      // Sinon, on fait manuellement :
      Object.entries(payload).forEach(([key, value]) => {
        formData.append(key, value as any);
      });

      const response = await axios.post(this.apiUrl, formData, {
        headers: {
          ...formData.getHeaders(),
          Authorization: `Bearer ${this.apiKey}`,
          Accept: 'image/*',
        },
        responseType: 'arraybuffer', // pour récupérer l’image brute
        validateStatus: (status) => status < 500,
      });

      if (response.status !== 200) {
        throw new Error(`${response.status}: ${response.data.toString()}`);
      }

      // On retourne le buffer de l’image
      return Buffer.from(response.data);
    } catch (error: any) {
      throw new HttpException(
        error.response?.data || error.message || 'Error calling Stability AI API',
        error.response?.status || 500,
      );
    }
  }
}
