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
  coverUrl?: string;
  pages: StoryPage[];
};

@Injectable()
export class GeminiService {
  private imageClient: PredictionServiceClient;
  private geminiApiKey: string;
  private baseUrl: string;

  constructor() {
    const keyFilePath = path.resolve(__dirname, '../../config/google-vertex.json');
    if (!fs.existsSync(keyFilePath)) {
      throw new Error(`❌ Credentials introuvables: ${keyFilePath}`);
    }

    this.imageClient = new PredictionServiceClient({
      keyFilename: keyFilePath,
    });

    this.geminiApiKey = process.env.GEMINI_API_KEY || '';
    if (!this.geminiApiKey) {
      throw new Error('❌ GEMINI_API_KEY manquante dans .env');
    }

    this.baseUrl = process.env.BASE_URL || 'http://192.168.1.95:3000';

    console.log('✅ Gemini Service prêt');
    console.log(`📍 Base URL: ${this.baseUrl}`);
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
  async generateStory(prompt: string, numberOfPages: number, storyId?: number, style?: string, userTitle?: string): Promise<StoryResult> {
    console.log('📖 Génération de l\'histoire complète...');
    
    // ✅ Étape 1 : Définir le personnage principal et son apparence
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
        description: "a friendly cartoon character with big expressive eyes, warm smile"
      };
    }

    // ✅ Étape 2 : Générer l'histoire avec ce personnage
    const storyPrompt = `
<role>Tu es un auteur PROFESSIONNEL de livres pour enfants BEST-SELLER, expert en narration captivante et cohérence visuelle parfaite pour le marché éditorial.</role>

<character>
Nom : ${characterData.name}
Description physique PERMANENTE : ${characterData.description}
⚠️ CETTE DESCRIPTION NE CHANGE JAMAIS - À répéter dans CHAQUE sceneDescription
</character>

<theme>"${prompt}"</theme>

<target>${numberOfPages} pages pour enfants 3-8 ans - QUALITÉ COMMERCIALE EXIGÉE</target>

<critical_rules>
🔴 RÈGLE #1 : COHÉRENCE VISUELLE TOTALE (PRIORITÉ ABSOLUE)
- ${characterData.name} garde la description exacte "${characterData.description}" sur TOUTES les pages
- Dans CHAQUE sceneDescription, inclure : "${characterData.name} with ${characterData.description.split(',').slice(0, 2).join(',')}"
- ZÉRO changement de vêtements, couleurs, ou accessoires du début à la fin
- Si le personnage change visuellement, l'histoire est REJETÉE

🔴 RÈGLE #2 : DIVERSITÉ ABSOLUE DES ACTIONS (ZÉRO RÉPÉTITION)
Tu dois créer une checklist mentale avant chaque page :
✓ Actions déjà utilisées : [liste]
✓ Nouvelle action : [DIFFÉRENTE de toutes les précédentes]

ACTIONS VARIÉES PAR PHASE :
• Pages 1-${Math.ceil(numberOfPages/4)} (début) : découvrir, s'éveiller, partir, préparer son voyage, rencontrer
• Pages ${Math.ceil(numberOfPages/4)+1}-${Math.ceil(numberOfPages*3/4)} (aventure) : grimper, construire, cuisiner, nager, danser, peindre, creuser, jouer, inventer, explorer, chercher, sauver, aider, courir vers un but
• Pages ${Math.ceil(numberOfPages*3/4)+1}-${numberOfPages} (fin) : accomplir, célébrer, partager, apprendre, rentrer victorieux, s'endormir heureux

INTERDIT de répéter : marcher, regarder, rester, observer, être quelque part

🔴 RÈGLE #3 : SCÈNES CINÉMATIQUES (PAS DE PORTRAITS STATIQUES)
Chaque illustration = UNE SCÈNE DE FILM avec :
1. ACTION DYNAMIQUE précise (verbe spécifique + objet de l'action)
2. ENVIRONNEMENT RICHE (minimum 4 éléments de décor détaillés)
3. OBJETS CONCRETS dans la scène (outils, jouets, nature)
4. POSITION du personnage dans l'espace (au centre, à gauche, en haut, etc.)
5. ATMOSPHÈRE visuelle (lumière du jour/soir, météo, couleurs dominantes)
6. CADRAGE : wide shot ou medium shot (JAMAIS close-up du visage)

🔴 RÈGLE #4 : STRUCTURE NARRATIVE VENDABLE
- DÉBUT captivant (pages 1-2) : Qui? Où? Quel problème/désir?
- MILIEU palpitant (pages 3-${numberOfPages-2}) : Péripéties variées, obstacles, découvertes
- FIN satisfaisante (pages ${numberOfPages-1}-${numberOfPages}) : Résolution + message positif + émotion

🔴 RÈGLE #5 : QUALITÉ ÉDITORIALE
- Texte court mais IMPACTANT (80-100 caractères)
- Vocabulaire riche adapté aux 3-8 ans
- Progression émotionnelle claire
- Message/morale implicite positif
- Potentiel de série (le personnage peut revenir dans d'autres histoires)
</critical_rules>

<forbidden>
❌ ÉCHEC IMMÉDIAT SI :
- Même verbe d'action utilisé 2 fois
- "${characterData.name} walks/looks/stands" répété
- Description générique type "${characterData.name} in a place"
- Portrait facial sans environnement
- Personnage change d'apparence
- Text dépassant 100 caractères
- SceneDescription moins de 35 mots
- Pas de progression narrative claire
</forbidden>

<quality_examples>
✅ EXEMPLE PROFESSIONNEL - Page 1 :
{
  "text": "${characterData.name} découvre une grotte mystérieuse brillante.",
  "sceneDescription": "Wide shot: ${characterData.name} with ${characterData.description.split(',')[0]} carefully stepping into the mouth of a mysterious glowing cave, holding a wooden torch with flickering orange flames in the right paw, surrounded by moss-covered ancient boulders with carved symbols, hanging emerald vines cascading from above, scattered gemstones embedded in the rocky walls reflecting torch light, warm golden afternoon sunlight creating dramatic contrast with the dark cave interior, atmosphere of magical discovery and brave adventure, children's book watercolor illustration with soft edges and vibrant colors"
}

✅ EXEMPLE PROFESSIONNEL - Page 2 :
{
  "text": "${characterData.name} grimpe vers un trésor étincelant en hauteur.",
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
Retourne UNIQUEMENT un JSON valide sans markdown :
{
  "title": "Titre accrocheur et mémorable (max 50 caractères)",
  "pages": [
    {
      "pageNumber": 1,
      "text": "Texte français percutant (80-100 caractères avec ${characterData.name})",
      "sceneDescription": "Detailed English cinematic scene: ${characterData.name} identity + unique specific action with object + rich detailed environment (4+ elements) + specific props/objects + spatial position + lighting/weather/atmosphere + camera framing (wide/medium shot) - Minimum 35 words, children's book watercolor illustration style"
    }
  ]
}
</output_format>

<verification_checklist>
Avant de générer, VÉRIFIER obligatoirement :
☑ Chaque action est-elle 100% unique et jamais répétée ?
☑ Chaque sceneDescription inclut-elle "${characterData.name} with ${characterData.description.split(',')[0]}" ?
☑ Chaque scène a-t-elle 4+ éléments d'environnement détaillés ?
☑ Zéro portrait facial isolé ?
☑ Progression narrative début → milieu → fin claire ?
☑ Texte percutant et sous 100 caractères ?
☑ SceneDescription minimum 35 mots ?
☑ Qualité éditoriale vendable ?
</verification_checklist>

Génère maintenant les ${numberOfPages} pages en respectant TOUTES ces exigences professionnelles.
`.trim();

    const storyJson = await this.generateText(storyPrompt);

    let storyData: any;
    try {
      const cleanJson = storyJson.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
      storyData = JSON.parse(cleanJson);
    } catch (err) {
      console.warn('⚠️ Erreur parsing JSON. Génération page par page.');
      console.warn('Réponse reçue:', storyJson.substring(0, 200));
      return this.generateSimpleStory(prompt, numberOfPages, characterData, storyId, userTitle);
    }

    const pages: StoryPage[] = [];
    
    // ✅ Étape 3 : Générer les images avec le personnage cohérent
    for (const page of storyData.pages.slice(0, numberOfPages)) {
      // 🎯 PROMPT COHÉRENT : Inclure TOUJOURS la description complète du personnage
      const imagePrompt = `Children's book illustration, watercolor style, bright pastel colors. 
Main character: ${characterData.description}, consistent design across all pages.
Scene: ${page.sceneDescription}.
Style: soft edges, friendly, whimsical, storybook art.`;
      
      console.log(`🖼️ Génération image page ${page.pageNumber}`);
      console.log(`📝 Prompt: ${imagePrompt.substring(0, 150)}...`);

      // ✅ Délai de 8 secondes entre chaque image (quota: 10 req/min)
      if (page.pageNumber > 1) {
        console.log('⏳ Attente de 8 secondes pour respecter le quota...');
        await this.delay(8000);
      }

      const base64 = await this.generateImage(imagePrompt);
      const imageUrl = await this.saveImage(base64, `page_${page.pageNumber}.png`, storyId);

      pages.push({
        page: page.pageNumber,
        text: page.text,
        imagePrompt,
        imageUrl
      });

      console.log(`✅ Image sauvegardée: ${imageUrl}`);
    }

    // ✅ Étape 4 : Générer la COUVERTURE professionnelle
    console.log('🎨 Génération de la couverture...');
    console.log('⏳ Attente de 8 secondes pour respecter le quota...');
    await this.delay(8000);

    // ✅ Utiliser le titre fourni par l'utilisateur ou celui généré
    const finalTitle = userTitle || storyData.title;

    const coverPrompt = `Children's book cover illustration, watercolor style, professional book cover design, eye-catching composition, award-winning cover art.

STORY TITLE CONTEXT: "${finalTitle}" - the cover should reflect this theme

MAIN COVER SCENE: Wide dramatic shot featuring ${characterData.name} (${characterData.description}) as the central hero in an engaging dynamic pose that captures their personality and the story's essence.
COVER ELEMENTS:
- ${characterData.name} in heroic/adventurous/charming pose showing personality
- Rich detailed background representing the story's main theme and setting
- Vibrant eye-catching colors that attract children and parents
- Professional book cover composition with visual hierarchy
- Magical/exciting atmosphere that makes you want to read
- Empty space at top for title text overlay
- Commercial quality suitable for bookstore display
Style: watercolor, soft edges, friendly, whimsical, professional publishing quality, marketable design, trending children's book covers, highly detailed, captivating and memorable.`;

    const coverBase64 = await this.generateImage(coverPrompt);
    const coverUrl = await this.saveImage(coverBase64, 'cover.png', storyId);

    console.log(`✅ Couverture sauvegardée: ${coverUrl}`);

    return {
      title: finalTitle,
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
    userTitle?: string
  ): Promise<StoryResult> {
    // Si pas de personnage défini, en créer un par défaut
    if (!characterData) {
      characterData = {
        name: "Main character",
        description: "a friendly cartoon character with big expressive eyes, warm smile, bright colors"
      };
    }

    const pages: StoryPage[] = [];
    for (let i = 1; i <= numberOfPages; i++) {
      const textPrompt = `Écris la page ${i} sur ${numberOfPages} d'une histoire pour enfants avec le personnage ${characterData.name}. Thème: "${prompt}". Réponds avec seulement le texte, TRÈS COURT (maximum 100 caractères).`;
      const text = await this.generateText(textPrompt);
      
      const imgPrompt = `Children's book illustration, watercolor style, bright pastel colors.
Main character: ${characterData.description}, consistent design.
Simple scene, friendly, whimsical storybook art.`;

      console.log(`🖼️ Génération image page ${i}`);

      // ✅ Délai entre chaque requête (quota: 10 req/min)
      if (i > 1) {
        console.log('⏳ Attente de 8 secondes pour respecter le quota...');
        await this.delay(8000);
      }

      const base64 = await this.generateImage(imgPrompt);
      const imageUrl = await this.saveImage(base64, `page_${i}.png`, storyId);

      pages.push({ page: i, text, imagePrompt: imgPrompt, imageUrl });

      console.log(`✅ Page ${i}/${numberOfPages} terminée`);
    }

    // ✅ Générer la couverture pour le fallback aussi
    console.log('🎨 Génération de la couverture...');
    console.log('⏳ Attente de 8 secondes pour respecter le quota...');
    await this.delay(8000);

    // ✅ Utiliser le titre fourni par l'utilisateur ou un titre par défaut
    const finalTitle = userTitle || `Histoire de ${characterData.name}`;

    const coverPrompt = `Children's book cover illustration, watercolor style, professional book cover design, eye-catching composition.

STORY TITLE CONTEXT: "${finalTitle}" - the cover should reflect this theme

MAIN COVER SCENE: Wide dramatic shot featuring ${characterData.name} (${characterData.description}) as the central hero in an engaging dynamic pose.
COVER ELEMENTS: Vibrant eye-catching colors, professional book cover composition, magical atmosphere, empty space at top for title, commercial quality suitable for bookstore display.
Style: watercolor, soft edges, friendly, whimsical, professional publishing quality, marketable design, highly detailed, captivating and memorable.`;

    const coverBase64 = await this.generateImage(coverPrompt);
    const coverUrl = await this.saveImage(coverBase64, 'cover.png', storyId);

    console.log(`✅ Couverture sauvegardée: ${coverUrl}`);

    return {
      title: finalTitle,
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