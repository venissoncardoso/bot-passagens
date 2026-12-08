// Grupos de busca explícitos; não representam um aeroporto físico.
export const airportGroups = [
  { code: 'SAO', city: 'São Paulo', name: 'Todos os aeroportos: Guarulhos (GRU), Congonhas (CGH) e Viracopos (VCP, Campinas)', country: 'BR', members: ['GRU','CGH','VCP'] },
  { code: 'RIO', city: 'Rio de Janeiro', name: 'Todos os aeroportos: Galeão (GIG) e Santos Dumont (SDU)', country: 'BR', members: ['GIG','SDU'] }
];
export function expandDestinations(codes) {
  return [...new Set(codes.flatMap(code => airportGroups.find(g=>g.code===code)?.members ?? [code]))];
}
export function addDestination(codes, code) {
  const group = airportGroups.find(g=>g.code===code);
  if (group) return [...codes.filter(c=>c!==code&&!group.members.includes(c)), code];
  if (codes.some(c=>airportGroups.find(g=>g.code===c)?.members.includes(code))) return codes;
  return [...new Set([...codes,code])];
}
