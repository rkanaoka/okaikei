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
  cardapio-digital.module.ts                 # Módulo NestJS
  CLAUDE.md                                  # Este arquivo

runtimes/api/controllers/
  cardapio-publico.controller.ts             # Controller dos 4 endpoints da VPS
  cardapio-digital-admin.controller.ts       # GET/PUT /cardapio-digital/settings (admin)
```
