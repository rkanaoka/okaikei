export const PDV_OPERATION_REPOSITORY_PORT = Symbol('PdvOperationRepositoryPort');

export interface PdvOperationRecord {
  userId: string;
  userName: string;
  /** null nas edições do cardápio (não pedem código de garçom). */
  garcomId: string | null;
  garcomName: string | null;
  action: string;
  /** null nas edições do cardápio. */
  comandaId: string | null;
  detail?: Record<string, unknown>;
}

export interface PdvOperationRepositoryPort {
  create(record: PdvOperationRecord): Promise<void>;
}
