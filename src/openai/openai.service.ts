import { Injectable, HttpException } from '@nestjs/common';
import { OpenAI } from 'openai';
import axios from 'axios';
import * as fs from 'fs';
import * as path from 'path';

@Injectable()
export class OpenAiService {
  private openai = new OpenAI({
    apiKey: process.env.OPENAI_API_KEY,
  });

  async generateStoryWithPages(
    prompt: string,
    numberOfPages: number,
  ): Promise<{ page: number; text: string; imagePrompt: string; imageUrl: string }[]> {
    const fullPrompt = `
Tu es un auteur d'histoires pour enfants âgés de 5 à 8 ans. Crée une histoire en ${numberOfPages} pages sur le thème : "${prompt}".

Pour chaque page, fournis :
- Un court texte narratif (max 30 mots)
- Une brève description d’image pour illustrer cette page.

Toutes les images doivent être dans un **style d’illustration pour livre jeunesse** :
- Style dessin animé simple
- Couleurs pastel
- Lignes douces
- Les personnages créés sont toujours identiques du début à la fin de l'histoire (même apparence, vêtements, etc.)

Réponds **uniquement** au format JSON. **Sans aucun texte avant ou après.**

Exemple :
[
  {
    "page": 1,
    "text": "Pacha le petit chat curieux découvre une porte magique au fond du jardin.",
    "imagePrompt": "Pacha, un petit chat beige avec un foulard rouge, découvre une porte brillante dans un jardin fleuri. Style livre pour enfants, dessin simple, couleurs pastel."
  },
  ...
]

Maintenant, génère une histoire complète en ${numberOfPages} pages selon ce format.
`;

    const response = await this.openai.chat.completions.create({
      model: 'gpt-4',
      temperature: 0.8,
      messages: [
        { role: 'system', content: 'Tu es un auteur de contes pour enfants.' },
        { role: 'user', content: fullPrompt },
      ],
    });

    const content = response.choices[0].message.content;
    if (!content) throw new HttpException('Aucune réponse reçue d’OpenAI.', 500);

    // 🔍 Nettoyage JSON
    const start = content.indexOf('[');
    const end = content.lastIndexOf(']');
    if (start === -1 || end === -1) throw new Error('Format JSON invalide.');

    let pages: any[] = [];
    try {
      pages = JSON.parse(content.substring(start, end + 1));
      if (!Array.isArray(pages)) throw new Error('Réponse JSON non conforme.');
    } catch (err) {
      console.error('Erreur parsing JSON OpenAI:', err);
      throw new HttpException('Erreur de parsing JSON', 500);
    }

    // 📸 Générer les images avec DALL·E 3 + sauvegarde locale
    for (const page of pages) {
      const imageResponse = await this.openai.images.generate({
        model: 'dall-e-3',
        prompt: page.imagePrompt,
        n: 1,
        size: '1024x1024',
      });

      const imageUrl = imageResponse.data?.[0]?.url;
      if (!imageUrl) throw new HttpException('Erreur génération image', 500);

      const fileName = `story_${Date.now()}_page_${page.page}.png`;
      page.imageUrl = await this.downloadAndSaveImage(imageUrl, fileName);
    }

    return pages;
  }

  private async downloadAndSaveImage(imageUrl: string, fileName: string): Promise<string> {
    const imagesDir = path.resolve('./images');
    if (!fs.existsSync(imagesDir)) {
      fs.mkdirSync(imagesDir);
    }

    const response = await axios.get(imageUrl, { responseType: 'arraybuffer' });
    const filePath = path.join(imagesDir, fileName);
    fs.writeFileSync(filePath, response.data);

    // Adapter l’URL à ton serveur/domaine si besoin
    return `http://192.168.1.95:3000/images/${fileName}`;
  }
}
