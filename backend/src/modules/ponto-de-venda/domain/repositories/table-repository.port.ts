export const TABLE_REPOSITORY_PORT = Symbol('TableRepositoryPort');

export interface TableRepositoryPort {
  findAll(): Promise<any[]>;
  findById(id: string): Promise<any | null>;
  findByTypeAndNumber(type: string, number: number): Promise<any | null>;
  create(data: { id: string; type: string; number: number; label: string; capacity?: number }): Promise<any>;
  update(id: string, data: Partial<{ type: string; number: number; label: string; capacity: number; status: string }>): Promise<any>;
  remove(id: string): Promise<any>;
  setStatus(id: string, status: string): Promise<any>;
  /** Código opaco do QR Code da mesa (tabela table_qr_tokens). */
  findQrToken(tableId: string): Promise<string | null>;
  saveQrToken(tableId: string, token: string): Promise<void>;
  /** Validade (horas) do código de acesso gerado a cada leitura do QR. null = padrão. */
  getAccessHours(): Promise<number | null>;
  setAccessHours(hours: number): Promise<void>;
}
