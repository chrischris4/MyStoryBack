import { Injectable } from '@nestjs/common';
import OpenAI from 'openai';

@Injectable()
export class OpenAIService {
  private openai: OpenAI;

  constructor() {
    this.openai = new OpenAI({
      apiKey: process.env.OPENAI_API_KEY,
    });
  }

  /**
   * Génère une histoire avec GPT-4o-mini
   * @param prompt Le prompt pour la génération
   * @param maxTokens Limite de tokens (défaut: 2000)
   * @returns Le texte généré
   */
  async generateStory(prompt: string, maxTokens: number = 2000): Promise<string> {
    try {
      const completion = await this.openai.chat.completions.create({
        model: 'gpt-4o-mini',
        messages: [
          {
            role: 'system',
            content: 'Tu es un écrivain créatif qui génère des histoires captivantes pour enfants et adultes. Respecte toujours la limite de caractères demandée.',
          },
          {
            role: 'user',
            content: prompt,
          },
        ],
        max_tokens: maxTokens,
        temperature: 0.8, // Créativité élevée
        top_p: 1,
        frequency_penalty: 0.5, // Évite les répétitions
        presence_penalty: 0.3,
      });

      const generatedText = completion.choices[0]?.message?.content?.trim();

      if (!generatedText) {
        throw new Error('Aucun texte généré par OpenAI');
      }

      return generatedText;
    } catch (error) {
      console.error('Erreur lors de la génération avec OpenAI:', error);
      throw new Error(`Échec de la génération avec OpenAI: ${error.message}`);
    }
  }

  /**
   * Génère du texte avec un prompt personnalisé
   * @param systemPrompt Instructions système
   * @param userPrompt Prompt utilisateur
   * @param maxTokens Limite de tokens
   * @returns Le texte généré
   */
  async generateText(
    systemPrompt: string,
    userPrompt: string,
    maxTokens: number = 2000,
  ): Promise<string> {
    try {
      const completion = await this.openai.chat.completions.create({
        model: 'gpt-4o-mini',
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        max_tokens: maxTokens,
        temperature: 0.7,
      });

      const generatedText = completion.choices[0]?.message?.content?.trim();

      if (!generatedText) {
        throw new Error('Aucun texte généré par OpenAI');
      }

      return generatedText;
    } catch (error) {
      console.error('Erreur lors de la génération avec OpenAI:', error);
      throw new Error(`Échec de la génération avec OpenAI: ${error.message}`);
    }
  }
}
