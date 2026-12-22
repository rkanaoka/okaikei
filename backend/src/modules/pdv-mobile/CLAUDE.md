# CLAUDE.md — modules/pdv-mobile/

## Responsabilidade
API do `pdvmobile-app` (`/pdv-mobile/*`, ver `runtimes/api/controllers/pdv-mobile.controller.ts`).
Não contém regra de venda: usa os services do PDV (`OrdersService.previewClose/closeComanda/changeTable/mergeInto`,
vouchers, parcerias, garçons, motivos de desconto) e o `AuthService` para identificar o usuário.

## Camadas de proteção
1. `ApiKeyGuard` — só o nginx da VPS chama (`x-api-key` = `LOCAL_API_KEY`).
2. `PdvSessionGuard` — token próprio de 60 min (segredo derivado de `JWT_SECRET`), revalidado no banco a cada
   requisição; exige permissão `pdvmobile` (ou ADMIN).
3. Código do garçom em toda operação (`requireGarcom`), com limite de tentativas (`AttemptLimiter`, em memória).
4. Voucher não recorrente exige a senha de confirmação **no fechamento** (o `closeComanda` do PDV não confere senha).

## Cardápio (`PdvMenuService`, `/pdv-mobile/menu*`)
- `GET menu`, `POST menu/items/:id/available {available}`, `POST menu/categories/:id/visible {visible}`,
  `POST menu/templates/:id/apply`. Usa `MenuService` e `MenuTemplatesService` do PDV (sem regra própria).
- Exige `canEditMenu` (permissão `pdvmobile-cardapio` ou ADMIN, calculada em `PdvAuthService.toPublic`); sem código de garçom.

## Registro
`PdvMobileOperation` (`pdv_mobile_operations`): usuário, garçom, ação, comanda, detalhe. Sem FKs.
Garçom e comanda ficam `null` nas ações do cardápio (MENU_ITEM / MENU_CATEGORY / MENU_TEMPLATE).
