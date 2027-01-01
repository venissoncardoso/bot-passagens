import { flightPowersPilot } from './flightpowers.js';

try {
  console.log(await flightPowersPilot(process.argv.slice(2)));
} catch (error) {
  console.error(/^(Preencha |Informe |Contador |FlightPowers respondeu HTTP |Resposta inválida da FlightPowers|Nenhuma tarifa )/.test(error.message)
    ? error.message : 'Falha no piloto. Verifique conexão, credenciais e contador local.');
  process.exitCode = 1;
}
