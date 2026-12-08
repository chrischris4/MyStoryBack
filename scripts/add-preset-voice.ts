// 🔇 VOIX DÉSACTIVÉES : fichier commenté, à réactiver plus tard
/*
/**
 * Ajoute (ou met à jour) une voix de la bibliothèque Flun.
 * Usage : npm run voice:add -- <fishModelId> "<Nom>" <NARRATOR|CHILD|WOMAN|MAN|ELDER|CREATURE> [fr|en]
 * Pour retirer une voix : npm run voice:add -- <fishModelId> --disable
 *\/
import { PrismaClient, VoiceCategory, VoiceKind } from '../generated/prisma';

async function main() {
  const [fishModelId, nameOrFlag, category, language = 'fr'] = process.argv.slice(2);
  const prisma = new PrismaClient();

  try {
    if (!fishModelId) throw new Error('fishModelId manquant');

    if (nameOrFlag === '--disable') {
      await prisma.voice.update({ where: { fishModelId }, data: { isActive: false } });
      console.log(`🔇 Voix ${fishModelId} désactivée`);
      return;
    }

    if (!nameOrFlag || !Object.values(VoiceCategory).includes(category as VoiceCategory)) {
      throw new Error(`Usage : <fishModelId> "<Nom>" <${Object.values(VoiceCategory).join('|')}> [fr|en]`);
    }

    const voice = await prisma.voice.upsert({
      where: { fishModelId },
      create: { fishModelId, name: nameOrFlag, category: category as VoiceCategory, language, kind: VoiceKind.PRESET },
      update: { name: nameOrFlag, category: category as VoiceCategory, language, isActive: true, previewUrl: null },
    });
    console.log(`✅ Voix #${voice.id} "${voice.name}" (${voice.category}, ${voice.language})`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('❌', err.message);
  process.exit(1);
});

*/
