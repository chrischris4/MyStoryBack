import { Injectable, HttpException } from '@nestjs/common';
import Replicate from 'replicate';
import axios from 'axios';
import { OpenAIService } from '../openai/openai.service';
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import sharp from 'sharp';

type StoryPage = {
  page: number;
  text: string;
  imagePrompt: string;
  imageUrl?: string;
};

type StoryResult = {
  title: string;
  coverUrl?: string;
  pages: StoryPage[];
};

@Injectable()
export class ReplicateService {
  private replicate: Replicate;
  private s3Client: S3Client;
  private r2BucketName: string;
  private r2PublicUrl: string;

  constructor(private readonly openaiService: OpenAIService) {
    const replicateToken = process.env.REPLICATE_API_TOKEN;
    if (!replicateToken) {
      throw new Error('❌ REPLICATE_API_TOKEN manquante dans .env');
    }

    this.replicate = new Replicate({
      auth: replicateToken,
    });

    // Configuration Cloudflare R2
    const r2AccountId = process.env.R2_ACCOUNT_ID;
    const r2AccessKeyId = process.env.R2_ACCESS_KEY_ID;
    const r2SecretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
    this.r2BucketName = process.env.R2_BUCKET_NAME || 'mystory-images';
    this.r2PublicUrl = process.env.R2_PUBLIC_URL || '';

    if (!r2AccountId || !r2AccessKeyId || !r2SecretAccessKey) {
      throw new Error('❌ Configuration R2 manquante dans .env (R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY)');
    }

    this.s3Client = new S3Client({
      region: 'auto',
      endpoint: `https://${r2AccountId}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId: r2AccessKeyId,
        secretAccessKey: r2SecretAccessKey,
      },
    });

    console.log('✅ Replicate Service prêt (avec OpenAI + Cloudflare R2)');
    console.log(`📍 R2 Bucket: ${this.r2BucketName}`);
  }

  // ======================================================
  // 🧠 Génère du texte avec OpenAI GPT-4o-mini
  // ======================================================
  async generateText(prompt: string, maxTokens: number = 3500): Promise<string> {
    try {
      return await this.openaiService.generateStory(prompt, maxTokens);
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
              width: 1344,
              height: 768,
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
  // 🧹 Nettoie et valide le JSON pour gérer les guillemets dans les dialogues
  // ======================================================
  private cleanAndParseJson(jsonString: string): any {
    try {
      // 1. Supprimer les markdown code blocks
      let cleaned = jsonString
        .replace(/```json\n?/g, '')
        .replace(/```\n?/g, '')
        .trim();

      // 2. Extraire uniquement le JSON (entre { et })
      const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        cleaned = jsonMatch[0];
      }

      // 3. Remplacer les guillemets typographiques par des guillemets normaux
      cleaned = cleaned
        .replace(/[""]/g, '"')
        .replace(/['']/g, "'");

      // 4. Première tentative de parsing
      try {
        return JSON.parse(cleaned);
      } catch (firstError) {
        console.log('⚠️ Première tentative échouée. Réparation des guillemets...');

        // Méthode plus robuste : parser manuellement les valeurs JSON pour réparer les guillemets
        // Trouve tous les champs "text" et "sceneDescription" et répare leurs valeurs

        // Pattern pour capturer : "key": "value"
        // On doit gérer les cas où value contient des " non échappés
        cleaned = cleaned.replace(
          /"(text|sceneDescription|title)"\s*:\s*"((?:[^"\\]|\\.)*)"/g,
          (_match, key, value) => {
            // Si la valeur contient déjà des \" échappés, les protéger temporairement
            let fixedValue = value
              .replace(/\\"/g, '<<<ALREADY_ESCAPED>>>')
              // Échapper les " qui ne sont pas déjà échappés
              .replace(/"/g, '\\"')
              // Restaurer les \" qui étaient déjà échappés
              .replace(/<<<ALREADY_ESCAPED>>>/g, '\\"');

            return `"${key}": "${fixedValue}"`;
          }
        );

        // 5. Deuxième tentative après réparation
        try {
          return JSON.parse(cleaned);
        } catch (secondError) {
          console.log('⚠️ Deuxième tentative échouée. Dernière tentative avec réparation agressive...');

          // Dernière tentative : découper le JSON et reconstruire proprement
          try {
            // Extraire les pages individuellement avec regex
            const pagesMatch = cleaned.match(/"pages"\s*:\s*\[([\s\S]*)\]/);
            if (pagesMatch) {
              const pagesContent = pagesMatch[1];

              // Parser chaque page séparément
              const pageObjects: any[] = [];
              const pagePattern = /\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/g;
              const pageMatches = pagesContent.match(pagePattern);

              if (pageMatches) {
                for (const pageStr of pageMatches) {
                  try {
                    const page = JSON.parse(pageStr);
                    pageObjects.push(page);
                  } catch {
                    // Si parsing échoue, essayer de nettoyer cette page spécifique
                    continue;
                  }
                }
              }

              // Extraire le titre
              const titleMatch = cleaned.match(/"title"\s*:\s*"([^"]*)"/);
              const title = titleMatch ? titleMatch[1] : 'Histoire';

              return {
                title,
                pages: pageObjects
              };
            }
          } catch (thirdError) {
            console.error('❌ Toutes les tentatives de réparation ont échoué');
            throw thirdError;
          }

          throw secondError;
        }
      }
    } catch (error) {
      console.error('❌ Impossible de parser le JSON même après nettoyage:', error.message);
      console.log('📄 JSON problématique (premiers 500 caractères):', jsonString.substring(0, 500));
      throw error;
    }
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
  // 📚 Génère une histoire complète avec cohérence visuelle + couverture
  // ======================================================
  async generateStory(prompt: string, numberOfPages: number, storyId?: number, style?: string, userTitle?: string): Promise<StoryResult> {
    console.log('📖 Génération de l\'histoire complète...');
    console.log(`📕 Titre fourni: ${userTitle || 'Non spécifié'}`);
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

EXEMPLE PROFESSIONNEL pour "un chat" → "Milo, a small cheerful orange tabby cat with distinctive bright emerald green eyes and fluffy white paws, wearing a red and white striped sailor scarf tied in a bow around his neck, a tiny brown leather explorer's backpack with golden buckles on his back, and a miniature blue captain's hat with a golden anchor emblem. His tail has perfect orange and cream stripes, white whiskers, pink nose, and an eternal friendly curious smile. Medium-small size, fluffy soft fur texture"

Retourne UNIQUEMENT un JSON :
{
  "name": "Nom créatif unique et mémorable",
  "description": "Complete English description with EXACT specific colors, detailed clothing items with textures, MULTIPLE distinctive accessories, visible personality traits, consistent recognizable visual markers that will remain 100% identical across ALL images, professionally designed for ${style || 'storybook illustration'} style, commercially viable and memorable (minimum 40 words)"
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

🔴 RÈGLE #4 : STRUCTURE NARRATIVE VENDABLE ET CAPTIVANTE
Page 1-${Math.ceil(numberOfPages/4)} : Situation initiale captivante + présentation attachante du personnage
Page ${Math.ceil(numberOfPages/4)+1}-${Math.ceil(numberOfPages*3/4)} : Aventure palpitante + péripéties variées + obstacles surmontés
Page ${Math.ceil(numberOfPages*3/4)+1}-${numberOfPages} : Résolution satisfaisante + message positif + émotion finale mémorable
→ Doit être une histoire complète que les parents voudront acheter et relire
</critical_rules>

<forbidden>
❌ ÉCHEC AUTOMATIQUE SI (histoire rejetée, non vendable) :
- Même verbe d'action répété 2 fois
- "the character walks/looks/stands" utilisé plus d'une fois
- Description générique type "the character in a [place]"
- Portrait facial sans environnement
- Personnage change d'apparence entre les pages
- Moins de 35 mots dans une sceneDescription
- Text > 100 caractères
- Pas de progression narrative claire (début/milieu/fin)
- Histoire banale ou clichée sans originalité
- Personnage sans personnalité distincte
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
⚠️⚠️⚠️ CRITICAL JSON REQUIREMENTS ⚠️⚠️⚠️

YOU MUST RETURN **ONLY** VALID JSON - NOTHING ELSE:
❌ NO text before the opening {
❌ NO text after the closing }
❌ NO markdown code blocks (\`\`\`json)
❌ NO explanations or comments
❌ NO line breaks inside string values

✅ ONLY pure JSON starting with { and ending with }

EXACT STRUCTURE (copy this):
{
  "title": "Creative catchy title here",
  "pages": [
    {
      "pageNumber": 1,
      "text": "French text under 100 characters",
      "sceneDescription": "Detailed English scene: character identity + specific unique action verb + rich environment (minimum 3 elements) + specific objects + spatial composition + lighting/atmosphere + camera angle (30-50 words minimum)"
    }
  ]
}

JSON SYNTAX RULES (causing 90% of errors):
1. Use ONLY double quotes (") for JSON keys and string delimiters
2. For dialogue in French text, you have TWO OPTIONS:
   OPTION A (PREFERRED): Use single quotes (guillemets simples)
   OPTION B: Escape double quotes with backslash: \\"
3. NO line breaks in string values (use spaces instead)
4. NO trailing comma after last array/object element
5. ALL strings must be on one line

EXAMPLES of CORRECT text with dialogue:
✅ GOOD (Option A - single quotes): "text": "Léo dit 'Bonjour!' et sourit."
✅ GOOD (Option B - escaped): "text": "Léo dit \\"Bonjour!\\" et sourit."
❌ BAD (not escaped): "text": "Léo dit "Bonjour!" et sourit."

BEFORE SENDING: Ask yourself:
- Does my response start with { ?
- Does my response end with } ?
- Did I use ONLY double quotes?
- Are there NO line breaks in my strings?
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

    // 🎯 MÉTHODE PRINCIPALE : Utiliser le mode JSON structuré d'OpenAI
    let storyData: any;
    try {
      console.log('🎯 Génération JSON structuré avec OpenAI...');
      storyData = await this.openaiService.generateStructuredJson(storyPrompt, 4000);

      // ✅ Validation de la structure
      if (!storyData.pages || !Array.isArray(storyData.pages) || storyData.pages.length === 0) {
        throw new Error('Structure JSON invalide: pages manquantes ou vides');
      }

      if (!storyData.title || typeof storyData.title !== 'string') {
        throw new Error('Structure JSON invalide: title manquant');
      }

      console.log(`✅ JSON structuré reçu avec succès: ${storyData.pages.length} pages`);
      console.log(`📕 Titre: ${storyData.title}`);

    } catch (err) {
      console.error('❌ Erreur génération JSON structuré:', err.message);

      // 🔄 FALLBACK : Essayer avec la méthode classique + retry
      console.log('🔄 Fallback: Tentative avec génération texte classique...');

      try {
        const storyJson = await this.generateText(storyPrompt, 4000);

        // 🧹 Utiliser la méthode de nettoyage avancée qui gère les guillemets dans les dialogues
        storyData = this.cleanAndParseJson(storyJson);

        // ✅ Validation de la structure
        if (!storyData.pages || !Array.isArray(storyData.pages) || storyData.pages.length === 0) {
          throw new Error('Structure JSON invalide: pages manquantes ou vides');
        }

        console.log(`✅ JSON parsé avec succès (méthode classique): ${storyData.pages.length} pages`);

      } catch (fallbackErr) {
        console.error('❌ Fallback échoué:', fallbackErr.message);
        console.warn('⚠️ Utilisation de generateSimpleStory (qualité améliorée).');
        return this.generateSimpleStory(prompt, numberOfPages, characterData, characterSeed, storyId, styleInstructions, userTitle);
      }
    }

    const pages: StoryPage[] = [];

    // 🧹 Filtrer et valider les pages avant traitement
    const validPages = storyData.pages
      .filter((page: any) => {
        // Vérifier que la page a toutes les propriétés requises
        if (!page || typeof page !== 'object') {
          console.warn('⚠️ Page invalide (non objet):', page);
          return false;
        }
        if (!page.pageNumber || typeof page.pageNumber !== 'number') {
          console.warn('⚠️ Page avec pageNumber invalide:', page);
          return false;
        }
        if (!page.text || typeof page.text !== 'string') {
          console.warn('⚠️ Page avec text invalide:', page);
          return false;
        }
        if (!page.sceneDescription || typeof page.sceneDescription !== 'string') {
          console.warn('⚠️ Page avec sceneDescription invalide:', page);
          return false;
        }
        return true;
      })
      .slice(0, numberOfPages); // Limiter au nombre de pages demandé

    console.log(`✅ Pages valides à traiter: ${validPages.length}/${storyData.pages.length}`);

    // ✅ Étape 3 : Générer les images avec cohérence (seed varié par page)
    for (const page of validPages) {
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

    // ✅ Étape 4 : Générer la COUVERTURE professionnelle
    console.log('🎨 Génération de la couverture...');
    console.log(`⏳ Attente de 12 secondes avant la génération de la couverture...`);
    await this.delay(12000);

    // 📕 Prompt pour une couverture VENDABLE et ATTIRANTE
    const finalTitle = userTitle || storyData.title; // Utiliser le titre fourni par l'utilisateur ou généré
    const coverPrompt = `${styleInstructions.imageStyle}, professional children's book cover design, eye-catching composition, award-winning book cover art.

MAIN COVER SCENE: Wide dramatic shot featuring ${characterData.name} (${characterData.description}) as the central hero in an engaging dynamic pose that captures their personality and the story's essence.

STORY TITLE CONTEXT: "${finalTitle}" - the cover should reflect this theme

COVER ELEMENTS:
- ${characterData.name} in heroic/adventurous/charming pose (medium shot, showing personality)
- Rich detailed background representing the story's main setting/theme
- Vibrant eye-catching colors that attract children and parents
- Professional book cover composition with visual hierarchy
- Magical/exciting atmosphere that makes you want to read
- Empty space at top for title text overlay
- Commercial quality suitable for bookstore display

STYLE: ${styleInstructions.imageStyle}, book cover illustration, professional publishing quality, marketable design, trending children's book covers, highly detailed, captivating and memorable, G-rated family-friendly.`;

    const coverBase64 = await this.generateImage(coverPrompt, characterSeed, 999); // Seed spécial pour la cover
    const coverUrl = await this.saveImage(coverBase64, 'cover.png', storyId);

    console.log(`✅ Couverture sauvegardée: ${coverUrl}`);

    return {
      title: finalTitle, // Retourner le titre (utilisateur ou généré)
      coverUrl,
      pages
    };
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
    styleInstructions?: { characterStyle: string; imageStyle: string },
    userTitle?: string
  ): Promise<StoryResult> {
    const pages: StoryPage[] = [];

    // 🎨 Utiliser le style par défaut si non fourni
    const style = styleInstructions || this.getStyleInstructions();

    // 🧠 NOUVELLE APPROCHE : Générer TOUTE l'histoire en une seule fois (comme méthode principale)
    // mais sans demander le JSON complet - juste le plan narratif
    const storyPlanPrompt = `Tu es un auteur professionnel de livres pour enfants.

Personnage principal : ${characterData.name}
Description : ${characterData.description}
Thème : "${prompt}"
Pages : ${numberOfPages}

🎯 MISSION : Crée une histoire complète en ${numberOfPages} pages

RÈGLES STRICTES :
1. DIVERSITÉ DES ACTIONS : Chaque page doit avoir une action UNIQUE et DIFFÉRENTE
2. STRUCTURE NARRATIVE : Début captivant → Aventure → Résolution satisfaisante
3. TEXTE COURT : Maximum 100 caractères par page
4. COHÉRENCE : Le personnage garde la même apparence partout

Liste d'actions VARIÉES à utiliser (TOUTES DIFFÉRENTES) :
• Pages 1-2 : découvrir, s'éveiller, partir, préparer, rencontrer
• Milieu : grimper, construire, cuisiner, nager, voler, creuser, peindre, danser, sauter, explorer, lire, dessiner, jardiner
• Fin : partager, célébrer, apprendre, accomplir, rentrer, dormir

Génère ${numberOfPages} pages numérotées avec :
- Page X: [texte court < 100 caractères]

Exemple:
- Page 1: Léo découvre une grotte mystérieuse.
- Page 2: Il grimpe vers un trésor brillant.
- Page 3: Une cascade magique le surprend.`;

    console.log('📝 Génération du plan narratif complet...');
    const storyPlan = await this.generateText(storyPlanPrompt);
    console.log('✅ Plan narratif généré:', storyPlan);

    // 📖 Parser le plan pour extraire les textes de chaque page
    const pageTexts: string[] = [];
    const lines = storyPlan.split('\n');
    for (const line of lines) {
      const match = line.match(/^-?\s*Page\s+\d+\s*:\s*(.+)/i);
      if (match) {
        pageTexts.push(match[1].trim());
      }
    }

    // Si pas assez de pages extraites, on génère page par page (vraiment fallback)
    if (pageTexts.length < numberOfPages) {
      console.warn('⚠️ Extraction incomplète du plan. Génération page par page...');
      for (let i = 1; i <= numberOfPages; i++) {
        const textPrompt = `Écris UNIQUEMENT le texte (pas de numéro) de la page ${i} sur ${numberOfPages} d'une histoire pour enfants avec ${characterData.name}.
Thème: "${prompt}".
Maximum 100 caractères. Action unique et différente.`;
        const text = await this.generateText(textPrompt);
        pageTexts.push(text.trim());
      }
    }

    // 🎬 Maintenant générer les scènes et images avec le contexte complet
    const usedActions = new Set<string>(); // Pour tracker les actions et éviter doublons

    for (let i = 1; i <= numberOfPages; i++) {
      const text = pageTexts[i - 1] || `Page ${i} de l'histoire`;

      // 🎬 Demander une description de scène UNIQUE avec contexte global
      const scenePrompt = `You are creating page ${i}/${numberOfPages} of a children's story.

CHARACTER: ${characterData.name} (${characterData.description})
PAGE TEXT: "${text}"
FULL STORY CONTEXT: ${storyPlan}

🎯 CREATE A UNIQUE, DETAILED SCENE for THIS SPECIFIC PAGE:

CRITICAL RULES:
1. UNIQUE ACTION: The character must do a SPECIFIC action never repeated in the story
   ${usedActions.size > 0 ? `ALREADY USED ACTIONS (DO NOT REUSE): ${Array.from(usedActions).join(', ')}` : ''}
2. RICH ENVIRONMENT: Include 3-5 specific environmental elements
3. SPECIFIC OBJECTS: Name concrete objects in the scene
4. CINEMATIC COMPOSITION: Wide shot, NOT close-up portrait
5. VISUAL ATMOSPHERE: Describe lighting, colors, mood
6. MINIMUM 35 WORDS

OUTPUT FORMAT:
[Character name] [specific unique action verb], [detailed environment with 3+ elements], [specific objects], [spatial composition], [lighting/atmosphere]

Example: "Léo carefully stepping into a mysterious cave entrance, holding a glowing lantern, surrounded by moss-covered boulders and hanging vines, sparkling crystals in walls, warm afternoon sunlight filtering through, wide shot, atmosphere of adventure"`;

      const sceneDescription = await this.generateText(scenePrompt);

      // Extraire le verbe d'action pour éviter la répétition
      const actionMatch = sceneDescription.match(/\b(discover|climb|build|swim|fly|dig|paint|dance|jump|explore|read|draw|cook|celebrate|learn|share|step|reach|hold|walk|stand|look|run|sit)ing?\b/i);
      if (actionMatch) {
        usedActions.add(actionMatch[1].toLowerCase());
      }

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

    // ✅ Générer la couverture pour le fallback aussi
    console.log('🎨 Génération de la couverture...');
    console.log(`⏳ Attente de 12 secondes avant la génération de la couverture...`);
    await this.delay(12000);

    const finalTitle = userTitle || `Histoire de ${characterData.name}`;
    const coverPrompt = `${style.imageStyle}, professional children's book cover design, eye-catching composition, award-winning book cover art.
MAIN COVER SCENE: Wide dramatic shot featuring ${characterData.name} (${characterData.description}) as the central hero in an engaging dynamic pose.
STORY TITLE CONTEXT: "${finalTitle}" - the cover should reflect this theme
COVER ELEMENTS: Vibrant eye-catching colors, professional book cover composition, magical atmosphere, empty space at top for title, commercial quality suitable for bookstore display.
STYLE: ${style.imageStyle}, book cover illustration, professional publishing quality, marketable design, trending children's book covers, highly detailed, captivating and memorable, G-rated family-friendly.`;

    const coverBase64 = await this.generateImage(coverPrompt, characterSeed, 999);
    const coverUrl = await this.saveImage(coverBase64, 'cover.png', storyId);

    console.log(`✅ Couverture sauvegardée: ${coverUrl}`);

    return {
      title: finalTitle,
      coverUrl,
      pages
    };
  }

  // ======================================================
  // 🖼️ Sauvegarde sur Cloudflare R2 (WebP)
  // ======================================================
  private async saveImage(base64: string, fileName: string, storyId?: number): Promise<string> {
    const webpFileName = fileName.replace(/\.(png|jpg|jpeg)$/i, '.webp');
    const key = storyId ? `story_${storyId}/${webpFileName}` : webpFileName;

    const buffer = Buffer.from(base64, 'base64');
    const webpBuffer = await sharp(buffer).webp({ quality: 85 }).toBuffer();

    await this.s3Client.send(
      new PutObjectCommand({
        Bucket: this.r2BucketName,
        Key: key,
        Body: webpBuffer,
        ContentType: 'image/webp',
      }),
    );

    return `${this.r2PublicUrl}/${key}`;
  }
}