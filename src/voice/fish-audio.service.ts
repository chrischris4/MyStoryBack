// 🔇 VOIX DÉSACTIVÉES : fichier commenté, à réactiver plus tard
/*
import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';

const FISH_BASE_URL = 'https://api.fish.audio';

@Injectable()
export class FishAudioService {
  private readonly logger = new Logger(FishAudioService.name);
  private readonly maxConcurrency = Number(process.env.FISH_MAX_CONCURRENCY) || 4;
  private running = 0;
  private queue: (() => void)[] = [];

  private get apiKey(): string {
    const key = process.env.FISH_AUDIO_API_KEY;
    if (!key) throw new ServiceUnavailableException('FISH_AUDIO_API_KEY manquante');
    return key;
  }

  // Fish Audio limite le nombre de requêtes simultanées (5 en pay-as-you-go)
  private async withSlot<T>(fn: () => Promise<T>): Promise<T> {
    if (this.running >= this.maxConcurrency) {
      await new Promise<void>((resolve) => this.queue.push(resolve));
    }
    this.running++;
    try {
      return await fn();
    } finally {
      this.running--;
      this.queue.shift()?.();
    }
  }

  async tts(text: string, referenceId?: string | null, language?: string): Promise<Buffer> {
    return this.withSlot(async () => {
      for (let attempt = 1; attempt <= 4; attempt++) {
        const response = await fetch(`${FISH_BASE_URL}/v1/tts`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
            'Content-Type': 'application/json',
            model: process.env.FISH_TTS_MODEL || 's3-pro',
          },
          body: JSON.stringify({
            text,
            ...(referenceId ? { reference_id: referenceId } : {}),
            ...(language ? { language } : {}),
            format: 'mp3',
            mp3_bitrate: 64,
            latency: 'normal',
            normalize: true,
            prosody: { speed: 0.95, volume: 0 },
          }),
        });

        if (response.ok) {
          return Buffer.from(await response.arrayBuffer());
        }

        const errorText = await response.text().catch(() => '');
        if ((response.status === 429 || response.status === 503) && attempt < 4) {
          await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
          continue;
        }
        this.logger.error(`❌ TTS Fish Audio ${response.status}: ${errorText.substring(0, 300)}`);
        throw new ServiceUnavailableException('Génération audio indisponible');
      }
      throw new ServiceUnavailableException('Génération audio indisponible');
    });
  }

  async createVoice(title: string, audio: Buffer, mimeType: string, fileName: string): Promise<string> {
    const form = new FormData();
    form.append('type', 'tts');
    form.append('title', title);
    form.append('train_mode', 'fast');
    form.append('visibility', 'private');
    form.append('enhance_audio_quality', 'true');
    form.append('voices', new Blob([new Uint8Array(audio)], { type: mimeType }), fileName);

    const response = await fetch(`${FISH_BASE_URL}/model`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.apiKey}` },
      body: form,
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      this.logger.error(`❌ Clonage Fish Audio ${response.status}: ${errorText.substring(0, 300)}`);
      throw new ServiceUnavailableException('Création de la voix impossible');
    }

    const model = await response.json();
    if (!model?._id) throw new ServiceUnavailableException('Création de la voix impossible');
    return model._id as string;
  }

  async deleteVoice(fishModelId: string): Promise<void> {
    try {
      const response = await fetch(`${FISH_BASE_URL}/model/${encodeURIComponent(fishModelId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${this.apiKey}` },
      });
      if (!response.ok && response.status !== 404) {
        this.logger.error(`❌ Suppression voix Fish ${fishModelId}: ${response.status}`);
      }
    } catch (error) {
      this.logger.error(`❌ Suppression voix Fish ${fishModelId}: ${error.message}`);
    }
  }
}

*/
