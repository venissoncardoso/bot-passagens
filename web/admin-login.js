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
