// 🔇 VOIX DÉSACTIVÉES : fichier commenté, à réactiver plus tard
/*
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'crypto';
import { PrismaService } from 'src/prisma/prisma.service';
import { R2Service } from 'src/r2/r2.service';
import { FishAudioService } from './fish-audio.service';
import { Voice, VoiceCategory, VoiceKind } from '../../generated/prisma';

export const MAX_CLONED_VOICES = 2;
const MAX_SAMPLE_BYTES = 10 * 1024 * 1024;

const PREVIEW_TEXT: Record<string, string> = {
  fr: 'Il était une fois, dans une forêt enchantée, une petite étoile qui rêvait de voyager.',
  en: 'Once upon a time, in an enchanted forest, a little star dreamed of traveling the world.',
};

const VOICE_SELECT = {
  id: true,
  name: true,
  kind: true,
  category: true,
  language: true,
  previewUrl: true,
  createdAt: true,
} as const;

export function audioSecret(): string {
  return process.env.AUDIO_KEY_SECRET || process.env.JWT_SECRET || 'flun-audio';
}

@Injectable()
export class VoiceService {
  private readonly logger = new Logger(VoiceService.name);

  constructor(
    private prisma: PrismaService,
    private r2: R2Service,
    private fish: FishAudioService,
  ) {}

  private previewKey(fishModelId: string) {
    const hash = createHash('sha256').update(`${audioSecret()}:${fishModelId}`).digest('hex').slice(0, 32);
    return `voices/${hash}.mp3`;
  }

  // Voix utilisable par ce lecteur : bibliothèque, ou voix clonée qui lui appartient
  canUse(voice: Pick<Voice, 'kind' | 'userId' | 'isActive'>, userId: number) {
    if (!voice.isActive) return false;
    return voice.kind === VoiceKind.PRESET || voice.userId === userId;
  }

  async findUsable(voiceId: number, userId: number) {
    const voice = await this.prisma.voice.findUnique({ where: { id: voiceId } });
    if (!voice || !this.canUse(voice, userId)) {
      throw new ForbiddenException('Voix indisponible');
    }
    return voice;
  }

  async listForUser(userId: number) {
    const [presets, mine] = await Promise.all([
      this.prisma.voice.findMany({
        where: { kind: VoiceKind.PRESET, isActive: true },
        select: VOICE_SELECT,
        orderBy: [{ category: 'asc' }, { name: 'asc' }],
      }),
      this.prisma.voice.findMany({
        where: { kind: VoiceKind.CLONED, userId },
        select: VOICE_SELECT,
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    return { presets, mine, maxCloned: MAX_CLONED_VOICES };
  }

  async cloneVoice(
    userId: number,
    name: string,
    consent: boolean,
    file?: { buffer: Buffer; mimetype: string; originalname: string; size: number },
  ) {
    if (!consent) throw new BadRequestException('Le consentement est requis');
    if (!file?.buffer?.length) throw new BadRequestException('Enregistrement audio manquant');
    if (file.size > MAX_SAMPLE_BYTES) throw new BadRequestException('Enregistrement trop volumineux (10 Mo max)');
    if (!file.mimetype?.startsWith('audio/') && !/\.(m4a|mp3|wav|opus|aac|caf)$/i.test(file.originalname)) {
      throw new BadRequestException('Format audio non supporté');
    }

    const cleanName = (name || '').trim().slice(0, 40);
    if (cleanName.length < 2) throw new BadRequestException('Nom de voix invalide');

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { subscriptionPlan: true, language: true, _count: { select: { voices: true } } },
    });
    if (!user) throw new NotFoundException('Utilisateur introuvable');
    if (user.subscriptionPlan === 'FREE') {
      throw new ForbiddenException('Le clonage de voix est réservé aux abonnés');
    }
    if (user._count.voices >= MAX_CLONED_VOICES) {
      throw new BadRequestException(`Maximum ${MAX_CLONED_VOICES} voix personnalisées`);
    }

    // Titre générique côté Fish : aucune donnée personnelle envoyée
    const fishModelId = await this.fish.createVoice(
      `flun-${createHash('sha256').update(`${audioSecret()}:${userId}:${Date.now()}`).digest('hex').slice(0, 12)}`,
      file.buffer,
      file.mimetype || 'audio/m4a',
      file.originalname || 'sample.m4a',
    );
    // L'enregistrement d'origine n'est jamais stocké

    return this.prisma.voice.create({
      data: {
        name: cleanName,
        fishModelId,
        kind: VoiceKind.CLONED,
        category: VoiceCategory.NARRATOR,
        language: user.language || 'fr',
        userId,
        consentAt: new Date(),
      },
      select: VOICE_SELECT,
    });
  }

  async getPreview(voiceId: number, userId: number) {
    const voice = await this.findUsable(voiceId, userId);
    if (voice.previewUrl) return { url: voice.previewUrl };

    const lang = voice.language?.startsWith('en') ? 'en' : 'fr';
    const audio = await this.fish.tts(PREVIEW_TEXT[lang], voice.fishModelId, lang);
    const url = await this.r2.upload(this.previewKey(voice.fishModelId), audio, 'audio/mpeg');
    await this.prisma.voice.update({ where: { id: voice.id }, data: { previewUrl: url } });
    return { url };
  }

  // Supprime une voix clonée : chez Fish, sa prévisualisation et tous les audios générés avec
  async deleteClonedVoice(voiceId: number, userId: number) {
    const voice = await this.prisma.voice.findUnique({ where: { id: voiceId } });
    if (!voice || voice.kind !== VoiceKind.CLONED || voice.userId !== userId) {
      throw new NotFoundException('Voix introuvable');
    }
    await this.purgeVoices([voice]);
    return { success: true };
  }

  async deleteAllForUser(userId: number) {
    const voices = await this.prisma.voice.findMany({ where: { userId, kind: VoiceKind.CLONED } });
    if (voices.length > 0) await this.purgeVoices(voices);
  }

  private async purgeVoices(voices: Voice[]) {
    const ids = voices.map((v) => v.id);
    const audios = await this.prisma.pageAudio.findMany({
      where: { voiceIds: { hasSome: ids } },
      select: { id: true, key: true },
    });

    await this.r2.deleteKeys([
      ...audios.map((a) => a.key),
      ...voices.map((v) => this.previewKey(v.fishModelId)),
    ]);
    await this.prisma.pageAudio.deleteMany({ where: { id: { in: audios.map((a) => a.id) } } });
    await this.prisma.voice.deleteMany({ where: { id: { in: ids } } });
    await Promise.all(voices.map((v) => this.fish.deleteVoice(v.fishModelId)));
    this.logger.log(`🗑️ ${voices.length} voix clonée(s) supprimée(s), ${audios.length} audio(s) purgé(s)`);
  }
}

*/
