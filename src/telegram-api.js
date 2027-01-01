const USER_COMMANDS = [
  { command: 'start', description: 'Menu principal e configurar viagem' },
  { command: 'viagens', description: 'Ver minhas viagens monitoradas' },
  { command: 'verificar', description: 'Verificar preços das minhas viagens agora' },
  { command: 'ofertas', description: 'Ver melhores ofertas encontradas' },
  { command: 'favoritos', description: 'Ver seus voos favoritos sincronizados' },
  { command: 'pausar', description: 'Pausar ou reativar minhas viagens' },
  { command: 'ajuda', description: 'Como usar o Radar de Passagens' }
];

const ADMIN_COMMANDS = [
  { command: 'start', description: 'Menu principal e acesso rápido' },
  { command: 'admin', description: 'Abrir Painel Admin (acesso direto)' },
  { command: 'status', description: 'Status do monitor, cota e viagens' },
  { command: 'monitor', description: 'Iniciar ou parar o monitor contínuo' },
  { command: 'buscar', description: 'Executar busca manual completa (todas)' },
  { command: 'backup', description: 'Baixar backup JSON aqui no chat' },
  { command: 'viagens', description: 'Ver minhas viagens monitoradas' },
  { command: 'verificar', description: 'Verificar preços das minhas viagens agora' },
  { command: 'ofertas', description: 'Ver melhores ofertas encontradas' },
  { command: 'favoritos', description: 'Ver seus voos favoritos sincronizados' },
  { command: 'ajuda', description: 'Comandos disponíveis' }
];

export async function telegramCall(token, method, payload, fetchImpl = fetch) {
  const res = await fetchImpl(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15000)
  });
  if (!res.ok) throw new Error(`Telegram ${method} HTTP ${res.status}`);
  const data = await res.json();
  if (!data.ok) throw new Error(`Telegram recusou ${method}.`);
  return data;
}

export async function telegramSendDocument(token, chatId, filename, content, caption, fetchImpl = fetch) {
  const form = new FormData();
  form.append('chat_id', String(chatId));
  if (caption) form.append('caption', caption);
  form.append('document', new Blob([content], { type: 'application/json' }), filename);
  const res = await fetchImpl(`https://api.telegram.org/bot${token}/sendDocument`, {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(20000)
  });
  if (!res.ok) throw new Error(`Telegram sendDocument HTTP ${res.status}`);
  const data = await res.json();
  if (!data.ok) throw new Error('Telegram recusou o envio do backup.');
  return data;
}

export async function syncBotCommands({ token, adminChatId = '', fetchImpl = fetch, logger = console }) {
  try {
    await telegramCall(token, 'setMyCommands', {
      commands: USER_COMMANDS,
      scope: { type: 'default' }
    }, fetchImpl);
    const cleanAdmin = String(adminChatId ?? '').trim();
    if (/^-?\d{5,20}$/.test(cleanAdmin)) {
      await telegramCall(token, 'setMyCommands', {
        commands: ADMIN_COMMANDS,
        scope: { type: 'chat', chat_id: Number(cleanAdmin) }
      }, fetchImpl);
    }
  } catch (err) {
    logger.error('Bot Telegram: não foi possível registrar menus de comandos:', err.message);
  }
}
