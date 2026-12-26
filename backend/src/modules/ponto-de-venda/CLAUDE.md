# CLAUDE.md — modules/ponto-de-venda/

## Responsabilidade
Bounded Context do Ponto de Venda. Engloba todos os sub-domínios operacionais:
cardápio, mesas, comandas, caixa, pagamentos, vouchers, impressão e motivos.

## Sub-domínios internos
| Conceito             | Service                 | Port                              |
|----------------------|-------------------------|-----------------------------------|
| Cardápio             | MenuService             | MenuRepositoryPort                |
| Grupos de opção      | OptionGroupsService     | OptionGroupRepositoryPort         |
| Comandas             | OrdersService           | OrdersRepositoryPort              |
| Mesas                | TablesService           | TableRepositoryPort               |
| Caixa                | CashService             | CashRepositoryPort                |
| Vouchers             | VouchersService         | VoucherRepositoryPort             |
| Impressão            | PrintingService         | PrinterRepositoryPort + EscPosClientPort |
| Contingência impr.   | PrintRetryQueueService  | EscPosClientPort + PrintFailureNotifierPort |
| Modelos de impressão | PrintTemplatesService   | PrintTemplateRepositoryPort       |
| Motivos              | ReasonsService          | ReasonsRepositoryPort             |
| Formas de pagamento  | PaymentMethodsService   | PaymentMethodRepositoryPort       |

## Contingência de impressão (`PrintRetryQueueService`)
- Impressões **automáticas** (pedido cozinha/bar, recibo, cupom, junção de mesas) passam por `PrintingService.deliver`:
  tenta na hora; se falhar, o ticket pronto vai para uma fila no Redis (`print:retry:*`, AOF em produção).
- Reenvia até `PRINT_RETRY_MAX` (padrão 3) vezes, a cada `PRINT_RETRY_INTERVAL_SECONDS` (padrão 30s); a cada reenvio
  relê a impressora pela categoria (IP corrigido no Admin já vale).
- Esgotou → `PRINT_FAILURE_NOTIFIER_PORT` (`BodogamiBotWebhookNotifier`) faz POST em `PRINT_FAILURE_WEBHOOK_URL`
  (webhook de entrada do bodogami-bot → automação → WhatsApp; mensagem pronta em `{{webhook.mensagem}}`).
  Sem URL configurada, só loga. Últimas 100 falhas ficam em `GET /api/print/retry-queue`.
- Impressões **interativas** (teste, amostra, resumo, DANFE) não entram na fila: o erro volta para a tela.
- Impressora não cadastrada/desativada não é falha de envio — só loga, não enfileira nem notifica.

## Final dos tickets (`ticketEnding`)
- Todo ticket termina com `feedLines` linhas em branco (padrão 5, 0–20) + corte por `cutMode`
  (`partial` | `full` | `none` = sem corte), configurados por modelo em Admin › Modelos de Impressão.
- Conferência e junção de mesas usam o final do modelo "Fechamento de Conta"; o DANFE-NFC-e (módulo fiscal)
  usa o do modelo "Cupom Fiscal" via `PrintingService.ticketEndingFor('fiscal')`.

## Tamanho da letra (`fontSize` no config do modelo)
- `small` (fonte B) | `normal` (padrão) | `large` (altura dupla) — aplicado ao corpo por `bodySize(cfg)` (ESC ! n);
  o título continua em destaque. Nenhum muda a largura em colunas (layouts de 32 colunas seguem válidos).
- Conferência e junção de mesas usam o tamanho do modelo "Fechamento de Conta". `ticketEnding` volta ao normal
  antes do avanço do papel, para `feedLines` medir o mesmo em qualquer tamanho.

## Opções no ticket da cozinha/bar (`order-item-notes.ts`)
- As opções chegam como texto em `ComandaItem.notes` (`Grupo: Op1, Op2; Grupo2: Op3`, + ` | obs` no Caixa).
- `parseItemNotes` separa: trecho cujo prefixo é o nome de um grupo cadastrado → opções (uma linha `>> Opção`, negrito,
  sem a pergunta); o resto → `OBS: …` (só com "Mostrar observações"). Catálogo de grupos em cache de 60s.

## Reenvio de item (`POST /api/print/reprint-item`)
- Botão 🔁 por item na comanda do Caixa (com confirmação). `PrintingService.reprintOrderItems` usa o mesmo roteamento
  por categoria do pedido; o ticket sai com faixa **REENVIO** (letra dupla, fundo invertido) no topo e no rodapé e
  o horário do pedido original. Não altera status nem valores. Devolve onde imprimiu / ficou na fila de contingência.

## Exclusão de item do cardápio (`DELETE /api/menu/:id`)
- Exclusão lógica: `MenuItem.deletedAt` + `available=false` (`MenuRepositoryPort.deleteItem`). Não apagar a linha:
  `ComandaItem` aponta para ela (histórico de vendas, relatórios, NFC-e).
- Item excluído não aparece em nenhuma listagem (Caixa, admin, exportação, cardápio digital, fiscal, vínculos de
  grupos de opções) e `MenuService.update` recusa editá-lo. Toda consulta nova de itens deve filtrar `deletedAt: null`.
- "Disponível" (checkbox) é só tirar de venda temporariamente; o item continua na lista do admin.

## Exportação do cardápio (`GET /api/menu/export`, permissão 'cardapio')
- `MenuExportService` gera .xlsx (exceljs): abas Cardápio (todos os pratos, inclusive indisponíveis, com impressão,
  horário, opções e dados fiscais), Opções e Categorias. Botão "⬇ Exportar Excel" em Admin › Cardápio › Itens.

## Dependências externas
- SyncModule (`@/modules/sync/`) — enfileiramento de eventos de sync
- GatewayModule (global) — WEBSOCKET_PUBLISHER_PORT
- PrismaModule (global) — banco de dados
- RedisModule (global) — cache
- NatsModule (global) — mensageria

## Quem depende do PDV
- `modules/fiscal` (opcional) escuta `comanda.closed` e usa `PrintingService.printBuffer`. O PDV **não** importa o fiscal.

## Fechamento de comanda (compartilhado com o PDV mobile)
- A totalização fica em `OrdersService.computeClosure`, usada por `closeComanda` e `previewClose` — não duplicar.
- `closeComandaWithPayments` muda OPEN/PREPARING → CLOSED de forma atômica: fechamento simultâneo (Caixa e
  PDV mobile) é recusado com 409, sem pagamentos duplicados. Comanda cancelada não pode ser fechada.
- **Pago online** (cardápio digital) já é um `Payment` na comanda aberta: o fechamento cobra só `due = total −
  já pago` (`previewClose` devolve `alreadyPaid`/`due`/`overpaid`); os `payments` enviados somam `due` (vazio se 0).
  Na junção, pagamento e taxa paga acompanham os itens para o destino. Transferir itens avulsos NÃO move pagamento.
- **Troco** não vai para o servidor: Caixa e PDV mobile descontam o troco das linhas em dinheiro antes de enviar;
  valor a mais em outra forma é bloqueado na tela.
- `mergeInto(destino, origens)` junta comandas escolhidas (de qualquer mesa); `mergeTableComandas` junta as da mesa.
- **Fidelidade** (`modules/relacionamentos`): `PUT /comandas/:id/customer` identifica o cliente; o desconto entra em
  `computeClosure` e fica em `loyaltyDiscount`/`loyaltyDetails`. O Caixa não calcula: usa `POST /comandas/:id/preview-close`.

## Frente de caixa
- Tela inicial (`GET /comandas?caixa=atual`): todas as ativas + fechadas desde a abertura do caixa aberto.
- Totais por forma (`CashService.getSummary`): pagamentos do caixa + pagos online (sem `cashSessionId`) desde o
  fechamento do caixa anterior até o fechamento deste. Forma só com pagamentos online (`online: true`) não é contada
  no fechamento (em caixa = esperado). `totalVendas` = soma das vendas; `totalEsperado` inclui fundo/reforços/retiradas.

## Itens pagos e histórico da comanda
- Item pago online tem `ComandaItem.digitalPaymentId`: `removeItem` e `transferItems` recusam (409). Só sai por
  `removeRefundedItem`, chamado DEPOIS do estorno (`DigitalRefundService`, módulo cardapio-digital). Juntar comandas
  continua permitido (o pagamento vai junto). Comanda fechada já não aceita alteração.
- Exclusão é física em `comanda_items`, com retrato em `cancellations` (preço, hora do pedido, origem, estorno).
  `GET /comandas` devolve `cancelledItems`.
- Detalhamento da venda: `GET /comandas/:id/history` (permissão `relatorios`, `ComandaHistoryService`). Só o que não
  se deduz das outras tabelas vai para `comanda_events` (transferência, troca de mesa, junção) — toda nova operação
  que altere a comanda sem deixar rastro próprio deve gravar um evento.
