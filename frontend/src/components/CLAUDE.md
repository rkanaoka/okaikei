# CLAUDE.md — frontend/src/components/

## Objetivo
Componentes reutilizáveis entre páginas (não são rotas).

## Arquivos existentes
| Arquivo                | Uso                                                        |
|-------------------------|-------------------------------------------------------------|
| `CashRegisterMenu.tsx`  | Menu/modais de abertura, movimentação e fechamento de caixa (`onSummary` entrega o resumo do caixa aberto ao Painel) |
| `CurrencyInput.tsx`     | Campo padrão para digitar valores em R$                     |
| `DateInput.tsx`         | Data digitada em dd/mm/aaaa (valor em ISO; conferir com `isIsoDate` antes de salvar) |
| `FiscalNfcePanel.tsx`   | Emitir/consultar/imprimir NFC-e de uma comanda fechada (Caixa); some com o fiscal desligado |
| `FiscalOrderActions.tsx` | Documento fiscal na visualização do pedido (Admin › Relatórios › Pedidos): gerar NFC-e, imprimir, detalhes/retornos, cupons da venda, e-mail e cancelamento (cancelar e histórico exigem permissão `fiscal`); some com o fiscal desligado |
| `ImageCropper.tsx`     | Enquadramento (arrastar/zoom) + otimização de foto no navegador (800×800 WebP, ~≤250 KB) antes do upload |
| `LoyaltyPanel.tsx`     | Caixa: identifica o cliente da comanda e escolhe cashback/prêmios; valores vêm sempre de `preview-close` |
| `MenuItemPicker.tsx`   | Seletor de itens do "Adicionar itens" (Caixa e Garçom): lista única agrupada por categoria, botões de categoria como âncoras de rolagem + scroll-spy, busca; ocupa 100% da altura do pai (o pai fixa a altura) |
| `NewComandaModal.tsx`  | "Nova comanda" do Painel: escolhe a mesa → nome do cliente → abre `/caixa/:id?adicionar=1` (Caixa já abre o Adicionar itens) |

## CurrencyInput — padrão obrigatório para valores em R$
Todo campo onde o operador digita um valor em Reais deve usar
`CurrencyInput`, nunca um `<input type="number">` puro. Motivo: o navegador
não aceita `,` como separador decimal em `type="number"`, e não há como
selecionar-tudo-ao-focar de forma consistente sem lógica própria.

```tsx
import CurrencyInput from '@/components/CurrencyInput';

<CurrencyInput
  value={form.price}                       // string, sempre com '.' como separador
  onChange={(v) => setForm({ ...form, price: v })}
  placeholder="0.00"
  style={{ ... }}                          // mesmo objeto de estilo que um <input> normal
/>
```

Comportamento embutido (não precisa reimplementar em cada tela):
- **Máscara de centavos** (padrão de PDV): os dígitos entram pela direita e as 2 casas são automáticas —
  digitar `1234` mostra `12,34`; `Backspace` volta para `1,23`. Exibe com separador de milhar (`1.234,56`).
- Seleciona todo o conteúdo ao focar (`onFocus` → `select()`), para que digitar sobrescreva.
- Ignora tudo que não for dígito (inclusive `-`, então valores negativos nunca chegam a ser digitados); até 999.999.999,99.
- O valor armazenado no estado (`value`/`onChange`) é sempre uma string com `.` e 2 casas (`"12.34"`), ou `''` vazio —
  pronta para `Number()`/`parseFloat()`. Valores iniciais como `"38"` são exibidos como `38,00`.

**Não usar `CurrencyInput` para:** percentuais, quantidades, ou qualquer campo numérico que não seja R$ — esses continuam com `<input type="number">` nativo.

**Campos duplos (R$ ou %, com um `<select>` ao lado):** renderizar condicionalmente —
`CurrencyInput` quando o modo for R$/fixo, `<input type="number">` quando for percentual.
Ver exemplos em `pages/Caixa.tsx` (`GratuityControl`, desconto) e `pages/admin/Vouchers.tsx`.
