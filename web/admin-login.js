const params = new URLSearchParams(location.search);
const code = params.get('error');
const el = document.getElementById('login-error');
const messages = {
  invalid: 'Senha de administrador incorreta. Tente novamente.',
  rate: 'Muitas tentativas incorretas. Aguarde 5 minutos antes de tentar novamente.',
  token: 'Link de administrador expirado ou inválido. Envie /start ao bot para receber um novo botão de acesso.'
};
if (el && code && messages[code]) {
  el.textContent = messages[code];
  el.hidden = false;
  try { history.replaceState(null, '', location.pathname); } catch {}
}

const botLink = document.getElementById('admin-bot-link');
const botLinkStatus = document.getElementById('admin-bot-link-status');
if (botLink && botLinkStatus) {
  fetch('/api/telegram/session', { cache: 'no-store' })
    .then(async response => {
      if (!response.ok) throw new Error(`Não foi possível consultar o bot (HTTP ${response.status}).`);
      return response.json();
    })
    .then(result => {
      const username = String(result.botUsername ?? '').replace(/^@/, '');
      if (!/^[A-Za-z0-9_]{5,32}$/.test(username)) {
        botLinkStatus.textContent = 'Bot sem link público configurado. Abra o bot que enviou seu acesso e envie /admin.';
        botLinkStatus.hidden = false;
        return;
      }
      botLink.href = `https://t.me/${username}`;
      botLink.hidden = false;
    })
    .catch(() => {
      botLinkStatus.textContent = 'Não foi possível carregar o link automático do bot. Abra o bot usado para receber o acesso e envie /admin.';
      botLinkStatus.hidden = false;
    });
}
