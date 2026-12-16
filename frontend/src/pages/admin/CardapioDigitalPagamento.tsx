import { useEffect, useMemo, useState } from 'react';
import {
  digitalPaymentApi, tablesApi, DigitalPaymentRow, DigitalPaymentSaveInput, DigitalPaymentSettings, TableTypeCode,
} from '@/services/api';
import { BRAND, Card, Btn, Field, inputStyle, fmtBRL } from './shared';

// Admin › Cardápio › Cardápio digital › aba "Pagamento digital".
// Liga o pagamento antecipado no cardapio-app para os QR Codes de certos tipos de mesa (ou mesas
// avulsas): nesses, o pedido só vai para a cozinha/bar depois que o pagamento é aprovado.

const TYPE_LABELS: Record<TableTypeCode, string> = { MESA: 'Mesa', BALCAO: 'Balcão', MESA_EXTERNA: 'Mesa Externa' };
const STATUS_LABELS: Record<string, { label: string; color: string }> = {
  PENDING:    { label: 'Aguardando', color: '#b7791f' },
  PROCESSING: { label: 'Processando', color: '#b7791f' },
  PAID:       { label: 'Aprovado', color: BRAND.green },
  FAILED:     { label: 'Recusado/erro', color: BRAND.red },
  CANCELED:   { label: 'Cancelado', color: '#888' },
  EXPIRED:    { label: 'Expirado', color: '#888' },
};

type Table = { id: string; type: TableTypeCode; number: number; label: string };

function Check({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode }) {
  return (
    <label style={{
      display: 'inline-flex', alignItems: 'center', gap: 8, padding: '8px 12px', borderRadius: 10, cursor: 'pointer',
      border: `1.5px solid ${checked ? BRAND.orange : '#dde'}`, background: checked ? '#FFF3EC' : '#fff',
      fontSize: 13, fontWeight: 600, color: BRAND.navy,
    }}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {children}
    </label>
  );
}

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)}
      style={{ width: 46, height: 26, borderRadius: 13, border: 'none', cursor: 'pointer', flexShrink: 0,
        background: checked ? BRAND.green : '#d0d5dd', position: 'relative', transition: 'background .15s' }}>
      <span style={{ position: 'absolute', top: 3, left: checked ? 23 : 3, width: 20, height: 20, borderRadius: '50%',
        background: '#fff', boxShadow: '0 1px 3px rgba(0,0,0,.25)', transition: 'left .15s' }} />
    </button>
  );
}

export default function CardapioDigitalPagamento() {
  const [settings, setSettings] = useState<DigitalPaymentSettings | null>(null);
  const [providers, setProviders] = useState<{ id: string; label: string }[]>([]);
  const [draft, setDraft]       = useState<DigitalPaymentSaveInput | null>(null);
  const [secretKey, setSecretKey]         = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [tables, setTables]     = useState<Table[]>([]);
  const [history, setHistory]   = useState<DigitalPaymentRow[]>([]);
  const [loading, setLoading]   = useState(true);
  const [saving, setSaving]     = useState(false);
  const [testing, setTesting]   = useState(false);
  const [err, setErr]           = useState('');
  const [okMsg, setOkMsg]       = useState('');
  const [testMsg, setTestMsg]   = useState<{ ok: boolean; text: string } | null>(null);

  function fromSettings(s: DigitalPaymentSettings): DigitalPaymentSaveInput {
    return {
      enabled: s.enabled, provider: s.provider, tableTypes: s.tableTypes, tableIds: s.tableIds,
      appUrl: s.appUrl, checkoutMinutes: s.checkoutMinutes,
      serviceFee: { enabled: s.serviceFee.enabled, percent: s.serviceFee.percent },
    };
  }

  async function load() {
    setLoading(true); setErr('');
    try {
      const [d, t] = await Promise.all([digitalPaymentApi.get(), tablesApi.list() as unknown as Promise<Table[]>]);
      setSettings(d.settings); setProviders(d.providers); setDraft(fromSettings(d.settings));
      setTables([...t].sort((a, b) => a.type.localeCompare(b.type) || a.number - b.number));
      digitalPaymentApi.history(30).then(setHistory).catch(() => undefined);
    } catch (e: any) { setErr(e.message); }
    finally { setLoading(false); }
  }
  useEffect(() => { load(); }, []);

  const dirty = !!settings && !!draft && (JSON.stringify(draft) !== JSON.stringify(fromSettings(settings)) || !!secretKey || !!webhookSecret);

  // Mesas que vão exigir pagamento (por tipo ou marcadas individualmente)
  const coveredTables = useMemo(() => {
    if (!draft) return [];
    return tables.filter((t) => draft.tableTypes!.includes(t.type) || draft.tableIds!.includes(t.id));
  }, [tables, draft]);

  if (loading) return <p style={{ color: '#aaa', fontSize: 13 }}>Carregando...</p>;
  if (!settings || !draft) return <p style={{ color: BRAND.red, fontSize: 13 }}>{err || 'Não foi possível carregar.'}</p>;

  const d = draft;
  const set = (patch: Partial<DigitalPaymentSaveInput>) => { setOkMsg(''); setDraft((p) => p && { ...p, ...patch }); };
  const toggleType = (t: TableTypeCode, on: boolean) =>
    set({ tableTypes: on ? [...d.tableTypes!, t] : d.tableTypes!.filter((x) => x !== t) });
  const toggleTable = (id: string, on: boolean) =>
    set({ tableIds: on ? [...d.tableIds!, id] : d.tableIds!.filter((x) => x !== id) });

  const webhookUrl = `${(d.appUrl || 'https://cardapio.bodogami.tech').replace(/\/+$/, '')}/api/pagamentos/webhook/${d.provider}`;
  const stripe = settings.stripe;

  async function save() {
    setSaving(true); setErr(''); setOkMsg('');
    try {
      const body: DigitalPaymentSaveInput = { ...d };
      if (secretKey.trim() || webhookSecret.trim()) {
        body.stripe = { secretKey: secretKey.trim() || undefined, webhookSecret: webhookSecret.trim() || undefined };
      }
      const s = await digitalPaymentApi.save(body);
      setSettings(s); setDraft(fromSettings(s)); setSecretKey(''); setWebhookSecret('');
      setOkMsg('Salvo! Vale para os próximos pedidos do cardápio digital.');
    } catch (e: any) { setErr(e.message); }
    finally { setSaving(false); }
  }

  async function removeKey(which: 'secretKey' | 'webhookSecret') {
    if (!confirm('Remover esta chave salva? O pagamento digital deixa de funcionar até uma nova chave ser informada.')) return;
    setSaving(true); setErr('');
    try {
      const s = await digitalPaymentApi.save({ enabled: which === 'secretKey' ? false : d.enabled, stripe: { [which]: null } });
      setSettings(s); setDraft(fromSettings(s));
    } catch (e: any) { setErr(e.message); }
    finally { setSaving(false); }
  }

  async function test() {
    setTesting(true); setTestMsg(null);
    try {
      const r = await digitalPaymentApi.test(d.provider);
      setTestMsg({ ok: true, text: `Conectado: ${r.account} — modo ${r.mode === 'live' ? 'PRODUÇÃO' : 'teste'}.` });
    } catch (e: any) { setTestMsg({ ok: false, text: e.message }); }
    finally { setTesting(false); }
  }

  return (
    <div style={{ paddingBottom: 90 }}>
      {/* ── Ativação ─────────────────────────────────────────────── */}
      <Card style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 14 }}>
          <span style={{ fontSize: 26, lineHeight: 1 }} aria-hidden="true">💳</span>
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 800, fontSize: 15, color: BRAND.navy }}>Pagamento digital no cardápio</div>
            <div style={{ fontSize: 12, color: '#888', marginTop: 2, lineHeight: 1.5 }}>
              Nas mesas selecionadas abaixo, o cliente paga pelo celular ao fazer o pedido. O pedido <b>só é enviado para a
              cozinha/bar depois que o pagamento é aprovado</b>; se for recusado, cancelado ou expirar, o cliente é avisado
              de que o pedido não foi enviado. O valor pago entra como pagamento na comanda.
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 12, fontWeight: 700, color: d.enabled ? BRAND.green : '#aaa' }}>{d.enabled ? 'Ativo' : 'Desativado'}</span>
            <Toggle checked={!!d.enabled} onChange={(v) => set({ enabled: v })} label="Ativar pagamento digital" />
          </div>
        </div>
      </Card>

      {/* ── Mesas ────────────────────────────────────────────────── */}
      <Card style={{ marginBottom: 16, opacity: d.enabled ? 1 : 0.7 }}>
        <div style={{ fontWeight: 800, fontSize: 15, color: BRAND.navy, marginBottom: 4 }}>Onde exigir o pagamento</div>
        <div style={{ fontSize: 12, color: '#888', marginBottom: 14 }}>
          Vale para o QR Code de cada mesa/comanda. Mesas não selecionadas continuam pedindo normalmente (paga no caixa).
        </div>
        <Field label="Tipos de mesa">
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {(Object.keys(TYPE_LABELS) as TableTypeCode[]).map((t) => (
              <Check key={t} checked={d.tableTypes!.includes(t)} onChange={(v) => toggleType(t, v)}>
                {TYPE_LABELS[t]} <span style={{ color: '#999', fontWeight: 500 }}>({tables.filter((x) => x.type === t).length})</span>
              </Check>
            ))}
          </div>
        </Field>
        <Field label="Mesas avulsas (além dos tipos marcados)">
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', maxHeight: 180, overflowY: 'auto' }}>
            {tables.filter((t) => !d.tableTypes!.includes(t.type)).map((t) => (
              <Check key={t.id} checked={d.tableIds!.includes(t.id)} onChange={(v) => toggleTable(t.id, v)}>{t.label}</Check>
            ))}
            {tables.every((t) => d.tableTypes!.includes(t.type)) && (
              <span style={{ fontSize: 12, color: '#aaa' }}>Todas as mesas já estão cobertas pelos tipos marcados.</span>
            )}
          </div>
        </Field>
        <div style={{ fontSize: 12, color: '#666' }}>
          <b>{coveredTables.length}</b> de {tables.length} mesas vão exigir pagamento
          {coveredTables.length > 0 && coveredTables.length <= 12 && `: ${coveredTables.map((t) => t.label).join(', ')}`}.
        </div>
      </Card>

      {/* ── Integração ───────────────────────────────────────────── */}
      <Card style={{ marginBottom: 16 }}>
        <div style={{ fontWeight: 800, fontSize: 15, color: BRAND.navy, marginBottom: 14 }}>Integração de pagamento</div>
        <Field label="Integração">
          <select style={{ ...inputStyle, maxWidth: 260 }} value={d.provider} onChange={(e) => set({ provider: e.target.value })}>
            {providers.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </Field>

        {d.provider === 'stripe' && (
          <>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 14, fontSize: 12 }}>
              {stripe.mode && (
                <span style={{ padding: '3px 10px', borderRadius: 999, fontWeight: 700,
                  background: stripe.mode === 'live' ? '#E8F8EE' : '#FFF8E1', color: stripe.mode === 'live' ? BRAND.green : '#8a6d00' }}>
                  {stripe.mode === 'live' ? 'Modo produção' : 'Modo teste'}
                </span>
              )}
              <span style={{ color: '#888' }}>
                Chaves em <a href="https://dashboard.stripe.com/apikeys" target="_blank" rel="noreferrer">Stripe › Desenvolvedores › Chaves de API</a>.
              </span>
            </div>

            <Field label="Chave secreta (sk_… ou chave restrita rk_…)">
              {stripe.secretKeyFromEnv ? (
                <div style={{ fontSize: 13, color: '#666' }}>Definida no servidor (STRIPE_SECRET_KEY): <code>{stripe.secretKeyMasked}</code></div>
              ) : (
                <div style={{ display: 'flex', gap: 8 }}>
                  <input style={inputStyle} type="password" autoComplete="off" value={secretKey}
                    placeholder={stripe.secretKeyMasked ? `Salva: ${stripe.secretKeyMasked} — digite para trocar` : 'sk_test_…'}
                    onChange={(e) => { setSecretKey(e.target.value); setOkMsg(''); }} />
                  {stripe.secretKeyMasked && <Btn variant="ghost" small onClick={() => removeKey('secretKey')}>Remover</Btn>}
                </div>
              )}
            </Field>

            <Field label="Segredo do webhook (whsec_…)">
              {stripe.webhookSecretFromEnv ? (
                <div style={{ fontSize: 13, color: '#666' }}>Definido no servidor (STRIPE_WEBHOOK_SECRET): <code>{stripe.webhookSecretMasked}</code></div>
              ) : (
                <div style={{ display: 'flex', gap: 8 }}>
                  <input style={inputStyle} type="password" autoComplete="off" value={webhookSecret}
                    placeholder={stripe.webhookSecretMasked ? `Salvo: ${stripe.webhookSecretMasked} — digite para trocar` : 'whsec_…'}
                    onChange={(e) => { setWebhookSecret(e.target.value); setOkMsg(''); }} />
                  {stripe.webhookSecretMasked && <Btn variant="ghost" small onClick={() => removeKey('webhookSecret')}>Remover</Btn>}
                </div>
              )}
            </Field>

            <div style={{ background: '#F4F6F8', borderRadius: 10, padding: '12px 14px', fontSize: 12, color: '#555', lineHeight: 1.6, marginBottom: 14 }}>
              <b>Webhook:</b> em <a href="https://dashboard.stripe.com/webhooks" target="_blank" rel="noreferrer">Stripe › Webhooks</a>, adicione o endpoint
              <div style={{ margin: '6px 0', display: 'flex', gap: 8, alignItems: 'center' }}>
                <code style={{ background: '#fff', padding: '4px 8px', borderRadius: 6, border: '1px solid #e2e5ea' }}>{webhookUrl}</code>
                <Btn variant="ghost" small onClick={() => navigator.clipboard?.writeText(webhookUrl)}>Copiar</Btn>
              </div>
              com os eventos <code>checkout.session.completed</code>, <code>checkout.session.async_payment_succeeded</code>,
              {' '}<code>checkout.session.async_payment_failed</code> e <code>checkout.session.expired</code>, e cole aqui o segredo de assinatura.
              Sem webhook o pedido ainda é confirmado quando o cliente volta ao cardápio, mas com webhook ele é enviado
              mesmo se o cliente fechar o navegador.
              <br /><b>Métodos de pagamento</b> (cartão, Pix, Apple/Google Pay) são escolhidos no Dashboard do Stripe. Deixe o
              <b> Boleto desligado</b>: ele leva dias para compensar e o pedido só iria para a cozinha depois disso.
            </div>

            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              <Btn variant="ghost" small disabled={testing || (!stripe.secretKeyMasked)} onClick={test}>
                {testing ? 'Testando...' : 'Testar conexão'}
              </Btn>
              {!stripe.secretKeyMasked && <span style={{ fontSize: 12, color: '#aaa' }}>Salve a chave secreta para testar.</span>}
              {testMsg && <span style={{ fontSize: 12, color: testMsg.ok ? BRAND.green : BRAND.red }}>{testMsg.text}</span>}
            </div>
          </>
        )}
      </Card>

      {/* ── Checkout ─────────────────────────────────────────────── */}
      <Card style={{ marginBottom: 16 }}>
        <div style={{ fontWeight: 800, fontSize: 15, color: BRAND.navy, marginBottom: 14 }}>Checkout</div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 200px', gap: 16 }}>
          <Field label="Endereço do cardápio digital (retorno após pagar)">
            <input style={inputStyle} value={d.appUrl} placeholder="https://cardapio.bodogami.tech"
              onChange={(e) => set({ appUrl: e.target.value })} />
          </Field>
          <Field label="Tempo para pagar (minutos)">
            <input style={inputStyle} type="number" min={30} max={1440} value={d.checkoutMinutes}
              onChange={(e) => set({ checkoutMinutes: Number(e.target.value) })} />
          </Field>
        </div>
        <div style={{ fontSize: 12, color: '#888', marginTop: -6 }}>
          Em branco, usa o endereço de onde o cliente abriu o cardápio. O Stripe exige no mínimo 30 minutos.
        </div>
      </Card>

      {/* ── Taxa de serviço ──────────────────────────────────────── */}
      <Card style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 14 }}>
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 800, fontSize: 15, color: BRAND.navy }}>Taxa de serviço sugerida</div>
            <div style={{ fontSize: 12, color: '#888', marginTop: 2, lineHeight: 1.5 }}>
              Ligada, o carrinho mostra subtotal, taxa e total, com a taxa <b>já marcada</b>; o cliente pode desmarcar
              antes de pagar. Base: itens com "cobra taxa de serviço" (igual ao caixa). O valor pago de taxa (ou zero, se o
              cliente desmarcar) fica registrado como gorjeta na comanda, então o caixa não cobra de novo.
              Desligada, o pagamento online cobra só os itens e a taxa fica para o caixa.
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 12, fontWeight: 700, color: d.serviceFee?.enabled ? BRAND.green : '#aaa' }}>{d.serviceFee?.enabled ? 'Ativa' : 'Desativada'}</span>
            <Toggle checked={!!d.serviceFee?.enabled}
              onChange={(v) => set({ serviceFee: { enabled: v, percent: d.serviceFee?.percent ?? 10 } })}
              label="Sugerir taxa de serviço" />
          </div>
        </div>
        {d.serviceFee?.enabled && (
          <div style={{ marginTop: 14, maxWidth: 200 }}>
            <Field label="Percentual (%)">
              <input style={inputStyle} type="number" min={0.01} max={30} step={0.5} value={d.serviceFee.percent}
                onChange={(e) => set({ serviceFee: { enabled: true, percent: Number(e.target.value) } })} />
            </Field>
          </div>
        )}
      </Card>

      {/* ── Histórico ────────────────────────────────────────────── */}
      <Card style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: 10 }}>
          <div style={{ fontWeight: 800, fontSize: 15, color: BRAND.navy, flex: 1 }}>Últimos pagamentos</div>
          <Btn variant="ghost" small onClick={() => digitalPaymentApi.history(30).then(setHistory).catch((e) => setErr(e.message))}>Atualizar</Btn>
        </div>
        {history.length === 0 ? (
          <p style={{ fontSize: 13, color: '#aaa', margin: 0 }}>Nenhum pagamento digital ainda.</p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
              <thead>
                <tr style={{ textAlign: 'left', color: '#888' }}>
                  {['Data', 'Mesa', 'Cliente', 'Valor', 'Situação', 'Detalhe'].map((h) => <th key={h} style={{ padding: '6px 8px', borderBottom: '1px solid #eee' }}>{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {history.map((h) => {
                  const st = STATUS_LABELS[h.status] ?? { label: h.status, color: '#888' };
                  return (
                    <tr key={h.id}>
                      <td style={{ padding: '6px 8px', borderBottom: '1px solid #f3f3f3', whiteSpace: 'nowrap' }}>{new Date(h.createdAt).toLocaleString('pt-BR')}</td>
                      <td style={{ padding: '6px 8px', borderBottom: '1px solid #f3f3f3' }}>{h.table ?? '—'}{h.kind === 'ADD' ? ' (itens extras)' : ''}</td>
                      <td style={{ padding: '6px 8px', borderBottom: '1px solid #f3f3f3' }}>{h.customerName ?? '—'}</td>
                      <td style={{ padding: '6px 8px', borderBottom: '1px solid #f3f3f3' }}>{fmtBRL(h.amount)}{h.serviceFee > 0 && <span style={{ color: '#999' }}> (taxa {fmtBRL(h.serviceFee)})</span>}</td>
                      <td style={{ padding: '6px 8px', borderBottom: '1px solid #f3f3f3', color: st.color, fontWeight: 700 }}>{st.label}</td>
                      <td style={{ padding: '6px 8px', borderBottom: '1px solid #f3f3f3', color: '#888' }}>{h.failureReason ?? h.providerPaymentId ?? ''}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* ── Barra de salvar ──────────────────────────────────────── */}
      <div style={{
        position: 'sticky', bottom: 0, marginTop: 8, background: '#fff', borderTop: '1px solid #eee',
        padding: '12px 16px', display: 'flex', alignItems: 'center', gap: 12, borderRadius: '12px 12px 0 0',
        boxShadow: '0 -4px 16px rgba(0,0,0,.05)',
      }}>
        <span style={{ fontSize: 13, color: err ? BRAND.red : okMsg ? BRAND.green : '#888', flex: 1 }}>
          {err || okMsg || (dirty ? 'Alterações não salvas.' : settings.updatedAt ? `Salvo em ${new Date(settings.updatedAt).toLocaleString('pt-BR')}.` : 'Ainda não configurado.')}
        </span>
        <Btn variant="ghost" disabled={!dirty || saving} onClick={() => { setDraft(fromSettings(settings)); setSecretKey(''); setWebhookSecret(''); setErr(''); }}>Descartar</Btn>
        <Btn onClick={save} disabled={saving || !dirty}>{saving ? 'Salvando...' : 'Salvar alterações'}</Btn>
      </div>
    </div>
  );
}
