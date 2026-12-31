function formatBr(iso) {
  return typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(iso)
    ? iso.split('-').reverse().join('/')
    : String(iso ?? '—');
}

export function evaluateAdminHealthAlerts({
  usageRequests = 0,
  requestBudget = 240,
  queryFailures = 0,
  found = 0,
  routes = [],
  prevState = {}
} = {}) {
  const alerts = [];
  const budget = Math.max(1, Number(requestBudget) || 240);
  const requests = Math.max(0, Number(usageRequests) || 0);
  const pct = Math.floor((requests / budget) * 100);

  let lastQuotaLevel = Number(prevState.lastQuotaLevel) || 0;
  if (pct < 80) {
    lastQuotaLevel = 0;
  } else if (pct >= 95 && lastQuotaLevel < 95) {
    alerts.push(`🚨 Alerta crítico (Admin): cota local atingiu ${pct}% (${requests}/${budget} tentativas). Confira seu saldo no provedor ativo ou pause viagens no /admin.`);
    lastQuotaLevel = 95;
  } else if (pct >= 80 && lastQuotaLevel < 80) {
    alerts.push(`⚠️ Atenção (Admin): cota local atingiu ${pct}% (${requests}/${budget} tentativas). Acompanhe o consumo pelo /admin.`);
    lastQuotaLevel = 80;
  }

  let consecutiveFailures = Number(prevState.consecutiveFailures) || 0;
  if (queryFailures > 0 && found === 0) {
    consecutiveFailures += 1;
    if (consecutiveFailures === 2 || consecutiveFailures === 5) {
      alerts.push(`🚨 Alerta de saúde (Admin): ${consecutiveFailures} ciclos seguidos com falhas na consulta de voos (${queryFailures} erro(s) neste ciclo). Verifique sua chave e cota no /admin.`);
    }
  } else {
    consecutiveFailures = 0;
  }

  const prevExpired = prevState.notifiedExpired && typeof prevState.notifiedExpired === 'object' ? prevState.notifiedExpired : {};
  const notifiedExpired = {};
  for (const r of (Array.isArray(routes) ? routes : [])) {
    if (!r || r.enabled === false || !r.isExpired) continue;
    const key = String(r.id ?? r.name ?? '');
    if (!key) continue;
    notifiedExpired[key] = r.endDate;
    if (prevExpired[key] !== r.endDate) {
      alerts.push(`📅 Viagem expirada (Admin): "${r.name || key}" encerrou o período (${formatBr(r.endDate)}) e não será mais consultada. Atualize as datas ou remova-a no /admin.`);
    }
  }

  return {
    alerts,
    nextState: {
      lastQuotaLevel,
      consecutiveFailures,
      notifiedExpired
    }
  };
}
