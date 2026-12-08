# Catálogo de aeroportos

`airports.json` é um recorte de aeroportos médios e grandes com código IATA de três letras do catálogo datasets/airport-codes, derivado de OurAirports.

Fonte: https://github.com/datasets/airport-codes
CSV: https://raw.githubusercontent.com/datasets/airport-codes/master/data/airport-codes.csv
Licença dos dados de origem: domínio público, conforme a atribuição do repositório. Sem garantia de exatidão ou operação comercial de cada aeroporto.

Campos preservados: código IATA, município, nome e país. Snapshot baixado durante a implementação; não há atualização automática. Total: 4.571 registros.

A busca ignora acentos e diferença entre maiúsculas e minúsculas. Viracopos também é sugerido para São Paulo, mas seu município continua identificado como Campinas. No painel local, os grupos explícitos SAO (GRU, CGH, VCP) e RIO (GIG, SDU) são expandidos para os códigos IATA individuais dos aeroportos antes das consultas.
