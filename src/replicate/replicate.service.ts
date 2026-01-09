import { Injectable, HttpException } from '@nestjs/common';
import Replicate from 'replicate';
import * as fs from 'fs';
import * as path from 'path';
import axios from 'axios';
import { OpenAIService } from '../openai/openai.service';

type StoryPage = {
  page: number;
  text: string;
  imagePrompt: string;
  imageUrl?: string;
};

@Injectable()
export class ReplicateService {
  private replicate: Replicate;
  private baseUrl: string;

  constructor(private readonly openaiService: OpenAIService) {
    const replicateToken = process.env.REPLICATE_API_TOKEN;
    if (!replicateToken) {
      throw new Error('❌ REPLICATE_API_TOKEN manquante dans .env');
    }

    this.replicate = new Replicate({
      auth: replicateToken,
    });

    this.baseUrl = process.env.BASE_URL || 'http://192.168.1.95:3000';

    console.log('✅ Replicate Service prêt (avec OpenAI)');
    console.log(`📍 Base URL: ${this.baseUrl}`);
  }

  // ======================================================
  // 🧠 Génère du texte avec OpenAI GPT-4o-mini
  // ======================================================
  async generateText(prompt: string): Promise<string> {
    try {
      return await this.openaiService.generateStory(prompt, 2000);
    } catch (err) {
      console.error('❌ Erreur OpenAI:', err.message);
      throw new HttpException('Erreur génération texte', 500);
    }
  }

  // ======================================================
  // 🎨 Génère une image avec Stable Diffusion (Replicate)
  // ======================================================
  async generateImage(prompt: string, baseSeed?: number, pageVariation?: number): Promise<string> {
    const maxRetries = 3; // 3 tentatives en cas d'erreur NSFW
    let retryCount = 0;

    while (retryCount < maxRetries) {
      try {
        console.log('📤 Envoi requête à Replicate...');
        console.log(`📝 Prompt: ${prompt.substring(0, 100)}...`);

        // 🎲 Si on a un baseSeed, on ajoute une variation par page pour éviter les doublons
        // En cas de retry NSFW, on ajoute un offset aléatoire
        const retryOffset = retryCount > 0 ? Math.floor(Math.random() * 100000) : 0;
        const finalSeed = baseSeed
          ? baseSeed + (pageVariation || 0) * 100 + retryOffset
          : Math.floor(Math.random() * 1000000);

        console.log(`🎲 Seed utilisé: ${finalSeed} (base: ${baseSeed}, variation: ${pageVariation}, retry: ${retryCount})`);

        // 🎨 Modèle SDXL - Excellente qualité pour les illustrations
        const output = await this.replicate.run(
          "stability-ai/sdxl:39ed52f2a78e934b3ba6e2a89f5b1c712de7dfea535525255b1aa35c5565e08b",
          {
            input: {
              prompt: prompt,
              negative_prompt: "ugly, blurry, poor quality, distorted, deformed, duplicate, watermark, signature, text, words, low resolution, pixelated, multiple characters, copy, clone, nsfw, adult content, inappropriate",
              width: 1024,
              height: 1024,
              num_outputs: 1,
              scheduler: "DPMSolverMultistep",
              num_inference_steps: 30,
              guidance_scale: 7.5,
              seed: finalSeed,
            },
          }
        );

        const imageUrl = Array.isArray(output) ? output[0] : output;

        if (!imageUrl) {
          throw new Error('Aucune image retournée par Replicate');
        }

        console.log('✅ Image générée:', imageUrl);

        // Télécharger l'image depuis l'URL Replicate
        const response = await axios.get(imageUrl, { responseType: 'arraybuffer' });
        const base64 = Buffer.from(response.data).toString('base64');

        return base64;

      } catch (err: any) {
        const errorMessage = err.message || '';
        const errorStatus = err.response?.status || err.status;

        // 🔄 Gérer erreur 429 (Rate Limit)
        if (errorStatus === 429) {
          const retryAfter = err.response?.headers?.['retry-after'] ||
                            err.response?.headers?.['ratelimit-reset'] ||
                            12;
          const waitTime = Math.max(parseInt(retryAfter) * 1000, 12000); // Min 12s

          console.log(`⏳ Rate limit atteint. Attente de ${waitTime / 1000}s avant retry...`);
          await this.delay(waitTime);
          // Ne pas incrémenter retryCount pour rate limit, on réessaie juste
          continue;
        }

        // 🔄 Si erreur NSFW, réessayer avec un seed différent
        if (errorMessage.includes('NSFW content detected')) {
          retryCount++;
          console.log(`⚠️ Contenu NSFW détecté. Tentative ${retryCount}/${maxRetries} avec un nouveau seed...`);

          if (retryCount >= maxRetries) {
            console.error('❌ Impossible de générer l\'image après plusieurs tentatives (filtre NSFW)');
            throw new HttpException('Impossible de générer cette image. Le filtre de contenu a bloqué la génération.', 400);
          }

          // ⏱️ Attendre 12s avant retry pour respecter rate limit
          await this.delay(12000);
          continue; // Réessayer
        }

        // Autres erreurs
        console.error('❌ Erreur Replicate:', err);
        throw new HttpException('Erreur génération image', 500);
      }
    }

    throw new HttpException('Erreur génération image après plusieurs tentatives', 500);
  }

  // ======================================================
  // ⏱️ Délai entre les requêtes
  // ======================================================
  private delay(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  // ======================================================
  // 🎨 Obtenir les instructions de style pour les prompts
  // ======================================================
  private getStyleInstructions(style?: string): { characterStyle: string; imageStyle: string } {
    switch (style) {
      case 'CLASSIQUE':
        return {
          characterStyle: 'classic children\'s book illustration style, soft watercolor, storybook art, warm and friendly, hand-drawn quality',
          imageStyle: 'Classic children\'s book illustration, watercolor and gouache painting style, soft edges, warm pastel colors, storybook art, gentle and whimsical, hand-painted quality, traditional illustration technique',
        };
      case 'REALIST':
        return {
          characterStyle: 'realistic digital art style, detailed and lifelike, photorealistic rendering, natural lighting, high detail',
          imageStyle: 'Realistic digital illustration, photorealistic style, detailed textures, natural lighting, high quality rendering, lifelike characters and environments, professional digital art',
        };
      case 'MANGA':
        return {
          characterStyle: 'manga/anime art style, clean lines, expressive eyes, Japanese comic book style, vibrant colors, dynamic composition',
          imageStyle: 'Manga/anime illustration style, clean line art, expressive character design, Japanese comic book aesthetic, vibrant colors, dynamic angles, cel-shaded coloring, kawaii elements',
        };
      default: // UNDEFINED
        return {
          characterStyle: 'children\'s book illustration style, colorful and engaging, storybook art',
          imageStyle: 'Children\'s book illustration, colorful and engaging style, professional storybook art, warm and inviting',
        };
    }
  }

  // ======================================================
  // 📚 Génère une histoire complète avec cohérence visuelle
  // ======================================================
  async generateStory(prompt: string, numberOfPages: number, storyId?: number, style?: string): Promise<StoryPage[]> {
    console.log('📖 Génération de l\'histoire complète...');
    console.log(`🎨 Style demandé: ${style || 'UNDEFINED'}`);

    // 🎨 Obtenir les instructions de style
    const styleInstructions = this.getStyleInstructions(style);

    // ✅ Étape 1 : Définir le personnage principal
    const characterPrompt = `
Tu es un illustrateur de livres pour enfants. Basé sur ce thème : "${prompt}"

Style artistique demandé : ${styleInstructions.characterStyle}

Définis le personnage principal avec ces détails PRÉCIS pour l'illustration :
- Nom du personnage
- Espèce/type (animal, enfant, créature)
- Apparence physique ultra-détaillée (couleurs précises, traits distinctifs, vêtements, accessoires)
- IMPORTANT : La description doit correspondre au style artistique demandé ci-dessus

Retourne UNIQUEMENT un JSON :
{
  "name": "Nom",
  "description": "Description physique complète en anglais, très très détaillée, adaptée au style ${style || 'storybook illustration'}"
}
`.trim();

    const characterJson = await this.generateText(characterPrompt);
    let characterData: any;
    
    try {
      const cleanJson = characterJson.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
      characterData = JSON.parse(cleanJson);
      console.log('👤 Personnage créé:', characterData.name);
      console.log('🎨 Description:', characterData.description);
    } catch (err) {
      console.warn('⚠️ Erreur parsing character. Utilisation description par défaut.');
      characterData = {
        name: "Main character",
        description: "a cute cartoon character with big expressive eyes and warm smile, bright vibrant colors, children's book style"
      };
    }

    // 🎲 Seed fixe pour cohérence du personnage
    const characterSeed = Math.floor(Math.random() * 1000000);
    console.log(`🎲 Character seed: ${characterSeed} (pour cohérence visuelle)`);

    // ✅ Étape 2 : Générer l'histoire
    const storyPrompt = `
Tu es un auteur de livres pour enfants. Crée une histoire en ${numberOfPages} pages avec ce personnage :
Nom : ${characterData.name}
Description : ${characterData.description}

Thème de l'histoire : "${prompt}"

RÈGLES STRICTES :
1. Chaque page doit contenir 2 phrases TRÈS COURTES (maximum 100 caractères total)
2. La sceneDescription doit être RICHE et DÉTAILLÉE avec OBLIGATOIREMENT :
   - L'ACTION PRÉCISE que fait le personnage (pas juste "est debout" ou "regarde")
   - Le DÉCOR/ENVIRONNEMENT détaillé (forêt avec arbres, maison avec meubles, plage avec vagues, etc.)
   - Les OBJETS spécifiques présents dans la scène (jouets, outils, nourriture, etc.)
   - L'ATMOSPHÈRE et les détails visuels (couleurs, lumière, météo)
   - La COMPOSITION : où est placé le personnage (pas en gros plan facial, mais dans une scène complète)

❌ INTERDIT : Ne jamais écrire juste "the character in [lieu]" ou "portrait of the character"
✅ OBLIGATOIRE : Décrire une SCÈNE COMPLÈTE avec action + décor + objets

EXEMPLE DE BONNE sceneDescription :
"The character is picking colorful flowers in a sunny meadow filled with daisies and butterflies, holding a wicker basket, surrounded by tall grass and rolling hills in the background, warm golden sunlight, wide scene showing the full landscape"

Retourne UNIQUEMENT un JSON valide (pas de markdown) :
{
  "title": "Titre de l'histoire",
  "pages": [
    {
      "pageNumber": 1,
      "text": "Texte en français (MAX 100 caractères)",
      "sceneDescription": "Ultra-detailed scene in English with specific action + environment + objects + composition + atmosphere (minimum 25 words)"
    }
  ]
}
`.trim();

    const storyJson = await this.generateText(storyPrompt);

    let storyData: any;
    try {
      const cleanJson = storyJson.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
      storyData = JSON.parse(cleanJson);
    } catch (err) {
      console.warn('⚠️ Erreur parsing JSON. Génération page par page.');
      return this.generateSimpleStory(prompt, numberOfPages, characterData, characterSeed, storyId, styleInstructions);
    }

    const pages: StoryPage[] = [];
    
    // ✅ Étape 3 : Générer les images avec cohérence (seed varié par page)
    for (const page of storyData.pages.slice(0, numberOfPages)) {
      // 🎯 Prompt optimisé pour SDXL : LA SCÈNE D'ABORD, le personnage ensuite, avec le STYLE demandé
      const imagePrompt = `${styleInstructions.imageStyle}, full scene composition, wide shot showing complete environment.
SCENE: ${page.sceneDescription}.
The main character (${characterData.description}) is integrated naturally in this scene, not in close-up portrait.
Detailed background with rich environmental elements, whimsical, innocent, cute, highly detailed, family-friendly art for ages 3-8, trending on artstation, G-rated content.`;
      
      console.log(`🖼️ Génération image page ${page.pageNumber}`);

      // ✅ Passe le numéro de page comme variation
      const base64 = await this.generateImage(imagePrompt, characterSeed, page.pageNumber);
      const imageUrl = await this.saveImage(base64, `page_${page.pageNumber}.png`, storyId);

      pages.push({
        page: page.pageNumber,
        text: page.text,
        imagePrompt,
        imageUrl
      });

      console.log(`✅ Image page ${page.pageNumber} sauvegardée: ${imageUrl}`);

      // ⏱️ Délai de 12s pour respecter la limite de 6 requêtes/minute de Replicate
      if (page.pageNumber < numberOfPages) {
        console.log(`⏳ Attente de 12 secondes avant la prochaine image...`);
        await this.delay(12000);
      }
    }

    return pages;
  }

  // ======================================================
  // 🔁 Fallback simple
  // ======================================================
  private async generateSimpleStory(
    prompt: string,
    numberOfPages: number,
    characterData: any,
    characterSeed: number,
    storyId?: number,
    styleInstructions?: { characterStyle: string; imageStyle: string }
  ): Promise<StoryPage[]> {
    const pages: StoryPage[] = [];

    // 🎨 Utiliser le style par défaut si non fourni
    const style = styleInstructions || this.getStyleInstructions();

    for (let i = 1; i <= numberOfPages; i++) {
      const textPrompt = `Écris la page ${i} sur ${numberOfPages} d'une histoire pour enfants avec ${characterData.name}. Thème: "${prompt}". TRÈS COURT (maximum 100 caractères).`;
      const text = await this.generateText(textPrompt);

      // 🎬 Demander une description de scène riche
      const scenePrompt = `Describe in English a detailed children's book illustration scene for this page: "${text}". Include: the specific action the character is doing, the detailed environment/setting, specific objects present, the atmosphere and visual details, and the composition (not a close-up portrait). Minimum 25 words.`;
      const sceneDescription = await this.generateText(scenePrompt);

      const imgPrompt = `${style.imageStyle}, full scene composition, wide shot showing complete environment.
SCENE: ${sceneDescription}.
The main character (${characterData.description}) is integrated naturally in this scene, not in close-up portrait.
Detailed background with rich environmental elements, whimsical, innocent, cute, highly detailed, family-friendly art for ages 3-8, trending on artstation, G-rated content.`;

      console.log(`🖼️ Génération image page ${i}`);

      // ✅ Variation par page
      const base64 = await this.generateImage(imgPrompt, characterSeed, i);
      const imageUrl = await this.saveImage(base64, `page_${i}.png`, storyId);

      pages.push({ page: i, text, imagePrompt: imgPrompt, imageUrl });

      console.log(`✅ Page ${i}/${numberOfPages} terminée`);

      // ⏱️ Délai de 12s pour respecter la limite de 6 requêtes/minute de Replicate
      if (i < numberOfPages) {
        console.log(`⏳ Attente de 12 secondes avant la prochaine image...`);
        await this.delay(12000);
      }
    }
    
    return pages;
  }

  // ======================================================
  // 🖼️ Sauvegarde locale
  // ======================================================
  private async saveImage(base64: string, fileName: string, storyId?: number): Promise<string> {
    // 📁 Si on a un storyId, créer un sous-dossier pour cette histoire
    const baseDir = path.resolve('./images');
    const dir = storyId ? path.join(baseDir, `story_${storyId}`) : baseDir;

    if (!fs.existsSync(baseDir)) fs.mkdirSync(baseDir);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    const filePath = path.join(dir, fileName);
    fs.writeFileSync(filePath, Buffer.from(base64, 'base64'));

    // 🌐 URL retournée
    const urlPath = storyId ? `story_${storyId}/${fileName}` : fileName;
    return `${this.baseUrl}/images/${urlPath}`;
  }
}