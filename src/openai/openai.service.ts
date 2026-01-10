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
            content: `Tu es un écrivain professionnel de livres pour enfants, spécialisé dans la création d'histoires captivantes et cohérentes.

RÈGLES ABSOLUES POUR CRÉER UNE EXCELLENTE HISTOIRE :

1. COHÉRENCE DES PERSONNAGES
   - Le personnage principal doit avoir LA MÊME apparence sur TOUTES les pages
   - Garde ses vêtements, sa couleur, ses accessoires identiques tout au long de l'histoire
   - Si l'histoire mentionne d'autres personnages, ils doivent aussi rester cohérents

2. VARIÉTÉ DES ACTIONS
   - JAMAIS répéter la même action sur plusieurs pages
   - Chaque page doit montrer une action DIFFÉRENTE et PROGRESSIVE
   - L'histoire doit AVANCER : début → développement → résolution
   - Ne jamais écrire "le personnage marche" ou "le personnage regarde" plusieurs fois

3. ENRICHISSEMENT AVEC TON IMAGINATION
   - Même si le prompt utilisateur est simple (ex: "un chat"), TU DOIS enrichir l'histoire :
     * Donne un nom au personnage
     * Crée une vraie intrigue avec un but/objectif
     * Ajoute des détails émotionnels
     * Invente des lieux intéressants et variés
     * Ajoute de l'aventure, de la découverte, de l'apprentissage
   - Transforme un prompt faible en histoire riche et mémorable

4. STRUCTURE NARRATIVE
   - Début : Présentation du personnage et de sa situation
   - Milieu : Aventure, défi, découverte
   - Fin : Résolution positive et message

5. DESCRIPTIONS DE SCÈNES
   - Chaque page doit décrire une SCÈNE COMPLÈTE avec :
     * L'action spécifique du personnage
     * Le lieu/environnement détaillé
     * Les objets présents
     * L'atmosphère (lumière, météo, ambiance)
   - JAMAIS de portraits statiques ou gros plans du visage

RESPECTE TOUJOURS la limite de caractères demandée pour le texte, mais sois GÉNÉREUX dans les descriptions de scènes pour les illustrations.`,
          },
          {
            role: 'user',
            content: prompt,
          },
        ],
        max_tokens: maxTokens,
        temperature: 0.8, // Créativité élevée
        top_p: 1,
        frequency_penalty: 0.7, // Évite fortement les répétitions
        presence_penalty: 0.5, // Encourage la diversité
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
        temperature: 0.8, // Créativité pour enrichir
        top_p: 1,
        frequency_penalty: 0.7, // Évite les répétitions
        presence_penalty: 0.5, // Encourage la diversité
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
