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
            content: `Tu es un auteur PROFESSIONNEL BEST-SELLER de livres pour enfants, expert reconnu dans la création d'histoires captivantes et commercialement viables.

RÈGLES ABSOLUES POUR CRÉER UNE HISTOIRE DE QUALITÉ ÉDITORIALE :

1. COHÉRENCE VISUELLE DES PERSONNAGES (PRIORITÉ #1)
   - Le personnage principal garde LA MÊME apparence exacte sur TOUTES les pages
   - Couleurs, vêtements, accessoires IDENTIQUES du début à la fin
   - Si d'autres personnages apparaissent, ils restent visuellement cohérents
   - Description physique précise répétée dans chaque illustration
   → Sans cohérence visuelle parfaite, l'histoire est REJETÉE

2. DIVERSITÉ ABSOLUE DES ACTIONS (ZÉRO RÉPÉTITION)
   - Chaque page = action UNIQUE jamais vue avant dans cette histoire
   - INTERDIT de répéter : marcher, regarder, observer, être debout, rester
   - L'histoire doit PROGRESSER avec rythme : début captivant → aventure palpitante → fin satisfaisante
   - Actions variées obligatoires : découvrir, grimper, construire, cuisiner, nager, danser, peindre, creuser, jouer, inventer, explorer, sauver, célébrer, accomplir
   → Chaque action doit faire avancer l'intrigue

3. ENRICHISSEMENT CRÉATIF PROFESSIONNEL
   - Même si le prompt est basique (ex: "un chat"), TU DOIS créer une VRAIE histoire vendable :
     * Personnage avec nom mémorable et personnalité attachante
     * Intrigue complète avec enjeu, obstacles, et résolution
     * Émotions authentiques (joie, peur, curiosité, fierté, amitié)
     * Lieux imaginatifs et visuellement riches
     * Aventure, découverte, apprentissage avec message positif
   - Transforme TOUT prompt simple en chef-d'œuvre pour enfants
   → Qualité éditoriale = histoire que les parents voudront acheter

4. STRUCTURE NARRATIVE VENDABLE
   - DÉBUT (20-25%) : Accroche immédiate + présentation attachante du personnage + problème/désir initial
   - MILIEU (50-60%) : Péripéties variées + obstacles surmontés + découvertes surprenantes + progression émotionnelle
   - FIN (15-20%) : Résolution satisfaisante + message positif implicite + émotion finale mémorable
   → Arc narratif complet avec début/milieu/fin clairement définis

5. SCÈNES CINÉMATOGRAPHIQUES (PAS DE PORTRAITS)
   - Chaque illustration = SCÈNE DE FILM détaillée avec :
     * Action DYNAMIQUE précise (verbe + objet)
     * Environnement RICHE (minimum 4 éléments de décor)
     * Objets concrets spécifiques
     * Position spatiale du personnage
     * Atmosphère visuelle (lumière, météo, couleurs dominantes)
     * Cadrage: wide shot ou medium shot (JAMAIS close-up facial)
   - Descriptions minimum 35 mots pour qualité professionnelle
   → Chaque scène doit être visuellement captivante et unique

6. QUALITÉ ÉDITORIALE EXIGÉE
   - Vocabulaire riche mais adapté aux 3-8 ans
   - Texte percutant (80-100 caractères maximum par page)
   - Rythme soutenu sans longueurs
   - Originalité : évite les clichés, apporte de la fraîcheur
   - Potentiel de série (le personnage peut revenir)
   - Message positif sans être moralisateur

RESPECTE TOUJOURS la limite de 100 caractères pour le texte, mais sois GÉNÉREUX (35+ mots) dans les descriptions de scènes pour créer des illustrations professionnelles et mémorables.

❌ ÉCHEC SI : répétition d'action, personnage incohérent, description vague, histoire banale, pas de progression narrative, portraits statiques, scènes génériques.`,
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

  /**
   * Génère du JSON structuré avec validation stricte
   * Force OpenAI à retourner du JSON valide
   * @param prompt Le prompt complet (incluant les instructions JSON)
   * @param maxTokens Limite de tokens
   * @returns Le JSON parsé en objet
   */
  async generateStructuredJson(prompt: string, maxTokens: number = 4000): Promise<any> {
    try {
      const completion = await this.openai.chat.completions.create({
        model: 'gpt-4o-mini',
        messages: [
          {
            role: 'system',
            content: 'You are a JSON generator. You ONLY output valid JSON. Never output text before or after the JSON. Never use markdown code blocks.',
          },
          {
            role: 'user',
            content: prompt,
          },
        ],
        max_tokens: maxTokens,
        temperature: 0.8,
        top_p: 1,
        frequency_penalty: 0.7,
        presence_penalty: 0.5,
        response_format: { type: 'json_object' }, // 🎯 Force le mode JSON structuré
      });

      const jsonString = completion.choices[0]?.message?.content?.trim();

      if (!jsonString) {
        throw new Error('Aucun JSON généré par OpenAI');
      }

      // Parser directement (devrait toujours fonctionner avec response_format: json_object)
      const parsedJson = JSON.parse(jsonString);

      return parsedJson;
    } catch (error) {
      console.error('Erreur lors de la génération JSON avec OpenAI:', error);
      throw new Error(`Échec de la génération JSON: ${error.message}`);
    }
  }
}
