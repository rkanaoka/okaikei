/**
 * API Client — Local-First
 * Sempre aponta para o servidor local (LAN).
 * Nunca depende de internet.
 */
import axios, { AxiosInstance, AxiosRequestConfig } from 'axios';

const BASE_URL = import.meta.env.VITE_API_URL ?? '/api';
export const AUTH_TOKEN_KEY = 'bodogami_admin_token';

const http: AxiosInstance = axios.create({
  baseURL: BASE_URL,
  timeout: 10_000,
  headers: { 'Content-Type': 'application/json' },
});

http.interceptors.request.use((config) => {
  const token = localStorage.getItem(AUTH_TOKEN_KEY);
  // Quem já mandou o próprio token (ex.: administrador autorizando um estorno no Caixa) mantém o dele
  if (token && !config.headers.Authorization) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

http.interceptors.response.use(
  (r) => r.data,
  (err) => {
    const msg = err.response?.data?.message ?? err.message ?? 'Erro desconhecido';
    // `errors`/`issues` (listas detalhadas, ex.: validação fiscal) ficam disponíveis em e.errors / e.issues.
    return Promise.reject(Object.assign(new Error(msg), { errors: err.response?.data?.errors, issues: err.response?.data?.issues }));
  },
);

// ── Autenticação / Usuários (Admin) ────────────────────────────────────────────
export type AuthUser = { id: string; name: string; email: string; role: string; permissions: string[] };
export type LoginResult = { pending: true } | { token: string; user: AuthUser };

export const authApi = {
  login:         (username: string, password: string) => http.post('/auth/login', { username, password }) as Promise<LoginResult>,
  loginFirebase: (idToken: string) => http.post('/auth/firebase', { idToken }) as Promise<LoginResult>,
  me:            () => http.get('/auth/me') as Promise<AuthUser>,
};

export type UserRow = AuthUser & { active: boolean; adminPermissions: string[]; firebaseUid: string | null; createdAt: string };

export const usersApi = {
  list:   () => http.get('/users') as unknown as Promise<UserRow[]>,
  // Pré-cadastro: a pessoa entra com a conta Google deste e-mail e já recebe as permissões
  create: (d: { name: string; email: string; active: boolean; adminPermissions: string[] }) =>
    http.post('/users', d) as unknown as Promise<UserRow>,
  update: (id: string, d: { name?: string; active?: boolean; adminPermissions?: string[] }) => http.patch(`/users/${id}`, d),
};

// ── CEP (ViaCEP) ──────────────────────────────────────────────────────────────
export type CepAddress = { street: string; district: string; city: string; state: string; cityCode: string };

/**
 * Endereço pelo CEP; null = CEP não existe. Única chamada direta à internet: é só uma ajuda de preenchimento,
 * sem ela o endereço é digitado. Não usa `http` para o token do admin não sair da rede local.
 */
export async function lookupCep(cep: string): Promise<CepAddress | null> {
  const { data } = await axios.get(`https://viacep.com.br/ws/${cep}/json/`, { timeout: 6_000 });
  if (data.erro) return null;
  return { street: data.logradouro ?? '', district: data.bairro ?? '', city: data.localidade ?? '', state: data.uf ?? '', cityCode: data.ibge ?? '' };
}

// ── Menu ─────────────────────────────────────────────────────────────────────
export const menuApi = {
  list:    ()       => http.get('/menu'),
  listAll: ()       => http.get('/menu', { params: { all: 'true' } }),
  create:  (d: any) => http.post('/menu', d),
  update:  (id: string, d: any) => http.put(`/menu/${id}`, d),
  remove:  (id: string)         => http.delete(`/menu/${id}`),
  /** Planilha .xlsx com todos os pratos (inclusive indisponíveis), opções e categorias. */
  exportXlsx: () => http.get('/menu/export', { responseType: 'blob', timeout: 60_000 }) as unknown as Promise<Blob>,

  categories: {
    list:   () => http.get('/menu/categories'),
    create: (d: { name: string; sortOrder?: number; showInDigitalMenu?: boolean }) => http.post('/menu/categories', d),
    update: (id: string, d: { name?: string; sortOrder?: number; showInDigitalMenu?: boolean }) => http.put(`/menu/categories/${id}`, d),
  },

  /** Modelos de cardápio: categorias visíveis no cardápio digital. id 'default' = todas (fixo, só aplicar). */
  templates: {
    list:   () => http.get('/menu/templates'),
    create: (d: { name: string; visibleCategoryIds: string[] }) => http.post('/menu/templates', d),
    update: (id: string, d: { name?: string; visibleCategoryIds?: string[] }) => http.put(`/menu/templates/${id}`, d),
    remove: (id: string) => http.delete(`/menu/templates/${id}`),
    apply:  (id: string) => http.post(`/menu/templates/${id}/apply`, {}),
  },
};

// ── Grupos de Opções (personalização de itens) ─────────────────────────────────
export const optionGroupsApi = {
  list:   ()       => http.get('/option-groups'),
  get:    (id: string) => http.get(`/option-groups/${id}`),
  create: (d: any)     => http.post('/option-groups', d),
  update: (id: string, d: any) => http.put(`/option-groups/${id}`, d),
  remove: (id: string)         => http.delete(`/option-groups/${id}`),
  setItems: (id: string, menuItemIds: string[]) => http.put(`/option-groups/${id}/items`, { menuItemIds }),
  updateOption: (optionId: string, d: { name?: string; price?: number; active?: boolean }) =>
    http.put(`/option-groups/options/${optionId}`, d),
};

// ── Tables ────────────────────────────────────────────────────────────────────
export const tablesApi = {
  list:   () => http.get('/tables'),
  create: (d: { type: 'MESA'|'BALCAO'|'MESA_EXTERNA'; number: number; capacity?: number }) => http.post('/tables', d),
  update: (id: string, d: Partial<{ type: 'MESA'|'BALCAO'|'MESA_EXTERNA'; number: number; capacity: number }>) =>
    http.put(`/tables/${id}`, d),
  /** Código opaco do QR Code do cardápio digital (gerado na 1ª vez). */
  qr:       (id: string) => http.get(`/tables/${id}/qr`) as unknown as Promise<{ tableId: string; label: string; token: string }>,
  /** Gera um novo código — o QR impresso anterior deixa de funcionar. */
  rotateQr: (id: string) => http.post(`/tables/${id}/qr/rotate`, {}) as unknown as Promise<{ tableId: string; label: string; token: string }>,
  /** Validade (horas) do acesso gerado a cada leitura do QR da mesa no cardápio digital. */
  qrSettings: () => http.get('/tables/qr-settings') as unknown as Promise<{ accessHours: number; defaultAccessHours: number }>,
  saveQrSettings: (d: { accessHours: number }) => http.put('/tables/qr-settings', d) as unknown as Promise<{ accessHours: number; defaultAccessHours: number }>,
};

export type ComandaHistory = {
  comanda: {
    id: string; number: number; status: string; customerName: string | null; table: string | null;
    openedAt: string; closedAt: string | null; closedBy: string | null; notes: string | null;
  };
  totals: { total: number; itemsTotal: number; discount: number; surcharge: number; paid: number; cancelled: number; overpaid: number };
  items: Array<{
    id: string; name: string; quantity: number; unitPrice: number; notes: string | null; origin: string | null;
    orderedAt: string | null; sentAt: string | null; paidOnline: boolean; cancelled: boolean;
    cancelledAt?: string; cancelledBy?: string | null; reason?: string | null;
    authorizedBy?: string | null; refundedAmount?: number | null;
  }>;
  payments: Array<{ method: string; amount: number; at: string; refund: boolean; notes: string | null }>;
  timeline: Array<{ at: string; type: string; description: string; actor?: string | null }>;
};

// ── Comandas / Orders ─────────────────────────────────────────────────────────
export const comandasApi = {
  list:  (status?: string) => http.get('/comandas', { params: status ? { status } : {} }),
  /** Ativas + fechadas desde a abertura do frente de caixa atual. */
  currentSession: () => http.get('/comandas', { params: { caixa: 'atual' } }),
  get:   (id: string)      => http.get(`/comandas/${id}`),

  open: (d: { tableId?: string; customerName?: string; notes?: string }) =>
    http.post('/comandas', d),

  addItems: (id: string, items: Array<{ menuItemId: string; quantity: number; notes?: string }>, print = true) =>
    http.post(`/comandas/${id}/items`, { items, print }),

  removeItem: (id: string, itemId: string, d: { reasonId: string; garcomId: string }) =>
    http.delete(`/comandas/${id}/items/${itemId}`, { data: d }),

  /** Item pago online: quanto volta ao cliente e a exclusão com estorno (só administrador). */
  refundPreview: (id: string, itemId: string) =>
    http.get(`/comandas/${id}/items/${itemId}/estorno`) as unknown as Promise<{ amount: number; serviceFee: number }>,
  refundItem: (id: string, itemId: string, d: { reasonId: string; garcomId: string }, adminToken?: string) =>
    http.post(`/comandas/${id}/items/${itemId}/estorno`, d, {
      timeout: 60_000, // fala com o Stripe
      headers: adminToken ? { Authorization: `Bearer ${adminToken}` } : {},
    }) as unknown as Promise<{ refunded: number; sentNow: number }>,

  /** Detalhamento da venda (permissão "relatorios"). */
  history: (id: string) => http.get(`/comandas/${id}/history`) as unknown as Promise<ComandaHistory>,

  transferItems: (id: string, d: { itemIds: string[]; targetComandaId: string }) =>
    http.post(`/comandas/${id}/transfer-items`, d),

  changeTable: (id: string, d: { tableId: string }) => http.put(`/comandas/${id}/table`, d),

  mergeTable: (tableId: string) => http.post('/comandas/merge-table', { tableId }),

  printSummary: (id: string) => http.post(`/comandas/${id}/print-summary`, {}),

  /** Identifica o cliente da comanda (null remove). */
  setCustomer: (id: string, customerId: string | null) => http.put(`/comandas/${id}/customer`, { customerId }),

  /** Totais do fechamento sem gravar nada; `loyalty` só vem com cliente identificado. */
  previewClose: (id: string, d: {
    surchargeType?: string; surchargeValue?: number; discountType?: string; discountValue?: number;
    voucherId?: string; partnershipId?: string; loyalty?: LoyaltyChoices;
  }) => http.post(`/comandas/${id}/preview-close`, d) as unknown as Promise<{ total: number; due: number; loyaltyDiscount: number; loyalty: LoyaltyPreview | null }>,

  pay: (id: string, d: {
    surchargeType?: string; surchargeValue?: number;
    discountType?:  string; discountValue?:  number;
    voucherId?:     string;
    partnershipId?: string;
    closedByGarcomId?: string;
    discountReasonId?: string;
    loyalty?: LoyaltyChoices;
    payments: Array<{ method: string; amount: number }>;
    printReceipt?: boolean;
  }) => http.post(`/comandas/${id}/pay`, d),
};

// ── Frente de Caixa ────────────────────────────────────────────────────────────
export const cashApi = {
  list: (d?: { from?: string; to?: string }) => http.get('/cash', { params: d }),

  current: () => http.get('/cash/current'),

  open: (d: { openingAmount: number; notes?: string }) => http.post('/cash/open', d),

  addMovement: (id: string, d: { type: 'WITHDRAWAL'|'REINFORCEMENT'; amount: number; notes?: string }) =>
    http.post(`/cash/${id}/movements`, d),

  summary: (id: string) => http.get(`/cash/${id}/summary`),

  close: (id: string, d: { closingCounts: Record<string, number>; notes?: string }) =>
    http.post(`/cash/${id}/close`, d),
};

// ── Motivos de Cancelamento / Desconto ─────────────────────────────────────────
export const reasonsApi = {
  cancellation: {
    list:    () => http.get('/reasons/cancellation'),
    create:  (d: { label: string }) => http.post('/reasons/cancellation', d),
    history: () => http.get('/reasons/cancellation/history'),
  },
  discount: {
    list:    () => http.get('/reasons/discount'),
    create:  (d: { label: string; type: 'percent'|'fixed'; value: number }) => http.post('/reasons/discount', d),
    history: () => http.get('/reasons/discount/history'),
  },
};

// ── Vouchers (Cupons de Desconto) ──────────────────────────────────────────────
export type VoucherInput = {
  customerName?: string; customerCpf?: string; customerBirthDate?: string;
  customerAddress?: string; customerPhone?: string; customerEmail?: string;
  discountType?: 'fixed' | 'percent'; amount: number;
  menuItemIds?: string[]; minOrderValue?: number; validDaysOfWeek?: number[];
  dueDate?: string; status?: string; code?: string;
};

export const vouchersApi = {
  list:   ()       => http.get('/vouchers'),
  create: (d: VoucherInput) => http.post('/vouchers', d),
  update: (id: string, d: Partial<VoucherInput>) => http.put(`/vouchers/${id}`, d),

  getByCode: (code: string) => http.get(`/vouchers/by-code/${encodeURIComponent(code)}`),
  confirm:   (id: string, password: string) => http.post(`/vouchers/${id}/confirm`, { password }),
  // Vouchers RECURRING: aplica sem senha, apenas checa validade
  useRecurring: (id: string) => http.post(`/vouchers/${id}/use-recurring`, {}),
  usageHistory: () => http.get('/vouchers/usage-history'),
};

// ── Parcerias (cupons de empresas parceiras) ────────────────────────────────────
export type CouponType = 'TWO_FOR_ONE_ITEM' | 'TWO_FOR_ONE_CATEGORY' | 'ITEM_DISCOUNT' | 'ORDER_DISCOUNT';

export type PartnershipCouponInput = {
  id?: string;
  type: CouponType;
  menuItemId?: string | null;
  categoryId?: string | null;
  discountType?: 'fixed' | 'percent' | null;
  amount?: number | null;
  minOrderValue?: number | null;
  active?: boolean;
};

export type PartnershipInput = {
  name: string;
  description?: string;
  responsible?: string;
  contact?: string;
  cnpj?: string;
  code: string;
  startDate?: string;
  endDate?: string;
  validDaysOfWeek?: number[];
  startTime?: string;
  endTime?: string;
  active?: boolean;
  coupons: PartnershipCouponInput[];
};

export const partnershipsApi = {
  list:   ()       => http.get('/partnerships'),
  create: (d: PartnershipInput) => http.post('/partnerships', d),
  update: (id: string, d: Partial<PartnershipInput>) => http.put(`/partnerships/${id}`, d),
  remove: (id: string) => http.delete(`/partnerships/${id}`),

  getByCode: (code: string) => http.get(`/partnerships/by-code/${encodeURIComponent(code)}`),
};

// ── Clientes ────────────────────────────────────────────────────────────────────
export type CustomerInput = {
  personType: 'PF' | 'PJ'; name: string; tradeName?: string | null; document?: string | null;
  /** NF-e: '1' contribuinte, '2' isento, '9' não contribuinte */
  ieIndicator: string; stateRegistration?: string | null; birthDate?: string | null;
  whatsapp?: string | null; phone?: string | null; email?: string | null;
  zipCode?: string | null; street?: string | null; number?: string | null; complement?: string | null;
  district?: string | null; city?: string | null; cityCode?: string | null; state?: string | null;
  notes?: string | null; active?: boolean;
};
export type CustomerRow = CustomerInput & {
  id: string; active: boolean; createdAt: string;
  /** O que falta para emitir NF-e para este cliente. */
  nfeMissing: string[];
  enrollments: Array<{ id: string; active: boolean; pointsBalance: number; program: { id: string; name: string; active: boolean; returnEnabled: boolean; pointsEnabled: boolean } }>;
};
/** Resultado da busca do Caixa: contato e documento mascarados. */
export type IdentifiedCustomer = { id: string; name: string; whatsapp: string | null; document: string | null; programs: string[] };

export const customersApi = {
  list:   () => http.get('/customers') as unknown as Promise<CustomerRow[]>,
  create: (d: CustomerInput) => http.post('/customers', d) as unknown as Promise<CustomerRow>,
  update: (id: string, d: Partial<CustomerInput>) => http.put(`/customers/${id}`, d) as unknown as Promise<CustomerRow>,
  setPrograms: (id: string, programIds: string[]) => http.put(`/customers/${id}/programs`, { programIds }) as unknown as Promise<CustomerRow>,
  identify: (query: string) => http.post('/customers/identify', { query }) as unknown as Promise<IdentifiedCustomer[]>,
};

// ── Fidelidade ──────────────────────────────────────────────────────────────────
export type LoyaltyRewardInput = { id?: string; name: string; menuItemId: string | null; pointsCost: number; active: boolean };
export type LoyaltyProgramInput = {
  name: string; description?: string | null; active: boolean;
  returnEnabled: boolean; returnDayOfWeek: number | null; returnStartTime: string | null; returnMenuItemId: string | null;
  /** null = sem consumo mínimo (o item é convertido em consumação). Categorias vazias = todas contam. */
  returnMinConsumption: number | string | null; returnMinCategoryIds: string[];
  pointsEnabled: boolean; pointsPerReal: number | string; cashbackPointValue: number | string | null;
  rewards: LoyaltyRewardInput[];
};
export type LoyaltyProgramRow = LoyaltyProgramInput & {
  id: string; returnMenuItem: { id: string; name: string; price: string } | null; _count: { enrollments: number };
};
export type EnrollmentDetail = {
  id: string; active: boolean; pointsBalance: number;
  program: { id: string; name: string; returnEnabled: boolean; pointsEnabled: boolean };
  transactions: Array<{ id: string; type: 'EARN' | 'CASHBACK' | 'REWARD' | 'ADJUST'; points: number; description: string; createdAt: string }>;
  visits: Array<{ id: string; visitDate: string; comandaId: string | null; benefitAmount: string }>;
};
export type LoyaltyChoices = { cashback: Array<{ enrollmentId: string; points: number }>; rewardIds: string[] };
export type LoyaltyPreview = {
  discount: number;
  lines:  Array<{ kind: 'RETURN' | 'REWARD' | 'CASHBACK'; label: string; amount: number; points: number }>;
  earned: Array<{ enrollmentId: string; programName: string; points: number }>;
  /** Itens isentos que ainda não estão na comanda: entram nela no fechamento e já contam nos totais. */
  addedItems: Array<{ menuItemId: string; quantity: number; unitPrice: number; menuItem: { name: string; categoryId: string | null; chargeServiceFee: boolean } }>;
  programs: Array<{
    enrollmentId: string; name: string;
    points: { balance: number; cashbackPointValue: number | null; rewards: Array<{ id: string; name: string; pointsCost: number; menuItemId: string | null }> } | null;
    weekly: {
      status: 'APPLIED' | 'OUT_OF_WINDOW' | 'NO_PREVIOUS_VISIT' | 'ALREADY_USED' | 'NO_ITEM' | 'NO_CONSUMPTION' | 'BELOW_MINIMUM';
      minConsumption: number | null; missing: number;
      weeks: number; amount: number; startTime: string | null; next: { date: string; eligible: boolean } | null;
    } | null;
  }>;
};

export const loyaltyApi = {
  programs:      () => http.get('/loyalty/programs') as unknown as Promise<LoyaltyProgramRow[]>,
  createProgram: (d: LoyaltyProgramInput) => http.post('/loyalty/programs', d),
  updateProgram: (id: string, d: LoyaltyProgramInput) => http.put(`/loyalty/programs/${id}`, d),
  enrollment:    (id: string) => http.get(`/loyalty/enrollments/${id}`) as unknown as Promise<EnrollmentDetail>,
  adjust:        (id: string, d: { points: number; description: string }) => http.post(`/loyalty/enrollments/${id}/adjust`, d) as unknown as Promise<EnrollmentDetail>,
  addVisit:      (id: string, date: string) => http.post(`/loyalty/enrollments/${id}/visits`, { date }) as unknown as Promise<EnrollmentDetail>,
  removeVisit:   (id: string, visitId: string) => http.delete(`/loyalty/enrollments/${id}/visits/${visitId}`) as unknown as Promise<EnrollmentDetail>,
};

// ── Garçons ──────────────────────────────────────────────────────────────────
export type GarcomRow = { id: string; code: string; name: string; userId: string | null; active: boolean; user: { id: string; name: string; email: string } | null };

export const garconsApi = {
  list:   () => http.get('/garcons') as unknown as Promise<GarcomRow[]>,
  create: (d: { name: string; userId?: string | null }) => http.post('/garcons', d),
  update: (id: string, d: { name?: string; userId?: string | null; active?: boolean }) => http.patch(`/garcons/${id}`, d),

  getByCode: (code: string) => http.get(`/garcons/by-code/${encodeURIComponent(code)}`) as unknown as Promise<{ id: string; code: string; name: string }>,
};

// ── Cardápio Digital (vitrine do cardapio-app) ────────────────────────────────
export type DigitalMenuOffer = {
  id: string; active: boolean; highlight: string; title: string; subtitle: string;
  menuItemId: string | null; color: string;
};
export type DigitalMenuSettings = {
  welcome:   { enabled: boolean; title: string; subtitle: string; buttonLabel: string };
  offers:    { enabled: boolean; title: string; items: DigitalMenuOffer[] };
  popular:   { enabled: boolean; title: string; mode: 'auto' | 'manual'; menuItemIds: string[]; limit: number; days: number };
  ratings:   { enabled: boolean; items: Record<string, { rating: number; reviews: number }> };
  favorites: { enabled: boolean };
  isSample:  boolean;
  updatedAt: string | null;
};
export type DigitalMenuAdminData = {
  settings: DigitalMenuSettings;
  items: Array<{ id: string; name: string; price: number; available: boolean; category: string | null }>;
  topSellers: Array<{ menuItemId: string; quantity: number }>;
};

export const cardapioDigitalApi = {
  get:  () => http.get('/cardapio-digital/settings') as unknown as Promise<DigitalMenuAdminData>,
  save: (s: DigitalMenuSettings) => http.put('/cardapio-digital/settings', s) as unknown as Promise<DigitalMenuSettings>,
};

// ── Cardápio digital › Pagamento digital ───────────────────────────────────────
export type TableTypeCode = 'MESA' | 'BALCAO' | 'MESA_EXTERNA';
export type DigitalPaymentSettings = {
  enabled: boolean;
  provider: string;
  tableTypes: TableTypeCode[];
  tableIds: string[];
  appUrl: string;
  checkoutMinutes: number;
  /** Taxa de serviço sugerida no pagamento online (o cliente pode desmarcar). */
  serviceFee: { enabled: boolean; percent: number };
  updatedAt: string | null;
  stripe: {
    secretKeyMasked: string; webhookSecretMasked: string;
    secretKeyFromEnv: boolean; webhookSecretFromEnv: boolean;
    mode: 'test' | 'live' | null;
  };
};
export type DigitalPaymentSaveInput = Partial<Omit<DigitalPaymentSettings, 'stripe' | 'updatedAt'>> & {
  /** '' / ausente = mantém; null = apaga */
  stripe?: { secretKey?: string | null; webhookSecret?: string | null };
};
export type DigitalPaymentRow = {
  id: string; provider: string; status: string; kind: 'NEW' | 'ADD'; amount: number; serviceFee: number;
  customerName: string | null; table: string | null; comandaId: string | null;
  providerPaymentId: string | null; failureReason: string | null; createdAt: string; paidAt: string | null;
};
/** Pedido online que não virou venda (relatório de Pedidos). */
export type UnfinishedOnlineOrder = {
  id: string; status: 'PENDING' | 'FAILED' | 'CANCELED' | 'EXPIRED' | 'ERROR' | 'UNCONFIRMED'; kind: string;
  amount: number; serviceFee: number; customerName: string | null; table: string | null;
  items: Array<{ name?: string; quantity: number; unitPrice: number; notes?: string | null }>;
  failureReason: string | null; providerPaymentId: string | null; createdAt: string;
};
export const digitalPaymentApi = {
  unfinished: (from: string, to: string) => http.get('/cardapio-digital/pagamento/nao-concluidos', { params: { from, to } }) as unknown as Promise<UnfinishedOnlineOrder[]>,
  get:     () => http.get('/cardapio-digital/pagamento') as unknown as Promise<{ settings: DigitalPaymentSettings; providers: { id: string; label: string }[] }>,
  save:    (d: DigitalPaymentSaveInput) => http.put('/cardapio-digital/pagamento', d) as unknown as Promise<DigitalPaymentSettings>,
  test:    (provider?: string) => http.post('/cardapio-digital/pagamento/testar', { provider }, { timeout: 30_000 }) as unknown as Promise<{ account: string; mode: 'test' | 'live' }>,
  history: (limit = 50) => http.get('/cardapio-digital/pagamento/historico', { params: { limit } }) as unknown as Promise<DigitalPaymentRow[]>,
};

// ── Formas de Pagamento ─────────────────────────────────────────────────────────
export type PaymentMethodRow = {
  id: string; code: string; label: string; description: string | null;
  color: string; active: boolean; sortOrder: number; usageCount?: number;
};
export type PaymentMethodInput = {
  label?: string; description?: string | null; color?: string; active?: boolean; sortOrder?: number;
};

export const paymentMethodsApi = {
  list:   (opts?: { active?: boolean }) =>
    http.get('/payment-methods', { params: opts?.active !== undefined ? { active: opts.active } : undefined }) as unknown as Promise<PaymentMethodRow[]>,
  create: (d: PaymentMethodInput) => http.post('/payment-methods', d) as unknown as Promise<PaymentMethodRow>,
  update: (id: string, d: PaymentMethodInput) => http.put(`/payment-methods/${id}`, d) as unknown as Promise<PaymentMethodRow>,
};

// ── Modelos de Impressão ────────────────────────────────────────────────────────
// ── Impressoras (Admin > Configurações > Impressoras) ─────────────────────────
export type PrinterRow = { category: string; name: string; configured: boolean; ip: string; port: number; label: string; enabled: boolean };

export const printersApi = {
  list: () => http.get('/print/printers') as unknown as Promise<PrinterRow[]>,
  save: (category: string, d: { ip: string; port: number; label: string; enabled: boolean }) => http.put(`/print/printers/${category}`, d),
  /** Imprime um cupom de teste; com ip/port testa um endereço ainda não salvo. */
  test: (category: string, d?: { ip: string; port: number }) =>
    http.post(`/print/test/${category}`, d ?? {}, { timeout: 20_000 }) as unknown as Promise<{ ok: boolean; message?: string; error?: string }>,
};

export const printApi = {
  /** Reenvia um item já lançado para a cozinha/bar (ticket marcado como REENVIO). */
  reprintItem: (comandaId: string, itemId: string) =>
    http.post('/print/reprint-item', { comandaId, itemId }, { timeout: 20_000 }) as unknown as Promise<{ ok: boolean; message?: string; error?: string }>,
};

export const printTemplatesApi = {
  list:   () => http.get('/print-templates'),
  get:    (type: string) => http.get(`/print-templates/${type}`),
  update: (type: string, d: { enabled?: boolean; config?: Record<string, any> }) =>
    http.put(`/print-templates/${type}`, d),
  reset:  (type: string) => http.post(`/print-templates/${type}/reset`, {}),
  test:   (type: string, d: { enabled?: boolean; config?: Record<string, any> }) =>
    http.post(`/print-templates/${type}/test`, d),
};

// ── Etiquetas de Validade (Controle de Estoque) ───────────────────────────────
export type EtiquetaValidadeInput = {
  produto: string; fabricante: string; lote: string; sif: string;
  dataManip: string; dataValidade: string; responsavel: string; quantidade: number;
};

export type EtiquetaLayoutConfig = {
  offsetX: number; offsetY: number;
  marginLeft: number; marginRight: number; marginTop: number; marginBottom: number;
  fontSizeProduto: number; fontSizeInfo: number; fontSizeValidade: number; fontSizeResponsavel: number;
  lineGap: number;
};

export const etiquetasApi = {
  status: () => http.get('/estoque/etiquetas/status'),
  print:  (d: EtiquetaValidadeInput) => http.post('/estoque/etiquetas/print', d),

  getLayout:   () => http.get('/estoque/etiquetas/layout') as Promise<EtiquetaLayoutConfig>,
  saveLayout:  (d: Partial<EtiquetaLayoutConfig>) => http.put('/estoque/etiquetas/layout', d) as Promise<EtiquetaLayoutConfig>,
  resetLayout: () => http.post('/estoque/etiquetas/layout/reset', {}) as Promise<EtiquetaLayoutConfig>,
  testLayout:  (etiqueta: EtiquetaValidadeInput, layout?: Partial<EtiquetaLayoutConfig>) =>
    http.post('/estoque/etiquetas/layout/test', { etiqueta, layout }) as Promise<{ ok: boolean; error?: string }>,
};

// ── Etiquetas de Código de Barras (Controle de Estoque) ───────────────────────
export type EtiquetaBarcodeLayoutConfig = {
  offsetX: number; offsetY: number;
  marginLeft: number; marginRight: number; marginTop: number; marginBottom: number;
  fontSizeNome: number; barcodeHeight: number; moduleWidth: number; lineGap: number;
  showCode: boolean;
};

export type ItemImpressaoBarcode = { insumoId: string; quantidade: number };

export const etiquetasBarcodeApi = {
  print: (itens: ItemImpressaoBarcode[]) => http.post('/estoque/etiquetas/codigo-barras/print', { itens }) as Promise<{ impressas: number }>,

  getLayout:   () => http.get('/estoque/etiquetas/codigo-barras/layout') as Promise<EtiquetaBarcodeLayoutConfig>,
  saveLayout:  (d: Partial<EtiquetaBarcodeLayoutConfig>) => http.put('/estoque/etiquetas/codigo-barras/layout', d) as Promise<EtiquetaBarcodeLayoutConfig>,
  resetLayout: () => http.post('/estoque/etiquetas/codigo-barras/layout/reset', {}) as Promise<EtiquetaBarcodeLayoutConfig>,
  testLayout:  (nome: string, codigoBarras: string, layout?: Partial<EtiquetaBarcodeLayoutConfig>) =>
    http.post('/estoque/etiquetas/codigo-barras/layout/test', { nome, codigoBarras, layout }) as Promise<{ ok: boolean; error?: string }>,
};

// ── Sync ──────────────────────────────────────────────────────────────────────
export const syncApi = {
  status: () => http.get('/sync/status'),
  flush:  () => http.post('/sync/flush'),
};

// ── Insumos (Controle de Estoque) ─────────────────────────────────────────────
export type UnidadeBase = 'MG' | 'ML' | 'UN';
export type UnidadeMedida = 'MG'|'G'|'KG'|'ML'|'L'|'UN'|'DUZIA'|'CAIXA'|'PACOTE'|'FARDO'|'OUTRO';
export type UnidadeInfo = { base: UnidadeBase; fatorFixo: number | null; label: string };

export type FornecedorDadosOpcionais = {
  nomeFantasia?: string | null; ie?: string | null; telefone?: string | null; email?: string | null;
  logradouro?: string | null; numero?: string | null; complemento?: string | null; bairro?: string | null;
  municipio?: string | null; uf?: string | null; cep?: string | null;
  representanteNome?: string | null; representanteTelefone?: string | null; representanteEmail?: string | null;
};

export type FornecedorRow = { id: string; nome: string; cnpj: string | null; active: boolean } & FornecedorDadosOpcionais;

export type NfeEmitenteParseado = {
  cnpj: string | null; nome: string | null; nomeFantasia: string | null; ie: string | null; telefone: string | null;
  logradouro: string | null; numero: string | null; complemento: string | null; bairro: string | null;
  municipio: string | null; uf: string | null; cep: string | null;
};

export type InsumoFornecedorItemRow = {
  id: string; insumoId: string; fornecedorId: string | null; marca: string | null;
  codigoFornecedor: string | null; unidadeCompra: UnidadeMedida; fatorConversao: string;
  ultimoPrecoUnitario: string | null; active: boolean;
  fornecedor: { id: string; nome: string; cnpj: string | null } | null;
};

export type InsumoRow = {
  id: string; name: string; categoria: string | null;
  categoriaId: string | null; subcategoriaId: string | null;
  categoriaRel: { id: string; nome: string } | null; subcategoriaRel: { id: string; nome: string } | null;
  codigoBarras: string | null;
  unidadeBase: UnidadeBase;
  estoqueAtual: string; estoqueMinimo: string | null; active: boolean;
  itensFornecedor: InsumoFornecedorItemRow[];
};

export const fornecedoresApi = {
  list:   (all = false) => http.get('/estoque/fornecedores', { params: all ? { all: 'true' } : {} }) as Promise<FornecedorRow[]>,
  create: (d: { nome: string; cnpj?: string } & FornecedorDadosOpcionais) => http.post('/estoque/fornecedores', d),
  update: (id: string, d: Partial<{ nome: string; cnpj: string | null; active: boolean } & FornecedorDadosOpcionais>) =>
    http.put(`/estoque/fornecedores/${id}`, d),
  remove: (id: string) => http.delete(`/estoque/fornecedores/${id}`),
  parseNfe: (xml: string) => http.post('/estoque/fornecedores/nfe-emitente', { xml }) as Promise<NfeEmitenteParseado>,
};

// ── Categorias/Subcategorias de Insumo ────────────────────────────────────────
export type InsumoSubcategoriaRow = { id: string; categoriaId: string; nome: string; sortOrder: number; active: boolean };
export type InsumoCategoriaRow = { id: string; nome: string; sortOrder: number; active: boolean; subcategorias: InsumoSubcategoriaRow[] };

export const categoriasInsumoApi = {
  list:   (all = false) => http.get('/estoque/categorias', { params: all ? { all: 'true' } : {} }) as Promise<InsumoCategoriaRow[]>,
  create: (d: { nome: string }) => http.post('/estoque/categorias', d),
  update: (id: string, d: Partial<{ nome: string; sortOrder: number; active: boolean }>) => http.put(`/estoque/categorias/${id}`, d),
  createSubcategoria: (categoriaId: string, d: { nome: string }) => http.post(`/estoque/categorias/${categoriaId}/subcategorias`, d),
  updateSubcategoria: (id: string, d: Partial<{ nome: string; sortOrder: number; active: boolean }>) =>
    http.put(`/estoque/categorias/subcategorias/${id}`, d),
};

export const insumosApi = {
  unidadesMedida: () =>
    http.get('/estoque/insumos/unidades-medida') as Promise<Record<UnidadeMedida, UnidadeInfo>>,

  list:   (all = false) => http.get('/estoque/insumos', { params: all ? { all: 'true' } : {} }) as Promise<InsumoRow[]>,
  get:    (id: string) => http.get(`/estoque/insumos/${id}`) as Promise<InsumoRow>,
  create: (d: { name: string; categoria?: string; categoriaId?: string | null; subcategoriaId?: string | null; unidadeBase: UnidadeBase; estoqueMinimo?: number }) =>
    http.post('/estoque/insumos', d),
  update: (id: string, d: Partial<{ name: string; categoria: string | null; categoriaId: string | null; subcategoriaId: string | null; estoqueMinimo: number | null; active: boolean }>) =>
    http.put(`/estoque/insumos/${id}`, d),
  remove: (id: string) => http.delete(`/estoque/insumos/${id}`),

  converterUnidade: (id: string, d: { novaUnidadeBase: UnidadeBase; novoEstoqueAtual?: number }) =>
    http.post(`/estoque/insumos/${id}/converter-unidade`, d),

  addFornecedorItem: (insumoId: string, d: {
    fornecedorId?: string | null; marca?: string; codigoFornecedor?: string;
    unidadeCompra: UnidadeMedida; fatorConversao?: number; ultimoPrecoUnitario?: number;
  }) => http.post(`/estoque/insumos/${insumoId}/fornecedores`, d),

  updateFornecedorItem: (id: string, d: Partial<{
    fornecedorId: string | null; marca: string | null; codigoFornecedor: string | null;
    unidadeCompra: UnidadeMedida; fatorConversao: number; ultimoPrecoUnitario: number | null; active: boolean;
  }>) => http.put(`/estoque/insumos/fornecedores/${id}`, d),

  removeFornecedorItem: (id: string) => http.delete(`/estoque/insumos/fornecedores/${id}`),

  registrarEntrada: (insumoId: string, d: {
    fornecedorItemId?: string; quantidadeCompra: number; unidadeCompra?: UnidadeMedida;
    precoUnitario?: number; observacao?: string;
  }) => http.post(`/estoque/insumos/${insumoId}/entrada`, d),
};

// ── Importação de NF-e (XML) → Entrada de Estoque ─────────────────────────────
export type NfeItemPreview = {
  codigoFornecedor: string; descricao: string; unidadeComercial: string;
  unidadeSugerida: UnidadeMedida | null; quantidade: number; valorUnitario: number; valorTotal: number;
  vinculado: boolean; fornecedorItemId?: string; insumoId?: string; insumoNome?: string; unidadeBaseInsumo?: UnidadeBase;
};

export type NfePreviewResult = {
  chaveAcesso: string; numero: string | null; serie: string | null;
  dataEmissao: string | null; valorTotal: number | null;
  fornecedor: NfeEmitenteParseado;
  fornecedorCadastrado: boolean; jaImportada: boolean; itens: NfeItemPreview[];
};

export type NfeItemConfirmacao = {
  codigoFornecedor: string; descricao: string; unidadeComercial: string;
  quantidade: number; valorUnitario: number;
  insumoId?: string;
  criarInsumo?: {
    name: string; categoria?: string; categoriaId?: string | null; subcategoriaId?: string | null;
    unidadeBase: UnidadeBase; estoqueMinimo?: number | null;
  };
  fornecedorItemId?: string;
  unidadeCompra?: UnidadeMedida;
  fatorConversao?: number;
  marca?: string;
};

export const nfeImportApi = {
  preview:   (xml: string) => http.post('/estoque/insumos/nfe/preview', { xml }) as Promise<NfePreviewResult>,
  confirmar: (xml: string, itens: NfeItemConfirmacao[]) => http.post('/estoque/insumos/nfe/confirmar', { xml, itens }),
};

export default http;

// ── Fiscal (NFC-e / Focus NFe) ─────────────────────────────────────────────────
// O token da Focus fica só no servidor (.env). O frontend nunca o recebe: só vê "configurado: sim/não".
export type FiscalIssue = { field: string; message: string; severity: 'error' | 'warning'; itemId?: string; itemName?: string };

export type FiscalSettings = {
  ambiente: 'homologacao' | 'producao';
  cnpjEmitente: string; razaoSocial: string; nomeFantasia: string; inscricaoEstadual: string; endereco: string;
  regime: 'simples' | 'normal'; naturezaOperacao: string;
  autoEmit: boolean; printAfterAuthorize: boolean; exigirIbsCbs: boolean; timeoutMs: number;
  paymentMethodMap: Record<string, string>;
};

export type FiscalOverview = {
  enabled: boolean;
  settings: FiscalSettings;
  token: { homologacao: boolean; producao: boolean; ambienteAtivoConfigurado: boolean };
  baseUrl: string;
  pendencias: string[];
  paymentMethods: Array<{ code: string; label: string; active: boolean; formaPagamentoFiscal: string | null }>;
  formasPagamentoFiscais: Record<string, string>;
};

export type FiscalItemData = {
  ncm?: string | null; cest?: string | null; cfop?: string | null; unidadeComercial?: string | null;
  icmsOrigem?: string | null; icmsSituacao?: string | null; pisSituacao?: string | null; cofinsSituacao?: string | null;
  codigoBeneficio?: string | null; ibsCbsSituacao?: string | null; ibsCbsClassificacao?: string | null;
  extra?: Record<string, string | number | boolean> | null;
};

export type FiscalItemRow = {
  id: string; name: string; price: number; available: boolean; category: string;
  fiscal: FiscalItemData; issues: FiscalIssue[]; status: 'ok' | 'atencao' | 'pendente';
  template: { id: string; name: string; cfop: string | null } | null;
};

// Modelo fiscal por grupo de produtos (alcoólicos, bebidas, comida...). Ver backend domain/value-objects/fiscal-template.ts.
export type FiscalTemplateCfop = {
  cfop: string; icmsSituacao: string; pisSituacao: string; cofinsSituacao: string;
  /** CST do IPI (só registro — a NFC-e não leva IPI). */
  ipiSituacao?: string;
  /** Desconta o ICMS próprio da base do PIS/COFINS. */
  excluirIcmsBasePisCofins?: boolean;
};
export type FiscalTemplateData = {
  ncm?: string | null; cest?: string | null; origem?: string | null; codigoBeneficio?: string | null; unidadeComercial?: string | null;
  escalaRelevante?: boolean | null; cnpjFabricante?: string | null;
  creditoPresumido?: { codigo?: string | null; percentual?: string | null };
  icms?: { modalidadeBase?: string | null; reducaoBase?: string | null; aliquota?: string | null; fcp?: string | null; aliquotaCreditoSimples?: string | null };
  icmsSt?: { modalidadeBase?: string | null; reducaoBase?: string | null; aliquota?: string | null; mva?: string | null; fcp?: string | null };
  icmsEfetivo?: { reducaoBase?: string | null; aliquota?: string | null };
  ipi?: { aliquota?: string | null };
  pis?: { aliquota?: string | null }; cofins?: { aliquota?: string | null };
  ibsCbs?: { situacao?: string | null; classificacao?: string | null; ibsUfAliquota?: string | null; ibsMunAliquota?: string | null; cbsAliquota?: string | null };
  cfops: FiscalTemplateCfop[];
  extra?: Record<string, string | number | boolean> | null;
};
export type FiscalTemplate = {
  id: string; name: string; description: string | null; active: boolean; data: FiscalTemplateData;
  itemCount: number; complete: boolean; updatedAt: string;
  byCfop: Array<{ cfop: string; complete: boolean; issues: FiscalIssue[] }>;
};

export type FiscalDocument = {
  id: string; comandaId: string; ref: string; attempt: number; ambiente: string; status: string; trigger: string;
  statusSefaz: string | null; mensagemSefaz: string | null; chaveNfe: string | null; numero: string | null; serie: string | null;
  protocolo: string | null; qrcodeUrl: string | null; urlConsultaNf: string | null; total: string | number;
  errorMessage: string | null; printedAt: string | null; cancelledAt: string | null; createdAt: string; updatedAt: string;
  xmlUrl?: string | null; danfeUrl?: string | null; historico?: any[];
  /** Só na listagem: CPF/CNPJ do destinatário (dígitos) e resumo da comanda da nota. */
  destinatario?: string | null;
  comanda?: { id: string; number: number; tableLabel: string | null; customerName: string | null; openedAt: string; closedAt: string | null } | null;
};

const SLOW = { timeout: 90_000 }; // emissão é síncrona na SEFAZ

/** Resultado da busca de NCM/CFOP/CEST em Admin › Fiscal › Dados fiscais. */
export type FiscalLookupItem = { codigo: string; descricao: string; temCest?: boolean; segmento?: string };
export type NcmInfo = { codigo: string; existe: boolean; descricao: string | null; temCest: boolean; cests: FiscalLookupItem[] };

export const fiscalApi = {
  // Busca de códigos: NCM/CFOP pela API da Focus NFe; CEST pela tabela oficial (Conv. ICMS 142/18)
  lookupNcm:  (q: string) => http.get('/fiscal/lookup/ncm', { params: { q } }) as unknown as Promise<{ items: FiscalLookupItem[]; total: number }>,
  ncmInfo:    (codigo: string) => http.get(`/fiscal/lookup/ncm/${codigo}`) as unknown as Promise<NcmInfo>,
  lookupCfop: (q: string) => http.get('/fiscal/lookup/cfop', { params: { q } }) as unknown as Promise<{ items: FiscalLookupItem[]; total: number }>,
  lookupCest: (q: string, ncm?: string) =>
    http.get('/fiscal/lookup/cest', { params: { q, ...(ncm ? { ncm } : {}) } }) as unknown as Promise<{ items: FiscalLookupItem[]; total: number }>,
  status:   () => http.get('/fiscal/status') as unknown as Promise<{ enabled: boolean; ambiente: 'homologacao' | 'producao' }>,
  overview: () => http.get('/fiscal/settings') as unknown as Promise<FiscalOverview>,
  /** Valida o token do ambiente salvo junto à Focus NFe (não emite nada). */
  testConnection: () => http.post('/fiscal/test-connection', {}, { timeout: 30_000 }) as unknown as Promise<{ ok: boolean; mensagem: string; ambiente: string; baseUrl: string; httpStatus: number | null }>,
  saveSettings: (settings: Partial<FiscalSettings>) => http.put('/fiscal/settings', { settings }) as unknown as Promise<FiscalOverview>,
  setEnabled:   (enabled: boolean) => http.put('/fiscal/enabled', { enabled }) as unknown as Promise<{ enabled: boolean }>,

  items:      (pending = false) => http.get('/fiscal/items', { params: pending ? { pending: 'true' } : {} }) as unknown as
    Promise<{ total: number; pendentes: number; atencao: number; items: FiscalItemRow[] }>,
  saveItem:   (id: string, d: FiscalItemData) => http.put(`/fiscal/items/${id}`, d) as unknown as Promise<FiscalItemRow>,

  templates:      () => http.get('/fiscal/templates') as unknown as Promise<FiscalTemplate[]>,
  createTemplate: (d: { name: string; description?: string | null; active?: boolean; data: FiscalTemplateData }) =>
    http.post('/fiscal/templates', d) as unknown as Promise<FiscalTemplate>,
  updateTemplate: (id: string, d: { name: string; description?: string | null; active?: boolean; data: FiscalTemplateData }) =>
    http.put(`/fiscal/templates/${id}`, d) as unknown as Promise<FiscalTemplate>,
  setTemplateActive: (id: string, active: boolean) => http.put(`/fiscal/templates/${id}/active`, { active }) as unknown as Promise<FiscalTemplate>,
  deleteTemplate: (id: string) => http.delete(`/fiscal/templates/${id}`),
  applyTemplate:  (d: { templateId: string | null; itemIds: string[]; cfop?: string | null }) =>
    http.post('/fiscal/items/apply-template', d) as unknown as Promise<{ applied: number }>,

  documents:  (q: { status?: string; comandaId?: string; from?: string; to?: string; numero?: string; destinatario?: string; limit?: number } = {}) =>
    http.get('/fiscal/documents', { params: q }) as unknown as Promise<FiscalDocument[]>,
  document:   (id: string) => http.get(`/fiscal/documents/${id}`) as unknown as Promise<FiscalDocument>,
  cancel:     (id: string, justificativa: string) => http.post(`/fiscal/documents/${id}/cancel`, { justificativa }, SLOW),
  inutilizar: (d: { serie: string; numeroInicial: number; numeroFinal: number; justificativa: string }) =>
    http.post('/fiscal/inutilizacao', d, SLOW),

  // Caixa
  byComanda:  (comandaId: string) => http.get(`/fiscal/comandas/${comandaId}`) as unknown as Promise<FiscalDocument[]>,
  preview:    (comandaId: string) => http.get(`/fiscal/comandas/${comandaId}/preview`) as unknown as Promise<{ canEmit: boolean; issues: FiscalIssue[]; total: number }>,
  emit:       (comandaId: string) => http.post(`/fiscal/comandas/${comandaId}/emit`, {}, SLOW) as unknown as Promise<{ document: FiscalDocument; outcome: string }>,
  consult:    (id: string) => http.post(`/fiscal/documents/${id}/consult`, {}, SLOW) as unknown as Promise<FiscalDocument>,
  print:      (id: string) => http.post(`/fiscal/documents/${id}/print`, {}),
  email:      (id: string, emails: string[]) => http.post(`/fiscal/documents/${id}/email`, { emails }),
};
