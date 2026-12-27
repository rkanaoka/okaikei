import { LoyaltyMember } from '@/modules/relacionamentos/domain/value-objects/loyalty-rules';

export const LOYALTY_REPOSITORY_PORT = Symbol('LoyaltyRepositoryPort');

/** Transação aberta por quem fecha a comanda; só a infraestrutura conhece o tipo real. */
export type TransactionHandle = unknown;

export interface LoyaltySettlement {
  comandaId: string;
  /** Pontos gastos, um registro por resgate. */
  redemptions: Array<{ enrollmentId: string; type: 'CASHBACK' | 'REWARD'; points: number; description: string }>;
  earned: Array<{ enrollmentId: string; points: number; description: string }>;
  visits: Array<{ enrollmentId: string; date: string; benefitAmount: number }>;
}

export interface LoyaltyRepositoryPort {
  listPrograms(): Promise<any[]>;
  findProgram(id: string): Promise<any | null>;
  /** Cria (id nulo) ou atualiza o programa e sincroniza a lista de prêmios (null = não mexe). */
  saveProgram(id: string | null, data: Record<string, any>, rewards: Array<{
    id?: string; name: string; menuItemId: string | null; pointsCost: number; active: boolean;
  }> | null): Promise<any>;
  countUsableMenuItems(ids: string[]): Promise<number>;
  countCategories(ids: string[]): Promise<number>;

  /** Adesões ativas em programas ativos, com o que as regras precisam. */
  findActiveMembers(customerId: string): Promise<LoyaltyMember[]>;
  setEnrollments(customerId: string, programIds: string[]): Promise<void>;
  findEnrollment(id: string): Promise<any | null>;

  adjustPoints(enrollmentId: string, points: number, description: string): Promise<void>;
  addManualVisit(enrollmentId: string, date: string): Promise<void>;
  removeManualVisit(visitId: string): Promise<boolean>;

  /** Grava resgates, pontos e presença dentro da transação do fechamento. */
  settle(tx: TransactionHandle, s: LoyaltySettlement): Promise<void>;
}
