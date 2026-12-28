# Antiwalk

Rastreador e informador de horários de ônibus e metrô de Brasília (DF). Mostra no mapa onde os veículos estão, quando chegam a cada parada e como ir de um ponto a outro usando o transporte público.

## O que faz

- **Mapa ao vivo**: ônibus e trens do metrô posicionados no mapa, com a idade de cada posição de GPS.
- **Próximas chegadas**: previsões por parada ou estação, já visíveis na lista de paradas perto de você, separando horários programados de previsões com GPS recente.
- **Quadro de horários**: todas as saídas de uma linha no dia, do ponto inicial ou na parada escolhida, e todos os ônibus de uma parada, com o último do dia.
- **Planejamento de viagem**: sair agora, sair às ou chegar até um horário. Compara opções por duração, caminhada e baldeações, com até duas trocas, combinando ônibus, metrô, Bike Brasília e trechos a pé, com a tarifa do Cartão Mobilidade. Ônibus que já estão na rua entram com o horário do GPS, marcados como ao vivo.
- **Guia da viagem**: a rota escolhida diz o que fazer agora e qual é o próximo passo, acompanha o GPS dos ônibus e avisa quando um atraso faz perder a conexão. Dali mesmo a pessoa liga o aviso de embarque e o de descida.
- **Avisos no celular**: a hora de sair de casa para o ônibus de uma viagem planejada (que pode se repetir de segunda a sexta), o ônibus chegando à parada e a parada de descida se aproximando. Os avisos ligados aparecem em Salvos.
- **Sinais da rede**: alertas de operação, atraso costumeiro da linha, lotação informada por passageiros, ônibus acessíveis, abrigos das paradas e entradas das estações.
- **Mapa da mobilidade**: camadas com Bike Brasília, ciclovias, terminais, pontos de recarga e outros locais.
- **Salvos**: casa, trabalho, linhas e pontos, estes com as próximas saídas, que continuam aparecendo sem internet pelos horários programados.
- **Viagem compartilhada**: quem está num ônibus toca nele no mapa, escolhe onde vai descer e envia um link. Quem recebe vê o ônibus andando no mapa e a previsão de chegada, sem instalar nada. O link para quando a viagem termina.
- **Busca**: linhas pelo número ou pelos lugares por onde passam, paradas, estações e endereços.
- **PWA**: pode ser instalado no celular, com atalhos no ícone para ir para casa ou para o trabalho, e mantém a interface e os itinerários recentes disponíveis sem conexão.
- **Tema claro e escuro**, navegação por teclado e controles de toque de pelo menos 44 px.

## Como funciona

O Antiwalk é a interface. Os dados vêm de uma API própria, o projeto `websocket-serverDF`, que reúne as fontes do Metrô-DF e dos ônibus do Distrito Federal e as entrega em um formato único.

- **Dados ao vivo**: as posições chegam por WebSocket e SSE. Se a conexão falha, a interface passa a consultar a API em intervalos e avisa que os dados podem estar atrasados.
- **Qualidade das posições**: cada posição é classificada pela idade do GPS, que a operadora já entrega com 1 a 3 minutos de atraso. Até 2 minutos aparece ao vivo, até 5 aparece como sem confirmação e, depois disso, sai do mapa e das previsões.
- **Metrô**: as posições dos trens são estimadas a partir das previsões de chegada em cada estação.
- **Viagem compartilhada**: o servidor acompanha o ônibus escolhido pelo GPS da linha e envia as posições à página do link por SSE. A localização de quem compartilha não é usada; o aparelho guarda só o código que encerra a viagem, e a viagem volta a aparecer quando o app é reaberto.
- **Planejamento**: o cálculo acontece no servidor, que prepara a rede de linhas e paradas. Ônibus usam a programação por dia de serviço; o metrô usa as previsões recentes dos trens e, para outros horários, uma grade estimada pela faixa de operação.
- **Endereços e caminhadas**: a busca de endereços e os trechos a pé pelas ruas usam o Geoapify, sempre por meio do servidor.
- **Economia de dados e bateria**: consultas periódicas e assinaturas pausam quando a página está oculta, e a busca de endereços aguarda a digitação terminar.
- **Avisos**: usam Web Push. O servidor acompanha a linha e envia a notificação uma vez.
- **Offline**: o service worker guarda os arquivos da interface e os itinerários com validade. Os fluxos ao vivo nunca passam pelo cache.

## Tecnologias

- Next.js (App Router) sobre Vinext (Vite)
- React 19 e TypeScript
- Tailwind CSS
- TanStack Query
- MapLibre GL JS com mapa próprio do DF em PMTiles (Protomaps)
- WebSocket e SSE para dados em tempo real
- Geoapify para endereços e rotas a pé

## Limitações dos dados

- Os traçados do transporte entre paradas são aproximados, e caminhadas sem confirmação pelas ruas aparecem identificadas como aproximadas.
- As tarifas são estimativas para o Cartão Mobilidade, com a integração de até três embarques em três horas. A cobrança depende da validação do cartão.
- O Chrome no Android pode segurar uma notificação por alguns minutos com a tela apagada. Por isso o texto traz o horário de chegada.
- Feriados e atrasos podem alterar os horários programados.
- A interface informa quando os dados estão antigos, incompletos ou indisponíveis.

Dados de mapa © OpenStreetMap, com Protomaps e Geoapify.
