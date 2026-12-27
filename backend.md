# API usada pelo Antiwalk

O frontend consome a API do projeto `websocket-serverDF`, que reúne os dados do Metrô-DF, dos ônibus (Mobilibus) e da busca de endereços e caminhadas (Geoapify). O endereço da API vem de `NEXT_PUBLIC_API_URL`; o WebSocket usa o mesmo host (`wss` quando a API usa `https`).

Este documento lista só o que o frontend usa. A referência completa da API fica no repositório dela.

## Saúde e conectividade

| Método | Caminho | Uso no app |
|---|---|---|
| GET | `/health` | Sonda usada pelo monitor de conexão (`cache: "no-store"`) para detectar quando o backend volta a responder |

## Metrô

| Método | Caminho | Uso no app |
|---|---|---|
| GET | `/api/metro/estacoes` | Estações e plataformas, para a busca e o mapa |
| GET | `/api/metro/schedule` | Horário de funcionamento do dia |
| GET | `/api/metro/trens/:estacao/:plataforma` | Próximos trens de uma plataforma |

### WebSocket do Metrô

O cliente envia mensagens JSON no formato:

```json
{ "action": "subscribe" | "unsubscribe", "topic": "metro:trains" | "metro:schedule" }
```

Tópicos usados:

- `metro:trains`: previsões de todas as plataformas, usadas para estimar a posição dos trens. Cada mensagem recebida tem `{ "topic": "metro:trains", "data": [{ "station": "CTL", "platform": "1", "lista": "minutos,servico,id,,,destino;...", "fetchedAt": "<ISO-8601>" }] }`.
- `metro:schedule`: atualizações do horário de funcionamento do dia (`{ "topic": "metro:schedule", "data": [...] }`).

## Ônibus

| Método | Caminho | Uso no app |
|---|---|---|
| GET | `/lines` | Números de todas as linhas, para a busca |
| GET | `/lines/:linha/routes` | Converte o número da linha no `routeId` |
| GET | `/routes/:routeId` | Itinerário: sentidos, traçado e paradas |
| GET | `/routes/:routeId/vehicles` | Posições atuais da frota (usado quando o tempo real cai) |
| POST | `/monitor/:routeId` | Pede ao servidor para acompanhar a linha |
| GET | `/api/monitor/sse/:ids` | Posições ao vivo por SSE, para os IDs separados por vírgula |
| GET | `/stops/:stopId/arrivals?routeId=` | Próximas chegadas em uma parada, ao vivo ou programadas |

Cada veículo traz `vehicleId`, `lat`, `lng`, `heading` (graus, 0 = norte), `observedAt` (horário do GPS), `delayMinutes` e `tripId`. A interface classifica a posição pela idade do GPS e descarta as que passam de dois minutos.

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

## Planejamento de viagem

| Método | Caminho | Uso no app |
|---|---|---|
| GET | `/journeys/location-services` | Diz se a busca de endereços e as caminhadas pelas ruas estão ativas |
| GET | `/journeys/places?q=` | Lugares, paradas e estações para a busca e para origem e destino |
| GET | `/places/nearby?lat=&lng=&radius=&limit=&kinds=` | Paradas de ônibus e estações próximas |
| POST | `/journeys` | Opções de viagem entre dois pontos, com limite de caminhada |

O corpo de `POST /journeys` é `{ origin, destination, maxWalkMeters }` — incluindo `"cf-turnstile-response": "<token>"` quando o Cloudflare Turnstile estiver ativo —, onde origem e destino são lugares devolvidos por `/journeys/places` ou pontos escolhidos no mapa. Cada opção traz duração, horário de chegada, trocas, metros a pé, tarifa somada e os trechos (`walk`, `bus` ou `metro`) com seus traçados.

## Viagem compartilhada

| Método | Caminho | Uso no app |
|---|---|---|
| POST | `/rides` | Inicia uma viagem compartilhada vinculada a um ônibus e parada opcional de descida |
| GET | `/rides/:token` | Consulta o estado atual e o trajeto de uma viagem compartilhada |
| GET | `/rides/:token/stream` | Fluxo SSE com posições ao vivo da viagem compartilhada |
| DELETE | `/rides/:token` | Encerra a viagem compartilhada (via `Authorization: Bearer <ownerToken>`) |

O corpo de `POST /rides` é `{ routeId, tripId, vehicleId, alightStopId }` — incluindo `"cf-turnstile-response": "<token>"` quando o Cloudflare Turnstile estiver ativo.

No fluxo SSE `GET /rides/:token/stream` (`Content-Type: text/event-stream`), cada mensagem traz o objeto `Ride` completo em JSON (`status`, `line`, `routeName`, `vehicleId`, `headsign`, `position`, `alightStop`, `arrivalAt`, `remainingMeters`, `offRoute`, etc.); o cliente encerra o stream assim que `status !== "active"`.

## Erros

A API responde 400 para entradas inválidas, 401/403 para autorização ou verificação Turnstile inválida, 404 para linhas, paradas ou viagens desconhecidas, 408/429 para timeout ou limite de requisições e 503 quando um fornecedor está indisponível. O frontend não repete automaticamente erros 4xx permanentes (exceto 408 e 429) e, no caso dos ônibus, passa a consultar as posições periodicamente até o tempo real voltar.
