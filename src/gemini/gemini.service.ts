// import { Injectable, HttpException } from '@nestjs/common';
// import { PredictionServiceClient } from '@google-cloud/aiplatform';
// import { VertexAI } from '@google-cloud/vertexai';

// import * as fs from 'fs';
// import * as path from 'path';
// import axios from 'axios';

// type StoryPage = {
//   page: number;
//   text: string;
//   imagePrompt: string;
//   imageUrl?: string;
// };

// @Injectable()
// export class GeminiService {
//   private imageClient: PredictionServiceClient;
//   private geminiApiKey: string;

//   constructor() {
//     const keyFilePath = path.resolve(__dirname, '../../config/google-vertex.json');
//     console.log('✅ Gemini Service initialisé avec API Key');
//     this.geminiApiKey = 'AIzaSyD3tCkhcjvcIit8Gc90aABktCDnIqlBYp8';

//     console.log('🔑 Clé API chargée:', this.geminiApiKey.substring(0, 10) + '...');

//     // Debug: liste les modèles disponibles
//     // this.listAvailableModels();

//     if (!fs.existsSync(keyFilePath)) {
//       throw new Error(`Credentials introuvables: ${keyFilePath}`);
//     }

//     this.imageClient = new PredictionServiceClient({
//       keyFilename: keyFilePath,
//     });

//     // ✅ Charge la clé API depuis les variables d'environnement
//     this.geminiApiKey = process.env.GEMINI_API_KEY || '';

//     if (!this.geminiApiKey) {
//       throw new Error('GEMINI_API_KEY manquante dans .env');
//     }

//     console.log('✅ Gemini Service initialisé avec API Key');
//   }

//   /**
//    * Génère une histoire avec plusieurs pages, texte + images
//    */
//   async generateStoryWithPages(prompt: string, numberOfPages: number): Promise<StoryPage[]> {
//     const pages: StoryPage[] = [];

//     // 🎯 Étape 1 : Génère le plan complet de l'histoire
//     const fullStoryPrompt = `
// Tu es un auteur expert en livres pour enfants. Crée une histoire complète et cohérente basée sur cette demande :
// "${prompt}"

// L'histoire doit avoir exactement ${numberOfPages} pages.

// Instructions :
// - Histoire adaptée aux enfants de 4-8 ans
// - Personnages attachants et mémorables
// - Message positif ou leçon de vie simple
// - Structure claire : début, développement, fin
// - Chaque page doit avoir 2-4 phrases maximum

// Réponds au format JSON strict :
// {
//   "title": "Titre de l'histoire",
//   "characters": ["personnage 1", "personnage 2"],
//   "setting": "lieu de l'histoire",
//   "pages": [
//     {
//       "pageNumber": 1,
//       "text": "Texte de la page 1...",
//       "sceneDescription": "Description visuelle de la scène"
//     },
//     ...
//   ]
// }
//   `.trim();

//     console.log('📖 Génération de l\'histoire complète...');
//     const fullStoryJson = await this.generateTextForPage(fullStoryPrompt);

//     let storyData;
//     try {
//       // Essaye de parser le JSON
//       storyData = JSON.parse(fullStoryJson);
//     } catch (error) {
//       console.error('Erreur parsing JSON, fallback sur méthode simple');
//       // Fallback sur l'ancienne méthode si le JSON échoue
//       return this.generateStoryWithPagesSimple(prompt, numberOfPages);
//     }

//     console.log('✅ Histoire générée:', storyData.title);

//     // 🎨 Étape 2 : Génère les images pour chaque page
//     for (let i = 0; i < storyData.pages.length && i < numberOfPages; i++) {
//       const pageData = storyData.pages[i];

//       // Prompt image cohérent avec les personnages et le style
//       const imagePrompt = `
// Children's book illustration: ${pageData.sceneDescription}

// Characters: ${storyData.characters.join(', ')}
// Setting: ${storyData.setting}
// Style: soft watercolor, pastel colors, warm lighting, gentle lines, professional children's book illustration, page ${i + 1} of ${numberOfPages}
// High quality, detailed, consistent character design
//     `.trim();

//       console.log(`🎨 Génération image page ${i + 1}/${numberOfPages}...`);

//       const base64Image = await this.generateImage(imagePrompt);
//       const fileName = `story_${Date.now()}_page_${i + 1}.png`;
//       const imageUrl = await this.downloadAndSaveImage(base64Image, fileName);

//       pages.push({
//         page: i + 1,
//         text: pageData.text,
//         imagePrompt,
//         imageUrl,
//       });

//       // Pause pour éviter le rate limiting
//       if (i < numberOfPages - 1) {
//         await new Promise(resolve => setTimeout(resolve, 1500));
//       }
//     }

//     return pages;
//   }

//   /**
//    * Méthode simple de fallback
//    */
//   private async generateStoryWithPagesSimple(prompt: string, numberOfPages: number): Promise<StoryPage[]> {
//     const pages: StoryPage[] = [];

//     for (let i = 1; i <= numberOfPages; i++) {
//       const pagePrompt = `
// Écris la page ${i} sur ${numberOfPages} d'une histoire pour enfants basée sur : "${prompt}"
// ${i === 1 ? 'Commence l\'histoire.' : i === numberOfPages ? 'Termine l\'histoire.' : 'Continue l\'histoire.'}
// 2-3 phrases maximum, style simple et engageant.
//     `.trim();

//       const text = await this.generateTextForPage(pagePrompt);

//       const imagePrompt = `Children's book illustration, page ${i}: ${text.substring(0, 150)}, watercolor style, pastel colors, cute characters`;

//       const base64Image = await this.generateImage(imagePrompt);
//       const fileName = `story_${Date.now()}_page_${i}.png`;
//       const imageUrl = await this.downloadAndSaveImage(base64Image, fileName);

//       pages.push({ page: i, text, imagePrompt, imageUrl });

//       await new Promise(resolve => setTimeout(resolve, 1000));
//     }

//     return pages;
//   }
//   /**
//    * Génère le texte d'une page avec Gemini
//    */

//   // async listAvailableModels(): Promise<void> {
//   //   try {
//   //     const url = `https://generativelanguage.googleapis.com/v1/models?key=${this.geminiApiKey}`;
//   //     const response = await axios.get(url);

//   //     console.log('📋 Modèles disponibles:');
//   //     response.data.models?.forEach((model: any) => {
//   //       console.log(`  - ${model.name} (${model.supportedGenerationMethods?.join(', ')})`);
//   //     });
//   //   } catch (err) {
//   //     console.error('Erreur listage modèles:', err.response?.data || err.message);
//   //   }
//   // }

//   private async generateTextForPage(prompt: string): Promise<string> {
//     try {
//       const url = `https://generativelanguage.googleapis.com/v1/models/gemini-2.5-flash:generateContent?key=${this.geminiApiKey}`;

//       const response = await axios.post(url, {
//         contents: [
//           {
//             parts: [{ text: prompt }],
//           },
//         ],
//         generationConfig: {
//           maxOutputTokens: 1024,
//           temperature: 0.7,
//         },
//       });

//       const text = response.data.candidates?.[0]?.content?.parts?.[0]?.text || 'Texte non généré';
//       return text;
//     } catch (err) {
//       console.error('Erreur API Gemini:', err.response?.data || err.message);
//       throw new HttpException('Erreur génération texte', 500);
//     }
//   }

//   /**
//    * Génération d'une image avec Imagen
//    */
// async generateImage(prompt: string, referenceImageBase64?: string): Promise<string> {
//   try {
//     const projectId = 'flun-475902';
//     const location = 'us-central1';
//     const model = 'imagegeneration@006';
    
//     const endpoint = `projects/${projectId}/locations/${location}/publishers/google/models/${model}`;

//     // ✅ Structure exacte pour Imagen selon la doc Google
//     const request: any = {
//       endpoint: endpoint,
//       instances: [
//         {
//           prompt: prompt,
//         }
//       ],
//       parameters: {
//         sampleCount: 1,
//       }
//     };

//     console.log('📤 Envoi requête Imagen vers:', endpoint);
//     console.log('📝 Prompt:', prompt.substring(0, 100));

//     const [response] = await this.imageClient.predict(request);

//     console.log('📥 Réponse reçue, predictions:', response.predictions?.length);

//     if (!response.predictions || response.predictions.length === 0) {
//       console.error('❌ Pas de predictions dans la réponse');
//       throw new Error('Aucune prédiction retournée');
//     }

//     const prediction = response.predictions[0] as any;
//     console.log('🔍 Clés de prediction:', Object.keys(prediction));

//     // Imagen peut retourner l'image sous différentes clés
//     const base64Image = 
//       prediction.bytesBase64Encoded || 
//       prediction.image?.bytesBase64Encoded ||
//       prediction.b64_json;

//     if (!base64Image) {
//       console.error('❌ Structure complète:', JSON.stringify(prediction, null, 2));
//       throw new Error('Image non trouvée dans la réponse');
//     }

//     console.log('✅ Image générée');
//     return base64Image;
//   } catch (err: any) {
//     console.error('❌ Erreur complète:', err);
    
//     // Si Imagen ne marche vraiment pas, utilise un placeholder
//     console.log('⚠️ Utilisation d\'un placeholder à la place');
//     return await this.generatePlaceholderImage(prompt);
//   }
// }

// /**
//  * Génère une image placeholder en attendant que Imagen fonctionne
//  */
// private async generatePlaceholderImage(prompt: string): Promise<string> {
//   try {
//     const text = encodeURIComponent('Story Image');
//     const url = `https://placehold.co/512x512/e3d5ca/6b4423?text=${text}`;
    
//     const response = await axios.get(url, { responseType: 'arraybuffer' });
//     return Buffer.from(response.data).toString('base64');
//   } catch {
//     // Image 1x1 pixel transparente en dernier recours
//     return 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
//   }
// }
//   /**
//    * Sauvegarde l'image localement et retourne l'URL pour le frontend
//    */
//   private async downloadAndSaveImage(base64Image: string, fileName: string): Promise<string> {
//     const imagesDir = path.resolve('./images');
//     if (!fs.existsSync(imagesDir)) fs.mkdirSync(imagesDir);

//     const filePath = path.join(imagesDir, fileName);
//     fs.writeFileSync(filePath, Buffer.from(base64Image, 'base64'));

//     return `http://localhost:3000/images/${fileName}`;
//   }
// }

import { Injectable, HttpException } from '@nestjs/common';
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
  private geminiApiKey: string;

  constructor() {
    this.geminiApiKey = process.env.GEMINI_API_KEY || '';
    
    if (!this.geminiApiKey) {
      throw new Error('GEMINI_API_KEY manquante dans .env');
    }

    console.log('✅ Gemini Service initialisé (texte uniquement)');
  }

  /**
   * Génère une histoire avec plusieurs pages
   */
  async generateStoryWithPages(prompt: string, numberOfPages: number): Promise<StoryPage[]> {
    const pages: StoryPage[] = [];

    console.log('📖 Génération de l\'histoire...');

    for (let i = 1; i <= numberOfPages; i++) {
      const pagePrompt = `
Tu es un auteur de livres pour enfants. Voici le contexte de l'histoire :
"${prompt}"

Écris le texte de la page ${i} sur ${numberOfPages}.
${i === 1 ? 'Commence l\'histoire en introduisant les personnages.' : ''}
${i === numberOfPages ? 'Termine l\'histoire avec une conclusion positive.' : ''}
${i > 1 && i < numberOfPages ? 'Continue l\'histoire de manière captivante.' : ''}

Règles :
- Adapté aux enfants de 4-8 ans
- 2-4 phrases courtes et simples
- Vocabulaire simple et engageant
- Pas de dialogue complexe

Réponds UNIQUEMENT avec le texte de l'histoire, sans titre ni numéro de page.
      `.trim();

      console.log(`📝 Page ${i}/${numberOfPages}...`);
      const text = await this.generateTextForPage(pagePrompt);

      // Génère un placeholder coloré
      const imageUrl = await this.generateColorfulPlaceholder(i, numberOfPages);

      pages.push({
        page: i,
        text: text.trim(),
        imagePrompt: `Illustration pour: ${text.substring(0, 100)}`,
        imageUrl,
      });

      // Petite pause entre les pages
      if (i < numberOfPages) {
        await new Promise(resolve => setTimeout(resolve, 500));
      }
    }

    console.log('✅ Histoire complète !');
    return pages;
  }

  /**
   * Génère du texte avec l'API Gemini
   */
  private async generateTextForPage(prompt: string): Promise<string> {
    try {
      const url = `https://generativelanguage.googleapis.com/v1/models/gemini-2.5-flash:generateContent?key=${this.geminiApiKey}`;

      const response = await axios.post(url, {
        contents: [
          {
            parts: [{ text: prompt }],
          },
        ],
        generationConfig: {
          maxOutputTokens: 1024,
          temperature: 0.7,
        },
      });

      const text = response.data.candidates?.[0]?.content?.parts?.[0]?.text || 'Texte non généré';
      return text;
    } catch (err: any) {
      console.error('❌ Erreur Gemini:', err.response?.data || err.message);
      throw new HttpException('Erreur génération texte', 500);
    }
  }

  /**
   * Génère un placeholder coloré et joli
   */
  private async generateColorfulPlaceholder(pageNumber: number, totalPages: number): Promise<string> {
    try {
      // Couleurs pastel pour livre d'enfants
      const colors = [
        'FFB6C1/FF69B4', // Rose
        'B0E0E6/4682B4', // Bleu ciel
        'F0E68C/FFD700', // Jaune
        '98FB98/90EE90', // Vert clair
        'DDA0DD/BA55D3', // Violet
        'FFDAB9/FFA07A', // Pêche
      ];

      const colorPair = colors[(pageNumber - 1) % colors.length];
      const text = encodeURIComponent(`Page ${pageNumber}`);
      const url = `https://placehold.co/512x512/${colorPair}?text=${text}&font=raleway`;

      const response = await axios.get(url, { responseType: 'arraybuffer' });
      const base64Image = Buffer.from(response.data).toString('base64');

      // Sauvegarde l'image
      const fileName = `story_${Date.now()}_page_${pageNumber}.png`;
      const imagesDir = path.resolve('./images');
      if (!fs.existsSync(imagesDir)) fs.mkdirSync(imagesDir);

      const filePath = path.join(imagesDir, fileName);
      fs.writeFileSync(filePath, Buffer.from(base64Image, 'base64'));

      return `http://localhost:3000/images/${fileName}`;
    } catch (err) {
      console.error('⚠️ Erreur placeholder:', err.message);
      // Retourne une data URL simple en cas d'erreur
      return 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    }
  }
}