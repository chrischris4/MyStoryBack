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
Tu es un illustrateur professionnel de livres pour enfants avec une grande créativité.

Thème de l'histoire : "${prompt}"
Style artistique demandé : ${styleInstructions.characterStyle}

🎨 MISSION : Crée un personnage MÉMORABLE et ATTACHANT

RÈGLES DE CRÉATION :
1. ENRICHISSEMENT CRÉATIF
   - Même si le thème est simple (ex: "un chat"), TU DOIS l'enrichir
   - Ajoute de la personnalité, des détails uniques, du charme
   - Rends le personnage visuellement intéressant et reconnaissable

2. COHÉRENCE VISUELLE
   - Fournis une description ULTRA-PRÉCISE pour garantir qu'il reste identique sur toutes les images
   - Couleurs EXACTES (pas juste "bleu" mais "bright blue" ou "navy blue")
   - Traits DISTINCTIFS qui le rendent unique et reconnaissable
   - Vêtements et accessoires SPÉCIFIQUES qui ne changeront jamais

3. STYLE ARTISTIQUE
   - La description DOIT correspondre au style : ${styleInstructions.characterStyle}
   - Adapte les détails visuels au style demandé

4. DÉTAILS À INCLURE OBLIGATOIREMENT :
   - Nom créatif et mémorable
   - Type/espèce précis
   - Couleurs exactes (pelage/peau, yeux, vêtements)
   - Vêtements spécifiques (forme, couleur, style)
   - Accessoires distinctifs (chapeau, sac, bijou, etc.)
   - Traits de personnalité visibles (sourire, yeux curieux, etc.)
   - Taille approximative (petit, moyen, grand)

EXEMPLE pour "un chat" → "Milo, a small orange tabby cat with bright emerald green eyes, wearing a red striped scarf around his neck and a tiny brown explorer's backpack, with distinctive white paws and a curious friendly expression, fluffy tail with orange stripes"

Retourne UNIQUEMENT un JSON :
{
  "name": "Nom créatif",
  "description": "Complete English description with EXACT colors, specific clothing, distinctive accessories, personality traits, consistent visual details that will remain identical across all images, adapted to ${style || 'storybook illustration'} style (minimum 25 words)"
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
      console.warn('⚠️ Erreur parsing character. Utilisation description par défaut enrichie.');
      characterData = {
        name: "Léo",
        description: "a cheerful young fox with bright orange fur and white chest, wearing a green explorer's vest with multiple pockets, a yellow bandana around the neck, carrying a small brown backpack, with large curious emerald eyes and a friendly smile, medium-sized with a fluffy tail, distinctive white-tipped ears, children's book illustration style"
      };
    }

    // 🎲 Seed fixe pour cohérence du personnage
    const characterSeed = Math.floor(Math.random() * 1000000);
    console.log(`🎲 Character seed: ${characterSeed} (pour cohérence visuelle)`);

    // ✅ Étape 2 : Générer l'histoire avec prompts optimisés
    const storyPrompt = `
<role>Tu es un auteur professionnel de livres pour enfants récompensé, spécialisé dans la création d'histoires captivantes avec cohérence visuelle parfaite.</role>

<character>
Nom : ${characterData.name}
Description physique FIXE : ${characterData.description}
⚠️ CETTE DESCRIPTION NE CHANGE JAMAIS - À répéter textuellement dans chaque sceneDescription
</character>

<theme>"${prompt}"</theme>

<target>${numberOfPages} pages pour enfants 3-8 ans</target>

<critical_rules>
🔴 RÈGLE #1 : COHÉRENCE VISUELLE ABSOLUE
- ${characterData.name} a l'apparence décrite ci-dessus sur CHAQUE page
- Dans chaque sceneDescription, INCLURE : "the character ${characterData.name} with ${characterData.description.split(',')[0]}"
- Aucun changement de vêtements, couleurs, accessoires du début à la fin
- Si tu changes quoi que ce soit, l'histoire sera rejetée

🔴 RÈGLE #2 : DIVERSITÉ DES ACTIONS (ZERO RÉPÉTITION)
AVANT de créer chaque page, vérifie que l'action est UNIQUE :
- Fais une liste mentale des actions déjà utilisées
- Choisis une action DIFFÉRENTE pour la nouvelle page
- Actions interdites si déjà utilisées : marcher, regarder, courir, observer, rester debout

Liste d'actions VARIÉES (utilise-les toutes différemment) :
• Page 1-2 : découvrir, s'éveiller, commencer, partir, préparer
• Milieu : grimper, construire, cuisiner, nager, voler, creuser, peindre, danser, chanter, sauter, cache-cache, explorer, lire, dessiner, jardiner
• Fin : partager, célébrer, apprendre, accomplir, rentrer, dormir

🔴 RÈGLE #3 : SCÈNES CINÉMATOGRAPHIQUES (PAS DE PORTRAITS)
Chaque illustration = FILM FREEZE-FRAME avec :
1. ACTION dynamique du personnage (verbe précis)
2. ENVIRONNEMENT riche (3-5 éléments de décor minimum)
3. OBJETS spécifiques (outils, jouets, nature)
4. COMPOSITION spatiale (où est le personnage dans la scène)
5. ATMOSPHÈRE visuelle (lumière, météo, couleurs dominantes)
6. DISTANCE : wide shot / medium shot (JAMAIS close-up du visage)

🔴 RÈGLE #4 : STRUCTURE NARRATIVE PROGRESSIVE
Page 1-${Math.ceil(numberOfPages/4)} : Situation initiale + présentation
Page ${Math.ceil(numberOfPages/4)+1}-${Math.ceil(numberOfPages*3/4)} : Aventure + péripéties variées
Page ${Math.ceil(numberOfPages*3/4)+1}-${numberOfPages} : Résolution + conclusion satisfaisante
</critical_rules>

<forbidden>
❌ ÉCHEC AUTOMATIQUE SI :
- Même verbe d'action répété 2 fois
- "the character walks/looks/stands" utilisé plus d'une fois
- Description générique type "the character in a [place]"
- Portrait facial sans environnement
- Personnage change d'apparence entre les pages
- Moins de 30 mots dans une sceneDescription
- Text > 100 caractères
</forbidden>

<examples>
✅ EXCELLENT EXEMPLE - Page 1 :
{
  "text": "Léo découvre une grotte mystérieuse.",
  "sceneDescription": "The character Léo with bright orange fur and green explorer vest is carefully stepping into a mysterious cave entrance, holding a glowing golden lantern in his right paw, surrounded by moss-covered boulders and hanging emerald vines, with sparkling amethyst crystals embedded in the rocky cave walls, warm shafts of afternoon sunlight filtering through the entrance creating dramatic shadows, wide shot showing the small fox against the towering cave opening, atmosphere of adventure and wonder"
}

✅ EXCELLENT EXEMPLE - Page 2 :
{
  "text": "Il grimpe vers un trésor brillant.",
  "sceneDescription": "The character Léo with bright orange fur and green explorer vest is climbing up ancient stone steps carved into the cave wall, reaching toward a glowing treasure chest on a high ledge, backpack bouncing on his shoulders, surrounded by underground waterfalls cascading down crystalline rocks, bioluminescent mushrooms providing blue-green ambient light, rope and climbing gear visible, medium-wide shot from below showing the vertical ascent, atmosphere of excitement and challenge"
}

❌ MAUVAIS EXEMPLE :
{
  "text": "Léo marche dans la forêt.",
  "sceneDescription": "The character walking in a forest" // ❌ Trop vague, pas assez détaillé, action répétitive
}
</examples>

<output_format>
Retourne UNIQUEMENT un JSON valide sans markdown :
{
  "title": "Titre créatif et accrocheur",
  "pages": [
    {
      "pageNumber": 1,
      "text": "Texte français concis (MAX 100 caractères)",
      "sceneDescription": "Detailed English scene: character identity + specific unique action verb + rich environment (minimum 3 elements) + specific objects + spatial composition + lighting/atmosphere + camera angle (30-50 words minimum)"
    }
  ]
}
</output_format>

<verification>
Avant de générer, vérifie mentalement :
☑ Chaque action est-elle unique ?
☑ Chaque sceneDescription contient-elle "${characterData.name} with ${characterData.description.split(',')[0]}" ?
☑ Chaque scène a-t-elle un environnement riche (3+ éléments) ?
☑ Aucun portrait facial seul ?
☑ Progression narrative claire ?
</verification>

Génère maintenant les ${numberOfPages} pages en respectant TOUTES ces règles.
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
      const textPrompt = `Écris la page ${i} sur ${numberOfPages} d'une histoire pour enfants avec ${characterData.name}.
Thème: "${prompt}".
RÈGLES:
- TRÈS COURT (maximum 100 caractères)
- Action DIFFÉRENTE de toutes les autres pages (ne répète jamais la même action)
- Progression narrative cohérente (page ${i}/${numberOfPages})`;
      const text = await this.generateText(textPrompt);

      // 🎬 Demander une description de scène riche et UNIQUE
      const scenePrompt = `Describe in English a UNIQUE and DETAILED children's book illustration scene for page ${i}/${numberOfPages}: "${text}".

CRITICAL: This scene MUST be DIFFERENT from all other pages. Use a UNIQUE action.

Include:
- The SPECIFIC and UNIQUE action the character (${characterData.name}) is doing
- VARIED detailed environment/setting (different from other pages)
- Specific objects present in this particular scene
- Atmosphere and visual details (lighting, weather, mood)
- Full scene composition (NOT a close-up portrait)

Minimum 30 words. Make it visually interesting and distinct.`;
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