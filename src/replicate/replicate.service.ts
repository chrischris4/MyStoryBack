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
  description?: string; // Teaser/résumé court de l'histoire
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
    const maxRetries = 3;
    let retryCount = 0;

    while (retryCount < maxRetries) {
      try {
        console.log('📤 Envoi requête à Replicate (Flux Schnell)...');
        console.log(`📝 Prompt: ${prompt.substring(0, 150)}...`);

        // 🎲 Seed pour cohérence
        const retryOffset = retryCount > 0 ? Math.floor(Math.random() * 100000) : 0;
        const finalSeed = baseSeed
          ? baseSeed + (pageVariation || 0) * 100 + retryOffset
          : Math.floor(Math.random() * 1000000);

        console.log(`🎲 Seed: ${finalSeed}`);

        // 🎨 Modèle Flux Schnell - Rapide et économique ($0.003/image)
        const output = await this.replicate.run(
          "black-forest-labs/flux-schnell",
          {
            input: {
              prompt: prompt,
              aspect_ratio: "16:9",
              num_outputs: 1,
              seed: finalSeed,
              output_format: "png",
              output_quality: 90,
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
    console.log(`\n🔧 ========== PARSING JSON ==========`);
    console.log(`🔧 Taille du JSON brut: ${jsonString.length} caractères`);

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

      // 3.5 FIX: Réparer les clés malformées avec + au lieu de guillemets
      // Ex: '+PageNumber+': 7 → "pageNumber": 7
      cleaned = cleaned
        .replace(/'\+PageNumber\+'/gi, '"pageNumber"')
        .replace(/'\+Text\+'/gi, '"text"')
        .replace(/'\+SceneDescription\+'/gi, '"sceneDescription"')
        .replace(/'\+pageNumber\+'/gi, '"pageNumber"')
        .replace(/'\+text\+'/gi, '"text"')
        .replace(/'\+sceneDescription\+'/gi, '"sceneDescription"')
        // Variantes avec espaces ou caractères spéciaux
        .replace(/\+PageNumber\+/gi, '"pageNumber"')
        .replace(/\+Text\+/gi, '"text"')
        .replace(/\+SceneDescription\+/gi, '"sceneDescription"')
        // Réparer les clés avec * au lieu de guillemets
        .replace(/\*PageNumber\*/gi, '"pageNumber"')
        .replace(/\*Text\*/gi, '"text"')
        .replace(/\*SceneDescription\*/gi, '"sceneDescription"')
        // Normaliser les clés avec majuscules incorrectes
        .replace(/"PageNumber"/g, '"pageNumber"')
        .replace(/"Text"/g, '"text"')
        .replace(/"SceneDescription"/g, '"sceneDescription"');

      // 4. Première tentative de parsing
      try {
        const parsed = JSON.parse(cleaned);
        console.log(`✅ JSON parsé avec succès (1ère tentative)`);
        console.log(`🔧 Structure: title=${parsed.title ? 'OK' : 'MANQUANT'}, pages=${parsed.pages?.length || 0}`);
        return parsed;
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
          const parsed = JSON.parse(cleaned);
          console.log(`✅ JSON parsé avec succès (2ème tentative - après réparation guillemets)`);
          console.log(`🔧 Structure: title=${parsed.title ? 'OK' : 'MANQUANT'}, pages=${parsed.pages?.length || 0}`);
          return parsed;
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
                for (let pageStr of pageMatches) {
                  try {
                    // Nettoyer les clés malformées avant de parser
                    pageStr = pageStr
                      .replace(/'\+PageNumber\+'/gi, '"pageNumber"')
                      .replace(/'\+Text\+'/gi, '"text"')
                      .replace(/'\+SceneDescription\+'/gi, '"sceneDescription"')
                      .replace(/\+PageNumber\+/gi, '"pageNumber"')
                      .replace(/\+Text\+/gi, '"text"')
                      .replace(/\+SceneDescription\+/gi, '"sceneDescription"')
                      .replace(/"PageNumber"/g, '"pageNumber"')
                      .replace(/"Text"/g, '"text"')
                      .replace(/"SceneDescription"/g, '"sceneDescription"');

                    const page = JSON.parse(pageStr);
                    pageObjects.push(page);
                  } catch {
                    // Si parsing échoue, essayer d'extraire manuellement les valeurs
                    console.log('⚠️ Tentative extraction manuelle pour page malformée');
                    const pageNumMatch = pageStr.match(/['"]*pageNumber['"]*\s*:\s*(\d+)/i);
                    const textMatch = pageStr.match(/['"]*text['"]*\s*:\s*['"]([^'"]+)['"]/i);
                    const sceneMatch = pageStr.match(/['"]*sceneDescription['"]*\s*:\s*['"]([^'"]+)['"]/i);

                    if (pageNumMatch && textMatch) {
                      pageObjects.push({
                        pageNumber: parseInt(pageNumMatch[1]),
                        text: textMatch[1],
                        sceneDescription: sceneMatch ? sceneMatch[1] : `Scene for page ${pageNumMatch[1]}`
                      });
                    }
                  }
                }
              }

              // Extraire le titre
              const titleMatch = cleaned.match(/"title"\s*:\s*"([^"]*)"/);
              const title = titleMatch ? titleMatch[1] : 'Histoire';

              console.log(`✅ JSON reconstruit manuellement (3ème tentative)`);
              console.log(`🔧 Structure: title=${title}, pages=${pageObjects.length}`);
              return {
                title,
                pages: pageObjects
              };
            }
          } catch (thirdError) {
            console.error('❌ Toutes les tentatives de réparation ont échoué');
            console.error(`❌ Erreur: ${thirdError.message}`);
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
      case 'WATERCOLOR':
        return {
          characterStyle: 'soft watercolor painting style, delicate brushstrokes, gentle color blending, dreamy and ethereal, hand-painted look',
          imageStyle: 'Watercolor illustration, soft and dreamy atmosphere, delicate brushstrokes, pastel colors, gentle color washes, hand-painted aesthetic, whimsical and poetic style, children book illustration',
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
  // 👶 Instructions selon la tranche d'âge
  // ======================================================
  private getAgeInstructions(ageGroup: string): {
    maxChars: number;
    vocabulary: string;
    sentenceStructure: string;
    ageRange: string;
  } {
    switch (ageGroup) {
      case 'TODDLER': // 2-3 ans
        return {
          maxChars: 50,
          vocabulary: 'Use ONLY very simple words (mom, dad, cat, dog, ball, eat, sleep, play). No complex vocabulary.',
          sentenceStructure: 'Use VERY SHORT sentences (3-5 words max). Simple subject-verb structure. Use repetition.',
          ageRange: '2-3 years old toddlers',
        };
      case 'PRESCHOOL': // 4-5 ans
        return {
          maxChars: 80,
          vocabulary: 'Use simple, everyday words. Basic emotions (happy, sad, scared). Simple actions.',
          sentenceStructure: 'Use SHORT sentences (5-8 words). Simple sentence structure. One idea per sentence.',
          ageRange: '4-5 years old preschoolers',
        };
      case 'EARLY_SCHOOL': // 6-7 ans
        return {
          maxChars: 100,
          vocabulary: 'Use enriched vocabulary with some descriptive words. Can include simple adjectives.',
          sentenceStructure: 'Use MEDIUM sentences (8-12 words). Can have compound sentences. More narrative flow.',
          ageRange: '6-7 years old early readers',
        };
      case 'SCHOOL': // 8+ ans
        return {
          maxChars: 120,
          vocabulary: 'Use varied vocabulary with descriptive adjectives and adverbs. Can include some challenging words.',
          sentenceStructure: 'Use LONGER sentences (10-15 words). Complex sentence structures allowed. Rich narrative.',
          ageRange: '8+ years old fluent readers',
        };
      default:
        return {
          maxChars: 80,
          vocabulary: 'Use simple, everyday words.',
          sentenceStructure: 'Use short sentences.',
          ageRange: '4-5 years old',
        };
    }
  }

  // ======================================================
  // 📚 Génère une histoire complète avec cohérence visuelle + couverture
  // ======================================================
  async generateStory(
    prompt: string,
    numberOfPages: number,
    storyId?: number,
    style?: string,
    userTitle?: string,
    language: string = 'french',
    providedCharacters?: { name: string; description: string }[],
    ageGroup: string = 'PRESCHOOL', // ✅ Tranche d'âge cible
  ): Promise<StoryResult> {

    // 🎨 Obtenir les instructions de style
    const styleInstructions = this.getStyleInstructions(style);

    // 👶 Obtenir les instructions selon l'âge
    const ageInstructions = this.getAgeInstructions(ageGroup);

    let charactersData: { name: string; description: string }[] = [];

    // ✅ Si des personnages sont fournis, on utilise leurs descriptions directement
    if (providedCharacters && providedCharacters.length > 0) {
      charactersData = providedCharacters.map(char => ({
        name: char.name,
        description: char.description
      }));
      console.log(`👤 ${charactersData.length} personnage(s) fourni(s): ${charactersData.map(c => c.name).join(', ')}`);
      charactersData.forEach(c => console.log(`🎨 ${c.name}: ${c.description}`));
    } else {
      // ✅ Sinon, on génère un personnage avec l'IA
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
   - Type/espèce précis (HUMAN or ANIMAL - state it clearly at the start of the description)
   - If HUMAN: specify "100% human child, NO animal features, NO tail, NO animal ears, NO fur, NO wings" + two hands, two arms, two legs, normal human ears
   - If ANIMAL: specify the exact animal species and its natural anatomy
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

      try {
        const cleanJson = characterJson.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
        const generatedCharacter = JSON.parse(cleanJson);
        charactersData = [generatedCharacter];
        console.log('👤 Personnage généré:', generatedCharacter.name);
        console.log('🎨 Description:', generatedCharacter.description);
      } catch (err) {
        console.warn('⚠️ Erreur parsing character. Utilisation description par défaut enrichie.');
        charactersData = [{
          name: "Léo",
          description: "a cheerful young fox with bright orange fur and white chest, wearing a green explorer's vest with multiple pockets, a yellow bandana around the neck, carrying a small brown backpack, with large curious emerald eyes and a friendly smile, medium-sized with a fluffy tail, distinctive white-tipped ears, children's book illustration style"
        }];
      }
    } // ✅ Fin du else (génération de personnage)

    // ✅ Construire les descriptions pour les prompts
    const characterNames = charactersData.map(c => c.name).join(' and ');
    const characterDescriptions = charactersData.map(c => `${c.name}: ${c.description}`).join('\n');
    const mainCharacter = charactersData[0]; // Premier personnage
    const secondCharacter = charactersData[1]; // Deuxième personnage (optionnel)

    // ✅ Description combinée pour les prompts d'images
    const allCharactersForImage = secondCharacter
      ? `${mainCharacter.name} who is ${mainCharacter.description}, together with ${secondCharacter.name} who is ${secondCharacter.description}`
      : `${mainCharacter.name} who is ${mainCharacter.description}`;

    // 🎲 Seed fixe pour cohérence du personnage
    const characterSeed = Math.floor(Math.random() * 1000000);
    console.log(`🎲 Character seed: ${characterSeed} (pour cohérence visuelle)`);

    // ✅ Étape 2 : Générer l'histoire avec prompts optimisés
    const storyPrompt = `
<role>You are a professional award-winning children's book author, specialized in creating captivating stories with perfect visual consistency.</role>

<language>
⚠️⚠️⚠️ CRITICAL LANGUAGE REQUIREMENT ⚠️⚠️⚠️
ALL story text ("text" field) and title MUST be written in: ${language}
This is MANDATORY - any text not in ${language} will be REJECTED.
The sceneDescription field must remain in English (for image generation).
</language>

<characters>
${charactersData.length > 1 ? `Main characters: ${characterNames}` : `Main character: ${mainCharacter.name}`}
${characterDescriptions}
⚠️ THESE DESCRIPTIONS NEVER CHANGE - Repeat them exactly in each sceneDescription when the character appears
</characters>

<theme>"${prompt}"</theme>

<target>${numberOfPages} pages for ${ageInstructions.ageRange}</target>

<age_appropriate_writing>
⚠️ CRITICAL - ADAPT TEXT FOR ${ageInstructions.ageRange.toUpperCase()}:
- VOCABULARY: ${ageInstructions.vocabulary}
- SENTENCES: ${ageInstructions.sentenceStructure}
- MAX CHARACTERS PER PAGE: ${ageInstructions.maxChars} characters (STRICT LIMIT)
- DIALOGUE: Include character dialogue on at least 2-3 pages (use single quotes: 'Hello!'). Dialogue makes stories engaging and alive for children.
- ONOMATOPOEIA: Use fun sound words when appropriate (Splash! Boom! Crack! Whoosh! Poof! Miam!). Children LOVE sound effects — use at least 1-2 across the story.
- RHYTHM: Vary between narration, dialogue, and action. Do NOT write ${numberOfPages} pages of pure narration.
</age_appropriate_writing>

<critical_rules>
🔴 RULE #1: LANGUAGE - ALL TEXT IN ${language.toUpperCase()}
- The "text" field on EVERY page MUST be written in ${language}
- The "title" MUST be written in ${language}
- ONLY sceneDescription stays in English
- Text must be under ${ageInstructions.maxChars} characters

🔴 RULE #2: ABSOLUTE VISUAL CONSISTENCY & ANATOMICAL ACCURACY
- ${mainCharacter.name} keeps the appearance described above on EVERY page
${secondCharacter ? `- ${secondCharacter.name} keeps the appearance described above on EVERY page` : ''}
- In each sceneDescription, INCLUDE the FULL description of each character present
- For ${mainCharacter.name}: "${mainCharacter.description}"
${secondCharacter ? `- For ${secondCharacter.name}: "${secondCharacter.description}"` : ''}
- No change in clothing, colors, accessories from start to finish
- Each character is UNIQUE and appears ONLY ONCE per scene - NEVER duplicate a character in the same image
- In the sceneDescription, mention each character by name EXACTLY ONCE to avoid the AI drawing them multiple times
- ANATOMICAL ACCURACY: Characters must have correct anatomy - two hands, two arms, two legs, complete body
- HUMAN characters must look 100% HUMAN: NO animal ears, NO tail, NO fur, NO wings, NO claws, NO snout
- ANIMAL characters must look like their species: correct number of legs, tail, ears matching the animal type
- Always describe the character as FULL BODY in the scene (not cropped, not partial)

🔴 RULE #3: SCENE MUST MATCH TEXT EXACTLY (CRITICAL!)
- The sceneDescription MUST illustrate EXACTLY what is written in the "text" field
- If the text says "${mainCharacter.name} finds a key", the scene MUST show ${mainCharacter.name} finding a key
- DO NOT add characters, animals, or people that are NOT mentioned in the text
- DO NOT add random elements (birds, butterflies, other animals) unless the text mentions them
- The sceneDescription is a VISUAL TRANSLATION of the text - nothing more, nothing less
- ONLY ${mainCharacter.name} appears in the scene UNLESS the text explicitly mentions other characters
- NEVER show the same character twice in one scene - each character appears ONLY ONCE per image

🔴 RULE #4: ACTION DIVERSITY (ZERO REPETITION)
BEFORE creating each page, verify the action is UNIQUE:
- Make a mental list of actions already used
- Choose a DIFFERENT action for the new page

List of VARIED actions (use them all differently):
• Pages 1-2: discover, wake up, start, leave, prepare
• Middle: climb, build, cook, swim, fly, dig, paint, dance, sing, jump, hide-and-seek, explore, read, draw, garden
• End: share, celebrate, learn, accomplish, return, sleep

🔴 RULE #5: CINEMATIC SCENES (NO PORTRAITS)
Each illustration = FILM FREEZE-FRAME with:
1. Dynamic ACTION of the character (precise verb)
2. Rich ENVIRONMENT (3-5 decor elements minimum)
3. Specific OBJECTS (tools, toys, nature)
4. Spatial COMPOSITION (where is the character in the scene)
5. Visual ATMOSPHERE (light, weather, dominant colors)
6. DISTANCE: wide shot / medium shot (NEVER close-up of face)
7. FULL BODY: The character must be shown from head to toe, complete and intact, with all limbs visible

🔴 RULE #6: SELLABLE AND CAPTIVATING NARRATIVE STRUCTURE
Pages 1-${Math.ceil(numberOfPages / 4)}: Captivating initial situation + endearing character presentation
Pages ${Math.ceil(numberOfPages / 4) + 1}-${Math.ceil(numberOfPages * 3 / 4)}: Thrilling adventure + varied twists + overcome obstacles
Pages ${Math.ceil(numberOfPages * 3 / 4) + 1}-${numberOfPages}: Satisfying resolution + positive message + memorable emotion
→ Must be a complete story that parents will want to buy and reread

🔴 RULE #7: EMOTIONS MUST MATCH BETWEEN TEXT AND SCENE
- If the text says the character is sad, scared, or surprised → the sceneDescription MUST describe the matching FACIAL EXPRESSION
- Happy text → smiling, cheerful expression, bright eyes
- Sad text → tearful eyes, drooping posture, downcast look
- Scared text → wide eyes, tense posture, hiding or stepping back
- Surprised text → wide open mouth, raised eyebrows, startled pose
- Proud/accomplished text → chest puffed out, big smile, confident stance
- NEVER show a smiling character when the text describes sadness or fear

🔴 RULE #8: POSITIVE VALUES AND EDUCATIONAL MESSAGE
- The story MUST convey at least ONE positive value: friendship, courage, sharing, curiosity, kindness, perseverance, self-confidence, respect for nature, or empathy
- The value should emerge NATURALLY through the character's actions (show, don't tell)
- The ending should reinforce the value with a warm, satisfying conclusion
- NO violence, NO scary monsters, NO danger without resolution — this is for young children
- Characters should model good behavior: helping others, being polite, never giving up

🔴 RULE #9: WORLD CONSISTENCY (SAME UNIVERSE)
- The story takes place in ONE coherent universe/setting (forest, city, underwater, space, etc.)
- If the story starts in a magical forest, it stays in or near that forest — no random teleportation
- Location changes MUST be justified by the text (the character walks to, flies to, enters a new room, etc.)
- The COLOR PALETTE and ATMOSPHERE should be consistent across all sceneDescriptions (same time of day, similar lighting unless the story progresses through time)
- Environmental elements introduced early (a big oak tree, a river, a castle) can reappear on later pages for continuity
</critical_rules>

<forbidden>
❌ AUTOMATIC FAILURE IF (story rejected, not sellable):
- Text NOT written in ${language}
- Same action verb repeated twice
- "the character walks/looks/stands" used more than once
- Generic description like "the character in a [place]"
- Facial portrait without environment
- Character changes appearance between pages
- Less than 35 words in a sceneDescription
- Text > ${ageInstructions.maxChars} characters
- No clear narrative progression (beginning/middle/end)
- SceneDescription shows characters NOT mentioned in the text (random animals, people, creatures)
- SceneDescription does not match what the text describes
- Character emotion in sceneDescription does NOT match the emotion in the text (smiling when text says sad)
- Story has NO dialogue at all (at least 2 pages should include character speech)
- Story setting changes randomly without any transition in the text
- Story has no positive message or educational value
</forbidden>

<examples>
✅ EXCELLENT EXAMPLE - Page 1 (narration + onomatopoeia, text in ${language}):
{
  "pageNumber": 1,
  "text": "One sunny morning, little Milo opened his eyes. 'What a beautiful day!' Cric crac! He jumped out of bed.",
  "sceneDescription": "${mainCharacter.name} with ${mainCharacter.description.split(',')[0]}, full body visible from head to toe, stretching arms wide while jumping out of a small cozy wooden bed with a patchwork quilt, sunlight streaming through a round window with yellow curtains, a teddy bear on the pillow, wooden floor with a colorful rug, a shelf with picture books on the wall, cheerful happy expression with bright wide eyes and a big smile, warm golden morning light filling the room, wide shot showing the entire bedroom, atmosphere of joy and excitement"
}

✅ EXCELLENT EXAMPLE - Page 2 (dialogue + emotion, text in ${language}):
{
  "pageNumber": 2,
  "text": "In the forest, a tiny bird was crying. 'Are you okay?' asked Milo softly. The bird had a hurt wing.",
  "sceneDescription": "${mainCharacter.name} with ${mainCharacter.description.split(',')[0]}, full body visible from head to toe, kneeling gently on soft green moss beside a small blue bird with a bandaged wing, concerned and caring facial expression with soft worried eyes and slightly furrowed brows, surrounded by tall oak trees with golden autumn leaves, wild mushrooms growing at the base of tree trunks, dappled sunlight filtering through the canopy, a fallen log nearby covered in ivy, medium-wide shot showing both characters in the forest clearing, atmosphere of tenderness and empathy"
}

❌ BAD EXAMPLES:
{
  "text": "The character walked in the forest.",
  "sceneDescription": "The character walking in a forest"
}
WHY IT'S BAD: text is too vague (no emotion, no dialogue, no action detail), sceneDescription is generic (no environment details, no expression, no atmosphere, under 35 words)

{
  "text": "Milo was very happy and found a treasure.",
  "sceneDescription": "Milo smiling with a treasure in a happy scene with butterflies and birds and a rainbow"
}
WHY IT'S BAD: text has no dialogue/onomatopoeia, sceneDescription adds random elements (butterflies, birds, rainbow) NOT mentioned in the text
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
  "title": "Creative catchy title in ${language}",
  "pages": [
    {
      "pageNumber": 1,
      "text": "Text in ${language} under ${ageInstructions.maxChars} characters",
      "sceneDescription": "Detailed English scene: character identity + specific unique action verb + rich environment (minimum 3 elements) + specific objects + spatial composition + lighting/atmosphere + camera angle (30-50 words minimum)"
    }
  ]
}

JSON SYNTAX RULES (causing 90% of errors):
1. Use ONLY double quotes (") for JSON keys and string delimiters
2. For dialogue in text, you have TWO OPTIONS:
   OPTION A (PREFERRED): Use single quotes
   OPTION B: Escape double quotes with backslash: \\"
3. NO line breaks in string values (use spaces instead)
4. NO trailing comma after last array/object element
5. ALL strings must be on one line
6. REMEMBER: text and title MUST be in ${language}

EXAMPLES of CORRECT text with dialogue (adapt to ${language}):
✅ GOOD (Option A - single quotes): "text": "Character says 'Hello!' and smiles."
✅ GOOD (Option B - escaped): "text": "Character says \\"Hello!\\" and smiles."
❌ BAD (not escaped): "text": "Character says "Hello!" and smiles."

BEFORE SENDING: Ask yourself:
- Does my response start with { ?
- Does my response end with } ?
- Did I use ONLY double quotes?
- Are there NO line breaks in my strings?
</output_format>

<verification>
Before generating, mentally verify:
☑ Is ALL text (title + text fields) written in ${language}?
☑ Is each action unique and different from other pages?
☑ Does each sceneDescription contain "${mainCharacter.name} with ${mainCharacter.description.split(',')[0]}"?
☑ Does each scene have a rich environment (3+ elements)?
☑ No facial portrait alone? Full body visible?
☑ Clear narrative progression (beginning → adventure → resolution)?
☑ Does the character's FACIAL EXPRESSION in the scene match the EMOTION in the text?
☑ Do at least 2-3 pages include dialogue (using single quotes)?
☑ Is the setting/universe consistent across all pages?
☑ Does the story convey a positive value (friendship, courage, kindness...)?
☑ Are there 1-2 onomatopoeia/sound effects in the story?
</verification>

Now generate the ${numberOfPages} pages respecting ALL these rules. REMEMBER: text and title MUST be in ${language}.
`.trim();

    // 🎯 MÉTHODE PRINCIPALE : Utiliser le mode JSON structuré d'OpenAI
    let storyData: any;
    try {
      console.log('🎯 Génération JSON structuré avec OpenAI...');
      storyData = await this.openaiService.generateStructuredJson(storyPrompt, 4000);

      console.log(`\n📊 ========== RÉPONSE OPENAI (JSON STRUCTURÉ) ==========`);
      console.log(`📊 Title reçu: ${storyData.title ? 'OK' : 'MANQUANT'}`);
      console.log(`📊 Pages reçues: ${storyData.pages?.length || 0}`);

      // ✅ Validation de la structure
      if (!storyData.pages || !Array.isArray(storyData.pages) || storyData.pages.length === 0) {
        console.error('❌ Structure JSON invalide: pages manquantes ou vides');
        throw new Error('Structure JSON invalide: pages manquantes ou vides');
      }

      if (!storyData.title || typeof storyData.title !== 'string') {
        console.error('❌ Structure JSON invalide: title manquant');
        throw new Error('Structure JSON invalide: title manquant');
      }

      console.log(`✅ JSON structuré validé: ${storyData.pages.length} pages`);

    } catch (err) {
      console.error('❌ Erreur génération JSON structuré:', err.message);

      // 🔄 FALLBACK : Essayer avec la méthode classique + retry
      console.log('🔄 Fallback: Tentative avec génération texte classique...');

      try {
        const storyJson = await this.generateText(storyPrompt, 4000);
        console.log(`📊 Réponse texte reçue: ${storyJson.length} caractères`);

        // 🧹 Utiliser la méthode de nettoyage avancée qui gère les guillemets dans les dialogues
        storyData = this.cleanAndParseJson(storyJson);

        // ✅ Validation de la structure
        if (!storyData.pages || !Array.isArray(storyData.pages) || storyData.pages.length === 0) {
          console.error('❌ Structure JSON invalide après parsing fallback: pages manquantes ou vides');
          throw new Error('Structure JSON invalide: pages manquantes ou vides');
        }

        console.log(`✅ JSON parsé avec succès (méthode classique): ${storyData.pages.length} pages`);

      } catch (fallbackErr) {
        console.error('❌ Fallback échoué:', fallbackErr.message);
        console.warn('⚠️ Utilisation de generateSimpleStory (qualité améliorée).');
        return this.generateSimpleStory(prompt, numberOfPages, mainCharacter, characterSeed, storyId, styleInstructions, userTitle, language, ageGroup);
      }
    }

    const pages: StoryPage[] = [];

    // 📊 LOG: Nombre de pages reçues du JSON
    console.log(`\n📊 ========== ANALYSE DES PAGES JSON ==========`);
    console.log(`📊 Nombre de pages reçues: ${storyData.pages?.length || 0}`);
    console.log(`📊 Nombre de pages demandées: ${numberOfPages}`);

    // Log détaillé de chaque page brute
    if (storyData.pages && Array.isArray(storyData.pages)) {
      storyData.pages.forEach((page: any, idx: number) => {
        console.log(`📄 Page brute ${idx + 1}: pageNumber=${page?.pageNumber}, text=${page?.text ? `"${page.text.substring(0, 50)}..."` : 'MANQUANT'}, sceneDescription=${page?.sceneDescription ? 'OK' : 'MANQUANT'}`);
      });
    }

    // 🧹 Normaliser et valider les pages avant traitement
    const validPages = storyData.pages
      .map((page: any, index: number) => {
        // Essayer de normaliser les clés malformées
        if (page && typeof page === 'object') {
          const normalized: any = {};

          // Chercher pageNumber dans différentes variantes
          normalized.pageNumber = page.pageNumber || page.PageNumber || page['+PageNumber+'] || page["'PageNumber'"];

          // Chercher text dans différentes variantes
          normalized.text = page.text || page.Text || page['+Text+'] || page["'Text'"];

          // Chercher sceneDescription dans différentes variantes
          normalized.sceneDescription = page.sceneDescription || page.SceneDescription ||
            page['+SceneDescription+'] || page["'SceneDescription'"];

          console.log(`📄 Page ${index + 1} normalisée: pageNumber=${normalized.pageNumber}, text=${normalized.text ? 'OK' : 'MANQUANT'}, sceneDescription=${normalized.sceneDescription ? 'OK' : 'MANQUANT'}`);

          return normalized;
        }
        console.warn(`⚠️ Page ${index + 1} ignorée: non-objet ou null`);
        return page;
      })
      .filter((page: any, filterIndex: number) => {
        // Vérifier que la page a toutes les propriétés requises
        if (!page || typeof page !== 'object') {
          console.warn(`❌ Page index ${filterIndex} REJETÉE: non objet ou null`);
          return false;
        }
        if (!page.pageNumber || (typeof page.pageNumber !== 'number' && isNaN(parseInt(page.pageNumber)))) {
          console.warn(`❌ Page index ${filterIndex} REJETÉE: pageNumber invalide (valeur: ${page.pageNumber})`);
          return false;
        }
        // Convertir en nombre si c'est une string
        page.pageNumber = typeof page.pageNumber === 'number' ? page.pageNumber : parseInt(page.pageNumber);

        if (!page.text || typeof page.text !== 'string') {
          console.warn(`❌ Page index ${filterIndex} (pageNumber: ${page.pageNumber}) REJETÉE: text manquant ou invalide`);
          console.warn(`   Text reçu: ${JSON.stringify(page.text)}`);
          return false;
        }
        if (!page.sceneDescription || typeof page.sceneDescription !== 'string') {
          console.warn(`❌ Page index ${filterIndex} (pageNumber: ${page.pageNumber}) REJETÉE: sceneDescription manquante ou invalide`);
          console.warn(`   SceneDescription reçue: ${JSON.stringify(page.sceneDescription)}`);
          return false;
        }
        console.log(`✅ Page ${page.pageNumber} VALIDÉE`);
        return true;
      })
      .slice(0, numberOfPages); // Limiter au nombre de pages demandé

    // 📊 RÉSUMÉ VALIDATION
    console.log(`\n📊 ========== RÉSUMÉ VALIDATION JSON ==========`);
    console.log(`📊 Pages reçues du JSON: ${storyData.pages?.length || 0}`);
    console.log(`📊 Pages valides après filtrage: ${validPages.length}`);
    console.log(`📊 Pages demandées: ${numberOfPages}`);
    if (validPages.length < numberOfPages) {
      console.warn(`⚠️ ATTENTION: ${numberOfPages - validPages.length} pages manquantes!`);
    }
    console.log(`📊 =============================================\n`);

    // 🔄 RÉCUPÉRATION: Générer les pages manquantes si nécessaire
    if (validPages.length < numberOfPages) {
      console.log(`\n🔄 ========== GÉNÉRATION DES PAGES MANQUANTES ==========`);
      const missingCount = numberOfPages - validPages.length;
      console.log(`🔄 ${missingCount} pages à générer pour compléter l'histoire...`);

      // Récupérer le contexte des pages existantes pour la continuité
      const existingPagesContext = validPages
        .map((p: any) => `Page ${p.pageNumber}: ${p.text}`)
        .join('\n');

      for (let i = validPages.length + 1; i <= numberOfPages; i++) {
        const isLastPage = i === numberOfPages;

        const missingPagePrompt = `
You are continuing a children's story. Generate page ${i} of ${numberOfPages}.

CHARACTER: ${mainCharacter.name} (${mainCharacter.description})
THEME: "${prompt}"
LANGUAGE: ${language}

EXISTING PAGES:
${existingPagesContext}

${isLastPage ? '⚠️ THIS IS THE LAST PAGE - Create a satisfying conclusion!' : ''}

Generate ONLY this JSON for page ${i}:
{
  "pageNumber": ${i},
  "text": "Short text in ${language} (max ${ageInstructions.maxChars} characters)",
  "sceneDescription": "Detailed English scene description (min 35 words) showing ${mainCharacter.name} in action with environment"
}

RULES:
- Text MUST be in ${language}
- sceneDescription MUST be in English
- Action must be DIFFERENT from previous pages
- ${isLastPage ? 'End the story with a positive message' : 'Continue the adventure'}
`.trim();

        try {
          console.log(`🔄 Génération de la page ${i}/${numberOfPages}...`);
          const missingPageJson = await this.generateText(missingPagePrompt, 500);
          const cleanedJson = missingPageJson
            .replace(/```json\n?/g, '')
            .replace(/```\n?/g, '')
            .trim();

          const jsonMatch = cleanedJson.match(/\{[\s\S]*\}/);
          if (jsonMatch) {
            const missingPage = JSON.parse(jsonMatch[0]);

            if (missingPage.text && missingPage.sceneDescription) {
              missingPage.pageNumber = i; // Forcer le bon numéro
              validPages.push(missingPage);
              console.log(`✅ Page ${i} générée avec succès`);
            } else {
              throw new Error('Page incomplète');
            }
          } else {
            throw new Error('JSON non trouvé');
          }
        } catch (err) {
          console.error(`❌ Erreur génération page ${i}:`, err.message);
          // Créer une page de secours
          const fallbackPage = {
            pageNumber: i,
            text: isLastPage
              ? `${mainCharacter.name} rentre à la maison, heureux de sa belle journée.`
              : `${mainCharacter.name} continue son aventure avec enthousiasme.`,
            sceneDescription: isLastPage
              ? `${mainCharacter.name} walking happily toward a cozy home at sunset, warm golden light, peaceful atmosphere, satisfying ending scene, wide shot`
              : `${mainCharacter.name} exploring with excitement, colorful environment, adventure scene, wide shot showing full scene`
          };
          validPages.push(fallbackPage);
          console.log(`⚠️ Page ${i} créée avec fallback`);
        }
      }

      console.log(`✅ Récupération terminée: ${validPages.length}/${numberOfPages} pages`);
      console.log(`🔄 =============================================\n`);
    }

    // ✅ Étape 3 : Générer les images en PARALLÈLE avec Promise.all
    console.log(`\n🎨 ========== GÉNÉRATION DES ${validPages.length} IMAGES (PARALLÈLE) ==========`);

    const imagePromises = validPages.map((page: any) => {
      const imagePrompt = `${styleInstructions.imageStyle}, ${page.sceneDescription}, ${allCharactersForImage}, anatomically correct proportions, complete full body visible, wide shot showing full scene with environment and background, children's book illustration, storybook art, detailed background, detailed environment, high quality, warm colors, soft lighting`;

      console.log(`🖼️ Lancement génération image page ${page.pageNumber}/${validPages.length}...`);

      return this.generateImage(imagePrompt, characterSeed, page.pageNumber)
        .then(base64 => this.saveImage(base64, `page_${page.pageNumber}.png`, storyId))
        .then(imageUrl => {
          console.log(`✅ Page ${page.pageNumber} image générée`);
          return {
            page: page.pageNumber,
            text: page.text,
            imagePrompt,
            imageUrl,
          };
        });
    });

    const generatedPages = await Promise.all(imagePromises);

    // Trier par numéro de page et ajouter au résultat
    generatedPages
      .sort((a, b) => a.page - b.page)
      .forEach(p => pages.push(p));

    console.log(`✅ ${pages.length}/${validPages.length} pages générées en parallèle`);

    // ✅ Étape 4+5 : Générer COUVERTURE + TEASER en parallèle
    const finalTitle = userTitle || storyData.title;

    const coverPrompt = `${styleInstructions.imageStyle}, children's book cover, ${allCharactersForImage}, ${secondCharacter ? 'two characters together' : 'single character portrait'}, friendly happy expression, dynamic adventurous pose, anatomically correct proportions, complete full body visible, centered composition, colorful nature background, professional book cover design, vibrant colors, warm lighting, high quality illustration, empty space at top for title`;

    const teaserPrompt = `
⚠️⚠️⚠️ CRITICAL: You MUST write in ${language.toUpperCase()} language ONLY ⚠️⚠️⚠️

You are a children's book marketing expert. Create a catchy TEASER for this story.

TITLE: "${finalTitle}"
MAIN CHARACTER: ${mainCharacter.name}
THEME: ${prompt}

STRICT RULES:
1. ⚠️ LANGUAGE: Write ONLY in ${language} - this is MANDATORY
2. Maximum 150 characters (very short!)
3. Make readers want to read without spoiling the ending
4. Mention the main character
5. Create mystery or excitement
6. Style: catchy, suitable for children ages 3-8

Return ONLY the teaser text in ${language}, no quotes, no explanation.
`.trim();

    // Lancer couverture + teaser en parallèle
    const [coverUrl, description] = await Promise.all([
      this.generateImage(coverPrompt, characterSeed, 999)
        .then(base64 => this.saveImage(base64, 'cover.png', storyId)),
      this.generateText(teaserPrompt)
        .then(text => {
          const cleaned = text.trim().replace(/^["']|["']$/g, '');
          console.log(`✅ Teaser généré: ${cleaned}`);
          return cleaned;
        })
        .catch(() => {
          console.warn('⚠️ Erreur génération teaser, utilisation du thème par défaut');
          return prompt;
        }),
    ]);

    // 📊 RÉSUMÉ FINAL
    console.log(`\n📊 ========== RÉSUMÉ FINAL GÉNÉRATION ==========`);
    console.log(`📊 Titre: ${finalTitle}`);
    console.log(`📊 Pages demandées: ${numberOfPages}`);
    console.log(`📊 Pages générées avec images: ${pages.length}`);
    console.log(`📊 Couverture: ${coverUrl ? 'OK' : 'MANQUANTE'}`);
    if (pages.length === numberOfPages) {
      console.log(`✅ SUCCÈS: Toutes les ${numberOfPages} pages ont été générées!`);
    } else {
      console.error(`❌ ERREUR: Seulement ${pages.length}/${numberOfPages} pages générées!`);
    }
    console.log(`📊 ==============================================\n`);

    return {
      title: finalTitle,
      description,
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
    userTitle?: string,
    language: string = 'french',
    ageGroup: string = 'PRESCHOOL'
  ): Promise<StoryResult> {

    const pages: StoryPage[] = [];

    // 🎨 Utiliser le style par défaut si non fourni
    const style = styleInstructions || this.getStyleInstructions();

    // 👶 Obtenir les instructions selon l'âge
    const ageInstructions = this.getAgeInstructions(ageGroup);

    // 🧠 NOUVELLE APPROCHE : Générer TOUTE l'histoire en une seule fois (comme méthode principale)
    // mais sans demander le JSON complet - juste le plan narratif
    const storyPlanPrompt = `You are a professional children's book author.

Main character: ${characterData.name}
Description: ${characterData.description}
Theme: "${prompt}"
Pages: ${numberOfPages}
Language: ${language}

🎯 MISSION: Create a complete story in ${numberOfPages} pages for ${ageInstructions.ageRange}

STRICT RULES:
1. ACTION DIVERSITY: Each page must have a UNIQUE and DIFFERENT action
2. NARRATIVE STRUCTURE: Captivating beginning → Adventure → Satisfying resolution
3. TEXT LENGTH: Maximum ${ageInstructions.maxChars} characters per page
4. VOCABULARY: ${ageInstructions.vocabulary}
5. SENTENCES: ${ageInstructions.sentenceStructure}
6. CONSISTENCY: The character keeps the same appearance throughout
7. LANGUAGE: ALL text MUST be written in ${language}

List of VARIED actions to use (ALL DIFFERENT):
• Pages 1-2: discover, wake up, leave, prepare, meet
• Middle: climb, build, cook, swim, fly, dig, paint, dance, jump, explore, read, draw, garden
• End: share, celebrate, learn, accomplish, return, sleep

Generate ${numberOfPages} numbered pages with:
- Page X: [short text < ${ageInstructions.maxChars} characters in ${language}]

Example (adapt to ${language}):
- Page 1: Léo discovers a mysterious cave.
- Page 2: He climbs toward a shiny treasure.
- Page 3: A magical waterfall surprises him.`;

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
        const textPrompt = `Écris UNIQUEMENT le texte (pas de numéro) de la page ${i} sur ${numberOfPages} d'une histoire pour enfants (${ageInstructions.ageRange}) avec ${characterData.name}.
Thème: "${prompt}".
Maximum ${ageInstructions.maxChars} caractères. ${ageInstructions.vocabulary} Action unique et différente.`;
        const text = await this.generateText(textPrompt);
        pageTexts.push(text.trim());
      }
    }

    // 🎬 Étape 1 : Générer les descriptions de scènes (séquentiel pour cohérence narrative)
    const usedActions = new Set<string>();
    const sceneData: { pageNum: number; text: string; imgPrompt: string }[] = [];

    for (let i = 1; i <= numberOfPages; i++) {
      const text = pageTexts[i - 1] || `Page ${i} de l'histoire`;

      const scenePrompt = `You are creating page ${i}/${numberOfPages} of a children's story.

CHARACTER: ${characterData.name} (${characterData.description})
PAGE TEXT TO ILLUSTRATE: "${text}"

🎯 CREATE A SCENE DESCRIPTION THAT MATCHES EXACTLY THE TEXT ABOVE:

CRITICAL RULES:
1. ILLUSTRATE EXACTLY what the text says - nothing more, nothing less
2. ONLY ${characterData.name} appears in the scene UNLESS other characters are mentioned in the text
3. DO NOT add random animals, birds, butterflies, or other creatures not in the text
4. DO NOT add random people or characters not in the text
5. The scene must be a VISUAL TRANSLATION of the text
6. Include environment details but only those that fit the text context
7. MINIMUM 35 WORDS

${usedActions.size > 0 ? `ALREADY USED ACTIONS (DO NOT REUSE): ${Array.from(usedActions).join(', ')}` : ''}

OUTPUT FORMAT:
${characterData.name} [action from the text], [environment matching text context], [objects mentioned or implied], [composition], [atmosphere]`;

      const sceneDescription = await this.generateText(scenePrompt);

      const actionMatch = sceneDescription.match(/\b(discover|climb|build|swim|fly|dig|paint|dance|jump|explore|read|draw|cook|celebrate|learn|share|step|reach|hold|walk|stand|look|run|sit)ing?\b/i);
      if (actionMatch) {
        usedActions.add(actionMatch[1].toLowerCase());
      }

      const imgPrompt = `${style.imageStyle}, ${sceneDescription}, ${characterData.name} who is ${characterData.description}, anatomically correct proportions, complete full body visible, wide shot showing full scene with environment and background, children's book illustration, storybook art, detailed background, detailed environment, high quality, warm colors, soft lighting`;

      sceneData.push({ pageNum: i, text, imgPrompt });
    }

    // 🎨 Étape 2 : Générer toutes les images en PARALLÈLE
    console.log(`\n🎨 ========== GÉNÉRATION DES ${sceneData.length} IMAGES (PARALLÈLE) ==========`);

    const imagePromises = sceneData.map(({ pageNum, text, imgPrompt }) => {
      console.log(`🖼️ Lancement génération image page ${pageNum}/${numberOfPages}...`);

      return this.generateImage(imgPrompt, characterSeed, pageNum)
        .then(base64 => this.saveImage(base64, `page_${pageNum}.png`, storyId))
        .then(imageUrl => {
          console.log(`✅ Page ${pageNum} image générée`);
          return { page: pageNum, text, imagePrompt: imgPrompt, imageUrl };
        });
    });

    const generatedPages = await Promise.all(imagePromises);
    generatedPages.sort((a, b) => a.page - b.page).forEach(p => pages.push(p));

    console.log(`✅ ${pages.length}/${numberOfPages} pages générées en parallèle`);

    const finalTitle = userTitle || `Histoire de ${characterData.name}`;

    const coverPrompt = `${style.imageStyle}, children's book cover, ${characterData.name} who is ${characterData.description}, single character portrait, friendly happy expression, dynamic adventurous pose, anatomically correct proportions, complete full body visible, centered composition, colorful nature background, professional book cover design, vibrant colors, warm lighting, high quality illustration, empty space at top for title`;

    const teaserPrompt = `
⚠️ CRITICAL: Write in ${language.toUpperCase()} language ONLY ⚠️

Create a very short TEASER (max 150 characters) for a children's story.
TITLE: "${finalTitle}"
CHARACTER: ${characterData.name}
THEME: ${prompt}

RULES:
1. Write ONLY in ${language} - MANDATORY
2. Make readers want to read without spoiling
3. Catchy style for children 3-8 years old

Return ONLY the teaser text in ${language}.
`.trim();

    // Lancer couverture + teaser en parallèle
    const [coverUrl, description] = await Promise.all([
      this.generateImage(coverPrompt, characterSeed, 999)
        .then(base64 => this.saveImage(base64, 'cover.png', storyId)),
      this.generateText(teaserPrompt)
        .then(text => {
          const cleaned = text.trim().replace(/^["']|["']$/g, '');
          console.log(`✅ Teaser généré: ${cleaned}`);
          return cleaned;
        })
        .catch(() => {
          console.warn('⚠️ Erreur génération teaser');
          return prompt;
        }),
    ]);

    return {
      title: finalTitle,
      description,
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