# CLAUDE.md — vps-api

## Responsabilidade
Gateway público Fastify que roda na VPS do Bodogami.
- Serve o cardápio digital (produtos, categorias, preços) a partir de um cache Redis.
- Encaminha pedidos ao backend local (NestJS) via WireGuard VPN.
- Protege o backend local com uma API key compartilhada.
- Aplica rate limiting nas rotas públicas (`src/rate-limits.ts`).

## Variáveis de ambiente

| Variável              | Default                      | Descrição                                    |
|-----------------------|------------------------------|----------------------------------------------|
| `PORT`                | `4000`                       | Porta de escuta do servidor Fastify           |
| `REDIS_URL`           | `redis://redis:6379`         | URL de conexão Redis                          |
| `REDIS_PASSWORD`      | *(vazio)*                    | Senha do Redis                                |
| `LOCAL_BACKEND_URL`   | `http://10.0.0.1:3000`       | Backend local via WireGuard. Em produção: `http://10.0.0.2:3001` (wg0 do WSL; `socat` repassa para o backend em 127.0.0.1:3001) |
| `LOCAL_API_KEY`       | `changeme_super_secret`      | Chave compartilhada VPS ↔ backend local       |
| `CACHE_TTL_SECONDS`   | `300`                        | TTL do cache Redis em segundos (5 min)        |

Diagnóstico: chave diferente nos dois lados → backend responde 401 → `/api/pedidos*` devolve 502 e o log
da VPS mostra "backend local recusou a chave". 503 "Could not reach local backend" = sem resposta (túnel/socat/backend parado).

## Limite de requisições (`src/rate-limits.ts`)
Por IP e por rota, por minuto: cardápio 300 · leitura do QR 60 · criar pedido 30 · adicionar itens 30 ·
acompanhar comanda 600 · status do pagamento 300 · cancelar pagamento 60. Acima disso → 429.
- Os celulares no Wi-Fi do restaurante compartilham um IP: dimensione para o salão cheio.
- Declare na própria rota (`{ config: limits.x }`). Via hook `onRoute` o plugin ignora o limite sem avisar.
- `trustProxy: 1` faz `req.ip` ser o do cliente (último salto antes do Traefik). Se entrar outro proxy na
  frente (ex.: Cloudflare), ajustar esse número.

## Endpoints públicos (limitados por IP)

| Método | Rota                        | Descrição                                            |
|--------|-----------------------------|------------------------------------------------------|
| GET    | `/api/menu`                 | Cardápio completo `{ categories, items }`            |
| GET    | `/api/menu/categories`      | Só as categorias                                     |
| GET    | `/api/menu/images/:id?v=&size=sm` | Foto do item (sem rate limit; `sm` = 320px p/ cards). Cache 1 ano (URL versionada) |
| POST   | `/api/mesa/acesso`          | QR permanente da mesa → código de acesso temporário `{ code, label, expiresAt }` (padrão 15h) |
| POST   | `/api/pedidos`              | Cria pedido; body: `{ customerName, tableToken (código de acesso), items }` (`tableId`/`tableNumber` legados) |
| GET    | `/api/pedidos/:token`       | Status da comanda                                    |
| POST   | `/api/pedidos/:token/items` | Adiciona itens a uma comanda existente               |
| GET    | `/api/pagamentos/:id`       | Estado do pagamento digital |
| POST   | `/api/pagamentos/:id/cancelar` | Cliente desistiu do checkout                      |
| POST   | `/api/pagamentos/webhook/:provider` | Webhook do Stripe — **sem** rate limit; corpo lido BRUTO e repassado ao restaurante, que valida a assinatura |

`POST /api/pedidos` e `/items` respondem **202** `{ paymentRequired, paymentId, checkoutUrl }` quando a mesa exige
pagamento digital (Admin › Cardápio digital › Pagamento digital); o pedido só vai à cozinha após aprovação.
Webhook no Stripe: `https://<domínio do cardápio>/api/pagamentos/webhook/stripe` (eventos `checkout.session.completed`,
`checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`).
Restaurante fora do ar → 503 → o Stripe reenvia por até 3 dias.

## Endpoints privados (header `x-cache-key: LOCAL_API_KEY`)

| Método | Rota                      | Descrição                                            |
|--------|---------------------------|------------------------------------------------------|
| POST   | `/internal/cache/refresh` | Força atualização imediata do cache de menu          |

## Endpoints do backend local chamados pela VPS

Todas as chamadas enviam `x-api-key: LOCAL_API_KEY`.

| Método | Caminho                                  | Descrição              |
|--------|------------------------------------------|------------------------|
| GET    | `{LOCAL_BACKEND_URL}/cardapio/menu`      | Busca cardápio (fotos só como URL)  |
| GET    | `{LOCAL_BACKEND_URL}/cardapio/images/:id?size=sm\|lg` | Foto em binário (sm gerada com sharp) |
| POST   | `{LOCAL_BACKEND_URL}/cardapio/mesa/acesso` | Gera o código de acesso da mesa |
| POST   | `{LOCAL_BACKEND_URL}/cardapio/pedido`    | Cria pedido            |
| GET    | `{LOCAL_BACKEND_URL}/cardapio/comanda/:token`        | Consulta comanda       |
| POST   | `{LOCAL_BACKEND_URL}/cardapio/comanda/:token/items`  | Adiciona itens         |

## Fluxo de cache (stale-while-revalidate)

```
Snapshot do cardápio { body, etag, fetchedAt } no Redis SEM expiração + cópia em memória.
Início / a cada TTL → refreshMenu() (busca única: requisições simultâneas compartilham a mesma)
                    → falhou? mantém o snapshot anterior (restaurante offline não derruba o app)
GET /api/menu       → serve o snapshot na hora; se mais velho que o TTL, atualiza em 2º plano
                    → If-None-Match == ETag → 304 vazio
                    → resposta comprimida (br/gzip) via @fastify/compress
GET /api/menu/images/:id → Redis (30 dias) → senão busca única no restaurante → Redis
POST /internal/cache/refresh → refreshMenu() imediato
```

Antes, o cardápio ia com as fotos em base64 (5,9 MB sem compressão) e a chave do Redis
expirava junto com o intervalo de refresh, abrindo janelas de cache vazio. Hoje: ~14 KB (br).

## Estrutura de arquivos

```
vps-api/
  src/
    config.ts          # Lê variáveis de ambiente com defaults
    cache.ts           # Redis: snapshot do cardápio (SWR) + cache das fotos
    sync.ts            # refreshMenu (busca única) / resolveMenu (SWR) / startSyncInterval
    local-api.ts       # Cliente axios → backend local
    routes/
      menu.ts          # GET /api/menu (ETag), /api/menu/categories, /api/menu/images/:id
      pedidos.ts       # POST/GET /api/pedidos, POST /api/pedidos/:token/items
      pagamentos.ts    # GET/POST /api/pagamentos/* + webhook dos provedores (corpo bruto)
      internal.ts      # POST /internal/cache/refresh
    index.ts           # Bootstrap Fastify + registro de plugins + listen
  Dockerfile           # Multi-stage build Node 20 Alpine
  package.json
  tsconfig.json
```

## Como rodar localmente

```bash
cd vps-api
npm install
# Copie e ajuste as envs
cp ../.env.vps.example .env
# Desenvolvimento (com hot reload)
npm run dev
# Build de produção
npm run build && npm start
```
