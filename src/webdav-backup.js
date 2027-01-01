import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { restoreCopy, unpackBackup } from './recovery-backup.js';

const magic = Buffer.from('RADAR01');
const limit = 34 * 1024 * 1024;
function key(value) {
  if (!/^[a-f0-9]{64}$/i.test(value ?? '')) throw Error('Chave de backup inválida.');
  return Buffer.from(value,'hex');
}

function seal(bytes, secret) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm',key(secret),iv);
  cipher.setAAD(magic);
  const body = Buffer.concat([cipher.update(bytes),cipher.final()]);
  return Buffer.concat([magic,iv,cipher.getAuthTag(),body]);
}

export function openArchive(bytes, secret) {
  if (bytes.length <= 35 || bytes.length > limit || !bytes.subarray(0,7).equals(magic)) throw Error('Pacote inválido.');
  const cipher = createDecipheriv('aes-256-gcm',key(secret),bytes.subarray(7,19),{authTagLength:16});
  cipher.setAAD(magic);
  cipher.setAuthTag(bytes.subarray(19,35));
  return Buffer.concat([cipher.update(bytes.subarray(35)),cipher.final()]);
}

async function mirror(bytes, day, env, request) {
  const {BACKUP_WEBDAV_URL:origin,BACKUP_WEBDAV_USER:user,BACKUP_WEBDAV_PASSWORD:pass,BACKUP_KEY_HEX:secret} = env;
  const url = new URL(origin);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
      !user || user.includes(':') || !pass) throw Error('Configuração WebDAV inválida.');
  url.pathname = url.pathname.replace(/\/?$/, '/') + 'radar-' + day + '.radar';
  const auth = 'Basic ' + Buffer.from(user + ':' + pass).toString('base64');
  const options = () => ({redirect:'error',signal:AbortSignal.timeout(20000)});
  const body = seal(bytes,secret);
  const put = await request(url,{...options(),method:'PUT',body,
    headers:{Authorization:auth,'If-None-Match':'*','Content-Type':'application/octet-stream'}});
  await put.body?.cancel();
  // Uma tentativa anterior pode ter gravado a cópia antes de perder a conexão.
  if (!put.ok && put.status !== 412) throw Error('Falha na gravação WebDAV.');
  const get = await request(url,{...options(),method:'GET',headers:{Authorization:auth,'Cache-Control':'no-cache'}});
  if (get.status !== 200 || !get.body) throw Error('Leitura WebDAV indisponível.');
  const chunks = [];
  let size = 0;
  for await (const chunk of get.body) {
    size += chunk.length;
    if (size > body.length) throw Error('Resposta WebDAV maior que a esperada.');
    chunks.push(chunk);
  }
  const restored = openArchive(Buffer.concat(chunks),secret);
  if (!restored.equals(bytes)) throw Error('Backup remoto divergente.');
  return restored;
}

export async function recoveryDrill(base, day, env = {}, request = fetch) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw Error('Data inválida.');
  const source = await readFile(new URL('data/backups/radar-' + day + '.json.gz',base));
  const expected = await unpackBackup(source);
  if (!['true','false',''].includes(env.BACKUP_WEBDAV_ENABLED ?? '')) throw Error('Opção WebDAV inválida.');
  const remote = env.BACKUP_WEBDAV_ENABLED === 'true';
  const bytes = remote ? await mirror(source,day,env,request) : source;
  return {day,remote,count:await verifyRestoration(bytes,expected)};
}

export async function verifyRestoration(bytes, expected) {
  expected ??= await unpackBackup(bytes);
  const dir = await mkdtemp(join(tmpdir(),'radar-drill-'));
  try {
    const dest = pathToFileURL(join(dir,'restore') + sep);
    const count = await restoreCopy(bytes,dest);
    for (const [file,text] of Object.entries(expected)) {
      if (await readFile(new URL(file,dest),'utf8') !== text) throw Error('Restauração divergente.');
    }
    return count;
  } finally { await rm(dir,{recursive:true,force:true}); }
}
