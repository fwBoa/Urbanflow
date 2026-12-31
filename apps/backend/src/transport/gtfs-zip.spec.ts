import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { crc32, deflateRawSync } from 'zlib';
import { extractZip, listZip } from './gtfs-zip';

/** Archive ZIP minimale, écrite à la main pour ne dépendre d'aucun outil. */
function zipOf(files: Record<string, string>): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = deflateRawSync(text);
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0);
    common.writeUInt16LE(8, 4);
    common.writeUInt32LE(crc32(text), 10);
    common.writeUInt32LE(data.length, 14);
    common.writeUInt32LE(Buffer.byteLength(text), 18);
    common.writeUInt16LE(name.length, 22);
    const local = Buffer.concat([
      Buffer.from('PK\x03\x04', 'latin1'),
      common,
      Buffer.from(name),
      data,
    ]);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(offset, 10);
    central.push(
      Buffer.from('PK\x01\x02\x14\x00', 'latin1'),
      common,
      tail,
      Buffer.from(name),
    );
    locals.push(local);
    offset += local.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06', 'latin1');
  end.writeUInt16LE(locals.length, 8);
  end.writeUInt16LE(locals.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

describe('ZIP des horaires', () => {
  const stops = 'stop_id,stop_name\n1,Châtelet\n'.repeat(500);
  let folder: string;
  let zipPath: string;
  let output: string;

  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'gtfs-'));
    zipPath = path.join(folder, 'gtfs.zip');
    output = path.join(folder, 'extracted');
  });

  afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));

  it('donne la taille décompressée de chaque fichier', async () => {
    fs.writeFileSync(zipPath, zipOf({ 'stops.txt': stops, 'a.txt': 'x' }));
    const sizes = await listZip(zipPath);
    expect(sizes.get('stops.txt')).toBe(Buffer.byteLength(stops));
    expect([...sizes.keys()]).toEqual(['stops.txt', 'a.txt']);
  });

  it('extrait les fichiers demandés et ignore les autres', async () => {
    fs.writeFileSync(zipPath, zipOf({ 'stops.txt': stops, 'a.txt': 'x' }));
    await extractZip(zipPath, output, new Set(['stops.txt']));
    expect(fs.readFileSync(path.join(output, 'stops.txt'), 'utf8')).toBe(stops);
    expect(fs.readdirSync(output)).toEqual(['stops.txt']);
  });

  it('garde le fichier précédent quand l’archive est tronquée', async () => {
    fs.mkdirSync(output);
    fs.writeFileSync(path.join(output, 'stops.txt'), 'ancien');
    fs.writeFileSync(zipPath, zipOf({ 'stops.txt': stops }).subarray(0, 60));
    await expect(
      extractZip(zipPath, output, new Set(['stops.txt'])),
    ).rejects.toThrow();
    expect(fs.readFileSync(path.join(output, 'stops.txt'), 'utf8')).toBe(
      'ancien',
    );
  });
});
