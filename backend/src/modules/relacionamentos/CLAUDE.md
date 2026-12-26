# CLAUDE.md — modules/relacionamentos/

## Responsabilidade
Cadastro de clientes (contato + dados para NF-e) e programas de fidelidade. Telas em Admin › Relacionamentos
(permissão `relacionamentos`) e painel do cliente no Caixa.

| Conceito     | Service            | Port                     |
|--------------|--------------------|--------------------------|
| Clientes     | `CustomersService` | `CustomerRepositoryPort` |
| Fidelidade   | `LoyaltyService`   | `LoyaltyRepositoryPort`  |

O PDV (`OrdersService`) importa este módulo; este módulo **não** importa o PDV.

## Regras (`domain/value-objects/loyalty-rules.ts`, funções puras; testes em `backend/test/`, `npm test`)
- **Retorno semanal**: vale se houve presença exatamente 7 dias antes. O dia é o da **abertura** da comanda (São Paulo);
  quem abriu antes do horário conta se ainda estiver na casa a partir dele. 1 item convertido por cliente por dia.
- "Convertido em consumação" = desconto de min(preço do item, restante do consumo, valor ainda devido).
- **Consumo mínimo** (`returnMinConsumption`, opcional): a partir dele o item é **isento** (desconto do preço inteiro);
  abaixo, é cobrado normalmente. Conta o valor cheio dos itens das `returnMinCategoryIds` (vazio = todas), nunca o próprio
  item. Se o item não estiver na comanda, `OrdersService.computeClosure` o inclui na conta (base da taxa de serviço) e o
  fechamento o grava em `comanda_items` (origem "Fidelidade", sem imprimir na cozinha) — só quando sai inteiro de graça.
- A presença é gravada no fechamento da comanda com cliente identificado e inscrito (a 1ª visita não ganha, mas conta).
- **Pontos**: sobre o consumo líquido de todos os descontos, sem taxa de serviço, arredondado para baixo.
  `cashbackPointValue` = R$ por ponto (null = cashback desligado); a tela mostra "100 pontos = R$ X".
- A fidelidade nunca desconta mais do que falta pagar.

## Consistência
- A baixa/ganho de pontos e a presença rodam na **mesma transação** do fechamento (`settle` em
  `closeComandaWithPayments`). Conflito (saldo mudou, benefício já usado) → 409 e nada é gravado.
- `pointsBalance` sempre anda junto com uma linha em `loyalty_transactions`: nunca alterar um sem o outro.
- Sair do programa não apaga saldo nem presenças. Prêmios são desativados, não apagados.

## Privacidade
- `POST /customers/identify` é aberto (o Caixa não tem login): devolve telefone/documento mascarados, exige número
  completo ou 3+ letras do nome, e é POST para CPF/telefone não irem para log de URL. Demais rotas exigem login.
- A comanda expõe só `{id, name}` do cliente.
