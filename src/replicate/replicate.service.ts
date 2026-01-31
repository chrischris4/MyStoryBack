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
              negative_prompt: "ugly, blurry, poor quality, distorted, deformed, duplicate, watermark, signature, text, words, low resolution, pixelated, nsfw, adult content, inappropriate, multiple characters, crowd, group of people, extra characters, additional animals, random animals, birds, butterflies, insects, other people, bystanders, background characters, second character, third character, extra person, extra animal",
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
  async generateStory(
    prompt: string,
    numberOfPages: number,
    storyId?: number,
    style?: string,
    userTitle?: string,
    language: string = 'french',
    providedCharacter?: { name: string; description: string }, // ✅ Personnage fourni
  ): Promise<StoryResult> {
    // 🔍 LOG DÉTAILLÉ : Début de génération
    console.log('\n' + '='.repeat(80));
    console.log('🚀 DÉBUT GÉNÉRATION HISTOIRE');
    console.log('='.repeat(80));
    console.log(`📝 PROMPT UTILISATEUR ORIGINAL: "${prompt}"`);
    console.log(`📕 TITRE FOURNI: ${userTitle || 'Non spécifié'}`);
    console.log(`🎨 STYLE DEMANDÉ: ${style || 'UNDEFINED'}`);
    console.log(`📄 NOMBRE DE PAGES: ${numberOfPages}`);
    console.log(`🌍 LANGUE: ${language}`);
    if (providedCharacter) {
      console.log(`👤 PERSONNAGE FOURNI:`);
      console.log(`   - Nom: ${providedCharacter.name}`);
      console.log(`   - Description: ${providedCharacter.description}`);
    }
    console.log('='.repeat(80) + '\n');

    // 🎨 Obtenir les instructions de style
    const styleInstructions = this.getStyleInstructions(style);

    let characterData: any;

    // ✅ Si un personnage est fourni, on l'utilise directement
    if (providedCharacter) {
      characterData = providedCharacter;
      console.log('👤 Personnage fourni par l\'utilisateur:', characterData.name);
      console.log('🎨 Description:', characterData.description);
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

      try {
        const cleanJson = characterJson.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
        characterData = JSON.parse(cleanJson);
        console.log('👤 Personnage généré:', characterData.name);
        console.log('🎨 Description:', characterData.description);
      } catch (err) {
        console.warn('⚠️ Erreur parsing character. Utilisation description par défaut enrichie.');
        characterData = {
          name: "Léo",
          description: "a cheerful young fox with bright orange fur and white chest, wearing a green explorer's vest with multiple pockets, a yellow bandana around the neck, carrying a small brown backpack, with large curious emerald eyes and a friendly smile, medium-sized with a fluffy tail, distinctive white-tipped ears, children's book illustration style"
        };
      }
    } // ✅ Fin du else (génération de personnage)

    // 🔍 LOG DÉTAILLÉ : Personnage final utilisé
    console.log('\n' + '='.repeat(80));
    console.log('👤 PERSONNAGE FINAL UTILISÉ POUR L\'HISTOIRE:');
    console.log('='.repeat(80));
    console.log(`   NOM: ${characterData.name}`);
    console.log(`   DESCRIPTION COMPLÈTE:`);
    console.log(`   ${characterData.description}`);
    console.log('='.repeat(80) + '\n');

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

<character>
Name: ${characterData.name}
Fixed physical description: ${characterData.description}
⚠️ THIS DESCRIPTION NEVER CHANGES - Repeat it exactly in each sceneDescription
</character>

<theme>"${prompt}"</theme>

<target>${numberOfPages} pages for children ages 3-8</target>

<critical_rules>
🔴 RULE #1: LANGUAGE - ALL TEXT IN ${language.toUpperCase()}
- The "text" field on EVERY page MUST be written in ${language}
- The "title" MUST be written in ${language}
- ONLY sceneDescription stays in English

🔴 RULE #2: ABSOLUTE VISUAL CONSISTENCY
- ${characterData.name} keeps the appearance described above on EVERY page
- In each sceneDescription, INCLUDE: "the character ${characterData.name} with ${characterData.description.split(',')[0]}"
- No change in clothing, colors, accessories from start to finish

🔴 RULE #3: SCENE MUST MATCH TEXT EXACTLY (CRITICAL!)
- The sceneDescription MUST illustrate EXACTLY what is written in the "text" field
- If the text says "${characterData.name} finds a key", the scene MUST show ${characterData.name} finding a key
- DO NOT add characters, animals, or people that are NOT mentioned in the text
- DO NOT add random elements (birds, butterflies, other animals) unless the text mentions them
- The sceneDescription is a VISUAL TRANSLATION of the text - nothing more, nothing less
- ONLY ${characterData.name} appears in the scene UNLESS the text explicitly mentions other characters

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

🔴 RULE #6: SELLABLE AND CAPTIVATING NARRATIVE STRUCTURE
Pages 1-${Math.ceil(numberOfPages/4)}: Captivating initial situation + endearing character presentation
Pages ${Math.ceil(numberOfPages/4)+1}-${Math.ceil(numberOfPages*3/4)}: Thrilling adventure + varied twists + overcome obstacles
Pages ${Math.ceil(numberOfPages*3/4)+1}-${numberOfPages}: Satisfying resolution + positive message + memorable emotion
→ Must be a complete story that parents will want to buy and reread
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
- Text > 100 characters
- No clear narrative progression (beginning/middle/end)
- SceneDescription shows characters NOT mentioned in the text (random animals, people, creatures)
- SceneDescription does not match what the text describes
</forbidden>

<examples>
✅ EXCELLENT EXAMPLE - Page 1 (text MUST be in ${language}):
{
  "text": "[Short engaging text in ${language} describing the action]",
  "sceneDescription": "The character ${characterData.name} with ${characterData.description.split(',')[0]} is carefully stepping into a mysterious cave entrance, holding a glowing golden lantern in the right paw, surrounded by moss-covered boulders and hanging emerald vines, with sparkling amethyst crystals embedded in the rocky cave walls, warm shafts of afternoon sunlight filtering through the entrance creating dramatic shadows, wide shot showing the character against the towering cave opening, atmosphere of adventure and wonder"
}

✅ EXCELLENT EXAMPLE - Page 2 (text MUST be in ${language}):
{
  "text": "[Short engaging text in ${language} describing the action]",
  "sceneDescription": "The character ${characterData.name} with ${characterData.description.split(',')[0]} is climbing up ancient stone steps carved into the cave wall, reaching toward a glowing treasure chest on a high ledge, backpack bouncing on shoulders, surrounded by underground waterfalls cascading down crystalline rocks, bioluminescent mushrooms providing blue-green ambient light, rope and climbing gear visible, medium-wide shot from below showing the vertical ascent, atmosphere of excitement and challenge"
}

❌ BAD EXAMPLE:
{
  "text": "Text in wrong language or too vague",
  "sceneDescription": "The character walking in a forest" // ❌ Too vague, not detailed enough, repetitive action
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
  "title": "Creative catchy title in ${language}",
  "pages": [
    {
      "pageNumber": 1,
      "text": "Text in ${language} under 100 characters",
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
☑ Is each action unique?
☑ Does each sceneDescription contain "${characterData.name} with ${characterData.description.split(',')[0]}"?
☑ Does each scene have a rich environment (3+ elements)?
☑ No facial portrait alone?
☑ Clear narrative progression?
</verification>

Now generate the ${numberOfPages} pages respecting ALL these rules. REMEMBER: text and title MUST be in ${language}.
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
        return this.generateSimpleStory(prompt, numberOfPages, characterData, characterSeed, storyId, styleInstructions, userTitle, language);
      }
    }

    const pages: StoryPage[] = [];

    // 🧹 Normaliser et valider les pages avant traitement
    const validPages = storyData.pages
      .map((page: any) => {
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

          return normalized;
        }
        return page;
      })
      .filter((page: any) => {
        // Vérifier que la page a toutes les propriétés requises
        if (!page || typeof page !== 'object') {
          console.warn('⚠️ Page invalide (non objet):', page);
          return false;
        }
        if (!page.pageNumber || (typeof page.pageNumber !== 'number' && isNaN(parseInt(page.pageNumber)))) {
          console.warn('⚠️ Page avec pageNumber invalide:', page);
          return false;
        }
        // Convertir en nombre si c'est une string
        page.pageNumber = typeof page.pageNumber === 'number' ? page.pageNumber : parseInt(page.pageNumber);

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

    // 🔍 LOG DÉTAILLÉ : Afficher toutes les pages générées par l'IA
    console.log('\n' + '='.repeat(80));
    console.log('📋 CONTENU DES PAGES GÉNÉRÉES PAR L\'IA:');
    console.log('='.repeat(80));
    for (const p of validPages) {
      console.log(`\n📄 PAGE ${p.pageNumber}:`);
      console.log(`   📝 TEXT: "${p.text}"`);
      console.log(`   🎬 SCENE: "${p.sceneDescription?.substring(0, 200)}..."`);
    }
    console.log('='.repeat(80) + '\n');

    // ✅ Étape 3 : Générer les images avec cohérence (seed varié par page)
    for (const page of validPages) {
      // 🎯 PROMPT OPTIMISÉ POUR SDXL - Descriptif, pas instructif
      // SDXL ne comprend pas "DO NOT" - il faut décrire CE QUI DOIT ÊTRE PRÉSENT
      const imagePrompt = `${styleInstructions.imageStyle}, single character scene, one character only.

Scene: ${page.sceneDescription}.

Single main character in the scene: ${characterData.name}, ${characterData.description}.

The scene shows exactly: ${page.text}

Style: children's book illustration, whimsical, innocent, cute, highly detailed, warm colors, soft lighting, cozy atmosphere, single character focus, no crowd, isolated character, solo character.`;

      // 🔍 LOG DÉTAILLÉ : Afficher le prompt COMPLET envoyé pour l'image
      console.log('\n' + '-'.repeat(60));
      console.log(`🖼️ GÉNÉRATION IMAGE PAGE ${page.pageNumber}`);
      console.log('-'.repeat(60));
      console.log('📝 TEXTE DE LA PAGE:');
      console.log(`   "${page.text}"`);
      console.log('🎬 SCENE DESCRIPTION (générée par l\'IA texte):');
      console.log(`   "${page.sceneDescription}"`);
      console.log('👤 PERSONNAGE:');
      console.log(`   ${characterData.name} - ${characterData.description.substring(0, 100)}...`);
      console.log('🎨 PROMPT IMAGE ENVOYÉ À REPLICATE (SDXL):');
      console.log(imagePrompt);
      console.log('-'.repeat(60));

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

    // ✅ Étape 5 : Générer le TEASER/DESCRIPTION de l'histoire
    console.log('📝 Génération du teaser...');
    const teaserPrompt = `
Tu es un expert en marketing de livres pour enfants. Crée un TEASER accrocheur pour cette histoire.

TITRE: "${finalTitle}"
PERSONNAGE PRINCIPAL: ${characterData.name}
THÈME: ${prompt}

RÈGLES:
- Écris en ${language}
- Maximum 150 caractères (très court!)
- Donne envie de lire sans spoiler la fin
- Mentionne le personnage principal
- Crée du mystère ou de l'excitation
- Style: accrocheur, adapté aux enfants 3-8 ans

EXEMPLES DE BONS TEASERS:
- "Milo le chat découvre une carte mystérieuse... Où mènera-t-elle?"
- "Quand Luna trouve une étoile tombée du ciel, l'aventure commence!"
- "Un trésor caché, un ami inattendu, et une aventure magique!"

Retourne UNIQUEMENT le teaser, sans guillemets ni explication.
`.trim();

    let description = '';
    try {
      description = await this.generateText(teaserPrompt);
      description = description.trim().replace(/^["']|["']$/g, ''); // Enlever les guillemets éventuels
      console.log(`✅ Teaser généré: ${description}`);
    } catch (err) {
      console.warn('⚠️ Erreur génération teaser, utilisation du thème par défaut');
      description = prompt;
    }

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
    language: string = 'french'
  ): Promise<StoryResult> {
    console.log('\n========================================');
    console.log('🔁 FALLBACK generateSimpleStory - DÉBUT');
    console.log('========================================');
    console.log('📋 Paramètres reçus:');
    console.log(`   - Prompt utilisateur: "${prompt}"`);
    console.log(`   - Nombre de pages: ${numberOfPages}`);
    console.log(`   - storyId: ${storyId}`);
    console.log(`   - Titre: ${userTitle || 'non fourni'}`);
    console.log(`   - Langue: ${language}`);
    console.log('👤 Données personnage:');
    console.log(`   - Nom: ${characterData.name}`);
    console.log(`   - Description: ${characterData.description}`);
    console.log(`   - Seed: ${characterSeed}`);

    const pages: StoryPage[] = [];

    // 🎨 Utiliser le style par défaut si non fourni
    const style = styleInstructions || this.getStyleInstructions();
    console.log(`🎨 Style utilisé: ${style.imageStyle.substring(0, 100)}...`);

    // 🧠 NOUVELLE APPROCHE : Générer TOUTE l'histoire en une seule fois (comme méthode principale)
    // mais sans demander le JSON complet - juste le plan narratif
    const storyPlanPrompt = `You are a professional children's book author.

Main character: ${characterData.name}
Description: ${characterData.description}
Theme: "${prompt}"
Pages: ${numberOfPages}
Language: ${language}

🎯 MISSION: Create a complete story in ${numberOfPages} pages

STRICT RULES:
1. ACTION DIVERSITY: Each page must have a UNIQUE and DIFFERENT action
2. NARRATIVE STRUCTURE: Captivating beginning → Adventure → Satisfying resolution
3. SHORT TEXT: Maximum 100 characters per page
4. CONSISTENCY: The character keeps the same appearance throughout
5. LANGUAGE: ALL text MUST be written in ${language}

List of VARIED actions to use (ALL DIFFERENT):
• Pages 1-2: discover, wake up, leave, prepare, meet
• Middle: climb, build, cook, swim, fly, dig, paint, dance, jump, explore, read, draw, garden
• End: share, celebrate, learn, accomplish, return, sleep

Generate ${numberOfPages} numbered pages with:
- Page X: [short text < 100 characters in ${language}]

Example (adapt to ${language}):
- Page 1: Léo discovers a mysterious cave.
- Page 2: He climbs toward a shiny treasure.
- Page 3: A magical waterfall surprises him.`;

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

      // 🎬 Demander une description de scène UNIQUE basée sur le texte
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

      // Extraire le verbe d'action pour éviter la répétition
      const actionMatch = sceneDescription.match(/\b(discover|climb|build|swim|fly|dig|paint|dance|jump|explore|read|draw|cook|celebrate|learn|share|step|reach|hold|walk|stand|look|run|sit)ing?\b/i);
      if (actionMatch) {
        usedActions.add(actionMatch[1].toLowerCase());
      }

      // ✅ SDXL-friendly prompt: descriptif, pas instructif
      // SDXL ne comprend pas les instructions négatives - utiliser negative_prompt pour les exclusions
      const imgPrompt = `${style.imageStyle}, single character scene, one character only.

Scene: ${sceneDescription}.

Single main character in the scene: ${characterData.name}, ${characterData.description}.

The scene shows exactly: ${text}

Style: children's book illustration, whimsical, innocent, cute, highly detailed, warm colors, soft lighting, cozy atmosphere, single character focus, no crowd, isolated character, solo character.`;

      console.log('\n----------------------------------------');
      console.log(`🖼️ GÉNÉRATION IMAGE PAGE ${i}`);
      console.log('----------------------------------------');
      console.log(`📝 Texte de la page: "${text}"`);
      console.log(`🎬 Description scène: "${sceneDescription}"`);
      console.log(`👤 Personnage: ${characterData.name}`);
      console.log(`🎨 Image prompt complet:`);
      console.log(imgPrompt);
      console.log('----------------------------------------');

      // ✅ Variation par page
      console.log(`🚀 Appel generateImage pour page ${i}...`);
      const base64 = await this.generateImage(imgPrompt, characterSeed, i);
      console.log(`💾 Sauvegarde image page ${i}...`);
      const imageUrl = await this.saveImage(base64, `page_${i}.png`, storyId);

      pages.push({ page: i, text, imagePrompt: imgPrompt, imageUrl });

      console.log(`✅ Page ${i}/${numberOfPages} terminée - URL: ${imageUrl}`);

      // ⏱️ Délai de 12s pour respecter la limite de 6 requêtes/minute de Replicate
      if (i < numberOfPages) {
        console.log(`⏳ Attente de 12 secondes avant la prochaine image...`);
        await this.delay(12000);
      }
    }

    console.log('\n========================================');
    console.log(`📚 TOUTES LES PAGES GÉNÉRÉES (${pages.length}/${numberOfPages})`);
    console.log('========================================');
    pages.forEach((p, idx) => {
      console.log(`Page ${idx + 1}: "${p.text.substring(0, 50)}..." -> ${p.imageUrl}`);
    });

    // ✅ Générer la couverture pour le fallback aussi
    console.log('\n🎨 GÉNÉRATION DE LA COUVERTURE...');
    console.log(`⏳ Attente de 12 secondes avant la génération de la couverture...`);
    await this.delay(12000);

    const finalTitle = userTitle || `Histoire de ${characterData.name}`;
    // ✅ SDXL-friendly cover prompt: descriptif, pas instructif
    const coverPrompt = `${style.imageStyle}, professional children's book cover design, single character portrait, solo character.

Book cover scene: ${characterData.name}, ${characterData.description}, heroic dynamic pose, center of composition.

Title theme: "${finalTitle}"

Style: award-winning children's book cover, eye-catching composition, vibrant colors, magical atmosphere, professional publishing quality, G-rated family-friendly, marketable design, single character focus.`;

    console.log('📋 Cover prompt:');
    console.log(coverPrompt);

    const coverBase64 = await this.generateImage(coverPrompt, characterSeed, 999);
    const coverUrl = await this.saveImage(coverBase64, 'cover.png', storyId);

    console.log(`✅ Couverture sauvegardée: ${coverUrl}`);

    // ✅ Générer le teaser pour le fallback aussi
    console.log('📝 Génération du teaser...');
    const teaserPrompt = `
Crée un TEASER très court (max 150 caractères) pour une histoire pour enfants.
TITRE: "${finalTitle}"
PERSONNAGE: ${characterData.name}
THÈME: ${prompt}

Écris en ${language}. Donne envie de lire sans spoiler. Style accrocheur pour enfants 3-8 ans.
Retourne UNIQUEMENT le teaser.
`.trim();

    let description = '';
    try {
      description = await this.generateText(teaserPrompt);
      description = description.trim().replace(/^["']|["']$/g, '');
      console.log(`✅ Teaser généré: ${description}`);
    } catch (err) {
      console.warn('⚠️ Erreur génération teaser');
      description = prompt;
    }

    console.log('\n========================================');
    console.log('🔁 FALLBACK generateSimpleStory - FIN');
    console.log('========================================');
    console.log(`📖 Titre: ${finalTitle}`);
    console.log(`📝 Teaser: ${description}`);
    console.log(`🖼️ Couverture: ${coverUrl}`);
    console.log(`📚 Nombre de pages: ${pages.length}`);
    console.log('========================================\n');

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