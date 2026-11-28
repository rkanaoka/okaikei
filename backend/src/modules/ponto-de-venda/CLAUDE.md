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

## Dependências externas
- SyncModule (`@/modules/sync/`) — enfileiramento de eventos de sync
- GatewayModule (global) — WEBSOCKET_PUBLISHER_PORT
- PrismaModule (global) — banco de dados
- RedisModule (global) — cache
- NatsModule (global) — mensageria

## Quem depende do PDV
- `modules/fiscal` (opcional) escuta `comanda.closed` e usa `PrintingService.printBuffer`. O PDV **não** importa o fiscal.
