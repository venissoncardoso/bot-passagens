# Fase 16 — Preferências sincronizadas por conta e `/favoritos` no Telegram

Os voos marcados com **Favoritar** e os **Avisos** marcados como lidos no painel pessoal passam a ser sincronizados no servidor por conta autenticada (`chatId`), mantendo o mesmo estado entre celular, computador e o bot do Telegram.

## Como funciona

- **Persistência no servidor (`data/user-prefs.json`):** cada conta mantém até **100 favoritos** e **500 avisos lidos** (com retenção automática de **30 dias**). Links de reserva e tokens nunca são armazenados — apenas os identificadores de itinerário e avisos.
- **Isolamento e segurança:** o endpoint `POST /api/user/preferences` exige sessão autenticada, mesma origem (`validSameOrigin`), `Content-Type: application/json`, limite de 64 KB e usa exclusivamente o `chatId` da sessão assinada. O modo demonstração e o modo somente leitura bloqueiam gravações (`403`).
- **Atualizações granulares sem conflito:** cada ação envia `addFavorites`, `removeFavorites` ou `markRead` sob trava de arquivo (`data/user-prefs.lock`) e gravação atômica (`0600`). Assim, alterações simultâneas no celular e no computador não sobrescrevem uma à outra.
- **Migração única do navegador:** na primeira carga autenticada após a `v2.7.2`, favoritos e avisos que já estavam apenas no `localStorage` são mesclados uma única vez com o servidor (`synced: true`). Depois disso, o servidor é a fonte da verdade — remover um favorito no celular também o remove no computador na próxima carga.
- **Backup automático:** `data/user-prefs.json` entra no backup diário verificado (`src/recovery-backup.js`), no espelho WebDAV criptografado (`.radar`) e no backup/restauração JSON do `/admin`.

## Comando `/favoritos` no Telegram

- Disponível pelo menu de comandos (`/favoritos`) e pelo botão **⭐ Favoritos** no teclado principal do bot.
- Exibe apenas favoritos das viagens vinculadas à conta do usuário, separando:
  - **Favoritos com cotação atual (< 24 h):** menor preço confirmado, data/hora, companhia, escalas e destaque `🔥` quando dentro do valor ideal.
  - **Favoritos com cotação vencida (> 24 h):** última observação registrada com data/hora e aviso explícito de disponibilidade não confirmada, sem consumir novas consultas de API.

## Verificação

Execute `node --test` para validar toda a suíte. Os testes específicos da Fase 16 ficam em `test/user-prefs.test.js` e `test/offer-tools.test.js`.
