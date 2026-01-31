import { Injectable, HttpException } from '@nestjs/common';
import { PredictionServiceClient, protos } from '@google-cloud/aiplatform';
import * as fs from 'fs';
import * as path from 'path';
import axios from 'axios';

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

type UserPromptElements = {
  mainTheme: string;
  settings: string[];        // Décors/lieux mentionnés
  secondaryCharacters: string[]; // Autres personnages
  importantObjects: string[];    // Objets clés
  keyActions: string[];          // Actions spécifiques demandées
  atmosphere: string;            // Ton/ambiance souhaité
  additionalDetails: string[];   // Autres détails importants
};

@Injectable()
export class GeminiService {
  private imageClient: PredictionServiceClient;
  private geminiApiKey: string;
  private baseUrl: string;

  constructor() {
    // Support Railway (env var) ou local (fichier)
    const googleCredentialsJson = process.env.GOOGLE_CREDENTIALS_JSON;

    if (googleCredentialsJson) {
      // Production (Railway) : credentials depuis variable d'environnement
      try {
        const credentials = JSON.parse(googleCredentialsJson);
        this.imageClient = new PredictionServiceClient({ credentials });
        console.log('✅ Google credentials chargés depuis GOOGLE_CREDENTIALS_JSON');
      } catch (err) {
        throw new Error('❌ GOOGLE_CREDENTIALS_JSON invalide (JSON malformé)');
      }
    } else {
      // Local : fichier JSON
      const keyFilePath = path.resolve(__dirname, '../../config/google-vertex.json');
      if (!fs.existsSync(keyFilePath)) {
        throw new Error(`❌ Credentials introuvables: ${keyFilePath} (ou définir GOOGLE_CREDENTIALS_JSON)`);
      }
      this.imageClient = new PredictionServiceClient({ keyFilename: keyFilePath });
      console.log('✅ Google credentials chargés depuis fichier local');
    }

    this.geminiApiKey = process.env.GEMINI_API_KEY || '';
    if (!this.geminiApiKey) {
      throw new Error('❌ GEMINI_API_KEY manquante dans .env');
    }

    this.baseUrl = process.env.BASE_URL || 'http://192.168.1.95:3000';

    console.log('✅ Gemini Service prêt');
    console.log(`📍 Base URL: ${this.baseUrl}`);
  }

  // ======================================================
  // 🔍 0️⃣ Extrait les éléments clés du prompt utilisateur
  // ======================================================
  async extractUserPromptElements(userPrompt: string): Promise<UserPromptElements> {
    const extractionPrompt = `
Tu es un analyseur de prompts expert. Analyse le prompt utilisateur ci-dessous et extrais TOUS les éléments importants mentionnés.

PROMPT UTILISATEUR: "${userPrompt}"

MISSION: Identifie et catégorise CHAQUE détail mentionné par l'utilisateur. Ne néglige RIEN.

Retourne UNIQUEMENT un JSON valide (sans markdown):
{
  "mainTheme": "Le thème principal de l'histoire en une phrase",
  "settings": ["liste des lieux/décors mentionnés ou suggérés"],
  "secondaryCharacters": ["liste des autres personnages mentionnés (animaux, personnes, créatures)"],
  "importantObjects": ["liste des objets spécifiques mentionnés (jouets, outils, véhicules, etc.)"],
  "keyActions": ["liste des actions/événements spécifiques demandés"],
  "atmosphere": "l'ambiance/ton souhaité (joyeux, mystérieux, aventureux, etc.)",
  "additionalDetails": ["tout autre détail important non catégorisé"]
}

RÈGLES:
- Si un élément n'est pas mentionné, retourne un tableau vide [] ou une chaîne vide ""
- Sois exhaustif: chaque mot compte
- Interprète intelligemment: "à la plage" → settings: ["plage", "bord de mer", "sable", "vagues"]
- Enrichis légèrement si logique: "château" → peut impliquer "tours", "pont-levis", "douves"
- Pour les personnages secondaires, inclus tout être vivant mentionné autre que le personnage principal

EXEMPLES:
Prompt: "un chat qui trouve un coffre au trésor dans une grotte avec son ami le hibou"
→ {
  "mainTheme": "Un chat découvre un trésor dans une grotte",
  "settings": ["grotte", "caverne sombre", "rochers"],
  "secondaryCharacters": ["hibou ami du chat"],
  "importantObjects": ["coffre au trésor", "trésor", "pièces d'or"],
  "keyActions": ["trouver le coffre", "explorer la grotte"],
  "atmosphere": "aventureux et mystérieux",
  "additionalDetails": ["amitié entre le chat et le hibou"]
}

Prompt: "une princesse qui apprend à faire du vélo dans le jardin du château pendant l'été"
→ {
  "mainTheme": "Une princesse apprend à faire du vélo",
  "settings": ["jardin du château", "château", "allées fleuries", "pelouse"],
  "secondaryCharacters": [],
  "importantObjects": ["vélo", "couronne de princesse", "robe de princesse"],
  "keyActions": ["apprendre à faire du vélo", "pédaler", "garder l'équilibre"],
  "atmosphere": "joyeux et estival",
  "additionalDetails": ["saison: été", "apprentissage", "détermination"]
}
`.trim();

    try {
      const response = await this.generateText(extractionPrompt);
      const cleanJson = response.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
      const elements = JSON.parse(cleanJson);
      console.log('🔍 Éléments extraits du prompt utilisateur:', JSON.stringify(elements, null, 2));
      return elements;
    } catch (err) {
      console.warn('⚠️ Erreur extraction éléments. Utilisation du prompt brut.');
      return {
        mainTheme: userPrompt,
        settings: [],
        secondaryCharacters: [],
        importantObjects: [],
        keyActions: [],
        atmosphere: '',
        additionalDetails: []
      };
    }
  }

  // ======================================================
  // 🧠 1️⃣ Génère du texte avec Gemini
  // ======================================================
  async generateText(prompt: string): Promise<string> {
    try {
      const url = `https://generativelanguage.googleapis.com/v1/models/gemini-2.0-flash:generateContent?key=${this.geminiApiKey}`;
      const response = await axios.post(url, {
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { maxOutputTokens: 1024, temperature: 0.7 },
      });

      return (
        response.data.candidates?.[0]?.content?.parts?.[0]?.text ||
        'Texte non généré'
      );
    } catch (err) {
      console.error('❌ Erreur Gemini:', err.response?.data || err.message);
      throw new HttpException('Erreur génération texte', 500);
    }
  }

  // ======================================================
  // ⏱️ Délai entre les requêtes
  // ======================================================
  private delay(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  // ======================================================
  // 🎨 2️⃣ Génère une image avec Imagen (avec retry)
  // ======================================================
  async generateImage(prompt: string, retries = 3): Promise<string> {
    for (let attempt = 1; attempt <= retries; attempt++) {
      try {
        // ✅ Nettoie le prompt pour éviter les rejets
        const cleanPrompt = prompt
          .replace(/[éèê]/g, 'e')
          .replace(/[à]/g, 'a')
          .substring(0, 500); // Limite à 500 caractères

        const projectId = 'flun-475902';
        const location = 'us-central1';
        const model = 'imagegeneration@006';
        const endpoint = `projects/${projectId}/locations/${location}/publishers/google/models/${model}`;

        const request: protos.google.cloud.aiplatform.v1.IPredictRequest = {
          endpoint,
          instances: [
            {
              structValue: {
                fields: {
                  prompt: { stringValue: cleanPrompt },
                },
              },
            },
          ],
          parameters: {
            structValue: {
              fields: {
                sampleCount: { numberValue: 1 },
              },
            },
          },
        };

        console.log(`📤 [Tentative ${attempt}/${retries}] Envoi requête Imagen`);
        console.log(`📝 Prompt nettoyé: ${cleanPrompt.substring(0, 100)}...`);

        const [response] = await this.imageClient.predict(request);

        // ✅ Vérifie si des prédictions ont été retournées
        if (!response.predictions || response.predictions.length === 0) {
          console.warn(`⚠️ Tentative ${attempt}/${retries}: Aucune prédiction retournée`);
          
          if (attempt < retries) {
            console.log(`⏳ Attente de ${attempt * 2} secondes avant retry...`);
            await this.delay(attempt * 2000); // Délai croissant : 2s, 4s, 6s
            continue;
          }
          
          throw new Error('Aucune prédiction retournée après plusieurs tentatives');
        }

        const prediction = response.predictions[0] as any;
        let base64Image: string | undefined;

        if (prediction.structValue?.fields) {
          const fields = prediction.structValue.fields;

          if (fields.bytesBase64Encoded?.stringValue) {
            base64Image = fields.bytesBase64Encoded.stringValue;
          } else if (fields.b64_json?.stringValue) {
            base64Image = fields.b64_json.stringValue;
          } else if (fields.image?.structValue?.fields?.bytesBase64Encoded?.stringValue) {
            base64Image = fields.image.structValue.fields.bytesBase64Encoded.stringValue;
          } else {
            for (const key of Object.keys(fields)) {
              if (fields[key]?.stringValue && this.isBase64(fields[key].stringValue)) {
                console.log(`✅ Image trouvée dans le champ: ${key}`);
                base64Image = fields[key].stringValue;
                break;
              }
            }
          }
        }

        if (!base64Image) {
          console.error('❌ Structure non reconnue. Clés:', Object.keys(prediction));
          if (prediction.structValue?.fields) {
            console.error('📋 Champs:', Object.keys(prediction.structValue.fields));
          }
          
          if (attempt < retries) {
            console.log(`⏳ Attente de ${attempt * 2} secondes avant retry...`);
            await this.delay(attempt * 2000);
            continue;
          }
          
          throw new Error('Image non trouvée dans la réponse');
        }

        console.log('✅ Image générée avec succès');
        return base64Image;

      } catch (err) {
        console.error(`❌ Erreur tentative ${attempt}/${retries}:`, err.message);
        
        if (attempt < retries) {
          console.log(`⏳ Attente de ${attempt * 2} secondes avant retry...`);
          await this.delay(attempt * 2000);
        } else {
          throw new HttpException('Erreur génération image après plusieurs tentatives', 500);
        }
      }
    }

    throw new HttpException('Échec génération image', 500);
  }

  // ======================================================
  // 🔍 Vérifie si une chaîne est du Base64 valide
  // ======================================================
  private isBase64(str: string): boolean {
    if (!str || str.length < 100) return false;
    try {
      return Buffer.from(str, 'base64').toString('base64') === str;
    } catch {
      return false;
    }
  }

  // ======================================================
  // 📚 3️⃣ Génère une histoire complète (texte + images + couverture)
  // ======================================================
  async generateStory(
    prompt: string,
    numberOfPages: number,
    storyId?: number,
    style?: string,
    userTitle?: string,
    language: string = 'french',
    providedCharacter?: { name: string; description: string }, // ✅ Personnage fourni par l'utilisateur
  ): Promise<StoryResult> {
    console.log('\n========================================');
    console.log('🌟 GEMINI generateStory - DÉBUT');
    console.log('========================================');
    console.log('📋 Paramètres reçus:');
    console.log(`   - Prompt utilisateur: "${prompt}"`);
    console.log(`   - Nombre de pages: ${numberOfPages}`);
    console.log(`   - storyId: ${storyId}`);
    console.log(`   - Style: ${style || 'default'}`);
    console.log(`   - Titre: ${userTitle || 'non fourni'}`);
    console.log(`   - Langue: ${language}`);
    if (providedCharacter) {
      console.log('👤 Personnage fourni:');
      console.log(`   - Nom: ${providedCharacter.name}`);
      console.log(`   - Description: ${providedCharacter.description}`);
    }
    console.log('========================================\n');
    console.log('📖 Génération de l\'histoire complète...');

    // ✅ ÉTAPE 0 : Extraire TOUS les éléments du prompt utilisateur
    console.log('🔍 Extraction des éléments du prompt utilisateur...');
    const userElements = await this.extractUserPromptElements(prompt);

    // ✅ Formater les éléments pour injection dans les prompts
    const settingsStr = userElements.settings.length > 0
      ? `DÉCORS OBLIGATOIRES: ${userElements.settings.join(', ')}`
      : '';
    const secondaryCharsStr = userElements.secondaryCharacters.length > 0
      ? `PERSONNAGES SECONDAIRES À INCLURE: ${userElements.secondaryCharacters.join(', ')}`
      : '';
    const objectsStr = userElements.importantObjects.length > 0
      ? `OBJETS IMPORTANTS À MONTRER: ${userElements.importantObjects.join(', ')}`
      : '';
    const actionsStr = userElements.keyActions.length > 0
      ? `ACTIONS CLÉS À REPRÉSENTER: ${userElements.keyActions.join(', ')}`
      : '';
    const atmosphereStr = userElements.atmosphere
      ? `ATMOSPHÈRE REQUISE: ${userElements.atmosphere}`
      : '';
    const additionalStr = userElements.additionalDetails.length > 0
      ? `DÉTAILS SUPPLÉMENTAIRES: ${userElements.additionalDetails.join(', ')}`
      : '';

    let characterData: any;

    // ✅ Si un personnage est fourni, on l'utilise directement
    if (providedCharacter) {
      characterData = providedCharacter;
      console.log('👤 Personnage fourni par l\'utilisateur:', characterData.name);
      console.log('🎨 Description:', characterData.description);
    } else {
      // ✅ Sinon, on génère un personnage avec l'IA
      const characterPrompt = `
Tu es un illustrateur professionnel de livres pour enfants à succès, primé pour tes créations.

Thème de l'histoire : "${prompt}"

🎨 MISSION : Crée un personnage MÉMORABLE, ATTACHANT et COMMERCIALEMENT VIABLE

RÈGLES DE CRÉATION PROFESSIONNELLE :
1. ENRICHISSEMENT CRÉATIF OBLIGATOIRE
   - Même si le thème est basique (ex: "un chat"), TU DOIS l'enrichir considérablement
   - Ajoute de la personnalité unique, des détails charmants, du caractère
   - Rends le personnage instantanément reconnaissable et mémorable
   - Crée un personnage que les enfants voudront retrouver

2. COHÉRENCE VISUELLE ABSOLUE
   - Description ULTRA-PRÉCISE avec couleurs EXACTES (pas "bleu" mais "bright sky blue" ou "deep navy blue")
   - Traits DISTINCTIFS multiples qui garantissent la reconnaissance immédiate
   - Vêtements et accessoires SPÉCIFIQUES qui ne changeront JAMAIS
   - Proportions et style artistique cohérents

3. DÉTAILS OBLIGATOIRES :
   - Nom créatif, mémorable et adapté à l'âge 3-8 ans
   - Type/espèce précis avec caractéristiques uniques
   - Au moins 3 couleurs spécifiques (pelage/peau, yeux, vêtements)
   - Minimum 2 accessoires distinctifs (chapeau, écharpe, sac, bijou, lunettes, etc.)
   - Vêtements détaillés (forme, couleur, motifs, style)
   - Traits de personnalité visibles (expression, posture, attitude)
   - Taille et proportions claires

4. QUALITÉ VENDABLE :
   - Le personnage doit être assez attachant pour vendre le livre
   - Équilibre entre originalité et universalité
   - Évite les clichés mais reste accessible
   - Potentiel de merchandising (peluche, dessin animé)

EXEMPLE PROFESSIONNEL pour thème "un chat" :
{
  "name": "Milo",
  "description": "A small cheerful orange tabby cat with distinctive bright emerald green eyes and fluffy white paws, wearing a red and white striped sailor scarf tied in a bow around his neck, a tiny brown leather explorer's backpack with golden buckles on his back, and a miniature blue captain's hat with a golden anchor emblem. His tail has perfect orange and cream stripes, white whiskers, pink nose, and an eternal friendly curious smile. Medium-small size, fluffy soft fur, children's book watercolor illustration style."
}

MAUVAIS EXEMPLE (trop simple) :
{
  "name": "Chat",
  "description": "A cat with fur"  ❌ PAS ASSEZ DÉTAILLÉ, PAS VENDABLE
}

Retourne UNIQUEMENT un JSON valide (sans markdown) :
{
  "name": "Nom créatif unique",
  "description": "Complete detailed English description with EXACT colors, SPECIFIC clothing items with details, MULTIPLE distinctive accessories, personality traits, consistent visual markers, minimum 40 words, children's book watercolor illustration style"
}
`.trim();

      const characterJson = await this.generateText(characterPrompt);

      try {
        const cleanJson = characterJson.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
        characterData = JSON.parse(cleanJson);
        console.log('👤 Personnage généré:', characterData.name);
        console.log('🎨 Description:', characterData.description);
      } catch (err) {
        console.warn('⚠️ Erreur parsing character. Utilisation description par défaut.');
        characterData = {
          name: "Main character",
          description: "a friendly cartoon character with big expressive eyes, warm smile"
        };
      }
    } // ✅ Fin du else (génération de personnage)

    // ✅ Étape 2 : Générer l'histoire avec ce personnage
    const storyPrompt = `
<role>You are a PROFESSIONAL BEST-SELLING children's book author, expert in captivating narration and perfect visual consistency for the publishing market.</role>

<language>
⚠️⚠️⚠️ CRITICAL LANGUAGE REQUIREMENT ⚠️⚠️⚠️
ALL story text ("text" field) and title MUST be written in: ${language}
This is MANDATORY - any text not in ${language} will be REJECTED.
The sceneDescription field must remain in English (for image generation).
</language>

<character>
Name: ${characterData.name}
PERMANENT physical description: ${characterData.description}
⚠️ THIS DESCRIPTION NEVER CHANGES - Repeat in EVERY sceneDescription
</character>

<theme>"${prompt}"</theme>

<user_requirements>
🔴🔴🔴 CRITICAL: THE USER PROVIDED SPECIFIC ELEMENTS - YOU MUST INCLUDE ALL OF THEM 🔴🔴🔴

${settingsStr ? `📍 ${settingsStr}
   → These locations/settings MUST appear in the story and sceneDescriptions` : ''}

${secondaryCharsStr ? `👥 ${secondaryCharsStr}
   → These characters MUST appear in the story, interact with ${characterData.name}, and be visible in illustrations` : ''}

${objectsStr ? `🎁 ${objectsStr}
   → These objects MUST be mentioned in the story AND visible in the sceneDescriptions` : ''}

${actionsStr ? `⚡ ${actionsStr}
   → These specific actions MUST happen in the story` : ''}

${atmosphereStr ? `🌟 ${atmosphereStr}
   → The entire story must maintain this atmosphere/mood` : ''}

${additionalStr ? `📝 ${additionalStr}
   → Incorporate these additional details into the narrative` : ''}

⚠️ FAILURE TO INCLUDE USER-SPECIFIED ELEMENTS = STORY REJECTED
The user chose these elements for a reason. RESPECT their creative vision.
</user_requirements>

<target>${numberOfPages} pages for children ages 3-8 - COMMERCIAL QUALITY REQUIRED</target>

<critical_rules>
🔴 RULE #1: LANGUAGE - ALL TEXT IN ${language.toUpperCase()}
- The "text" field on EVERY page MUST be written in ${language}
- The "title" MUST be written in ${language}
- ONLY sceneDescription stays in English

🔴 RULE #2: TOTAL VISUAL CONSISTENCY (ABSOLUTE PRIORITY)
- ${characterData.name} keeps the exact description "${characterData.description}" on ALL pages
- In EVERY sceneDescription, include: "${characterData.name} with ${characterData.description.split(',').slice(0, 2).join(',')}"
- ZERO change in clothing, colors, or accessories from start to finish
- If the character changes visually, the story is REJECTED

🔴 RULE #3: SCENE MUST MATCH TEXT EXACTLY (CRITICAL!)
- The sceneDescription MUST illustrate EXACTLY what is written in the "text" field
- If the text says "${characterData.name} finds a treasure", the scene MUST show ${characterData.name} finding a treasure
- DO NOT add characters, animals, or people that are NOT mentioned in the text
- DO NOT add random elements (birds, butterflies, other animals) unless the text mentions them
- The sceneDescription is a VISUAL TRANSLATION of the text - nothing more, nothing less
- ONLY ${characterData.name} appears in the scene UNLESS the text explicitly mentions other characters

🔴 RULE #4: ABSOLUTE ACTION DIVERSITY (ZERO REPETITION)
You must create a mental checklist before each page:
✓ Actions already used: [list]
✓ New action: [DIFFERENT from all previous ones]

VARIED ACTIONS BY PHASE:
• Pages 1-${Math.ceil(numberOfPages/4)} (beginning): discover, wake up, leave, prepare journey, meet
• Pages ${Math.ceil(numberOfPages/4)+1}-${Math.ceil(numberOfPages*3/4)} (adventure): climb, build, cook, swim, dance, paint, dig, play, invent, explore, search, save, help, run toward a goal
• Pages ${Math.ceil(numberOfPages*3/4)+1}-${numberOfPages} (end): accomplish, celebrate, share, learn, return victorious, fall asleep happy

FORBIDDEN to repeat: walk, look, stay, observe, be somewhere

🔴 RULE #5: CINEMATIC SCENES (NO STATIC PORTRAITS)
Each illustration = A FILM SCENE with:
1. Precise DYNAMIC ACTION (specific verb + object of action)
2. RICH ENVIRONMENT (minimum 4 detailed decor elements)
3. CONCRETE OBJECTS in the scene (tools, toys, nature)
4. POSITION of character in space (center, left, top, etc.)
5. Visual ATMOSPHERE (day/evening light, weather, dominant colors)
6. FRAMING: wide shot or medium shot (NEVER close-up of face)

🔴 RULE #6: SELLABLE NARRATIVE STRUCTURE
- CAPTIVATING beginning (pages 1-2): Who? Where? What problem/desire?
- THRILLING middle (pages 3-${numberOfPages-2}): Varied twists, obstacles, discoveries
- SATISFYING end (pages ${numberOfPages-1}-${numberOfPages}): Resolution + positive message + emotion

🔴 RULE #7: EDITORIAL QUALITY
- Short but IMPACTFUL text (80-100 characters) in ${language}
- Rich vocabulary adapted for ages 3-8
- Clear emotional progression
- Implicit positive message/moral
- Series potential (character can return in other stories)
</critical_rules>

<forbidden>
❌ IMMEDIATE FAILURE IF:
- Text NOT written in ${language}
- Same action verb used twice
- "${characterData.name} walks/looks/stands" repeated
- Generic description like "${characterData.name} in a place"
- Facial portrait without environment
- Character changes appearance
- Text exceeding 100 characters
- SceneDescription less than 35 words
- No clear narrative progression
- SceneDescription shows characters NOT mentioned in the text (random animals, people, creatures)
- SceneDescription does not match what the text describes
</forbidden>

<quality_examples>
✅ EXEMPLE PROFESSIONNEL - Page 1 (le texte DOIT être en ${language}) :
{
  "text": "[Texte court et percutant en ${language} décrivant l'action de ${characterData.name}]",
  "sceneDescription": "Wide shot: ${characterData.name} with ${characterData.description.split(',')[0]} carefully stepping into the mouth of a mysterious glowing cave, holding a wooden torch with flickering orange flames in the right paw, surrounded by moss-covered ancient boulders with carved symbols, hanging emerald vines cascading from above, scattered gemstones embedded in the rocky walls reflecting torch light, warm golden afternoon sunlight creating dramatic contrast with the dark cave interior, atmosphere of magical discovery and brave adventure, children's book watercolor illustration with soft edges and vibrant colors"
}

✅ EXEMPLE PROFESSIONNEL - Page 2 (le texte DOIT être en ${language}) :
{
  "text": "[Texte court et percutant en ${language} décrivant l'action de ${characterData.name}]",
  "sceneDescription": "Medium-wide shot from below: ${characterData.name} with ${characterData.description.split(',')[0]} climbing up steep ancient stone steps carved into the crystalline cave wall, reaching upward with one paw toward a glowing golden treasure chest on a high rocky ledge, backpack bouncing with movement, surrounded by cascading underground waterfalls with rainbow mist, bioluminescent blue mushrooms providing ethereal lighting, floating sparkles in the air, climbing rope and gear visible, atmosphere of exciting challenge and determination, children's book watercolor illustration style"
}

❌ EXEMPLE REJETÉ (trop faible) :
{
  "text": "${characterData.name} marche.",
  "sceneDescription": "${characterData.name} walking in a place"
  // ❌ Action trop vague, pas d'environnement, pas vendable
}
</quality_examples>

<output_format>
Return ONLY valid JSON without markdown:
{
  "title": "Catchy and memorable title (max 50 characters, in ${language})",
  "pages": [
    {
      "pageNumber": 1,
      "text": "Impactful text in ${language} (80-100 characters with ${characterData.name})",
      "sceneDescription": "Detailed English cinematic scene: ${characterData.name} identity + unique specific action with object + rich detailed environment (4+ elements) + specific props/objects + spatial position + lighting/weather/atmosphere + camera framing (wide/medium shot) - Minimum 35 words, children's book watercolor illustration style"
    }
  ]
}
</output_format>

<verification_checklist>
Before generating, VERIFY mandatory:
☑ Is ALL text (title + text fields) written in ${language}?
☑ Is each action 100% unique and never repeated?
☑ Does each sceneDescription include "${characterData.name} with ${characterData.description.split(',')[0]}"?
☑ Does each scene have 4+ detailed environment elements?
☑ Zero isolated facial portrait?
☑ Clear narrative progression beginning → middle → end?
☑ Impactful text under 100 characters?
☑ SceneDescription minimum 35 words?
☑ Sellable editorial quality?
☑ Are ALL user-specified settings/locations present in the story?
☑ Are ALL user-specified secondary characters included and visible?
☑ Are ALL user-specified objects mentioned and shown?
☑ Do the key actions requested by the user happen in the story?
☑ Does the atmosphere match what the user requested?
</verification_checklist>

Now generate the ${numberOfPages} pages respecting ALL these professional requirements. CRITICAL: All text and title MUST be in ${language}.
`.trim();

    const storyJson = await this.generateText(storyPrompt);

    let storyData: any;
    try {
      const cleanJson = storyJson.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
      storyData = JSON.parse(cleanJson);
    } catch (err) {
      console.warn('⚠️ Erreur parsing JSON. Génération page par page.');
      console.warn('Réponse reçue:', storyJson.substring(0, 200));
      return this.generateSimpleStory(prompt, numberOfPages, characterData, storyId, userTitle, language, userElements);
    }

    const pages: StoryPage[] = [];

    // ✅ Préparer les éléments visuels utilisateur pour les images
    const userVisualElements = [
      userElements.settings.length > 0 ? `Setting elements: ${userElements.settings.join(', ')}` : '',
      userElements.secondaryCharacters.length > 0 ? `Also featuring: ${userElements.secondaryCharacters.join(', ')}` : '',
      userElements.importantObjects.length > 0 ? `Important objects visible: ${userElements.importantObjects.join(', ')}` : '',
      userElements.atmosphere ? `Atmosphere: ${userElements.atmosphere}` : '',
    ].filter(Boolean).join('. ');

    // ✅ Étape 3 : Générer les images avec le personnage cohérent
    for (const page of storyData.pages.slice(0, numberOfPages)) {
      // 🎯 PROMPT BASÉ SUR LE TEXTE DE LA PAGE - C'est le texte qui dicte l'image
      const imagePrompt = `Children's book illustration, watercolor style, bright pastel colors.

STORY TEXT TO ILLUSTRATE (PRIMARY REFERENCE): "${page.text}"

SCENE DETAILS: ${page.sceneDescription}.

MAIN CHARACTER (ONLY THIS CHARACTER unless others are explicitly mentioned): ${characterData.name} - ${characterData.description}

${userVisualElements ? `User-specified elements (only if mentioned in text): ${userVisualElements}.` : ''}

CRITICAL: Illustrate EXACTLY what the story text describes. Do NOT add characters or elements not mentioned in the text.
Style: soft edges, friendly, whimsical, storybook art.`;
      
      console.log('\n----------------------------------------');
      console.log(`🖼️ GÉNÉRATION IMAGE PAGE ${page.pageNumber}`);
      console.log('----------------------------------------');
      console.log(`📝 TEXTE DE LA PAGE: "${page.text}"`);
      console.log(`🎬 SCENE DESCRIPTION: "${page.sceneDescription}"`);
      console.log(`👤 PERSONNAGE: ${characterData.name}`);
      console.log(`🎨 IMAGE PROMPT COMPLET:`);
      console.log(imagePrompt);
      console.log('----------------------------------------');

      // ✅ Délai de 8 secondes entre chaque image (quota: 10 req/min)
      if (page.pageNumber > 1) {
        console.log('⏳ Attente de 8 secondes pour respecter le quota...');
        await this.delay(8000);
      }

      console.log(`🚀 Appel generateImage pour page ${page.pageNumber}...`);
      const base64 = await this.generateImage(imagePrompt);
      console.log(`💾 Sauvegarde image page ${page.pageNumber}...`);
      const imageUrl = await this.saveImage(base64, `page_${page.pageNumber}.png`, storyId);

      pages.push({
        page: page.pageNumber,
        text: page.text,
        imagePrompt,
        imageUrl
      });
      console.log(`✅ Page ${page.pageNumber} terminée - URL: ${imageUrl}`);
    }

    console.log('\n========================================');
    console.log(`📚 TOUTES LES PAGES GÉNÉRÉES (${pages.length}/${numberOfPages})`);
    console.log('========================================');
    pages.forEach((p) => {
      console.log(`Page ${p.page}: "${p.text.substring(0, 50)}..." -> ${p.imageUrl}`);
    });

    // ✅ Étape 4 : Générer la COUVERTURE professionnelle
    console.log('\n🎨 GÉNÉRATION DE LA COUVERTURE...');
    console.log('⏳ Attente de 8 secondes pour respecter le quota...');
    await this.delay(8000);

    // ✅ Utiliser le titre fourni par l'utilisateur ou celui généré
    const finalTitle = userTitle || storyData.title;

    // ✅ Éléments pour la couverture
    const coverElements = [
      userElements.settings.length > 0 ? `Background setting: ${userElements.settings[0]}` : '',
      userElements.secondaryCharacters.length > 0 ? `Also featuring: ${userElements.secondaryCharacters[0]}` : '',
      userElements.importantObjects.length > 0 ? `Key object visible: ${userElements.importantObjects[0]}` : '',
      userElements.atmosphere ? `Mood: ${userElements.atmosphere}` : '',
    ].filter(Boolean).join('. ');

    const coverPrompt = `Children's book cover illustration, watercolor style, professional book cover design, eye-catching composition, award-winning cover art.

STORY TITLE CONTEXT: "${finalTitle}" - the cover should reflect this theme
STORY THEME: "${userElements.mainTheme}"

MAIN COVER SCENE: Wide dramatic shot featuring ${characterData.name} (${characterData.description}) as the central hero in an engaging dynamic pose that captures their personality and the story's essence.
${coverElements ? `USER-SPECIFIED ELEMENTS: ${coverElements}` : ''}
COVER ELEMENTS:
- ${characterData.name} in heroic/adventurous/charming pose showing personality
- Rich detailed background representing the story's main theme and setting
- Vibrant eye-catching colors that attract children and parents
- Professional book cover composition with visual hierarchy
- Magical/exciting atmosphere that makes you want to read
- Empty space at top for title text overlay
- Commercial quality suitable for bookstore display
Style: watercolor, soft edges, friendly, whimsical, professional publishing quality, marketable design, trending children's book covers, highly detailed, captivating and memorable.`;

    console.log('📋 Cover prompt:');
    console.log(coverPrompt);

    console.log('🚀 Appel generateImage pour la couverture...');
    const coverBase64 = await this.generateImage(coverPrompt);
    console.log('💾 Sauvegarde de la couverture...');
    const coverUrl = await this.saveImage(coverBase64, 'cover.png', storyId);

    console.log(`✅ Couverture sauvegardée: ${coverUrl}`);

    // ✅ Étape 5 : Générer le TEASER/DESCRIPTION de l'histoire
    console.log('📝 Génération du teaser...');
    const teaserPrompt = `
Tu es un expert en marketing de livres pour enfants. Crée un TEASER accrocheur pour cette histoire.

TITRE: "${finalTitle}"
PERSONNAGE PRINCIPAL: ${characterData.name}
THÈME: ${userElements.mainTheme}
${userElements.secondaryCharacters.length > 0 ? `PERSONNAGES SECONDAIRES: ${userElements.secondaryCharacters.join(', ')}` : ''}
${userElements.settings.length > 0 ? `DÉCORS: ${userElements.settings.join(', ')}` : ''}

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
      description = userElements.mainTheme;
    }

    console.log('\n========================================');
    console.log('🌟 GEMINI generateStory - FIN');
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
  // 🔁 Fallback: génération simple page par page
  // ======================================================
  private async generateSimpleStory(
    prompt: string,
    numberOfPages: number,
    characterData?: any,
    storyId?: number,
    userTitle?: string,
    language: string = 'french',
    userElements?: UserPromptElements
  ): Promise<StoryResult> {
    console.log('\n========================================');
    console.log('🔁 GEMINI FALLBACK generateSimpleStory - DÉBUT');
    console.log('========================================');
    console.log('📋 Paramètres reçus:');
    console.log(`   - Prompt utilisateur: "${prompt}"`);
    console.log(`   - Nombre de pages: ${numberOfPages}`);
    console.log(`   - storyId: ${storyId}`);
    console.log(`   - Titre: ${userTitle || 'non fourni'}`);
    console.log(`   - Langue: ${language}`);
    if (characterData) {
      console.log('👤 Données personnage:');
      console.log(`   - Nom: ${characterData.name}`);
      console.log(`   - Description: ${characterData.description}`);
    }
    console.log('========================================\n');

    // Si pas de personnage défini, en créer un par défaut
    if (!characterData) {
      characterData = {
        name: "Main character",
        description: "a friendly cartoon character with big expressive eyes, warm smile, bright colors"
      };
      console.log('⚠️ Pas de personnage fourni, utilisation du personnage par défaut');
    }

    // ✅ Préparer les éléments visuels utilisateur pour les images
    const userVisualElements = userElements ? [
      userElements.settings.length > 0 ? `Setting: ${userElements.settings.join(', ')}` : '',
      userElements.secondaryCharacters.length > 0 ? `Also featuring: ${userElements.secondaryCharacters.join(', ')}` : '',
      userElements.importantObjects.length > 0 ? `Objects: ${userElements.importantObjects.join(', ')}` : '',
      userElements.atmosphere ? `Atmosphere: ${userElements.atmosphere}` : '',
    ].filter(Boolean).join('. ') : '';

    // ✅ Contexte additionnel pour le texte
    const storyContext = userElements ? [
      userElements.secondaryCharacters.length > 0 ? `Include these characters: ${userElements.secondaryCharacters.join(', ')}` : '',
      userElements.importantObjects.length > 0 ? `Mention these objects: ${userElements.importantObjects.join(', ')}` : '',
      userElements.keyActions.length > 0 ? `Include these actions: ${userElements.keyActions.join(', ')}` : '',
    ].filter(Boolean).join('. ') : '';

    const pages: StoryPage[] = [];
    for (let i = 1; i <= numberOfPages; i++) {
      const textPrompt = `Write page ${i} of ${numberOfPages} of a children's story with the character ${characterData.name}. Theme: "${prompt}". ${storyContext ? `IMPORTANT: ${storyContext}.` : ''} Write ONLY the text in ${language} language, VERY SHORT (maximum 100 characters).`;
      const text = await this.generateText(textPrompt);

      // 🎯 PROMPT BASÉ SUR LE TEXTE DE LA PAGE
      const imgPrompt = `Children's book illustration, watercolor style, bright pastel colors.

STORY TEXT TO ILLUSTRATE (PRIMARY REFERENCE): "${text}"

MAIN CHARACTER (ONLY THIS CHARACTER unless others mentioned in text): ${characterData.name} - ${characterData.description}

${userVisualElements ? `User elements (only if relevant to text): ${userVisualElements}.` : ''}

CRITICAL: Illustrate EXACTLY what the story text describes. Do NOT add characters or elements not mentioned in the text.
Style: soft edges, friendly, whimsical storybook art.`;

      console.log('\n----------------------------------------');
      console.log(`🖼️ GÉNÉRATION IMAGE PAGE ${i}`);
      console.log('----------------------------------------');
      console.log(`📝 Texte de la page: "${text}"`);
      console.log(`👤 Personnage: ${characterData.name}`);
      console.log(`🎨 Image prompt complet:`);
      console.log(imgPrompt);
      console.log('----------------------------------------');

      // ✅ Délai entre chaque requête (quota: 10 req/min)
      if (i > 1) {
        console.log('⏳ Attente de 8 secondes pour respecter le quota...');
        await this.delay(8000);
      }

      console.log(`🚀 Appel generateImage pour page ${i}...`);
      const base64 = await this.generateImage(imgPrompt);
      console.log(`💾 Sauvegarde image page ${i}...`);
      const imageUrl = await this.saveImage(base64, `page_${i}.png`, storyId);

      pages.push({ page: i, text, imagePrompt: imgPrompt, imageUrl });

      console.log(`✅ Page ${i}/${numberOfPages} terminée - URL: ${imageUrl}`);
    }

    console.log('\n========================================');
    console.log(`📚 TOUTES LES PAGES GÉNÉRÉES (${pages.length}/${numberOfPages})`);
    console.log('========================================');
    pages.forEach((p) => {
      console.log(`Page ${p.page}: "${p.text.substring(0, 50)}..." -> ${p.imageUrl}`);
    });

    // ✅ Générer la couverture pour le fallback aussi
    console.log('\n🎨 GÉNÉRATION DE LA COUVERTURE...');
    console.log('⏳ Attente de 8 secondes pour respecter le quota...');
    await this.delay(8000);

    // ✅ Utiliser le titre fourni par l'utilisateur ou un titre par défaut
    const finalTitle = userTitle || `Histoire de ${characterData.name}`;

    // ✅ Éléments pour la couverture
    const coverUserElements = userElements ? [
      userElements.settings.length > 0 ? `Background: ${userElements.settings[0]}` : '',
      userElements.secondaryCharacters.length > 0 ? `Also featuring: ${userElements.secondaryCharacters[0]}` : '',
      userElements.atmosphere ? `Mood: ${userElements.atmosphere}` : '',
    ].filter(Boolean).join('. ') : '';

    const coverPrompt = `Children's book cover illustration, watercolor style, professional book cover design, eye-catching composition.

STORY TITLE CONTEXT: "${finalTitle}" - the cover should reflect this theme
${userElements?.mainTheme ? `STORY THEME: "${userElements.mainTheme}"` : ''}

MAIN COVER SCENE: Wide dramatic shot featuring ${characterData.name} (${characterData.description}) as the central hero in an engaging dynamic pose.
${coverUserElements ? `USER ELEMENTS: ${coverUserElements}` : ''}
COVER ELEMENTS: Vibrant eye-catching colors, professional book cover composition, magical atmosphere, empty space at top for title, commercial quality suitable for bookstore display.
Style: watercolor, soft edges, friendly, whimsical, professional publishing quality, marketable design, highly detailed, captivating and memorable.`;

    console.log('📋 Cover prompt:');
    console.log(coverPrompt);

    console.log('🚀 Appel generateImage pour la couverture...');
    const coverBase64 = await this.generateImage(coverPrompt);
    console.log('💾 Sauvegarde de la couverture...');
    const coverUrl = await this.saveImage(coverBase64, 'cover.png', storyId);

    console.log(`✅ Couverture sauvegardée: ${coverUrl}`);

    // ✅ Générer le teaser pour le fallback aussi
    console.log('\n📝 Génération du teaser...');
    const mainTheme = userElements?.mainTheme || prompt;
    const teaserPrompt = `
Crée un TEASER très court (max 150 caractères) pour une histoire pour enfants.
TITRE: "${finalTitle}"
PERSONNAGE: ${characterData.name}
THÈME: ${mainTheme}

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
      description = mainTheme;
    }

    console.log('\n========================================');
    console.log('🔁 GEMINI FALLBACK generateSimpleStory - FIN');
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