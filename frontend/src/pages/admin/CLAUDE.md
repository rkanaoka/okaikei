# CLAUDE.md — frontend/src/pages/admin/

## Objetivo
Sub-seções do painel administrativo. Cada arquivo é um componente de seção
montado pelo shell `Admin.tsx` via roteamento interno (sidebar).

## Arquivos existentes
| Arquivo                  | Seção Admin             |
|--------------------------|-------------------------|
| `shared.tsx`             | Componentes e tipos compartilhados (BRAND, Card, Btn, etc.) |
| `Dashboard.tsx`          | KPIs do dia, pagamentos, histórico                |
| `Cardapio.tsx`           | CRUD de itens do cardápio                         |
| `Categorias.tsx`         | Gestão de categorias (abas Categorias / Modelos de cardápio) |
| `ModelosCardapio.tsx`    | Aba "Modelos de cardápio": conjuntos de categorias visíveis no cardápio digital; aplicar |
| `CardapioOpcoes.tsx`     | Grupos de opções (adicionais)                     |
| `CardapioDigital.tsx`    | Cardapio-app: abas "Vitrine" (boas-vindas, ofertas, destaques, avaliações, favoritos) e "Pagamento digital" |
| `CardapioDigitalPagamento.tsx` | Aba "Pagamento digital": mesas que pagam antes de enviar, integração (Stripe), chaves, webhook, histórico |
| `FormasPagamento.tsx`    | Cadastro/edição de formas de pagamento            |
| `AcertoGarcons.tsx`      | Gorjetas compulsórias do dia                      |
| `FrentesCaixa.tsx`       | Frentes de caixa abertas                          |
| `ItensVendidos.tsx`      | Relatório de itens vendidos por período           |
| `Faturamento.tsx`        | Faturamento agrupado por dia                      |
| `TempoStatus.tsx`        | Tempo médio de atendimento                        |
| `Vouchers.tsx`           | Cupons e vouchers                                 |
| `Clientes.tsx`           | Relacionamentos: cadastro de clientes (contato, NF-e), inscrição em programas, presenças e pontos |
| `Fidelidade.tsx`         | Relacionamentos: programas de fidelidade (retorno semanal, pontos, cashback, prêmios) |
| `MotivosCancelamento.tsx`| Motivos de cancelamento                           |
| `MotivosDesconto.tsx`    | Motivos de desconto                               |
| `ModelosImpressao.tsx`   | Modelos de impressão de comandas                  |
| `ConfigLoja.tsx`         | Dados da loja (nome, CNPJ, rodapé)                |
| `qrMesasExport.ts`       | Mesas e Comandas: gera o .zip com os QR Codes em cartões A7 (PNG 300 DPI) |
| `Impressoras.tsx`        | IP/porta das impressoras térmicas (caixa, cozinha, bar) + imprimir teste |
| `FiscalConfig.tsx`       | Fiscal: ativar módulo, ambiente, emitente, pagamentos |
| `FiscalModelos.tsx`      | Fiscal: modelos de dados fiscais por grupo de produtos (impostos, CFOPs, CEST, NCM) |
| `FiscalCodeInput.tsx`    | Campo NCM/CFOP/CEST com busca enquanto digita (Focus NFe / tabela CEST oficial) |
| `fiscalOptions.ts`       | Listas de códigos fiscais (CST/CSOSN, origem, modalidades) |
| `FiscalItens.tsx`        | Fiscal: classificação dos produtos (modelo ou manual, aplicação em lote) + alertas |
| `FiscalNotas.tsx`        | Fiscal: notas emitidas, cancelar, inutilizar, e-mail |

## Totais de uma comanda (`shared.tsx`)
Usar sempre `getSubtotal`/`getSurcharge`/`getDiscount`/`getTotal` — não somar `payments` na mão.
Comanda sem itens (`hasNoItems`: todos cancelados) vale **zero** em todos eles, mesmo que exista pagamento
registrado (pedido pago antes no cardápio digital e cancelado). Os `Payment` não são apagados: o estorno é
feito na operadora, e a tela Pedidos sinaliza "Pago sem itens — conferir estorno".

## Relatório de Pedidos (`Pedidos.tsx`)
Lista comandas de qualquer situação + pedidos online não concluídos. **Faturamento** = só pagamento confirmado
(fechadas + pago online em comanda aberta); **Em aberto** = o que falta receber das abertas; canceladas e online
não concluídos aparecem riscados/sem valor e nunca somam. Comanda fechada entra pela data de fechamento; as demais,
pela abertura. Dashboard e Faturamento por dia continuam contando só as fechadas.

Detalhe do pedido mostra também os itens cancelados (riscados) e o botão **Detalhamento da venda**
(`components/SaleDetailModal.tsx`: itens com horários, pagamentos/estornos e linha do tempo das alterações).
## Convenções
- Importar sempre de `./shared` para componentes e constantes comuns
- Cada componente é default export e recebe zero props (dados via API)
- Dados sempre via `services/api.ts` — nunca hardcoded
- Campos de valor em R$ → `@/components/CurrencyInput.tsx` (ver `components/CLAUDE.md`), nunca `<input type="number">` puro

## Adicionar nova seção
1. Criar `NomeSecao.tsx` nesta pasta
2. Adicionar import em `../Admin.tsx`
3. Adicionar `SectionId` e entrada no `NAV` do Admin
4. Adicionar `case` no `renderSection()`
