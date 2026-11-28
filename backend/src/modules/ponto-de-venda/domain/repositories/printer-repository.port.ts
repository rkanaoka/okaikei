export const PRINTER_REPOSITORY_PORT = Symbol('PrinterRepositoryPort');

export interface PrinterRecord {
  category: string;
  ip: string;
  port: number;
  label?: string | null;
  enabled: boolean;
}

export interface PrinterRepositoryPort {
  findByCategory(category: string): Promise<PrinterRecord | null>;
  findAll(): Promise<PrinterRecord[]>;
  upsert(category: string, data: { ip: string; port: number; label: string | null; enabled: boolean }): Promise<PrinterRecord>;
}
