import { Injectable } from '@nestjs/common';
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
Tu es un auteur d'histoires pour enfants âgés de 5 à 8 ans. Crée une histoire en ${numberOfPages} pages sur le thème : "${prompt}".

Pour chaque page, fournis :
- Un court texte narratif (max 30 mots)
- Une brève description d’image pour illustrer cette page.

Toutes les images doivent être dans un **style d’illustration pour livre jeunesse** :
- Style dessin animé simple
- Couleurs pastel
- Lignes douces
- Les personnages crée sont toujours identique du début à la fin de l'histoire (même apparence, vêtements, etc.)

Réponds uniquement au format JSON.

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
        { role: 'user', content: fullPrompt }
      ],
      temperature: 0.8,
    });

    const content = response.choices[0].message.content;
    if (!content) {
      throw new Error('No story content returned from OpenAI');
    }

    try {
      // 👉 Extraction sécurisée du tableau JSON avec regex
      const match = content.match(/\[\s*{[\s\S]*?}\s*\]/);
      if (!match) {
        throw new Error('Aucun tableau JSON trouvé dans la réponse OpenAI');
      }

      const pages = JSON.parse(match[0]);

      for (const page of pages) {
        const imageUrl = await this.generateImage(page.imagePrompt);
        page.imageUrl = imageUrl;
      }

      return pages;
    } catch (e) {
      console.error('Erreur de parsing JSON depuis OpenAI :', content);
      throw new Error('Erreur lors de la génération de l’histoire.');
    }
  }




  async generateImage(prompt: string): Promise<string> {
    const response = await this.openai.images.generate({
      model: 'dall-e-3',
      prompt,
      n: 1,
      size: '1024x1024',
    });

    const image = response.data?.[0];

    if (!image?.url) {
      throw new Error('No image URL returned from OpenAI');
    }

    return image.url;
  }

}

