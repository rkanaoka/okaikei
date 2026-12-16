// Mesa identificada pelo QR Code (impresso e fixo na mesa; gerado em Admin > Configurações >
// Mesas e Comandas).
//
// Fluxo atual:
//   1. O QR permanente abre  https://cardapio…/m/<código do QR>
//   2. Antes do app montar, o código é lido e o endereço vira "/" (nada fica na barra/histórico).
//   3. O app troca o código do QR por um CÓDIGO DE ACESSO aleatório gerado pelo backend,
//      válido por N horas (padrão 15h, configurável no admin). Só esse código fica no aparelho
//      e é ele que vai no pedido. Vencido → o cliente escaneia o QR da mesa de novo.
// QR antigo (?mesa=<id>&label=…) ainda é aceito até os QR impressos serem trocados.
//
// O cliente não digita a mesa; troca de mesa é feita pelo atendente no Caixa.
const KEY = 'bdg_qr_table_v3';
const OLD_KEYS = ['bdg_qr_table_v2'];
const LEGACY_SESSION_KEY = 'bdg_qr_table';
const LEGACY_TTL_MS = 15 * 60 * 60 * 1000; // QR antigo: mesma janela padrão do código de acesso

export interface QrTable {
  /** Código do QR lido e ainda não trocado por um código de acesso (memória curta). */
  pendingQr?: string;
  /** Código de acesso temporário (gerado pelo backend). */
  code?: string;
  /** Validade do código de acesso (ISO). */
  expiresAt?: string;
  /** QR antigo (?mesa=). */
  tableId?: string;
  /** Rótulo exibido ("Mesa 5"). */
  label: string;
  /** Mesa exige pagamento digital antes de enviar o pedido (informativo; o servidor decide). */
  digitalPayment?: boolean;
  /** % da taxa de serviço sugerida no pagamento online (null/ausente = sem taxa). */
  serviceFeePercent?: number | null;
  /** QR inexistente/trocado (resposta 404 do backend). */
  invalid?: boolean;
  savedAt: number;
}

function save(t: QrTable) {
  try { localStorage.setItem(KEY, JSON.stringify(t)); } catch { /* armazenamento indisponível */ }
}

/** Lê o QR da URL (se houver), guarda e limpa o endereço. Chamar ANTES do roteador montar. */
export function captureQrTableFromUrl(): void {
  const { pathname, search } = window.location;
  const params = new URLSearchParams(search);

  const m = pathname.match(/^\/m\/([A-Za-z0-9_-]{8,32})\/?$/);
  if (m) {
    save({ pendingQr: m[1], label: '', savedAt: Date.now() });
  } else if (params.get('mesa')) {
    save({ tableId: params.get('mesa')!, label: params.get('label') ?? '', savedAt: Date.now() });
  } else {
    return;
  }

  params.delete('mesa');
  params.delete('label');
  const rest = params.toString();
  window.history.replaceState({}, '', `/${rest ? `?${rest}` : ''}`);
}

export function getQrTable(): QrTable | null {
  try {
    OLD_KEYS.forEach((k) => localStorage.removeItem(k)); // versões anteriores guardavam o código do QR
    const raw = localStorage.getItem(KEY);
    if (!raw) {
      // Migração: mesa do QR antigo salva pela primeira versão (sessionStorage)
      const legacy = sessionStorage.getItem(LEGACY_SESSION_KEY);
      if (!legacy) return null;
      const l = JSON.parse(legacy);
      sessionStorage.removeItem(LEGACY_SESSION_KEY);
      const t: QrTable = { tableId: l.tableId, label: l.label ?? '', savedAt: Date.now() };
      save(t);
      return t;
    }
    const t = JSON.parse(raw) as QrTable;
    if (t.tableId && Date.now() - t.savedAt > LEGACY_TTL_MS) {
      localStorage.removeItem(KEY);
      return null;
    }
    return t;
  } catch {
    return null;
  }
}

export function updateQrTable(patch: Partial<QrTable>): QrTable | null {
  const current = getQrTable();
  if (!current) return null;
  const next: QrTable = { ...current, ...patch };
  save(next);
  return next;
}

export function clearQrTable(): void {
  try { localStorage.removeItem(KEY); sessionStorage.removeItem(LEGACY_SESSION_KEY); } catch { /* ignore */ }
}

/** Código de acesso vencido (o cliente precisa escanear o QR da mesa de novo). */
export function isQrTableExpired(t: QrTable | null): boolean {
  return !!t?.code && !!t.expiresAt && new Date(t.expiresAt).getTime() <= Date.now();
}

/** Mesa utilizável para criar um pedido novo. */
export function isQrTableUsable(t: QrTable | null): t is QrTable {
  if (!t || t.invalid || t.pendingQr) return false;
  if (t.code) return !isQrTableExpired(t);
  return !!t.tableId;
}
