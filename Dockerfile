FROM node:22-alpine

LABEL org.opencontainers.image.title="Radar de Passagens" \
      org.opencontainers.image.description="Monitor de tarifas aéreas com calendário de preços, orçamento de API, painel local e alertas no Telegram"

WORKDIR /app

RUN mkdir -p /app/data && chown -R node:node /app

COPY --chown=node:node package.json config.json ./
COPY --chown=node:node src ./src
COPY --chown=node:node web ./web

USER node

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3210

EXPOSE 3210

STOPSIGNAL SIGTERM

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3210) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "src/dashboard.js"]
