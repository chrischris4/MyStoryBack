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
  // 📚 3️⃣ Génère une histoire complète (texte + images)
  // ======================================================
  async generateStory(prompt: string, numberOfPages: number, storyId?: number): Promise<StoryPage[]> {
    console.log('📖 Génération de l\'histoire complète...');
    
    // ✅ Étape 1 : Définir le personnage principal et son apparence
    const characterPrompt = `
Tu es un illustrateur de livres pour enfants. Basé sur ce thème : "${prompt}"

Définis le personnage principal de l'histoire avec ces détails PRÉCIS :
- Nom du personnage
- Espèce/type (animal, enfant, créature, etc.)
- Apparence physique détaillée (couleurs, traits distinctifs, vêtements)
- Âge apparent
- Taille

Retourne UNIQUEMENT un JSON :
{
  "name": "Nom",
  "description": "Description physique complète en anglais, très détaillée"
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
Tu es un auteur de livres pour enfants. Crée une histoire en ${numberOfPages} pages avec ce personnage :
Nom : ${characterData.name}
Description : ${characterData.description}

Thème de l'histoire : "${prompt}"

IMPORTANT : Chaque page doit contenir 1 à 2 phrases TRÈS COURTES (maximum 100 caractères) mentionnant le personnage par son nom.
Retourne UNIQUEMENT un JSON valide (pas de markdown) avec cette structure exacte :
{
  "title": "Titre de l'histoire",
  "pages": [
    {
      "pageNumber": 1,
      "text": "Texte de la page 1 (MAX 100 caractères, mentionner ${characterData.name})",
      "sceneDescription": "Description de la scène et de l'action de ${characterData.name} en anglais, courte"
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
      console.warn('Réponse reçue:', storyJson.substring(0, 200));
      return this.generateSimpleStory(prompt, numberOfPages, characterData, storyId);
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

    return pages;
  }

  // ======================================================
  // 🔁 Fallback: génération simple page par page
  // ======================================================
  private async generateSimpleStory(
    prompt: string,
    numberOfPages: number,
    characterData?: any,
    storyId?: number
  ): Promise<StoryPage[]> {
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