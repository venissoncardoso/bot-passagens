import { pathToFileURL } from 'node:url';
import { resolve, sep } from 'node:path';
import { unpackBackup, restoreCopy } from './recovery-backup.js';
import { openArchive, verifyRestoration } from './webdav-backup.js';
import { readFile } from 'node:fs/promises';

const [file, destination] = process.argv.slice(2);
if (!file) {
  console.error('Informe o arquivo .json.gz ou .radar e, opcionalmente, uma pasta nova para extrair os dados.');
  process.exitCode = 1;
} else {
  try {
    const source = file.endsWith('.radar') ? openArchive(await readFile(file),process.env.BACKUP_KEY_HEX) : file;
    const count = destination === '--drill' ? await verifyRestoration(source)
      : destination ? await restoreCopy(source, pathToFileURL(resolve(destination) + sep))
      : Object.keys(await unpackBackup(source)).length;
    console.log('Backup verificado. Arquivos validados:',count);
  } catch (error) {
    console.error(error.code === 'EEXIST' ? 'Escolha uma pasta de destino que ainda não exista.' : 'Não foi possível validar ou extrair o backup.');
    process.exitCode = 1;
  }
}
