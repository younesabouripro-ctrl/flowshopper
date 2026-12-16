import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const PHOTO = /^(FS-\d{4})\.(jpe?g|png|webp)$/i;

const MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

/**
 * Index des photos facultatives des produits.
 * Le dossier est lu une fois au démarrage : FS-0001.jpg → photo du produit FS-0001.
 */
export function createImageIndex(dir: string) {
  const files = new Map<string, string>(); // id produit → nom du fichier
  if (existsSync(dir)) {
    for (const file of readdirSync(dir)) {
      const match = PHOTO.exec(file);
      if (match) files.set(match[1].toUpperCase(), file);
    }
  }

  return {
    count: () => files.size,
    /** URL de la photo d'un produit, ou null s'il n'en a pas. */
    urlFor: (productId: string) => {
      const file = files.get(productId);
      return file ? `/api/images/${encodeURIComponent(file)}` : null;
    },
    /** Chemin et type du fichier demandé, seulement s'il fait partie de l'index. */
    resolve: (file: string) => {
      const match = PHOTO.exec(file);
      if (!match || files.get(match[1].toUpperCase()) !== file) return null;
      return { path: join(dir, file), mime: MIME[match[2].toLowerCase()] };
    },
  };
}

export type ImageIndex = ReturnType<typeof createImageIndex>;
