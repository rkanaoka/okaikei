# CLAUDE.md — pdvmobile-app

## Responsabilidade
SPA React/Vite para celular e tablet que auxilia o fechamento no frente de caixa quando há fila.
Publicado na VPS em `https://pdvmobile.bodogami.tech`, com o mesmo visual do `cardapio-app`. Sem banco
próprio: tudo vem do okaikei pelo mesmo túnel WireGuard (WSL) do cardápio.

Funções: listar comandas abertas, ver itens, fechar conta (várias formas, dividir, troco), remover taxa
de serviço, dar desconto (com motivo), aplicar voucher e cupom de parceria, trocar de mesa, juntar comandas, imprimir resumo.

## Aba "Editar cardápio" (`/cardapio`, `CardapioPage`)
- Só para quem tem **PDV Mobile – Cardápio** (`pdvmobile-cardapio`, além de `pdvmobile`); ADMIN sempre tem.
  A sessão traz `user.canEditMenu`; `session.tsx` atualiza esse campo via `/auth/me` ao abrir o app.
  Sem a permissão, as abas (`MainTabs`) não aparecem e a rota volta para `/`; o backend recusa com 403.
- Chave do **item** = disponibilidade (vale para Caixa e cardápio digital). Chave da **categoria** = aparece ou não
  no cardápio digital (o Caixa sempre mostra). **Modelos de cardápio** só são aplicados aqui; criar/editar é no Admin.
- Não pede código de garçom; cada alteração fica em `pdv_mobile_operations` (MENU_ITEM / MENU_CATEGORY / MENU_TEMPLATE).

## Caminho de uma requisição
```
navegador → Traefik → nginx (este container) /api/*  →  {LOCAL_BACKEND_URL}/pdv-mobile/*  (WireGuard)
                       injeta x-api-key + x-real-ip        pdv-mobile.controller.ts
```
A `x-api-key` existe só no nginx (e no proxy do Vite em dev). O navegador nunca a vê.

## Segurança (o app é público na internet)
- Login com os **mesmos usuários** do servidor local: usuário/senha do Admin ou Google (conta já cadastrada,
  e-mail verificado; não cria cadastro). Exige a permissão **PDV Mobile** (`pdvmobile`); ADMIN sempre tem.
- Sessão **fixa de 60 minutos**, assinada com segredo próprio (token do Admin não vale aqui e vice-versa).
  Usuário desativado/sem permissão perde o acesso na hora.
- **Toda operação pede o código de 3 dígitos do garçom**, conferido no servidor junto com a operação:
  fechar, remover taxa, aplicar desconto, aplicar voucher, aplicar cupom, trocar mesa, juntar, imprimir resumo. Ajustes são
  autorizados ao escolher e conferidos de novo no fechamento. Desfazer um ajuste antes de fechar não pede código.
- Limite de tentativas (login, código de garçom, voucher) no backend e no nginx.
- Operações registradas na tabela `pdv_mobile_operations` (usuário, garçom, ação, comanda, detalhes).
- Fechamento simultâneo (Caixa × celular) é bloqueado no banco: só um conclui.

## Desconto
- Igual ao Caixa: R$ ou %, com motivo **opcional** dos cadastrados no Admin. Escolher o motivo preenche o valor;
  alterar o valor ou o tipo limpa o motivo. Com motivo, o backend usa o tipo/valor do cadastro.
- O backend recusa percentual acima de 100% e valor digitado acima do subtotal.

## Regras de UI
- Totais vêm **sempre** do servidor (`POST /comandas/:id/preview`) — não recalcular descontos no app.
- Se o fechamento ficar sem resposta, o app confere a comanda antes de permitir nova tentativa.
- Layout: celular em coluna única; a partir de 760 px (tablet) grade/duas colunas. Alvos de toque ≥ 40 px.

## Estrutura
```
src/
  lib/        api.ts (cliente), session.tsx (60 min), firebase.ts, format.ts (centavos), useWide.ts
  components/ ui.tsx (Button/Sheet/Switch/…), GarcomSheet.tsx (teclado do código), DiscountSection.tsx, TopBar.tsx, MainTabs.tsx, Icons.tsx
  pages/      LoginPage, ComandasPage, ComandaPage (mesa/juntar/resumo), CheckoutPage (fechamento), CardapioPage (editar cardápio)
nginx.conf.template, pdv-proxy.inc.template   # envsubst no start do container
```

## Rodar localmente
```bash
cd pdvmobile-app
npm install
cp .env.example .env.local   # LOCAL_BACKEND_URL e LOCAL_API_KEY do backend
npm run dev                  # http://localhost:5177
```

## Deploy (VPS)
1. No servidor local: atualizar o backend (a migração `20261205120000_pdv_mobile` roda no start em produção).
2. DNS: `pdvmobile.bodogami.tech` apontando para a VPS.
3. `.env.vps`: `PDVMOBILE_DOMAIN`, `LOCAL_BACKEND_URL` (sem barra no final), `LOCAL_API_KEY`, `VITE_FIREBASE_*`.
4. Firebase › Authentication › Authorized domains: adicionar `pdvmobile.bodogami.tech`.
5. `docker compose -f docker-compose.hostinger.yml --env-file .env.vps up -d --build pdvmobile-app`
6. Admin › Configurações › Usuários: marcar **PDV Mobile** para quem vai usar (e **PDV Mobile – Cardápio** para quem edita o cardápio).

## Não pertence aqui
- Lançar/cancelar itens, abrir comanda, cadastrar motivos de desconto, sangria/caixa → tela do Caixa (`frontend/`).
- Cadastrar/editar itens, categorias e modelos de cardápio → Admin › Cardápio.
- Regra de venda → `backend/src/modules/ponto-de-venda`.
