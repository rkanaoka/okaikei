import { test } from 'node:test';
import assert = require('node:assert/strict');
import { LoyaltyMember, planLoyalty, saoPauloClock, weeksInARow } from '../src/modules/relacionamentos/domain/value-objects/loyalty-rules';
import { isValidCnpj, isValidCpf } from '../src/modules/relacionamentos/domain/value-objects/tax-id';

const COUVERT = { menuItemId: 'couvert', name: 'Couvert Lúdico', quantity: 1, unitPrice: 28 };
const RAMEN   = { menuItemId: 'ramen', name: 'Ramen', quantity: 1, unitPrice: 50 };
const WED_19H = new Date('2026-12-23T22:00:00Z'); // quarta, 19h em Brasília
const LAST    = { date: '2026-12-16', benefitAmount: 0 };

function member(over: Partial<LoyaltyMember> = {}, program: Partial<LoyaltyMember['program']> = {}): LoyaltyMember {
  return {
    enrollmentId: 'e1', pointsBalance: 0, visits: [LAST], ...over,
    program: {
      id: 'p1', name: 'Dojo', returnEnabled: true, returnDayOfWeek: 3, returnStartTime: '17:00', returnMenuItemId: 'couvert',
      pointsEnabled: true, pointsPerReal: 1, cashbackPointValue: 0.05,
      rewards: [{ id: 'r-ramen', name: 'Ramen', menuItemId: 'ramen', pointsCost: 500, active: true },
                { id: 'r-dado', name: 'Dado', menuItemId: null, pointsCost: 100, active: true }], ...program,
    },
  };
}
function plan(over: Partial<Parameters<typeof planLoyalty>[0]> = {}) {
  const items = over.items ?? [COUVERT, RAMEN];
  const total = items.reduce((s, i) => s + i.quantity * i.unitPrice, 0);
  return planLoyalty({ members: [member()], items, openedAt: WED_19H, now: WED_19H, netConsumption: total, maxDiscount: total, ...over });
}

test('veio na quarta anterior: couvert vira consumação e os pontos são sobre o valor pago', () => {
  const p = plan();
  assert.equal(p.discount, 28);
  assert.equal(p.earned[0].points, 50);
  assert.deepEqual(p.visits, [{ enrollmentId: 'e1', date: '2026-12-23', benefitAmount: 28 }]);
});

test('sem a quarta anterior não vale, mas a visita conta; faltar uma semana quebra o ciclo', () => {
  for (const visits of [[], [{ date: '2026-12-09', benefitAmount: 28 }]]) {
    const p = plan({ members: [member({ visits })] });
    assert.equal(p.discount, 0);
    assert.equal(p.returns[0].status, 'NO_PREVIOUS_VISIT');
    assert.equal(p.visits.length, 1);
  }
});

test('semanas consecutivas', () => {
  assert.equal(weeksInARow([LAST, { date: '2026-12-09' }, { date: '2026-11-25' }], '2026-12-23'), 2);
});

test('só na quarta e a partir das 17h, no fuso de Brasília', () => {
  const at = (opened: string, now: string) => plan({ openedAt: new Date(opened), now: new Date(now) });
  assert.equal(at('2026-12-23T18:00:00Z', '2026-12-23T19:59:00Z').visits.length, 0); // saiu às 16h59
  assert.equal(at('2026-12-23T18:00:00Z', '2026-12-23T20:00:00Z').discount, 28);     // chegou às 15h, fecha às 17h
  assert.equal(at('2026-12-24T01:00:00Z', '2026-12-24T03:30:00Z').discount, 28);     // abriu quarta 22h, fecha quinta 0h30
  assert.equal(at('2026-12-23T01:00:00Z', '2026-12-23T22:00:00Z').visits.length, 0); // abriu na terça 22h
  assert.equal(saoPauloClock(new Date('2026-12-24T02:59:00Z')).date, '2026-12-23');
});

test('converte só até o valor do restante do consumo, um couvert por cliente', () => {
  assert.equal(plan({ items: [COUVERT] }).returns[0].status, 'NO_CONSUMPTION');
  assert.equal(plan({ items: [COUVERT, { ...RAMEN, unitPrice: 10 }] }).discount, 10);
  assert.equal(plan({ items: [{ ...COUVERT, quantity: 3 }, RAMEN] }).discount, 28);
});

test('benefício usado no dia não vale de novo em outra comanda', () => {
  const p = plan({ members: [member({ visits: [LAST, { date: '2026-12-23', benefitAmount: 28 }] })] });
  assert.equal(p.discount, 0);
  assert.equal(p.returns[0].status, 'ALREADY_USED');
});

test('nunca desconta além do que falta pagar', () => {
  assert.equal(plan({ maxDiscount: 12.5 }).discount, 12.5);
  assert.equal(plan({ maxDiscount: 0 }).discount, 0);
});

test('cashback gasta só os pontos necessários', () => {
  const m = [member({ pointsBalance: 5000, visits: [] })];
  const all = plan({ members: m, items: [RAMEN], choices: { cashback: [{ enrollmentId: 'e1', points: 5000 }] } });
  assert.deepEqual([all.discount, all.lines[0].points, all.earned.length], [50, 1000, 0]);
  const part = plan({ members: m, items: [RAMEN], choices: { cashback: [{ enrollmentId: 'e1', points: 333 }] } });
  assert.deepEqual([part.discount, part.lines[0].points], [16.65, 333]);
  assert.throws(() => plan({ members: m, choices: { cashback: [{ enrollmentId: 'e1', points: 5001 }] } }), /Saldo insuficiente/);
  assert.throws(() => plan({ members: m, choices: { cashback: [{ enrollmentId: 'e1', points: 1.5 }] } }), /inválida/);
});

test('prêmios: item do cardápio, brinde e saldo somado entre resgates', () => {
  const m = [member({ pointsBalance: 600, visits: [] })];
  const p = plan({ members: m, choices: { rewardIds: ['r-ramen', 'r-dado'] } });
  assert.equal(p.discount, 50);
  assert.equal(p.lines.reduce((s, l) => s + l.points, 0), 600);
  assert.throws(() => plan({ members: m, choices: { rewardIds: ['r-ramen', 'r-dado', 'r-dado'] } }), /insuficientes/);
  assert.throws(() => plan({ members: m, items: [COUVERT], choices: { rewardIds: ['r-ramen'] } }), /Lance Ramen/);
  assert.throws(() => plan({ members: m, choices: { rewardIds: ['outro'] } }), /não disponível/);
});

test('mesmo item em dois programas: cada unidade recebe um benefício só', () => {
  const two = [member(), member({ enrollmentId: 'e2' }, { id: 'p2', name: 'Outro' })];
  assert.equal(plan({ members: two }).discount, 28);
  assert.equal(plan({ members: two }).earned.length, 2);
});

test('CPF e CNPJ, inclusive alfanumérico', () => {
  assert.ok(isValidCpf('52998224725') && !isValidCpf('52998224724') && !isValidCpf('11111111111'));
  assert.ok(isValidCnpj('11222333000181') && !isValidCnpj('11222333000182') && isValidCnpj('12ABC34501DE35'));
});
