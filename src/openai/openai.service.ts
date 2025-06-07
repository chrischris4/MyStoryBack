import { Injectable, HttpException } from '@nestjs/common';
import { OpenAI } from 'openai';

@Injectable()
export class OpenAiService {
  private openai = new OpenAI({
    apiKey: process.env.OPENAI_API_KEY,
  });

  async generateStoryWithPages(prompt: string, numberOfPages: number): Promise<
    { page: number; text: string; imagePrompt: string; imageUrl?: string }[]
  > {
    const fullPrompt = `
Tu es un auteur d'histoires anglais pour enfants anglais âgés de 5 à 8 ans. Crée une histoire en ${numberOfPages} pages en anglais sur le thème : "${prompt}".

Pour chaque page, fournis :
- Un court texte narratif (max 30 mots)
- Une brève description d’image pour illustrer cette page.
- En anglais

Toutes les images doivent être dans un **style d’illustration pour livre jeunesse** :
- Style dessin animé simple
- Couleurs pastel
- Lignes douces
- Les personnages créés sont toujours identiques du début à la fin de l'histoire (même apparence, vêtements, etc.)

Réponds **uniquement** au format JSON et en anglais. **Ne dis rien d’autre**. **Sans aucun texte avant ou après.**

Exemple :
[
  {
    "page": 1,
    "text": "Pacha le petit chat curieux découvre une porte magique au fond du jardin.",
    "imagePrompt": "Pacha, un petit chat beige avec un foulard rouge, découvre une porte brillante dans un jardin fleuri. Style livre pour enfants, dessin simple, couleurs pastel."
  },
  {
    "page": 2,
    "text": "Il traverse la porte et arrive dans une forêt enchantée pleine de lucioles.",
    "imagePrompt": "Pacha, le même petit chat beige avec son foulard rouge, marche dans une forêt magique illuminée par des lucioles. Style cohérent avec l’image de la page 1."
  }
]

Maintenant, génère une histoire complète en ${numberOfPages} pages selon ce format :
[
  {
    "page": 1,
    "text": "...",
    "imagePrompt": "..."
  },
  ...
]
`;

    const response = await this.openai.chat.completions.create({
      model: 'gpt-4',
      messages: [
        { role: 'system', content: 'Tu es un auteur de contes pour enfants.' },
        { role: 'user', content: fullPrompt },
      ],
      temperature: 0.8,
    });

    const content = response.choices[0].message.content;
    if (!content) {
      throw new HttpException('No story content returned from OpenAI', 500);
    }

    // Debug : log raw content to inspect formatting
    console.log('Contenu brut OpenAI:', content);

    try {
      // Nettoyage basique : supprimer tout texte avant et après le JSON
      // Recherche le premier '[' et le dernier ']'
      const startIndex = content.indexOf('[');
      const endIndex = content.lastIndexOf(']');
      if (startIndex === -1 || endIndex === -1) {
        throw new Error('Format JSON invalide, crochets manquants');
      }

      const jsonString = content.substring(startIndex, endIndex + 1);

      // Parse sécurisé
      const pages = JSON.parse(jsonString);

      if (!Array.isArray(pages)) {
        throw new Error('La réponse JSON n’est pas un tableau');
      }

      return pages;
    } catch (error) {
      console.error('Erreur lors du parsing JSON:', error);
      throw new HttpException(
        'Erreur lors de la génération de l’histoire : JSON invalide',
        500,
      );
    }
  }

}
