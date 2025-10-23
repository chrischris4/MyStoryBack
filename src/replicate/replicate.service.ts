import { Injectable, HttpException } from '@nestjs/common';
import Replicate from 'replicate';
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
export class ReplicateService {
  private replicate: Replicate;
  private geminiApiKey: string;
  private baseUrl: string;

  constructor() {
    const replicateToken = process.env.REPLICATE_API_TOKEN;
    if (!replicateToken) {
      throw new Error('❌ REPLICATE_API_TOKEN manquante dans .env');
    }

    this.replicate = new Replicate({
      auth: replicateToken,
    });

    this.geminiApiKey = process.env.GEMINI_API_KEY || '';
    if (!this.geminiApiKey) {
      throw new Error('❌ GEMINI_API_KEY manquante dans .env');
    }

    this.baseUrl = process.env.BASE_URL || 'http://192.168.1.95:3000';

    console.log('✅ Replicate Service prêt');
    console.log(`📍 Base URL: ${this.baseUrl}`);
  }

  // ======================================================
  // 🧠 Génère du texte avec Gemini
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
  // 🎨 Génère une image avec Stable Diffusion (Replicate)
  // ======================================================
  async generateImage(prompt: string, baseSeed?: number, pageVariation?: number): Promise<string> {
    try {
      console.log('📤 Envoi requête à Replicate...');
      console.log(`📝 Prompt: ${prompt.substring(0, 100)}...`);

      // 🎲 Si on a un baseSeed, on ajoute une variation par page pour éviter les doublons
      // Mais on garde une base commune pour la cohérence du personnage
      const finalSeed = baseSeed 
        ? baseSeed + (pageVariation || 0) * 100 // Variation de 100 entre chaque page
        : Math.floor(Math.random() * 1000000);

      console.log(`🎲 Seed utilisé: ${finalSeed} (base: ${baseSeed}, variation: ${pageVariation})`);

      // 🎨 Modèle SDXL - Excellente qualité pour les illustrations
      const output = await this.replicate.run(
        "stability-ai/sdxl:39ed52f2a78e934b3ba6e2a89f5b1c712de7dfea535525255b1aa35c5565e08b",
        {
          input: {
            prompt: prompt,
            negative_prompt: "ugly, blurry, poor quality, distorted, deformed, duplicate, watermark, signature, text, words, low resolution, pixelated, multiple characters, copy, clone",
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

    } catch (err) {
      console.error('❌ Erreur Replicate:', err);
      throw new HttpException('Erreur génération image', 500);
    }
  }

  // ======================================================
  // ⏱️ Délai entre les requêtes
  // ======================================================
  private delay(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  // ======================================================
  // 📚 Génère une histoire complète avec cohérence visuelle
  // ======================================================
  async generateStory(prompt: string, numberOfPages: number): Promise<StoryPage[]> {
    console.log('📖 Génération de l\'histoire complète...');
    
    // ✅ Étape 1 : Définir le personnage principal
    const characterPrompt = `
Tu es un illustrateur de livres pour enfants. Basé sur ce thème : "${prompt}"

Définis le personnage principal avec ces détails PRÉCIS pour l'illustration :
- Nom du personnage
- Espèce/type (animal, enfant, créature)
- Apparence physique ultra-détaillée (couleurs précises, traits distinctifs, vêtements, accessoires)
- Style artistique souhaité

Retourne UNIQUEMENT un JSON :
{
  "name": "Nom",
  "description": "Description physique complète en anglais, très très détaillée, style storybook illustration"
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

Chaque page doit contenir 2 à 3 phrases simples mentionnant le personnage.
Retourne UNIQUEMENT un JSON valide (pas de markdown) :
{
  "title": "Titre de l'histoire",
  "pages": [
    { 
      "pageNumber": 1, 
      "text": "Texte en français", 
      "sceneDescription": "Description de la scène en anglais, courte et précise"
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
      return this.generateSimpleStory(prompt, numberOfPages, characterData, characterSeed);
    }

    const pages: StoryPage[] = [];
    
    // ✅ Étape 3 : Générer les images avec cohérence (seed varié par page)
    for (const page of storyData.pages.slice(0, numberOfPages)) {
      // 🎯 Prompt optimisé pour SDXL avec description de la scène
      const imagePrompt = `Storybook illustration, children's book art style, watercolor and digital painting. 
Main character: ${characterData.description}, CONSISTENT character design.
Scene: ${page.sceneDescription}.
Soft lighting, warm pastel colors, whimsical, highly detailed, professional children's book illustration, trending on artstation.`;
      
      console.log(`🖼️ Génération image page ${page.pageNumber}`);

      // ✅ Passe le numéro de page comme variation
      const base64 = await this.generateImage(imagePrompt, characterSeed, page.pageNumber);
      const imageUrl = await this.saveImage(base64, `page_${page.pageNumber}.png`);

      pages.push({
        page: page.pageNumber,
        text: page.text,
        imagePrompt,
        imageUrl
      });

      console.log(`✅ Image page ${page.pageNumber} sauvegardée: ${imageUrl}`);
      
      // Petit délai pour éviter rate limit (mais Replicate est bien plus permissif)
      if (page.pageNumber < numberOfPages) {
        await this.delay(1000);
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
    characterSeed: number
  ): Promise<StoryPage[]> {
    const pages: StoryPage[] = [];
    
    for (let i = 1; i <= numberOfPages; i++) {
      const textPrompt = `Écris la page ${i} sur ${numberOfPages} d'une histoire pour enfants avec ${characterData.name}. Thème: "${prompt}". 2-3 phrases max.`;
      const text = await this.generateText(textPrompt);
      
      const imgPrompt = `Storybook illustration, children's book art. Main character: ${characterData.description}, consistent design. Watercolor style, warm colors, whimsical, professional children's book art.`;

      console.log(`🖼️ Génération image page ${i}`);

      // ✅ Variation par page
      const base64 = await this.generateImage(imgPrompt, characterSeed, i);
      const imageUrl = await this.saveImage(base64, `page_${i}.png`);

      pages.push({ page: i, text, imagePrompt: imgPrompt, imageUrl });

      console.log(`✅ Page ${i}/${numberOfPages} terminée`);
      
      if (i < numberOfPages) {
        await this.delay(1000);
      }
    }
    
    return pages;
  }

  // ======================================================
  // 🖼️ Sauvegarde locale
  // ======================================================
  private async saveImage(base64: string, fileName: string): Promise<string> {
    const dir = path.resolve('./images');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir);
    const filePath = path.join(dir, fileName);
    fs.writeFileSync(filePath, Buffer.from(base64, 'base64'));
    return `${this.baseUrl}/images/${fileName}`;
  }
}