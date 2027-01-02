import { adviceText } from './price-insights.js';
import { flightLink } from './flight-links.js';
import { TRAVEL_CLASS_LABELS } from './flight-data.js';

const brMoney = n => 'R$ ' + Number(n).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const brDate = iso => (typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10).split('-').reverse().join('/') : String(iso ?? ''));
const brDateTime = iso => {
  if (typeof iso !== 'string') return '';
  const datePart = brDate(iso);
  const timePart = iso.length >= 16 ? iso.slice(11, 16) : '';
  return timePart ? `${datePart} ${timePart}` : datePart;
};

const fmtDur = mins => {
  if (!Number.isInteger(mins) || mins <= 0) return '';
  const h = Math.floor(mins / 60), m = mins % 60;
  return h > 0 ? `${h}h${String(m).padStart(2, '0')}` : `${m}min`;
};
function formatLayoverItem(l) {
  const place = l.toAirport ? `${l.airport}→${l.toAirport}` : l.airport;
  const dur = fmtDur(l.durationMinutes);
  const parts = [place, dur ? `(${dur})` : ''].filter(Boolean).join(' ');
  return l.overnight ? `${parts} · pernoite` : parts;
}
function formatLayoverSummary(stops, layovers, durationMinutes) {
  const dur = fmtDur(durationMinutes);
  if (stops === 0) return dur ? `Voo direto · ${dur}` : 'Voo direto';
  const list = Array.isArray(layovers) ? layovers : [];
  const allEscala = list.length > 0 && list.every(l => l.kind === 'escala');
  const allConexao = list.length > 0 && list.every(l => l.kind === 'conexao');
  const word = allEscala
    ? (stops === 1 ? 'escala' : 'escalas')
    : allConexao
      ? (stops === 1 ? 'conexão' : 'conexões')
      : (stops === 1 ? 'parada' : 'paradas');
  const head = dur ? `${stops} ${word} · ${dur}` : `${stops} ${word}`;
  if (!list.length) return head;
  return `${head} — ${list.map(formatLayoverItem).join(', ')}`;
}

export function message(o) {
  const adults = Number.isInteger(o.adults) && o.adults >= 1 ? o.adults : 1;
  const roundTrip = Boolean(o.returnDate);
  const hasTarget = Number.isFinite(o.targetPrice) && o.targetPrice > 0;
  const inTarget = hasTarget && o.price <= o.targetPrice;
  const dropLine = o.observedDrop && !o.drop
    ? `\n📉 Queda de ${o.observedDrop.percent}% desde a última cotação de ${brMoney(o.observedDrop.previous)}.`
    : o.drop
    ? `\n📉 Caiu ${o.drop.percent}% desde o último alerta de ${brMoney(o.drop.previous)}. Economia de ${brMoney(o.drop.saved)}.`
    : '';
  const ins = o.priceInsight;
  const isFlashDrop = Boolean(ins?.isFlashDrop || (Number.isFinite(ins?.discountPct) && ins.discountPct >= 20));
  const targetBanner = inTarget
    ? `🔥 ÓTIMO PREÇO (até ${brMoney(o.targetPrice)})!\n`
    : isFlashDrop
      ? `⚡ QUEDA RELÂMPAGO (-${ins.discountPct}% abaixo da média)!\n`
      : '';
  const routeHeader = o.routeName ? `📌 ${o.routeName}\n` : '';
  const title = roundTrip
    ? `Passagem ida e volta: ${o.origin} ⇄ ${o.destination}`
    : `Passagem só de ida: ${o.origin} → ${o.destination}`;
  const targetNote = hasTarget && !inTarget ? ` — acima do valor ideal de ${brMoney(o.targetPrice)}` : '';
  const priceLine = (adults === 1
    ? `${brMoney(o.price)} por adulto (total cotado)`
    : `${brMoney(o.price)} para ${adults} adultos (total cotado; ~${brMoney(o.price / adults)} por adulto)`) + targetNote;
  let insightLine = '';
  const daysLabel = Number.isInteger(ins?.days) && ins.days >= 2 ? `nos ${ins.days} dias monitorados` : 'nos dias monitorados';
  if (ins?.isHistoricalLow && ins?.discountPct >= 5 && Number.isFinite(ins.avgPrice)) {
    insightLine = `\n🏆 Menor preço ${daysLabel}! (📉 ${ins.discountPct}% abaixo da média diária de ${brMoney(ins.avgPrice)})`;
  } else if (ins?.isHistoricalLow) {
    insightLine = `\n🏆 Menor preço ${daysLabel}!`;
  } else if (ins?.discountPct >= 5 && Number.isFinite(ins.avgPrice)) {
    insightLine = `\n📉 ${ins.discountPct}% abaixo da média diária observada (${brMoney(ins.avgPrice)})`;
  }
  if (o.advice) insightLine += '\n' + adviceText(o.advice, brMoney);
  let returnLine = '';
  if (roundTrip) {
    const rl = o.returnLeg;
    if (rl && Number.isInteger(rl.stops)) {
      const retTime = rl.departure ? `${brDateTime(rl.departure)}${rl.arrival ? ' → ' + (rl.arrival.slice(0, 10) === rl.departure.slice(0, 10) ? rl.arrival.slice(11, 16) : brDateTime(rl.arrival)) : ''}` : brDate(o.returnDate);
      const returnCarrier = rl.carrier && rl.carrier !== o.carrier ? ' | ' + rl.carrier : '';
      returnLine = `\nVolta: ${retTime} | ${formatLayoverSummary(rl.stops, rl.layovers, rl.durationMinutes)}${returnCarrier}`;
    } else {
      returnLine = `\nVolta: ${brDate(o.returnDate)}`;
    }
  }
  const linkLabel = roundTrip
    ? 'Consultar voos no Google Flights (ida e volta nas mesmas datas):'
    : 'Consultar voos no Google Flights (mesma rota e data):';
  const durationPart = Number.isInteger(o.durationMinutes) && o.durationMinutes > 0
    ? ` | Duração: ${Math.floor(o.durationMinutes / 60)}h${String(o.durationMinutes % 60).padStart(2, '0')}`
    : '';
  const classPart = Number.isInteger(o.travelClass) && o.travelClass > 1 && TRAVEL_CLASS_LABELS[o.travelClass]
    ? ` | Classe: ${TRAVEL_CLASS_LABELS[o.travelClass]}`
    : '';
  const baggageLine = o.baggageNote ? `\nBagagem: ${o.baggageNote}` : '';
  const outboundLayovers = Array.isArray(o.layovers) && o.layovers.length
    ? `\n${o.layovers.some(l => !l.kind) ? 'Paradas na ida' : o.layovers.every(l => l.kind === 'escala') ? (o.layovers.length === 1 ? 'Escala na ida' : 'Escalas na ida') : (o.layovers.length === 1 ? 'Conexão na ida' : 'Conexões na ida')}: ${o.layovers.map(formatLayoverItem).join(', ')}`
    : '';
  return `${targetBanner}${routeHeader}${title}\n${priceLine}${dropLine}${insightLine}\nSaída: ${brDateTime(o.departure)}\nChegada: ${brDateTime(o.arrival)}${returnLine}\nCompanhia: ${o.carrier} | Escalas: ${o.stops}${durationPart}${classPart}${baggageLine}${outboundLayovers}\n${linkLabel}\n${flightLink(o, adults)}\nHorários locais dos aeroportos. Bagagem depende da tarifa. Confirme preço e disponibilidade na companhia antes de comprar.`;
}
