// 🔇 VOIX DÉSACTIVÉES : fichier commenté, à réactiver plus tard
/*
import { ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { createHash } from 'crypto';
import { PrismaService } from 'src/prisma/prisma.service';
import { R2Service } from 'src/r2/r2.service';
import { OpenAIService } from 'src/openai/openai.service';
import { FishAudioService } from './fish-audio.service';
import { VoiceService, audioSecret } from './voice.service';
import { Prisma, Voice, VoiceCategory, VoiceKind } from '../../generated/prisma';

type Segment = { speaker: string; hint?: VoiceCategory; text: string };

const NARRATOR = 'narrator';
const DIALOGUE_MARKERS = /[«»"“”—–]/;
const CATEGORIES = Object.values(VoiceCategory);

const LANG_CODES: Record<string, string> = {
  french: 'fr',
  english: 'en',
  spanish: 'es',
  german: 'de',
  italian: 'it',
  portuguese: 'pt',
};

const SEGMENT_PROMPT = `You split children's story pages into audio segments for multi-voice narration.
Rules:
- For each page, return segments in reading order that together contain the WHOLE original text, unchanged (same words, same order).
- Direct speech (quoted dialogue) gets the speaking character's name as "speaker". Everything else is "narrator".
- Keep dialogue punctuation inside the segment text. Do not translate, rewrite or summarize.
- For each non-narrator speaker, add "hint": one of CHILD, WOMAN, MAN, ELDER, CREATURE (best guess from context).
- If unsure who speaks, use "narrator".
Output JSON only: {"pages":[{"pageId":number,"segments":[{"speaker":string,"hint"?:string,"text":string}]}]}`;

const lettersOnly = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

@Injectable()
export class NarrationService {
  private readonly logger = new Logger(NarrationService.name);
  private readonly segmenting = new Map<number, Promise<void>>();
  private readonly generating = new Map<string, Promise<string>>();

  constructor(
    private prisma: PrismaService,
    private r2: R2Service,
    private openai: OpenAIService,
    private fish: FishAudioService,
    private voices: VoiceService,
  ) {}

  async getPageAudio(pageId: number, userId: number, narratorVoiceId?: number) {
    const page = await this.prisma.page.findUnique({
      where: { id: pageId },
      include: {
        story: {
          select: {
            id: true,
            userId: true,
            isShared: true,
            language: true,
            groupStories: { select: { group: { select: { members: { select: { userId: true } } } } } },
            characters: { select: { character: { include: { voice: true } } } },
          },
        },
      },
    });
    if (!page) throw new NotFoundException('Page introuvable');

    const story = page.story;
    const hasAccess =
      story.userId === userId ||
      story.isShared ||
      story.groupStories.some((gs) => gs.group.members.some((m) => m.userId === userId));
    if (!hasAccess) throw new ForbiddenException('Accès refusé');

    let segments = page.segments as Segment[] | null;
    if (!segments) {
      await this.ensureSegments(story.id);
      const refreshed = await this.prisma.page.findUnique({ where: { id: pageId }, select: { segments: true } });
      segments = (refreshed?.segments as Segment[] | null) ?? [{ speaker: NARRATOR, text: page.text }];
    }

    const presets = await this.prisma.voice.findMany({
      where: { kind: VoiceKind.PRESET, isActive: true },
      orderBy: { id: 'asc' },
    });
    const language = LANG_CODES[(story.language || '').toLowerCase()];
    const langPresets = presets.filter((p) => !language || p.language === language);
    const pool = langPresets.length > 0 ? langPresets : presets;

    const narrator = await this.resolveNarrator(userId, narratorVoiceId, pool);

    const characterVoices = new Map<string, Voice>();
    for (const { character } of story.characters) {
      // Une voix clonée n'est utilisée que par son propriétaire
      if (character.voice && this.voices.canUse(character.voice, userId)) {
        characterVoices.set(character.name.toLowerCase(), character.voice);
      }
    }

    // Fusionner les segments consécutifs qui ont la même voix (moins d'appels TTS)
    const parts: { voice: Voice | null; text: string }[] = [];
    for (const seg of segments) {
      const voice =
        seg.speaker === NARRATOR
          ? narrator
          : characterVoices.get(seg.speaker.toLowerCase()) ?? this.pickPreset(pool, seg.hint, seg.speaker) ?? narrator;
      const last = parts[parts.length - 1];
      if (last && last.voice?.id === voice?.id) {
        last.text = `${last.text} ${seg.text}`;
      } else {
        parts.push({ voice, text: seg.text });
      }
    }

    const hash = createHash('sha256')
      .update(`${audioSecret()}:${pageId}:${JSON.stringify(parts.map((p) => [p.voice?.fishModelId ?? null, p.text]))}`)
      .digest('hex')
      .slice(0, 40);

    const existing = await this.prisma.pageAudio.findUnique({ where: { pageId_hash: { pageId, hash } } });
    if (existing) return { url: existing.url };

    const inflightKey = `${pageId}:${hash}`;
    let job = this.generating.get(inflightKey);
    if (!job) {
      job = this.generatePageAudio(story.id, pageId, hash, parts, language).finally(() =>
        this.generating.delete(inflightKey),
      );
      this.generating.set(inflightKey, job);
    }
    return { url: await job };
  }

  private async resolveNarrator(userId: number, narratorVoiceId: number | undefined, pool: Voice[]) {
    if (narratorVoiceId) {
      return this.voices.findUsable(narratorVoiceId, userId);
    }
    return pool.find((v) => v.category === VoiceCategory.NARRATOR) ?? pool[0] ?? null;
  }

  // Choix stable : un même personnage garde la même voix d'une page à l'autre
  private pickPreset(pool: Voice[], hint: VoiceCategory | undefined, speaker: string): Voice | null {
    const candidates = pool.filter((v) => v.category === hint);
    if (!hint || candidates.length === 0) return null;
    const index = parseInt(createHash('md5').update(speaker.toLowerCase()).digest('hex').slice(0, 8), 16);
    return candidates[index % candidates.length];
  }

  private async generatePageAudio(
    storyId: number,
    pageId: number,
    hash: string,
    parts: { voice: Voice | null; text: string }[],
    language?: string,
  ): Promise<string> {
    const buffers: Buffer[] = [];
    for (const part of parts) {
      if (!part.text.trim()) continue;
      buffers.push(await this.fish.tts(part.text, part.voice?.fishModelId, language));
    }

    const key = `story_${storyId}/audio/${hash}.mp3`;
    const url = await this.r2.upload(key, Buffer.concat(buffers), 'audio/mpeg');
    const voiceIds = [...new Set(parts.map((p) => p.voice?.id).filter((id): id is number => !!id))];

    await this.prisma.pageAudio.upsert({
      where: { pageId_hash: { pageId, hash } },
      create: { pageId, hash, key, url, voiceIds },
      update: {},
    });
    this.logger.log(`🔊 Audio page #${pageId} généré (${parts.length} segment(s))`);
    return url;
  }

  // Découpe toute l'histoire en une fois (narrateur / dialogues), mis en cache sur les pages
  private ensureSegments(storyId: number): Promise<void> {
    let job = this.segmenting.get(storyId);
    if (!job) {
      job = this.segmentStory(storyId).finally(() => this.segmenting.delete(storyId));
      this.segmenting.set(storyId, job);
    }
    return job;
  }

  private async segmentStory(storyId: number) {
    const story = await this.prisma.story.findUnique({
      where: { id: storyId },
      select: {
        pages: { where: { segments: { equals: Prisma.AnyNull } }, select: { id: true, text: true }, orderBy: { pageIndex: 'asc' } },
        characters: { select: { character: { select: { name: true, type: true, gender: true, age: true, animalType: true } } } },
      },
    });
    if (!story || story.pages.length === 0) return;

    const result = new Map<number, Segment[]>();
    const withDialogue = story.pages.filter((p) => DIALOGUE_MARKERS.test(p.text));

    if (withDialogue.length > 0) {
      try {
        const characters = story.characters.map(({ character: c }) => ({
          name: c.name,
          type: c.type,
          gender: c.gender,
          age: c.age,
          animal: c.animalType,
        }));
        const json = await this.openai.generateJson(
          SEGMENT_PROMPT,
          JSON.stringify({ characters, pages: withDialogue.map((p) => ({ pageId: p.id, text: p.text })) }),
        );

        for (const entry of json?.pages ?? []) {
          const original = withDialogue.find((p) => p.id === Number(entry.pageId));
          if (!original || !Array.isArray(entry.segments)) continue;

          const segments: Segment[] = entry.segments
            .filter((s: any) => typeof s?.text === 'string' && s.text.trim())
            .map((s: any) => ({
              speaker: typeof s.speaker === 'string' && s.speaker.trim() ? s.speaker.trim() : NARRATOR,
              hint: CATEGORIES.includes(s.hint) ? s.hint : undefined,
              text: s.text.trim(),
            }));

          // Garde-fou : le découpage doit contenir exactement le texte d'origine
          if (lettersOnly(segments.map((s) => s.text).join('')) === lettersOnly(original.text)) {
            result.set(original.id, segments);
          }
        }
      } catch (error) {
        this.logger.warn(`⚠️ Découpage dialogues story #${storyId} échoué: ${error.message}`);
      }
    }

    await Promise.all(
      story.pages.map((p) =>
        this.prisma.page.update({
          where: { id: p.id },
          data: { segments: result.get(p.id) ?? [{ speaker: NARRATOR, text: p.text }] },
        }),
      ),
    );
  }
}

*/
