import { Injectable, HttpException } from '@nestjs/common';
import Replicate from 'replicate';
import axios from 'axios';
import { OpenAIService } from '../openai/openai.service';
import { R2Service } from '../r2/r2.service';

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

  constructor(
    private readonly openaiService: OpenAIService,
    private readonly r2Service: R2Service,
  ) {
    const replicateToken = process.env.REPLICATE_API_TOKEN;
    if (!replicateToken) {
      throw new Error('❌ REPLICATE_API_TOKEN manquante dans .env');
    }

    this.replicate = new Replicate({
      auth: replicateToken,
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
  async generateImage(prompt: string, baseSeed?: number, pageVariation?: number): Promise<Buffer> {
    const maxRetries = 3;
    let retryCount = 0;

    while (retryCount < 5) { // max 5 tentatives (NSFW + rate limit combinés)
      try {
        console.log('📤 Envoi requête à Replicate (Flux Dev)...');
        console.log(`📝 Prompt: ${prompt.substring(0, 150)}...`);

        // 🎲 Seed pour cohérence
        const retryOffset = retryCount > 0 ? Math.floor(Math.random() * 100000) : 0;
        const finalSeed = baseSeed
          ? baseSeed + (pageVariation || 0) * 100 + retryOffset
          : Math.floor(Math.random() * 1000000);

        console.log(`🎲 Seed: ${finalSeed}`);

        // 🎨 Modèle Flux Dev - Meilleure qualité et fidélité au prompt (~$0.025/image)
        const output = await this.replicate.run(
          "black-forest-labs/flux-dev",
          {
            input: {
              prompt: prompt,
              aspect_ratio: "16:9",
              num_outputs: 1,
              seed: finalSeed,
              output_format: "webp",
              output_quality: 85,
              guidance: 3.5,
              num_inference_steps: 28,
            },
          }
        );

        const imageUrl = Array.isArray(output) ? output[0] : output;

        if (!imageUrl) {
          throw new Error('Aucune image retournée par Replicate');
        }

        console.log('✅ Image générée:', imageUrl);

        // Télécharger l'image depuis l'URL Replicate
        const response = await axios.get(imageUrl, { responseType: 'arraybuffer', timeout: 30000 });

        return Buffer.from(response.data);

      } catch (err: any) {
        const errorMessage = err.message || '';
        const errorStatus = err.response?.status || err.status;

        // 🔄 Gérer erreur 429 (Rate Limit) — max 5 tentatives
        if (errorStatus === 429) {
          retryCount++;
          if (retryCount >= 5) {
            console.error('❌ Rate limit atteint trop de fois (5). Abandon.');
            throw new HttpException('Rate limit Replicate dépassé', 429);
          }
          const retryAfter = err.response?.headers?.['retry-after'] ||
            err.response?.headers?.['ratelimit-reset'] ||
            12;
          const waitTime = Math.max(parseInt(retryAfter) * 1000, 12000); // Min 12s

          console.log(`⏳ Rate limit atteint (${retryCount}/5). Attente de ${waitTime / 1000}s avant retry...`);
          await this.delay(waitTime);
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
  // 🐾 Vérifie si un personnage est un animal (pour posture)
  // ======================================================
  private isAnimalCharacter(character: { name: string; description: string; type?: string }): boolean {
    if (character.type === 'ANIMAL') return true;
    // Fallback: détecter via la description si type non fourni
    return /\b(a real |real animal|quadruped|four legs|paws|animal snout)\b/i.test(character.description);
  }

  // ======================================================
  // 🧹 Supprime les noms de personnages du sceneDescription
  //    pour éviter que l'IA d'image duplique les personnages
  // ======================================================
  private cleanSceneForImagePrompt(sceneDesc: string, characterNames: string[]): string {
    let cleaned = sceneDesc;
    for (const name of characterNames) {
      // Supprimer le nom du personnage (insensible à la casse)
      cleaned = cleaned.replace(new RegExp(`\\b${name}\\b`, 'gi'), '');
    }
    // Nettoyer les espaces multiples et virgules orphelines
    return cleaned.replace(/,\s*,/g, ',').replace(/\s{2,}/g, ' ').trim();
  }

  // ======================================================
  // 🔀 Exécute des tâches avec concurrence limitée
  // ======================================================
  private async mapWithConcurrency<T, R>(items: T[], concurrency: number, fn: (item: T) => Promise<R>): Promise<R[]> {
    const results: R[] = new Array(items.length);
    let index = 0;

    const worker = async () => {
      while (index < items.length) {
        const i = index++;
        results[i] = await fn(items[i]);
      }
    };

    await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => worker()));
    return results;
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
          characterStyle: 'Pixar Disney 3D cartoon style, bold thick outlines, highly saturated flat colors, strong cel shading with sharp highlights, exaggerated expressive facial features, chunky rounded shapes, vibrant pop colors, clean vector-like look, children book illustration, NOT photorealistic, NOT painterly, NOT soft',
          imageStyle: 'bold cartoon illustration for children, thick black outlines, highly saturated primary colors, sharp cel shading, strong contrast, flat graphic shapes, graphic novel clarity, bright cheerful lighting, NOT photorealistic, NOT realistic, NOT soft edges, NOT watercolor',
        };
      case 'WATERCOLOR':
        return {
          characterStyle: 'traditional hand-painted watercolor style, visible wet brushstrokes, blooming ink edges, soft bleeding colors, no outlines, paper texture visible, muted earthy tones with subtle washes, impressionistic and painterly, children book illustration, NOT photorealistic, NOT cartoon outlines, NOT flat colors',
          imageStyle: 'traditional watercolor painting, wet-on-wet technique, visible paper grain, soft bleeding washes, no hard edges, muted palette with gentle color blooms, loose impressionistic brushwork, poetic and dreamy mood, NOT photorealistic, NOT realistic, NOT cartoon, NOT bold outlines',
        };
      case 'MANGA':
        return {
          characterStyle: 'manga/anime art style, clean lines, expressive eyes, Japanese comic book style, vibrant colors, dynamic composition, children book illustration, NOT photorealistic',
          imageStyle: 'manga anime style children book illustration, clean line art, vibrant colors, cel-shaded, NOT photorealistic, NOT realistic',
        };
      default: // UNDEFINED
        return {
          characterStyle: 'children book illustration style, colorful and engaging, NOT photorealistic',
          imageStyle: 'colorful children book illustration, warm and inviting, NOT photorealistic, NOT realistic',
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
    providedCharacters?: { name: string; description: string; type?: string }[],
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
Tu es un illustrateur professionnel de storybooks avec une grande créativité.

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
   - START the description with the species/type (most important for image AI)
   - If HUMAN: START with "a [age label] human ([age] years old), [gender]" then appearance
   - If ANIMAL: START with "a real [species]" then visual details
   - Respect the age implied by the theme (do NOT default to child)
   - Couleurs exactes (pelage/peau, yeux, vêtements)
   - Accessoires distinctifs (chapeau, sac, bijou, etc.)
   - Keep description under 50 words (image AI has token limit)

EXEMPLE pour "un chat" → "a real orange tabby cat, bright emerald green eyes, fluffy white paws, red striped sailor scarf, tiny brown leather backpack with golden buckles, blue captain's hat, orange cream striped tail, white whiskers, pink nose, friendly curious smile"

EXEMPLE pour "un garçon de 10 ans" → "a child human (10 years old), male, light skin, short brown messy hair, bright blue eyes, red hoodie with white stripes, blue jeans, green sneakers, small yellow backpack, cheerful wide smile, freckles on cheeks"

Retourne UNIQUEMENT un JSON :
{
  "name": "Nom créatif unique et mémorable",
  "description": "English description starting with species/type, EXACT colors, key visual details, under 50 words"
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
          description: "a real young fox, bright orange fur, white chest, green explorer's vest, yellow bandana, small brown backpack, large curious emerald eyes, friendly smile, fluffy tail, white-tipped ears"
        }];
      }
    } // ✅ Fin du else (génération de personnage)

    // ✅ Construire les descriptions pour les prompts
    const mainCharacter = charactersData[0]; // Premier personnage
    const secondCharacter = charactersData[1]; // Deuxième personnage (optionnel)

    // ✅ Description combinée pour les prompts d'images
    // On utilise la description COMPLÈTE (incluant la description utilisateur telle quelle)
    const mainImageDesc = mainCharacter.description;
    const secondImageDesc = secondCharacter ? secondCharacter.description : '';

    // 🐾 Renforcement simple anti-anthropomorphisme pour les animaux
    const hasAnimalCharacter = charactersData.some(c => this.isAnimalCharacter(c));
    const animalPostureRule = hasAnimalCharacter ? ', real animal, not anthropomorphic' : '';

    const allCharactersForImage = secondCharacter
      ? `EXACTLY TWO characters, no more, no duplicates: char-A is ${mainImageDesc}, char-B is ${secondImageDesc}${animalPostureRule}, each appears ONCE`
      : `ONE single character only, ${mainImageDesc}${animalPostureRule}, no duplicate, no extra figure`;

    // 🎯 Règles de composition pour les prompts image
    // Les personnages principaux (fournis par l'user) sont au premier plan
    // Les personnages secondaires (mentionnés dans l'histoire) peuvent apparaître mais en retrait
    const compositionRules = 'main characters prominent in the foreground, any secondary story characters can appear but smaller and less detailed';

    // 🎲 Seed fixe pour cohérence du personnage
    const characterSeed = Math.floor(Math.random() * 1000000);
    console.log(`🎲 Character seed: ${characterSeed} (pour cohérence visuelle)`);

    // ✅ Étape 2 : Générer l'histoire avec prompts optimisés
    const storyPrompt = `
<role>You are a professional children's book author creating visually consistent stories.</role>

<language>
⚠️ CRITICAL: ALL "text" fields MUST be in ${language}. Only sceneDescription stays in English.
</language>

<characters>
Main: ${mainCharacter.name}
${secondCharacter ? `Secondary: ${secondCharacter.name}` : ''}
These are the MAIN characters (visual focus). The story MAY include other secondary characters if the theme mentions them (e.g. a hermit, a fairy, a villager). Secondary characters should be described in sceneDescription but with less detail than the main characters.
</characters>

<theme>"${prompt}"</theme>
<target>${numberOfPages} pages for ${ageInstructions.ageRange}</target>

<critical_rules>
1. LANGUAGE: Text in ${language}, under ${ageInstructions.maxChars} chars. ${ageInstructions.vocabulary}. ${ageInstructions.sentenceStructure}.

2. VISUAL CONSISTENCY: Focus the sceneDescription ONLY on the ACTION, ENVIRONMENT, COMPOSITION, and LIGHTING. ⚠️ NEVER include character names in sceneDescription — character visuals are injected separately. FULL BODY visible, NEVER cropped. CHARACTER AGE IS FIXED — their age NEVER changes throughout the story.${secondCharacter ? ` EXACTLY TWO characters in each scene. Each character appears EXACTLY ONCE — NEVER duplicate a character. Refer to them as "char-A" (${mainCharacter.name}) and "char-B" (${secondCharacter.name}). NEVER use "first character" or "second character".` : ' Refer to the character as "the character".'}

3. SCENE MATCHES TEXT: sceneDescription illustrates ONLY what's in "text". Main characters appear ONCE per scene. If the story theme introduces secondary characters (e.g. a hermit, a fairy, a shopkeeper), they CAN appear in the sceneDescription when relevant to the scene. Describe secondary characters briefly (age, clothing, key feature) so the image AI can render them. Main characters remain the visual FOCUS.

4. ZERO REPETITION: Each page = ONE new event. NEVER repeat same action/object across pages. Ask: "Did this already happen? Does this advance the story?"

5. CINEMATIC SCENES: Action verb + 3-5 environment elements + objects + composition + lighting + wide/medium shot (NEVER close-up). 35+ words.

6. STORY STRUCTURE:
   - Pages 1-${Math.ceil(numberOfPages / 4)}: Introduction
   - Pages ${Math.ceil(numberOfPages / 4) + 1}-${Math.ceil(numberOfPages * 3 / 4)}: Adventure with varied obstacles
   - Pages ${Math.ceil(numberOfPages * 3 / 4) + 1}-${numberOfPages}: Resolution with positive message

7. EMOTIONS MATCH: If text says "sad", scene shows sad expression (tearful, drooping). Happy text = smiling. Scared = wide eyes, tense.

8. DIALOGUE RATIO: ⚠️ EXACTLY ${Math.ceil(numberOfPages / 2)} pages out of ${numberOfPages} should have dialogue. The remaining ${numberOfPages - Math.ceil(numberOfPages / 2)} pages MUST be PURE NARRATION with ZERO dialogue (no quotation marks at all). Alternate between narration-only and dialogue pages. When dialogue IS present: use appropriate quotation marks for ${language} (« » for French, " " for English, etc.) FOLLOWED BY speaker attribution in ${language}, on a NEW LINE (use \\n before the opening quote). Add 1-2 onomatopoeia. Convey positive value (friendship, courage, kindness).

9. CONSISTENCY: Same universe throughout. Justified location changes. Consistent color palette/atmosphere.

10. ANIMAL CHARACTERS IN SCENES: If a character is an animal, the sceneDescription MUST use animal-appropriate verbs and body language ONLY: trotting, sniffing, barking, wagging tail, sitting, lying down, running, leaping, nuzzling, pawing. Animals interact with paws, snouts, and tails. NEVER use human gestures for animals: no "hand in paw", no "grinning", no "pointing", no "holding hands". Instead of "walking hand in paw" write "trotting side by side". Instead of "grinning" write "panting happily with tongue out".
</critical_rules>

<forbidden>
❌ INSTANT REJECTION:
- Text not in ${language} or >${ageInstructions.maxChars} chars
- Repeated actions/events across pages
- SceneDescription <35 words
- sceneDescription adding random characters NOT mentioned in the theme or text
- Emotion mismatch between text and scene
- No dialogue anywhere in the story
- Dialogue on EVERY page (must be ~50% narration-only pages)
- Random setting changes
- No positive message
</forbidden>

<output_format>
RETURN ONLY VALID JSON (no markdown, no text before/after):
{
  "pages": [
    {
      "pageNumber": 1,
      "text": "Pure narration in ${language}, NO dialogue here (<${ageInstructions.maxChars} chars).",
      "sceneDescription": "[action verb]ing, [3+ environment elements], [objects], [emotion], [composition], [lighting], [wide shot] (35-50 words, NO character names)"
    },
    {
      "pageNumber": 2,
      "text": "Narration in ${language}.\\n[dialogue in quotes for ${language}] [speaker verb] ${mainCharacter.name}.",
      "sceneDescription": "[action verb]ing, [3+ environment elements], [objects], [emotion], [composition], [lighting], [wide shot] (35-50 words, NO character names)"
    }
  ]
}

⚠️ Page 1 = narration ONLY (no quotes). Page 2 = narration + dialogue. ALTERNATE this pattern.

JSON RULES:
- Use double quotes (") for keys/strings
- Dialogue: use quotation marks appropriate for ${language} followed by speaker attribution in ${language} (+ character name) (with \\n before opening quote)
- Line breaks ONLY allowed before opening quotation mark for dialogue
- NO trailing commas
</output_format>

<verification>
Before sending, check:
☑ Text in ${language}? Each page unique? NO main character names in sceneDescription? 35+ words/scene? Emotions match? ~${Math.ceil(numberOfPages / 2)} dialogue pages with proper quotes and \\n? Positive message? Full body visible? NO repetition? Secondary characters only if mentioned in theme?
</verification>

Generate ${numberOfPages} pages. NO "title" field.`.trim();

    // 🎯 MÉTHODE PRINCIPALE : Utiliser le mode JSON structuré d'OpenAI
    let storyData: any;
    try {
      console.log('🎯 Génération JSON structuré avec OpenAI...');
      storyData = await this.openaiService.generateStructuredJson(storyPrompt, 4000);

      console.log(`\n📊 ========== RÉPONSE OPENAI (JSON STRUCTURÉ) ==========`);
      console.log(`📊 Pages reçues: ${storyData.pages?.length || 0}`);

      // ✅ Validation de la structure
      if (!storyData.pages || !Array.isArray(storyData.pages) || storyData.pages.length === 0) {
        console.error('❌ Structure JSON invalide: pages manquantes ou vides');
        throw new Error('Structure JSON invalide: pages manquantes ou vides');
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
          // Créer une page de secours via un prompt simple
          let fallbackText: string;
          try {
            fallbackText = await this.generateText(
              `Write ONE short sentence (max ${ageInstructions.maxChars} chars) in ${language} for a storybook. Character: ${mainCharacter.name}. ${isLastPage ? 'This is the happy ending.' : 'The adventure continues.'} Return ONLY the sentence.`,
              200,
            );
            fallbackText = fallbackText.trim().replace(/^["']|["']$/g, '');
          } catch {
            fallbackText = `${mainCharacter.name}...`;
          }
          const fallbackPage = {
            pageNumber: i,
            text: fallbackText,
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

    // ✅ Étape 3 : Générer les images (3 en parallèle max)
    console.log(`\n🎨 ========== GÉNÉRATION DES ${validPages.length} IMAGES (3 EN PARALLÈLE) ==========`);

    // Noms des personnages à nettoyer des sceneDescriptions
    const characterNames = charactersData.map(c => c.name);

    // 🔍 LOG: Descriptions des personnages envoyées à Replicate
    console.log(`\n🔍 ========== CHARACTER DESCRIPTIONS POUR REPLICATE ==========`);
    console.log(`🔍 allCharactersForImage: ${allCharactersForImage}`);
    charactersData.forEach((c, i) => console.log(`🔍 Personnage ${i + 1} (${c.name}): ${c.description}`));
    console.log(`🔍 =============================================================\n`);

    const generatedPages = await this.mapWithConcurrency(validPages, 3, async (page: any) => {
      // Nettoyer les noms de personnages du sceneDescription pour éviter duplication par l'IA d'image
      const cleanedScene = this.cleanSceneForImagePrompt(page.sceneDescription, characterNames);
      // 📷 Dernière page = face caméra, autres pages = en action
      const isLastPage = page.pageNumber === numberOfPages;
      const cameraDirection = isLastPage
        ? 'characters facing the viewer, looking at camera'
        : 'characters in action, not looking at camera';
      const imagePrompt = `${styleInstructions.imageStyle}, full body wide shot, ${allCharactersForImage}, ${cleanedScene}, ${cameraDirection}, ${compositionRules}, NO duplicate characters, NO extra figures, STRICT character count`;

      // 🔍 LOG: Prompt image complet envoyé à Replicate
      console.log(`\n🔍 ===== PAGE ${page.pageNumber} — PROMPT IMAGE =====`);
      console.log(`🔍 sceneDescription brute: ${page.sceneDescription}`);
      console.log(`🔍 sceneDescription nettoyée: ${cleanedScene}`);
      console.log(`🔍 PROMPT FINAL: ${imagePrompt}`);
      console.log(`🔍 =====================================\n`);

      console.log(`🖼️ Lancement génération image page ${page.pageNumber}/${validPages.length}...`);

      const buffer = await this.generateImage(imagePrompt, characterSeed, page.pageNumber);
      const imageUrl = await this.saveImage(buffer, `page_${page.pageNumber}.png`, storyId);
      console.log(`✅ Page ${page.pageNumber} image générée`);

      return {
        page: page.pageNumber,
        text: page.text.trim(),
        imagePrompt,
        imageUrl,
      };
    });

    // Trier par numéro de page et ajouter au résultat
    generatedPages
      .sort((a, b) => a.page - b.page)
      .forEach(p => pages.push(p));

    console.log(`✅ ${pages.length}/${validPages.length} pages générées en parallèle`);

    // ✅ Étape 4+5 : Générer COUVERTURE + TEASER en parallèle
    const finalTitle = userTitle || 'Story';

    const coverPrompt = `${styleInstructions.imageStyle}, upper body portrait, ${allCharactersForImage}, facing the viewer, looking at camera, friendly happy expression, centered framing, characters close together, colorful background, vibrant warm lighting, ${compositionRules}, ${styleInstructions.imageStyle}`;

    console.log(`\n🔍 ===== COVER — PROMPT IMAGE =====`);
    console.log(`🔍 COVER PROMPT: ${coverPrompt}`);
    console.log(`🔍 =====================================\n`);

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
        .then(buffer => this.saveImage(buffer, 'cover.png', storyId)),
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
6. CONSISTENCY: The character keeps the same appearance AND AGE throughout. A baby stays a baby, a child stays a child, an adult stays an adult — age NEVER changes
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
        const textPrompt = `Write ONLY the text (no page number) for page ${i} of ${numberOfPages} of a storybook (${ageInstructions.ageRange}) with ${characterData.name}.
Theme: "${prompt}".
Maximum ${ageInstructions.maxChars} characters. ${ageInstructions.vocabulary} Unique and different action.
⚠️ LANGUAGE: Write in ${language} ONLY.`;
        const text = await this.generateText(textPrompt);
        pageTexts.push(text.trim());
      }
    }

    // 🎬 Étape 1 : Générer les descriptions de scènes (séquentiel pour cohérence narrative)
    const usedActions = new Set<string>();
    const sceneData: { pageNum: number; text: string; imgPrompt: string }[] = [];

    for (let i = 1; i <= numberOfPages; i++) {
      const text = pageTexts[i - 1] || `Page ${i} de l'histoire`;

      const scenePrompt = `You are creating page ${i}/${numberOfPages} of a storybook.

CHARACTER: ${characterData.name} (${characterData.description})
PAGE TEXT TO ILLUSTRATE: "${text}"

🎯 CREATE A SCENE DESCRIPTION THAT MATCHES EXACTLY THE TEXT ABOVE:

CRITICAL RULES:
1. ILLUSTRATE EXACTLY what the text says - nothing more, nothing less
2. ${characterData.name} is the MAIN focus in the FOREGROUND
3. If the text mentions secondary characters (e.g. a hermit, a fairy), include them in the scene but smaller and less detailed than the main character
4. DO NOT add random characters not mentioned in the text
5. The scene must be a VISUAL TRANSLATION of the text
6. Include environment details but only those that fit the text context
7. MINIMUM 35 WORDS
8. ANATOMY: The character's anatomy must match their description exactly as provided

${usedActions.size > 0 ? `ALREADY USED ACTIONS (DO NOT REUSE): ${Array.from(usedActions).join(', ')}` : ''}

9. ⚠️ DO NOT include the character's name in the output — describe actions without naming the character

OUTPUT FORMAT:
[action from the text], [environment matching text context], [objects mentioned or implied], [composition], [atmosphere]`;

      const sceneDescription = await this.generateText(scenePrompt);

      const actionMatch = sceneDescription.match(/\b(discover|climb|build|swim|fly|dig|paint|dance|jump|explore|read|draw|cook|celebrate|learn|share|step|reach|hold|walk|stand|look|run|sit)ing?\b/i);
      if (actionMatch) {
        usedActions.add(actionMatch[1].toLowerCase());
      }

      // Nettoyer le nom du personnage de la sceneDescription pour éviter duplication
      const cleanedScene = this.cleanSceneForImagePrompt(sceneDescription, [characterData.name]);
      const isAnimal = this.isAnimalCharacter(characterData);
      const animalRule = isAnimal ? ', real animal, not anthropomorphic' : '';
      // 📷 Dernière page = face caméra, autres pages = en action
      const isLastPage = i === numberOfPages;
      const cameraDir = isLastPage
        ? 'character facing the viewer, looking at camera'
        : 'character in action, not looking at camera';
      const imgPrompt = `${style.imageStyle}, full body wide shot, main character prominent in the foreground: ${characterData.description}${animalRule}, ${cleanedScene}, ${cameraDir}, main character as visual focus, secondary story characters can appear but smaller and less detailed, ${style.imageStyle}`;

      sceneData.push({ pageNum: i, text, imgPrompt });
    }

    // 🎨 Étape 2 : Générer toutes les images (3 en parallèle max)
    console.log(`\n🎨 ========== GÉNÉRATION DES ${sceneData.length} IMAGES (3 EN PARALLÈLE) ==========`);

    const generatedPages = await this.mapWithConcurrency(sceneData, 3, async ({ pageNum, text, imgPrompt }) => {
      console.log(`🖼️ Lancement génération image page ${pageNum}/${numberOfPages}...`);

      const buffer = await this.generateImage(imgPrompt, characterSeed, pageNum);
      const imageUrl = await this.saveImage(buffer, `page_${pageNum}.png`, storyId);
      console.log(`✅ Page ${pageNum} image générée`);
      return { page: pageNum, text: text.trim(), imagePrompt: imgPrompt, imageUrl };
    });
    generatedPages.sort((a, b) => a.page - b.page).forEach(p => pages.push(p));

    console.log(`✅ ${pages.length}/${numberOfPages} pages générées en parallèle`);

    const finalTitle = userTitle || `${characterData.name}'s Story`;

    const isAnimalCover = this.isAnimalCharacter(characterData);
    const animalCoverRule = isAnimalCover ? ', real animal, not anthropomorphic' : '';
    const coverPrompt = `${style.imageStyle}, upper body portrait, main character prominent in the foreground: ${characterData.description}${animalCoverRule}, facing the viewer, looking at camera, friendly happy expression, centered framing, colorful background, vibrant warm lighting, ${style.imageStyle}`;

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
        .then(buffer => this.saveImage(buffer, 'cover.png', storyId)),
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
  private async saveImage(buffer: Buffer, fileName: string, storyId?: number): Promise<string> {
    const webpFileName = fileName.replace(/\.(png|jpg|jpeg)$/i, '.webp');
    const key = storyId ? `story_${storyId}/${webpFileName}` : webpFileName;

    return this.r2Service.upload(key, buffer, 'image/webp');
  }
}