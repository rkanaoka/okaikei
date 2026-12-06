export const PDV_OPERATION_REPOSITORY_PORT = Symbol('PdvOperationRepositoryPort');

export interface PdvOperationRecord {
  userId: string;
  userName: string;
  garcomId: string;
  garcomName: string;
  action: string;
  comandaId: string;
  detail?: Record<string, unknown>;
}

export interface PdvOperationRepositoryPort {
  create(record: PdvOperationRecord): Promise<void>;
}
