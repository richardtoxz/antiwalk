# API usada pelo Antiwalk

O frontend consome a API do projeto `websocket-serverDF`, que reúne os dados do Metrô-DF, dos ônibus (Mobilibus), da mobilidade complementar do DF (Bike Brasília/GBFS, DFTrans e IDE-DF) e da busca de endereços e caminhadas (Geoapify). O endereço da API vem de `NEXT_PUBLIC_API_URL`; o WebSocket usa o mesmo host (`wss` quando a API usa `https`).

Este documento lista só o que o frontend usa. A referência completa da API fica no repositório dela.

## Saúde e conectividade

| Método | Caminho | Uso no app |
|---|---|---|
| GET | `/health` | Sonda usada pelo monitor de conexão (`cache: "no-store"`) para detectar quando o backend volta a responder |
| GET | `/journeys/status` | Cobertura da base de rotas (`state`, `indexed`, `total`, `failed`, `stale`) exibida em Configurações |

## Metrô

| Método | Caminho | Uso no app |
|---|---|---|
| GET | `/api/metro/estacoes` | Estações e plataformas, para a busca e o mapa |
| GET | `/api/metro/schedule` | Horário de funcionamento do dia |
| GET | `/api/metro/trens/:estacao/:plataforma` | Próximos trens de uma plataforma |
| GET | `/api/metro/trens/all` | Fallback HTTP global com previsões de todas as estações e plataformas para manter os trens no mapa quando o WebSocket cair |

### WebSocket (Metrô e avisos de serviço)

O cliente envia mensagens JSON no formato:

```json
{ "action": "subscribe" | "unsubscribe", "topic": "metro:trains" | "metro:schedule" | "service:alerts" }
```

Tópicos usados:

- `metro:trains`: previsões de todas as plataformas, usadas para estimar a posição dos trens. Cada mensagem recebida tem `{ "topic": "metro:trains", "data": [{ "station": "CTL", "platform": "1", "lista": "minutos,servico,id,,,destino;...", "fetchedAt": "<ISO-8601>" }] }`.
- `metro:schedule`: atualizações do horário de funcionamento do dia (`{ "topic": "metro:schedule", "data": [...] }`).
- `service:alerts`: avisos de serviço em vigor (`{ "topic": "service:alerts", "data": { "alerts": [...] } }`), publicados quando mudam.

Quando o WebSocket estiver desconectado e a aba visível, o cliente faz polling leve em `GET /api/metro/trens/all` (a cada 30 s) e normaliza o mapa `Record<stationCode, Record<platform_N, MetroTrainsResponse>>` para o mesmo formato usado pelo mapa.

## Avisos de serviço

| Método | Caminho | Uso no app |
|---|---|---|
| GET | `/alerts` | Avisos em vigor, ao abrir o app e a cada 10 min. As mudanças chegam pelo tópico `service:alerts` |

Cada item de `alerts` traz `id`, `source`, `kind` (`interruption`, `schedule_change`, `platform_status`, `advisory` ou outro), `title`, `description`, `targets` (`[{ routeId?, line?, stationCode?, stopId?, platform? }]`) e `url` opcional.

- Avisos sem `targets` ou sobre o metrô inteiro aparecem sobre o mapa até serem dispensados. O `id` dispensado fica no `localStorage`.
- Os demais aparecem na estação ou na linha a que se referem. `platform_status` só diz que a previsão ao vivo da plataforma falhou, não que a estação fechou.

## Ônibus

| Método | Caminho | Uso no app |
|---|---|---|
| GET | `/lines` | Números de todas as linhas, para a busca |
| GET | `/lines/:linha/routes` | Converte o número da linha no `routeId` |
| GET | `/routes/:routeId` | Itinerário: sentidos, traçado e paradas |
| GET | `/routes/:routeId/vehicles` | Posições atuais da frota (usado quando o tempo real cai) |
| GET | `/routes/:routeId/reliability?tripId=` | Atraso e intervalo médios do sentido neste horário, com o número de dias observados. As médias são `null` enquanto faltam amostras |
| POST | `/monitor/:routeId` | Pede ao servidor para acompanhar a linha |
| GET | `/api/monitor/sse/:ids` | Posições ao vivo por SSE, para os IDs separados por vírgula |
| GET | `/stops/:stopId/arrivals` | Painel multi-linha da parada: próximas chegadas de todas as linhas que passam no ponto. Sem nenhuma em duas horas, `next` traz a primeira das próximas 24 horas |
| GET | `/stops/:stopId/arrivals?routeId=` | Próximas chegadas de uma linha específica em uma parada, ao vivo ou programadas |

Cada veículo traz `vehicleId`, `lat`, `lng`, `heading` (graus, 0 = norte), `observedAt` (horário do GPS), `delayMinutes`, `tripId` e `wheelchairAccessible` (`null` quando a operadora não informa), também presente nas chegadas de uma parada. O filtro “Só acessíveis” aparece na parada quando algum veículo informa esse dado. A interface classifica a posição pela idade do GPS: recente até dois minutos, antiga até cinco e descartada depois disso.

### Formato SSE de ônibus (`GET /api/monitor/sse/:ids`)

A resposta usa `Content-Type: text/event-stream`. Cada evento JSON no campo `data` segue um dos formatos abaixo:

- Posições da linha:
  ```json
  {
    "topic": "mobilibus:vehicles:<routeId>",
    "data": {
      "routeInfo": { "shortName": "0.110" },
      "tripId": "12345",
      "trips": [{ "tripId": "12345", "vehicles": [] }],
      "vehicles": [],
      "timestamp": "2026-10-01T13:00:00.000Z"
    },
    "isUpdate": true
  }
  ```
- Status/indisponibilidade da linha:
  ```json
  { "topic": "mobilibus:status:<routeId>", "data": { "routeId": 123, "status": "available" | "unavailable" } }
  ```
  (ou erro associado ao `identifier`: `{ "identifier": "123", "error": "..." }`).

## Ecossistema de mobilidade DF (camadas do mapa e proximidade)

| Método | Caminho | Uso no app |
|---|---|---|
| GET | `/bikes/stations?availableOnly=1&docksOnly=1&electricOnly=1&lat=&lng=&radius=&limit=` | Estações Bike Brasília ao vivo (bikes comuns, elétricas, vagas livres e estado operacional), sem cache longo |
| GET | `/bikes/racks?lat=&lng=&radius=&limit=` | Bicicletários públicos (DFTrans), com cache longo quando consultados globalmente |
| GET | `/bikes/lanes?bbox=minLng,minLat,maxLng,maxLat` | Malha cicloviária do DF (IDE-DF) em GeoJSON `FeatureCollection` (`LineString` / `MultiLineString`) |
| GET | `/services/sba?issuanceOnly=1&lat=&lng=&radius=&limit=` | Postos do Cartão Mobilidade (SBA) com flags `sellsCard` e `issuesCard` |
| GET | `/transit/terminals?includeMetro=0&lat=&lng=&radius=&limit=` | Terminais rodoviários e estações BRT (`stationType`: `"R"`, `"B"`, `"M"`) |
| GET | `/transit/integration-areas` | Polígonos das áreas de integração do DF (`Polygon` / `MultiPolygon`) |
| GET | `/places/pois?category=health\|park\|market\|culture\|school&lat=&lng=&radius=&limit=` | Locais públicos de interesse no DF por categoria |

## Planejamento de viagem

| Método | Caminho | Uso no app |
|---|---|---|
| GET | `/journeys/location-services` | Diz se a busca de endereços (`addresses`), as caminhadas pelas ruas (`walking`) e o planejamento temporal/multimodal estendido (`temporalPlanning`) estão ativos |
| GET | `/journeys/places?q=` | Lugares, paradas, estações, terminais e locais públicos para busca e origem/destino |
| GET | `/places/nearby?lat=&lng=&radius=&limit=&kinds=` | Pontos próximos filtráveis por `kinds` (`bus`, `metro`, `bike`, `rack`, `sba`, `terminal`, `poi`, `all`; padrão `bus,metro`) |
| POST | `/journeys` | Opções de viagem entre dois pontos, com limite de caminhada, horário de partida ou chegada, paginação de saídas e combinação opcional com Bike Brasília |

O corpo base de `POST /journeys` é `{ origin, destination, maxWalkMeters, departureAt? }` — incluindo `"cf-turnstile-response": "<token>"` quando o Cloudflare Turnstile estiver ativo —, onde origem e destino são lugares devolvidos por `/journeys/places` ou pontos escolhidos no mapa, e `departureAt` (ISO-8601 opcional, entre agora − 1 min e +7 dias) permite planejar a saída para outro horário.

Quando `GET /journeys/location-services` retornar `temporalPlanning: true`, o frontend habilita os recursos do planejamento temporal e Bike+Transporte:

- **Chegar até (`arriveBy`)**: ISO-8601 com prazo máximo de chegada. Nunca é enviado junto com `departureAt`.
- **Paginação (`page`)**: cursor `{ direction: "earlier" | "later", departureAt, arriveBy? }` devolvido em `response.pagination` para carregar saídas anteriores ou posteriores. Quando `page` é enviado, `departureAt` e `arriveBy` não são enviados na raiz do corpo.
- **Bike+Transporte (`includeBike`)**: enviado apenas como `includeBike: true` quando ativado pelo usuário para combinar estações Bike Brasília disponíveis no momento com ônibus e metrô.

Quando `temporalPlanning` estiver ausente ou `false`, o frontend mantém estritamente o contrato legado e nunca envia `arriveBy`, `page` ou `includeBike`.

A resposta de `POST /journeys` retorna:

- `options`: lista de rotas com `id`, `departureAt?`, `arrivalAt`, `durationMinutes`, `transfers`, `walkMeters`, `bikeMeters?`, `baseFare`, `fareDetails?` (`currency`, `payment: "mobilidade"`, `estimated`, `fullFare`, `savings`, `freeBoardings`, `integrated`, `transfers[].{ integrated, area }`, `bikeRentalExcluded`), `tightConnection` e `legs` (`mode: "walk" | "bus" | "metro" | "bike"`, `source: "scheduled" | "realtime" | "estimated"`, `provider?`, `bikeRoute?`, `fare?`, `wheelchairAccessible?`, `path`, etc.).
- Metadados: `departureAt` (`string | null`), `arriveBy?` (`string | null`), `metroAvailable`, `metroSource?` (`"realtime" | "estimated" | "unavailable"`), `bikeStatus?`, `areaStatus?`, `walkingStatus?`, `pagination?` (`{ earlier, later }`), `coverage`, `calculatedAt` e `notices`.
- `hint?`: só em busca sem opções (`null` nas demais). Diz o que mudar para achar rota: `maxWalkMeters` (andar mais) e `departureAt` (quando sai a próxima viagem, em até 24 horas).

## Viagem compartilhada e notificações Web Push

| Método | Caminho | Uso no app |
|---|---|---|
| POST | `/rides` | Inicia uma viagem compartilhada vinculada a um ônibus e parada opcional de descida |
| GET | `/rides/:token` | Consulta o estado atual e o trajeto de uma viagem compartilhada |
| GET | `/rides/:token/stream` | Fluxo SSE com posições ao vivo da viagem compartilhada |
| DELETE | `/rides/:token` | Encerra a viagem compartilhada (via `Authorization: Bearer <ownerToken>`) |
| GET | `/push/public-key` | Descoberta de Web Push (`cache: "no-store"`): retorna `{ enabled, publicKey }` (chave VAPID P-256 em base64url) sem solicitar permissão ao navegador |
| POST | `/rides/:token/push-subscription` | Registra a inscrição Web Push (`{ subscription: { endpoint, keys: { auth, p256dh } } }`) para alertas de desembarque da viagem (`Authorization: Bearer <ownerToken>`) |
| DELETE | `/rides/:token/push-subscription` | Cancela o alerta Web Push da viagem (`Authorization: Bearer <ownerToken>`) sem desinscrever o navegador de outros alertas |
| POST | `/boarding-alerts` | Cria alerta único de embarque em uma parada (`{ routeId, stopId, thresholdMinutes, subscription }`, com antecedência de 1 a 60 minutos, + `"cf-turnstile-response"` opcional) e retorna `{ id, ownerToken, expiresAt }`. Com `tripId` e `expectedAt` avisa a hora de sair para o ônibus de uma viagem planejada; com `repeat: true`, de segunda a sexta, menos feriados |
| DELETE | `/boarding-alerts/:id` | Cancela um alerta de embarque pendente (`Authorization: Bearer <ownerToken>`) |

O corpo de `POST /rides` é `{ routeId, tripId, vehicleId, alightStopId }` — incluindo `"cf-turnstile-response": "<token>"` quando o Cloudflare Turnstile estiver ativo.

No fluxo SSE `GET /rides/:token/stream` (`Content-Type: text/event-stream`), cada mensagem traz o objeto `Ride` completo em JSON (`status`, `line`, `routeName`, `vehicleId`, `headsign`, `position`, `alightStop`, `arrivalAt`, `remainingMeters`, `offRoute`, etc.); o cliente encerra o stream assim que `status !== "active"`.

## Erros

A API responde 400 para entradas inválidas, 401/403 para autorização ou verificação Turnstile inválida, 404 para linhas, paradas ou viagens desconhecidas, 408/429 para timeout ou limite de requisições e 503 quando um fornecedor está indisponível. O frontend não repete automaticamente erros 4xx permanentes (exceto 408 e 429) e, no caso dos ônibus e do metrô, passa a consultar as posições periodicamente por HTTP até o tempo real voltar.
