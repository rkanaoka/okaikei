// Regras dos programas de fidelidade: funções puras (sem banco, sem NestJS), usadas pela prévia e pelo fechamento.

export interface LoyaltyItem { menuItemId: string; name: string; quantity: number; unitPrice: number; categoryId?: string | null }

export interface LoyaltyProgramRules {
  id: string; name: string;
  returnEnabled: boolean; returnDayOfWeek: number | null; returnStartTime: string | null; returnMenuItemId: string | null;
  /** Consumo mínimo que isenta o item; null = sem mínimo (o item é convertido em consumação). */
  returnMinConsumption: number | null;
  /** Categorias que contam para o mínimo; vazio = todas. */
  returnMinCategoryIds: string[];
  pointsEnabled: boolean; pointsPerReal: number; cashbackPointValue: number | null;
  rewards: Array<{ id: string; name: string; menuItemId: string | null; pointsCost: number; active: boolean }>;
}

export interface LoyaltyMember {
  enrollmentId: string;
  pointsBalance: number;
  /** Presenças já registradas (yyyy-mm-dd). */
  visits: Array<{ date: string; benefitAmount: number }>;
  program: LoyaltyProgramRules;
}

/** O que o cliente escolheu resgatar nesta comanda. */
export interface LoyaltyChoices {
  cashback?: Array<{ enrollmentId: string; points: number }>;
  rewardIds?: string[];
}

export type ReturnStatus = 'APPLIED' | 'OUT_OF_WINDOW' | 'NO_PREVIOUS_VISIT' | 'ALREADY_USED' | 'NO_ITEM' | 'NO_CONSUMPTION' | 'BELOW_MINIMUM';

export interface LoyaltyLine {
  programId: string; enrollmentId: string; kind: 'RETURN' | 'REWARD' | 'CASHBACK';
  label: string; amount: number; points: number; rewardId?: string; menuItemId?: string;
}

export interface LoyaltyPlan {
  /** Soma dos descontos em R$. */
  discount: number;
  lines: LoyaltyLine[];
  earned: Array<{ programId: string; enrollmentId: string; programName: string; points: number }>;
  /** Presença a registrar; benefitAmount > 0 consome o benefício do dia. */
  visits: Array<{ enrollmentId: string; date: string; benefitAmount: number }>;
  returns: Array<{ enrollmentId: string; status: ReturnStatus; amount: number; weeks: number; missing: number }>;
}

export class LoyaltyRuleError extends Error {}

const toCents = (v: number) => Math.round((v + Number.EPSILON) * 100);
const toReais = (c: number) => c / 100;

/** Data, hora e dia da semana em Brasília (o servidor roda em UTC). */
export function saoPauloClock(d: Date): { date: string; time: string; dayOfWeek: number } {
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo', hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(d).reduce<Record<string, string>>((a, x) => { a[x.type] = x.value; return a; }, {});
  const date = `${p.year}-${p.month}-${p.day}`;
  return { date, time: `${p.hour}:${p.minute}`, dayOfWeek: dayOfWeekOf(date) };
}

export const dayOfWeekOf = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay();

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Data da visita que conta para o programa, ou null. Vale o dia em que a comanda ABRIU (conta fechada
 * depois da meia-noite ainda é da quarta); quem chegou antes do horário conta se ainda estava na casa.
 */
export function visitDateOf(program: LoyaltyProgramRules, openedAt: Date, now: Date): string | null {
  if (!program.returnEnabled || program.returnDayOfWeek == null) return null;
  const opened = saoPauloClock(openedAt);
  if (opened.dayOfWeek !== program.returnDayOfWeek) return null;
  const current = saoPauloClock(now);
  const reachedStart = current.date > opened.date || current.time >= (program.returnStartTime ?? '00:00');
  return reachedStart ? opened.date : null;
}

/** Semanas seguidas de presença imediatamente antes de `date`. */
export function weeksInARow(visits: Array<{ date: string }>, date: string): number {
  const dates = new Set(visits.map((v) => v.date));
  let weeks = 0;
  while (dates.has(addDays(date, -7 * (weeks + 1)))) weeks++;
  return weeks;
}

/** Quanto falta (centavos) para o consumo mínimo. O próprio item do benefício nunca conta. */
function missingCents(p: LoyaltyProgramRules, items: LoyaltyItem[]): number {
  if (p.returnMinConsumption == null) return 0;
  const counted = items
    .filter((i) => i.menuItemId !== p.returnMenuItemId)
    .filter((i) => !p.returnMinCategoryIds.length || p.returnMinCategoryIds.includes(i.categoryId ?? ''))
    .reduce((s, i) => s + toCents(i.unitPrice) * i.quantity, 0);
  return Math.max(0, toCents(p.returnMinConsumption) - counted);
}

const usedOn = (m: LoyaltyMember, date: string) => m.visits.some((v) => v.date === date && v.benefitAmount > 0);

/**
 * Itens isentos por consumo mínimo que ainda não estão na comanda (um id por unidade que falta).
 * Entram na conta para que o valor deles conte na taxa de serviço.
 */
export function missingBenefitItems(input: { members: LoyaltyMember[]; items: LoyaltyItem[]; openedAt: Date; now: Date }): string[] {
  const needed = new Map<string, number>();
  for (const m of input.members) {
    const p = m.program;
    if (!p.returnMenuItemId || p.returnMinConsumption == null) continue;
    const date = visitDateOf(p, input.openedAt, input.now);
    if (!date || weeksInARow(m.visits, date) === 0 || usedOn(m, date) || missingCents(p, input.items) > 0) continue;
    needed.set(p.returnMenuItemId, (needed.get(p.returnMenuItemId) ?? 0) + 1);
  }
  return [...needed].flatMap(([id, units]) => {
    const present = input.items.filter((i) => i.menuItemId === id).reduce((s, i) => s + i.quantity, 0);
    return Array<string>(Math.max(0, units - present)).fill(id);
  });
}

/**
 * Calcula tudo que a fidelidade faz numa comanda.
 * @param netConsumption itens menos os outros descontos (desconto, voucher, parceria), sem taxa de serviço
 * @param maxDiscount    teto do desconto: nunca passa do consumo nem do que falta pagar
 */
export function planLoyalty(input: {
  members: LoyaltyMember[]; items: LoyaltyItem[]; openedAt: Date; now: Date;
  netConsumption: number; maxDiscount: number; choices?: LoyaltyChoices;
}): LoyaltyPlan {
  const { members, items, openedAt, now, choices } = input;
  const lines: LoyaltyLine[] = [];
  const visits: LoyaltyPlan['visits'] = [];
  const returns: LoyaltyPlan['returns'] = [];
  const balance = new Map(members.map((m) => [m.enrollmentId, m.pointsBalance]));
  // Unidades já dadas de graça nesta comanda: a mesma unidade não recebe dois benefícios
  const freeUnits = new Map<string, number>();
  let room = Math.max(0, Math.floor(input.maxDiscount * 100 + 1e-6));

  const unitsLeft = (menuItemId: string) =>
    items.filter((i) => i.menuItemId === menuItemId).reduce((s, i) => s + i.quantity, 0) - (freeUnits.get(menuItemId) ?? 0);
  const unitCents = (menuItemId: string) => toCents(items.find((i) => i.menuItemId === menuItemId)?.unitPrice ?? 0);
  const giveUnit = (menuItemId: string) => freeUnits.set(menuItemId, (freeUnits.get(menuItemId) ?? 0) + 1);

  // 1) Retorno semanal: automático
  for (const m of members) {
    const p = m.program;
    if (!p.returnEnabled) continue;
    const date = visitDateOf(p, openedAt, now);
    if (!date) {
      returns.push({ enrollmentId: m.enrollmentId, status: 'OUT_OF_WINDOW', amount: 0, weeks: 0, missing: 0 });
      continue;
    }
    const weeks = weeksInARow(m.visits, date);
    const hasMinimum = p.returnMinConsumption != null;
    const missing = missingCents(p, items);
    let status: ReturnStatus;
    let cents = 0;
    if (weeks === 0) status = 'NO_PREVIOUS_VISIT';
    else if (usedOn(m, date)) status = 'ALREADY_USED';
    else if (missing > 0) status = 'BELOW_MINIMUM';
    else if (!p.returnMenuItemId || unitsLeft(p.returnMenuItemId) < 1) status = 'NO_ITEM';
    else {
      // Com consumo mínimo o item é isento; sem mínimo, "convertido em consumação": vira crédito para o resto
      const otherConsumption = items
        .filter((i) => i.menuItemId !== p.returnMenuItemId)
        .reduce((s, i) => s + toCents(i.unitPrice) * i.quantity, 0);
      cents = Math.min(unitCents(p.returnMenuItemId), hasMinimum ? Infinity : otherConsumption, room);
      status = cents > 0 ? 'APPLIED' : 'NO_CONSUMPTION';
    }
    if (cents > 0) {
      room -= cents;
      giveUnit(p.returnMenuItemId);
      const name = items.find((i) => i.menuItemId === p.returnMenuItemId).name;
      lines.push({
        programId: p.id, enrollmentId: m.enrollmentId, kind: 'RETURN', menuItemId: p.returnMenuItemId,
        label: `${p.name}: ${name} ${hasMinimum ? 'isento' : 'em consumação'}`, amount: toReais(cents), points: 0,
      });
    }
    returns.push({ enrollmentId: m.enrollmentId, status, amount: toReais(cents), weeks, missing: toReais(missing) });
    visits.push({ enrollmentId: m.enrollmentId, date, benefitAmount: toReais(cents) });
  }

  // 2) Prêmios escolhidos (a lista pode repetir o mesmo prêmio)
  for (const rewardId of choices?.rewardIds ?? []) {
    const m = members.find((x) => x.program.pointsEnabled && x.program.rewards.some((r) => r.id === rewardId && r.active));
    if (!m) throw new LoyaltyRuleError('Prêmio não disponível para este cliente');
    const reward = m.program.rewards.find((r) => r.id === rewardId);
    if (balance.get(m.enrollmentId) < reward.pointsCost) throw new LoyaltyRuleError(`Pontos insuficientes para ${reward.name}`);
    let cents = 0;
    if (reward.menuItemId) {
      if (unitsLeft(reward.menuItemId) < 1) throw new LoyaltyRuleError(`Lance ${reward.name} na comanda antes de trocar por pontos`);
      cents = unitCents(reward.menuItemId);
      if (cents > room) throw new LoyaltyRuleError(`O valor a pagar não comporta o resgate de ${reward.name}`);
      giveUnit(reward.menuItemId);
      room -= cents;
    }
    balance.set(m.enrollmentId, balance.get(m.enrollmentId) - reward.pointsCost);
    lines.push({
      programId: m.program.id, enrollmentId: m.enrollmentId, kind: 'REWARD', rewardId,
      label: `${m.program.name}: ${reward.name}`, amount: toReais(cents), points: reward.pointsCost,
    });
  }

  // 3) Cashback por último: cobre só o que sobrou, sem gastar ponto à toa
  for (const c of choices?.cashback ?? []) {
    if (!Number.isInteger(c.points) || c.points < 0) throw new LoyaltyRuleError('Quantidade de pontos inválida');
    if (c.points === 0) continue;
    const m = members.find((x) => x.enrollmentId === c.enrollmentId);
    const value = m?.program.pointsEnabled ? m.program.cashbackPointValue : null;
    if (!value) throw new LoyaltyRuleError('Cashback não disponível neste programa');
    if (c.points > balance.get(m.enrollmentId)) throw new LoyaltyRuleError(`Saldo insuficiente: ${balance.get(m.enrollmentId)} pontos disponíveis`);
    const points = Math.min(c.points, Math.ceil(room / (value * 100) - 1e-9));
    const cents = Math.min(room, Math.floor(points * value * 100 + 1e-6));
    if (cents <= 0) continue;
    room -= cents;
    balance.set(m.enrollmentId, balance.get(m.enrollmentId) - points);
    lines.push({
      programId: m.program.id, enrollmentId: m.enrollmentId, kind: 'CASHBACK',
      label: `${m.program.name}: cashback`, amount: toReais(cents), points,
    });
  }

  const discountCents = lines.reduce((s, l) => s + toCents(l.amount), 0);
  // Pontos sobre o que foi de fato consumido e pago (sem taxa de serviço e sem os descontos)
  const base = Math.max(0, toCents(input.netConsumption) - discountCents);
  const earned = members
    .filter((m) => m.program.pointsEnabled)
    .map((m) => ({
      programId: m.program.id, enrollmentId: m.enrollmentId, programName: m.program.name,
      points: Math.floor(base * m.program.pointsPerReal / 100 + 1e-6),
    }))
    .filter((e) => e.points > 0);

  return { discount: toReais(discountCents), lines, earned, visits, returns };
}
