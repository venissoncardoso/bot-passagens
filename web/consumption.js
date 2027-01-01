const decimal = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 });
const fmt = n => decimal.format(n);
const date = iso => iso.split('-').reverse().join('/');

export function forecast(q, factor = 1) {
  if (q.blocked || q.balance == null || !q.rate || q.stale || (q.renewal && !q.until)) return null;
  const pace = q.rate * factor;
  const coverage = Math.floor(q.balance / pace);
  const demand = q.until ? Math.ceil(Math.max(0, pace - q.todaySpent) + (q.until - 1) * pace - 1e-9) : null;
  return { coverage, demand, margin: demand == null ? null : q.balance - demand };
}

function node(tag, text, className) {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  if (className) el.className = className;
  return el;
}

// Primeiro dia em que o saldo não cobriria toda a demanda projetada.
export function shortfallDay(q, day, factor = 1) {
  const estimate = forecast(q, factor);
  if (!estimate || !(estimate.margin < 0) || q.id === 'searchapi') return null;
  const pace = q.rate * factor;
  const offset = Math.floor((q.balance + Math.min(q.todaySpent, pace)) / pace + 1e-9);
  return new Date(Date.parse(day) + offset * 86400000).toISOString().slice(0, 10);
}

function providerCard(q, factor, day) {
  const card = node('article', null, 'usage-card');
  card.append(node('strong', q.label), node('p', q.balance == null ? (q.disabled ? 'Limite desativado' : 'Saldo indisponível') :
    fmt(q.balance) + ' tentativas disponíveis', 'usage-balance'));
  card.append(node('p', q.requests + ' tentativas · ' + q.saved + ' evitadas · ' + q.failures + ' falhas'));
  if (q.saved) {
    const legacy = q.saved - (q.cacheHits ?? 0) - (q.shared ?? 0);
    card.append(node('p', fmt(100 * q.saved / (q.requests + q.saved)) + '% de economia · ' +
      (q.cacheHits ?? 0) + ' por cache · ' + (q.shared ?? 0) + ' por compartilhamento' +
      (legacy ? ' · ' + legacy + ' sem classificação' : '')));
  }
  if (q.efficiency != null) card.append(node('p', fmt(q.efficiency) + ' ofertas por tentativa'));
  if (q.id === 'searchapi') {
    card.append(node('p', 'Reserva de emergência sem renovação. Fora da simulação.'));
    return card;
  }
  if (q.intervalFactor > 1) card.append(node('p', 'Modo econômico · intervalo até ' +
    fmt(100 * (q.intervalFactor - 1)) + '% maior para partidas a mais de 30 dias.', 'usage-warning'));
  if (q.rate) card.append(node('p', fmt(q.rate) + ' tentativas/dia nos últimos ' + q.days + ' dias completos'));
  const projection = forecast(q, factor);
  if (q.balance == null) return card;
  if (q.blocked) {
    card.append(node('p', 'Provedor bloqueado. Confira o saldo na RapidAPI.', 'usage-warning'));
    return card;
  }
  if (q.stale || (q.renewal && !q.until)) {
    card.append(node('p', 'Atualize o saldo do provedor antes de projetar o consumo.', 'usage-warning'));
    return card;
  }
  if (q.until) {
    card.append(node('p', 'Até ' + date(q.renewal) + ' · ' + q.dailyBudget + ' por dia em média, arredondando para baixo.'));
  }
  if (!projection) {
    card.append(node('p', q.days < 3 ? 'Projeção após 3 dias completos de histórico.' : 'Sem consumo recente para projetar.'));
    return card;
  }
  card.append(node('p', 'Cobertura estimada de ' + projection.coverage + ' dias completos.'));
  const margin = projection.margin;
  const shortage = shortfallDay(q, day, factor);
  if (shortage) card.append(node('p', 'Risco de saldo insuficiente a partir de ' + date(shortage) + '.', 'usage-warning'));
  if (margin == null) card.append(node('p', 'Sem renovação confirmada.'));
  else card.append(node('p', margin < 0 ? 'Faltariam ' + Math.abs(margin) + ' tentativas até a renovação.' :
    'Saldo previsto na renovação: ' + margin + '.', margin < 0 ? 'usage-warning' : 'usage-safe'));
  if (factor === 1 && margin != null && q.balance > 0) {
    const step = [2, 1.5, 1.25].find(multiplier => forecast(q, multiplier).margin >= 0);
    const advice = margin < 0 ? 'Reduza o volume e confira a agenda.' :
      step ? 'A projeção comporta até +' + Math.round((step - 1) * 100) + '% nos cenários simulados.' :
      'Mantenha o volume atual até a próxima revisão.';
    card.append(node('p', advice));
  }
  if (q.id === 'flightpowers') card.append(node('p','A primeira busca após o prazo verifica a renovação. Confira o saldo se ela ficar inconclusiva.'));
  return card;
}

export function renderConsumption(root, report) {
  if (!root) return;
  const signature = JSON.stringify(report);
  if (root.lastReport === signature) return;
  root.lastReport = signature;
  root.replaceChildren(node('h3', 'Consumo e previsão de cotas'));
  if (!report) {
    root.append(node('p','Histórico de consumo indisponível. As cotas continuam protegidas.'));
    return;
  }
  const sum = key => report.providers.reduce((n,p) => n + p[key], 0);
  const total = sum('requests'), saved = sum('saved');
  root.append(node('p', report.from ?
    'Desde ' + date(report.from) + ' · ' + total + ' tentativas · ' + saved + ' consultas evitadas' +
      (total + saved ? ' (' + fmt(100 * saved / (total + saved)) + '%)' : '') :
    'O histórico começa na próxima busca do monitor. Os saldos atuais já estão disponíveis.'));
  const cards = node('div', null, 'usage-grid');
  const options = node('div', null, 'usage-options');
  options.append(node('span','Simular volume de consultas'));
  const buttons = [];
  function simulate(factor) {
    root.factor = factor;
    for (const [button, value] of buttons) button.setAttribute('aria-pressed', String(value === factor));
    cards.replaceChildren(...report.providers.map(p => providerCard(p, factor, report.day)));
  }
  if (report.providers.some(p => p.id !== 'searchapi' && forecast(p))) {
    for (const [label, value] of [['−25%',0.75],['Atual',1],['+25%',1.25],['+50%',1.5],['Dobro',2]]) {
      const button = node('button',label,'plain');
      button.type = 'button';
      button.addEventListener('click', () => simulate(value));
      buttons.push([button, value]);
      options.append(button);
    }
    root.append(options);
  }
  cards.setAttribute('aria-live','polite');
  root.append(cards);
  simulate(root.factor ?? 1);
  if (report.trips.length) {
    root.append(node('strong','Tentativas por viagem'));
    const list = node('ol',null,'usage-trips');
    for (const trip of report.trips) {
      const entry = node('li');
      const bar = node('progress');
      bar.max = report.trips[0].requests;
      bar.value = trip.requests;
      bar.setAttribute('aria-label',trip.name);
      entry.append(node('span',trip.name),bar,node('b',fmt(trip.requests)));
      list.append(entry);
    }
    root.append(list);
  }
  root.append(node('p','Últimos 30 dias do monitor. Consultas compartilhadas são divididas entre as viagens. Cada oferta filtrada conta uma vez por ciclo. A simulação altera apenas a projeção e pressupõe consumo proporcional. Dias sem registro contam como zero.','hint'));
}
