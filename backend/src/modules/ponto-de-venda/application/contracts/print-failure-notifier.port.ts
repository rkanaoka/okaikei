export const PRINT_FAILURE_NOTIFIER_PORT = Symbol('PrintFailureNotifierPort');

/** Dados de uma impressão que falhou em todas as tentativas de reenvio. */
export interface PrintFailure {
  jobId:        string;
  /** Categoria da impressora: kitchen, bar, cashier, ... */
  category:     string;
  /** Nome amigável da impressora (label cadastrado) ou a categoria. */
  printerLabel: string;
  ip:           string;
  port:         number;
  /** O que estava sendo impresso: "Pedido", "Recibo", "Cupom fiscal"... */
  kind:         string;
  /** Total de tentativas feitas (envio original + reenvios). */
  attempts:     number;
  lastError:    string;
  createdAt:    string;
  comandaNumber?: number | null;
  tableLabel?:    string | null;
  customerName?:  string | null;
  /** Linhas legíveis do que deveria ter saído, ex.: "2x Ramen Shoyu". */
  items?:         string[];
}

export interface PrintFailureNotifierPort {
  notify(failure: PrintFailure): Promise<void>;
}
