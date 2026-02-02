import { Injectable } from '@nestjs/common';
import { Resend } from 'resend';

@Injectable()
export class EmailService {
  private resend: Resend;

  constructor() {
    this.resend = new Resend(process.env.RESEND_API_KEY);
  }

  /**
   * Envoie un email de réinitialisation de mot de passe
   */
  async sendPasswordResetEmail(email: string, code: string, userName?: string): Promise<boolean> {
    try {
      const { error } = await this.resend.emails.send({
        from: process.env.EMAIL_FROM || 'MyStory <noreply@mystory.app>',
        to: 'contact.flun@gmail.com', // À remplacer par "email" en production
        subject: 'Réinitialisation de votre mot de passe Flun',
        html: this.getPasswordResetTemplate(code, userName),
      });

      if (error) {
        console.error('❌ Erreur envoi email Resend:', error);
        return false;
      }

      console.log(`✅ Email de réinitialisation envoyé à ${email}`);
      return true;
    } catch (error) {
      console.error('❌ Erreur envoi email:', error);
      return false;
    }
  }

  /**
   * Template HTML pour l'email de réinitialisation
   */
  private getPasswordResetTemplate(code: string, userName?: string): string {
    const name = userName || 'Cher utilisateur';

    return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Réinitialisation de mot de passe</title>
</head>
<body style="margin: 0; padding: 0; font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; background-color: #f4f4f4;">
  <table role="presentation" style="width: 100%; border-collapse: collapse;">
    <tr>
      <td align="center" style="padding: 40px 0;">
        <table role="presentation" style="width: 600px; border-collapse: collapse; background-color: #ffffff; border-radius: 16px; box-shadow: 0 4px 6px rgba(0, 0, 0, 0.1); overflow: hidden;">
          
          <tr>
            <td style="padding: 40px 40px 20px; text-align: center; background-color: #5FD5FF;">
              <h1 style="margin: 0; color: #ffffff; font-size: 28px; font-weight: 600;">Flun</h1>
              <p style="margin: 10px 0 0; color: #ffffff; font-size: 14px;">Créez des histoires magiques pour vos enfants</p>
            </td>
          </tr>

          <tr>
            <td style="padding: 40px;">
              <h2 style="margin: 0 0 20px; color: #333333; font-size: 22px; font-weight: 600;">Bonjour ${name},</h2>

              <p style="margin: 0 0 20px; color: #666666; font-size: 16px; line-height: 1.6;">
                Vous avez demandé à réinitialiser votre mot de passe. Voici votre code de vérification :
              </p>

              <div style="background-color: #5FD5FF; border-radius: 12px; padding: 30px; text-align: center; margin: 30px 0;">
                <p style="margin: 0 0 10px; color: #ffffff; font-size: 14px; text-transform: uppercase; letter-spacing: 2px;">Votre code</p>
                <p style="margin: 0; color: #ffffff; font-size: 42px; font-weight: 700; letter-spacing: 8px;">${code}</p>
              </div>

              <p style="margin: 0 0 20px; color: #666666; font-size: 16px; line-height: 1.6;">
                Ce code expire dans <strong>15 minutes</strong>.
              </p>

              <p style="margin: 0 0 10px; color: #999999; font-size: 14px; line-height: 1.6;">
                Si vous n'avez pas demandé cette réinitialisation, vous pouvez ignorer cet email.
              </p>
            </td>
          </tr>

          <tr>
            <td style="background-color: #5FD5FF; padding: 30px 40px; text-align: center;">
              <p style="margin: 0 0 15px; color: #ffffff; font-size: 18px; font-weight: 600;">Suis-nous !</p>
              
              <table role="presentation" align="center" style="margin: 0 auto;">
                <tr>
                  <td style="padding: 0 12px;">
                    <a href="#" style="text-decoration: none;">
                      <img src="https://img.icons8.com/ios-glyphs/60/ffffff/instagram-new.png" width="30" height="30" alt="Instagram" style="display: block; border: 0;">
                    </a>
                  </td>
                  <td style="padding: 0 12px;">
                    <a href="#" style="text-decoration: none;">
                      <img src="https://img.icons8.com/material-sharp/48/ffffff/twitterx--v2.png" width="30" height="30" alt="X" style="display: block; border: 0;">
                    </a>
                  </td>
                  <td style="padding: 0 12px;">
                    <a href="#" style="text-decoration: none;">
                      <img src="https://img.icons8.com/ios-glyphs/60/ffffff/facebook-f.png" width="30" height="30" alt="Facebook" style="display: block; border: 0;">
                    </a>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <tr>
            <td style="padding: 20px 40px; text-align: center;">
              <p style="margin: 0; color: #999999; font-size: 12px;">
                © 2026 Flun. Tous droits réservés.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>
    `.trim();
  }
}
