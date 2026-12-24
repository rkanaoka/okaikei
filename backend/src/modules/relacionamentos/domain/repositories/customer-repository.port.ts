export const CUSTOMER_REPOSITORY_PORT = Symbol('CustomerRepositoryPort');

export interface CustomerRepositoryPort {
  findAll(): Promise<any[]>;
  findById(id: string): Promise<any | null>;
  findByDocument(document: string): Promise<any | null>;
  /** Clientes ativos: documento ou telefone exato, ou parte do nome. */
  search(q: { document?: string; phone?: string; name?: string }, limit: number): Promise<any[]>;
  create(data: Record<string, any>): Promise<any>;
  update(id: string, data: Record<string, any>): Promise<any>;
}
