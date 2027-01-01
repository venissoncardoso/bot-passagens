import { pathToFileURL } from 'node:url';
import { resolve, sep } from 'node:path';
import { unpackBackup, restoreCopy } from './recovery-backup.js';

const [file, destination] = process.argv.slice(2);
if (!file) {
  console.error('Informe o arquivo .json.gz e, opcionalmente, uma pasta nova para extrair os dados.');
  process.exitCode = 1;
} else {
  try {
    const count = destination ? await restoreCopy(file, pathToFileURL(resolve(destination) + sep))
      : Object.keys(await unpackBackup(file)).length;
    console.log('Backup verificado. Arquivos validados:',count);
  } catch (error) {
    console.error(error.code === 'EEXIST' ? 'Escolha uma pasta de destino que ainda não exista.' : 'Não foi possível validar ou extrair o backup.');
    process.exitCode = 1;
  }
}
