# CLAUDE.md — Módulo cardapio-digital

## Responsabilidade
Expõe endpoints REST para a VPS consumir via WireGuard VPN.
Permite que o cardápio digital do cliente final (VPS) acesse o cardápio,
crie pedidos e acompanhe o status de comandas no restaurante.

Este módulo é de **integração**, não de domínio puro:
usa `PrismaService` diretamente (sem Repository Ports).

## Autenticação
Todos os endpoints exigem o header `x-api-key` com o valor de `process.env.LOCAL_API_KEY`.
Implementado via `ApiKeyGuard` (NestJS Guard).

## Endpoints (prefixo `/cardapio`)

| Método | Path                           | Descrição                                      |
|--------|--------------------------------|------------------------------------------------|
| GET    | `/cardapio/menu`               | Cardápio completo (para a VPS cachear)         |
| GET    | `/cardapio/mesa/:token`        | Rótulo da mesa do QR Code (código opaco)       |
| POST   | `/cardapio/pedido`             | Cria uma comanda a partir de um pedido da VPS  |
| GET    | `/cardapio/comanda/:token`     | Status da comanda pelo UUID (token = ID)       |
| POST   | `/cardapio/comanda/:token/items` | Adiciona itens a uma comanda existente        |
| GET    | `/cardapio/pagamentos/:id`     | Estado do pagamento digital (relê no provedor se pendente) |
| POST   | `/cardapio/pagamentos/:id/cancelar` | Cliente desistiu do checkout              |
| POST   | `/cardapio/pagamentos/webhook/:provider` | Webhook do provedor repassado pela VPS `{ payload (corpo bruto), signature }` |

## Categorias ocultas no cardápio digital
- `MenuCategory.showInDigitalMenu` (checkbox em Admin › Cardápio › Categorias, padrão ligado).
- Desligada: `GET /cardapio/menu` não devolve a categoria nem seus itens (filtro `VISIBLE_IN_DIGITAL_MENU`;
  item sem categoria continua visível) e `computeUnitPrice` recusa pedido de item dela vindo do app.
- O Caixa (PDV) e o pdvmobile não usam esse filtro: a categoria segue disponível lá.
- Modelos de cardápio (aba em Categorias; `MenuTemplatesService`, `GET/POST /menu/templates`, `PUT/DELETE
  /menu/templates/:id`, `POST /menu/templates/:id/apply`): tabela `menu_templates` com `visibleCategoryIds`.
  Aplicar grava `showInDigitalMenu` de TODAS as categorias (as do modelo = true, demais = false) numa transação.
  Modelo `default` ("todas as categorias") é fixo no código: só aplicar, nunca editar/excluir. "Em uso" na tela =
  modelo cujo conjunto bate com a visibilidade atual.

## Pagamento digital (Admin > Cardápio > Cardápio digital > aba "Pagamento digital")
Mesas configuradas pagam pelo celular ANTES do pedido ir para a cozinha/bar.
- Config: SystemConfig `cardapio_pagamento_digital` (`DigitalPaymentSettingsService`): ativo, integração (`stripe`),
  tipos de mesa (`MESA`/`BALCAO`/`MESA_EXTERNA`) + mesas avulsas, endereço do app, minutos para pagar (30–1440),
  chaves do Stripe (mascaradas no admin; `STRIPE_SECRET_KEY`/`STRIPE_WEBHOOK_SECRET` no .env têm prioridade).
  Admin: `GET/PUT /cardapio-digital/pagamento`, `POST /cardapio-digital/pagamento/testar`, `GET /cardapio-digital/pagamento/historico`.
- Fluxo: `POST /cardapio/pedido` (ou `/comanda/:token/items`) de mesa coberta → **202** `{ paymentRequired, paymentId, checkoutUrl }`.
  Os itens (preço calculado aqui) ficam em `digital_payments` (status PENDING); nada é criado na comanda.
  O app redireciona ao Stripe Checkout; volta em `/?pagamento=<id>` (ou `&cancelado=1`) e consulta `GET /cardapio/pagamentos/:id`.
- **Conferência automática** (`reconcileOpenPayments`, a cada 15 s, checkouts das últimas 26h): o pedido não depende
  de o celular voltar (Pix pago no app do banco, aba descartada pelo iOS) nem do webhook.
- cardapio-app / iPhone: sair para o checkout só por `openCheckout` (`lib/pendingPayment.ts`) — ao "voltar", o Safari
  restaura a página como estava e o `pageshow` recarrega. A tela de status nunca para de consultar e reconsulta ao
  voltar para a aba; "Confirmando…" só para quem chegou pelo `success_url`, os demais veem as opções.
- Aprovação (webhook, consulta do app OU conferência automática, o que vier primeiro): relê a sessão no Stripe (fonte da verdade), confere o valor,
  claim atômico PENDING→PROCESSING, e numa transação cria comanda/itens + `Payment` (forma `STRIPE`, criada automaticamente)
  + marca PAID; depois imprime/envia à produção (`CardapioOrderWriterService.dispatchToKitchen`). Itens extras numa comanda
  que foi fechada durante o pagamento → abre comanda nova (já está pago).
- Recusado/expirado/cancelado → FAILED/EXPIRED/CANCELED; o app avisa que o pedido NÃO foi enviado (carrinho preservado).
  Sessão encerrada ANTES do prazo = cancelamento (`CANCELED`), não `EXPIRED` (o Stripe devolve "expired" nos dois casos).
  Recusa/bloqueio de cartão não encerra o checkout: o motivo (`declineReason`) é lido quando a sessão termina sem
  pagamento e fica em `failure_reason`.
- `GET /cardapio-digital/pagamento/nao-concluidos?from&to` (permissão `relatorios`): não pagos do período, usados em
  Admin › Relatórios › Pedidos. Não consulta o Stripe; vencido sem retorno aparece como `UNCONFIRMED`.
- Nova integração: implementar `DigitalPaymentProvider` (`application/contracts/digital-payment-provider.port.ts`) em
  `infrastructure/payment-providers/` e incluir no factory `DIGITAL_PAYMENT_PROVIDERS` do módulo.
- Taxa de serviço sugerida (config `serviceFee: { enabled, percent }`, padrão desligada/10%): o app recebe o % em
  `GET /cardapio/menu` (`settings.serviceFeePercent`, atualiza sem reescanear o QR; `POST /cardapio/mesa/acesso`
  também devolve, como reserva) e `chargeServiceFee` de cada item no menu; o carrinho mostra
  subtotal + taxa (checkbox já marcado, desmarcável) + total. O pedido envia `serviceFee`: `true` cobra, `false` = recusou,
  ausente = app não exibiu → **não cobra** (nunca se cobra taxa que o cliente não viu). Valor recalculado aqui (base =
  itens com chargeServiceFee, arredondado no centavo), vira linha própria no Stripe e fica em `digital_payments.service_fee`.
  Ao aprovar, se a taxa foi oferecida (`service_fee_percent` não nulo), a comanda recebe gorjeta `fixed` = soma das taxas
  pagas (0 se recusou) — o caixa não cobra de novo e o acerto dos garçons usa esse valor. Percentual já definido pelo
  operador na comanda não é sobrescrito. Taxa desligada → só os itens; a taxa fica para o caixa (como antes).
- Descontos de fechamento NÃO entram no pagamento online.

- **Estorno de item pago** (`DigitalRefundService`; `GET/POST /comandas/:id/items/:itemId/estorno`, POST só `ADMIN`):
  devolve no Stripe item + taxa paga sobre ele, depois exclui o item; `payments.amount` passa a ser o líquido (zerado,
  é apagado) e `digital_payments.refunded_amount` acumula. Antes de estornar compara com o que o Stripe já devolveu,
  então repetir após falha (ou estornar antes pelo painel) não devolve duas vezes. Chave restrita (`rk_`) precisa de
  escrita em Refunds.

## Vitrine do app (Admin > Cardápio > Cardápio digital)
`CardapioDigitalSettingsService` guarda boas-vindas, ofertas, destaques ("mais pedidos"),
avaliações e favoritos numa única chave de `SystemConfig` (`cardapio_digital`) — sem migration.
- Admin: `GET/PUT /cardapio-digital/settings` (JWT + permissão `cardapio`) — `CardapioDigitalAdminController`.
- App: vai junto de `GET /cardapio/menu` no campo `settings` (só blocos ligados; `null` quando desligado),
  então chega ao cardapio-app pelo mesmo cache da VPS — mudanças aparecem em até `CACHE_TTL_SECONDS`.
- Sem nada salvo, devolve **dados de exemplo** (`isSample: true`); ofertas e avaliações de exemplo
  começam desligadas para não exibir descontos/notas inventados a clientes reais.
- "Mais pedidos" automático = soma de `comanda_items.quantity` (sem cancelados) no período configurado.

## Como a VPS se conecta
- Conexão via WireGuard VPN (túnel privado entre VPS e restaurante)
- Base URL: `http://<ip-wireguard-restaurante>:<porta>/cardapio`
- Header obrigatório: `x-api-key: <LOCAL_API_KEY>`
- `LOCAL_API_KEY` deve ser igual nos dois lados (.env do backend e .env.vps)

## QR Code da mesa
- QR atual: `https://cardapio…/m/<token>` — código aleatório de 12 caracteres em `table_qr_tokens`
  (tabela separada: as rotas abertas incluem `table` nas respostas e o código não pode vazar).
  Gerado/regenerado em Admin › Configurações › Mesas e Comandas (`GET /tables/:id/qr`, `POST /tables/:id/qr/rotate`).
- O QR impresso é PERMANENTE. Na leitura o app chama `POST /cardapio/mesa/acesso {qrToken}` → o backend gera um
  código de acesso aleatório (22 caracteres, `table_access_sessions`) válido por N horas — SystemConfig
  `mesa_qr_acesso_horas` (padrão 15, 1–72), editável em Mesas e Comandas (`GET/PUT /tables/qr-settings`).
  O app guarda só o código de acesso (nunca o do QR). Vencidos há mais de 1 dia são apagados na próxima leitura.
- O pedido envia o código de acesso em `tableToken`; vencido → 400 "Seu acesso à mesa expirou…";
  inexistente → 400 "QR Code inválido ou desatualizado". Comanda já aberta segue acessível pelo token da comanda.
- `tableId` (QR antigo `?mesa=`) segue aceito até os QR impressos serem trocados. O app não oferece mais digitar a mesa.
- Troca de mesa: o atendente usa "Transferir / trocar mesa" no Caixa; a comanda (e o link do cliente) continuam os mesmos.

## Lógica de mesa (tableNumber)
- Se a mesa existir na tabela `Table` pelo campo `number`, o `tableId` é vinculado
- Se não existir, a comanda é criada sem `tableId` e o número é salvo em `notes` como `"Mesa: X"`
- Na leitura, `tableNumber` é extraído de `table.number` ou parseado de `notes`

## Arquivos
```
modules/cardapio-digital/
  guards/api-key.guard.ts                    # Guard de autenticação por API key
  application/use-cases/
    cardapio-digital.service.ts              # Cardápio, pedidos e comandas (endpoints da VPS)
    cardapio-digital-settings.service.ts     # Vitrine do app (boas-vindas, ofertas, destaques...)
    cardapio-order-writer.service.ts         # Grava comanda/itens e envia à produção (pedido direto e pago)
    digital-payment-settings.service.ts      # Config do pagamento digital (mesas, integração, chaves)
    digital-payment.service.ts               # Checkout, consulta, webhook, aprovação → cozinha
  application/contracts/digital-payment-provider.port.ts  # Contrato das integrações de pagamento
  infrastructure/payment-providers/stripe-payment.provider.ts  # Stripe Checkout Sessions
  cardapio-digital.module.ts                 # Módulo NestJS
  CLAUDE.md                                  # Este arquivo

runtimes/api/controllers/
  cardapio-publico.controller.ts             # Controller dos 4 endpoints da VPS
  cardapio-digital-admin.controller.ts       # GET/PUT /cardapio-digital/settings (admin)
```
