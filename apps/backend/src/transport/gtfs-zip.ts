import * as fs from 'fs';
import * as path from 'path';
import { pipeline } from 'stream/promises';
import * as yauzl from 'yauzl';

/** Taille décompressée de chaque fichier du ZIP, lue sans rien décompresser. */
export async function listZip(zipPath: string): Promise<Map<string, number>> {
  const zip = await yauzl.openPromise(zipPath);
  const sizes = new Map<string, number>();
  for await (const entry of zip.eachEntry()) {
    sizes.set(entry.fileName, entry.uncompressedSize);
  }
  return sizes;
}

/**
 * Extrait les fichiers demandés, au fil de l'eau.
 *
 * `stop_times.txt` pèse 1 Go : décompressé d'un bloc, il demandait plus de 2 Go
 * de mémoire et faisait tomber l'API en pleine nuit. Chaque fichier est écrit à
 * côté puis renommé : une extraction interrompue ne laisse pas de fichier tronqué.
 */
export async function extractZip(
  zipPath: string,
  directory: string,
  wanted: ReadonlySet<string>,
): Promise<void> {
  await fs.promises.mkdir(directory, { recursive: true });
  const zip = await yauzl.openPromise(zipPath);
  for await (const entry of zip.eachEntry()) {
    // Seuls des noms connus sont écrits : aucun chemin ne vient de l'archive.
    if (!wanted.has(entry.fileName)) continue;
    // nosemgrep: javascript.lang.security.audit.path-traversal.path-join-resolve-traversal.path-join-resolve-traversal
    const target = path.join(directory, path.basename(entry.fileName));
    const partial = `${target}.part`;
    await pipeline(
      await zip.openReadStreamPromise(entry),
      fs.createWriteStream(partial),
    );
    await fs.promises.rename(partial, target);
  }
}
