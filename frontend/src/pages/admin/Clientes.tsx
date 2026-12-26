import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import DateInput, { isIsoDate } from '@/components/DateInput';
import { customersApi, loyaltyApi, lookupCep, CepAddress, CustomerRow, CustomerInput, LoyaltyProgramRow, EnrollmentDetail } from '@/services/api';
import { BRAND, Card, PageHeader, Btn, TableHead, ModalShell, Field, inputStyle, fmtBRL, fmtDate } from './shared';

const FORM_VAZIO: CustomerInput = {
  personType: 'PF', name: '', tradeName: '', document: '', ieIndicator: '9', stateRegistration: '', birthDate: '',
  whatsapp: '', phone: '', email: '',
  zipCode: '', street: '', number: '', complement: '', district: '', city: '', cityCode: '', state: '', notes: '', active: true,
};

const UFS = ['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'];

const fmtPhone = (v?: string | null) => {
  const d = (v ?? '').replace(/\D/g, '').slice(0, 13);
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return d;
};
const fmtDoc = (v?: string | null) => {
  const d = (v ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 14);
  if (d.length === 11) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
  if (d.length === 14) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
  return d;
};
const fmtCep = (v?: string | null) => (v ?? '').replace(/\D/g, '').slice(0, 8).replace(/^(\d{5})(\d)/, '$1-$2');
const fmtDay = (iso: string) => iso.split('-').reverse().join('/');
const normalize = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const td: React.CSSProperties = { padding: '12px 16px', color: '#666' };
const section: React.CSSProperties = { margin: '4px 0 10px', fontSize: 13, fontWeight: 800, color: BRAND.navy };
const grid = (cols: string): React.CSSProperties => ({ display: 'grid', gridTemplateColumns: cols, gap: 12 });

export default function Clientes() {
  const [customers, setCustomers] = useState<CustomerRow[]>([]);
  const [programs, setPrograms]   = useState<LoyaltyProgramRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState('');
  const [search, setSearch]   = useState('');
  const [editing, setEditing] = useState<CustomerRow | 'new' | null>(null);
  const [loyaltyOf, setLoyaltyOf] = useState<CustomerRow | null>(null);

  const load = useCallback(async () => {
    try {
      const [c, p] = await Promise.all([customersApi.list(), loyaltyApi.programs()]);
      setCustomers(c); setPrograms(p); setLoadErr('');
    } catch (e: any) { setLoadErr(e.message); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const filtered = useMemo(() => {
    const q = normalize(search.trim());
    if (!q) return customers;
    const code = q.replace(/[^0-9a-z]/g, '');
    const isCode = /\d/.test(q);
    return customers.filter(c =>
      normalize(`${c.name} ${c.tradeName ?? ''} ${c.email ?? ''}`).includes(q)
      || (isCode && [c.document, c.whatsapp, c.phone].some(v => (v ?? '').toLowerCase().includes(code))));
  }, [customers, search]);

  return (
    <div>
      <PageHeader
        title="Cadastro de Clientes"
        subtitle="Contato, dados para NF-e e participação nos programas de fidelidade"
        action={<Btn onClick={() => setEditing('new')}>+ Novo Cliente</Btn>}
      />
      <input value={search} onChange={e => setSearch(e.target.value)} aria-label="Buscar cliente"
        placeholder="Buscar por nome, CPF/CNPJ, WhatsApp ou e-mail"
        style={{ ...inputStyle, maxWidth: 420, marginBottom: 16, background: '#fff' }} />

      {loadErr && <p style={{ color: BRAND.red, fontSize: 13 }}>{loadErr}</p>}
      {loading ? <p style={{ color: '#aaa', fontSize: 13 }}>Carregando...</p> : (
        <Card style={{ padding: 0, overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <TableHead cols={['Cliente', 'CPF/CNPJ', 'Contato', 'NF-e', 'Fidelidade', '']} />
            <tbody>
              {filtered.length === 0 && (
                <tr><td colSpan={6} style={{ padding: 40, textAlign: 'center', color: '#999' }}>
                  {customers.length ? 'Nenhum cliente encontrado' : 'Nenhum cliente cadastrado'}
                </td></tr>
              )}
              {filtered.map(c => {
                const joined = c.enrollments.filter(e => e.active);
                return (
                  <tr key={c.id} style={{ borderBottom: '1px solid #f5f5f5', opacity: c.active ? 1 : .5 }}>
                    <td style={{ ...td, fontWeight: 700, color: BRAND.navy }}>
                      {c.name}
                      {c.tradeName && <div style={{ fontWeight: 400, fontSize: 12, color: '#888' }}>{c.tradeName}</div>}
                      {!c.active && <div style={{ fontSize: 11 }}>Inativo</div>}
                    </td>
                    <td style={{ ...td, whiteSpace: 'nowrap' }}>{fmtDoc(c.document) || '—'}</td>
                    <td style={td}>
                      {fmtPhone(c.whatsapp || c.phone) || '—'}
                      {c.email && <div style={{ fontSize: 12, color: '#888' }}>{c.email}</div>}
                    </td>
                    <td style={td}>
                      {c.nfeMissing.length === 0
                        ? <span style={{ color: '#1d8a3a', fontWeight: 700 }}>Completo</span>
                        : <span title={`Falta: ${c.nfeMissing.join(', ')}`} style={{ color: '#a15c00' }}>Incompleto</span>}
                    </td>
                    <td style={td}>
                      {joined.length ? joined.map(e => (
                        <div key={e.id}>{e.program.name}{e.program.pointsEnabled && <b style={{ color: BRAND.navy }}> · {e.pointsBalance} pts</b>}</div>
                      )) : '—'}
                    </td>
                    <td style={{ ...td, whiteSpace: 'nowrap', textAlign: 'right' }}>
                      <Btn small variant="ghost" onClick={() => setLoyaltyOf(c)}>Fidelidade</Btn>{' '}
                      <Btn small variant="ghost" onClick={() => setEditing(c)}>Editar</Btn>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}

      {editing && (
        <CustomerModal customer={editing === 'new' ? null : editing} programs={programs}
          onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await load(); }} />
      )}
      {loyaltyOf && (
        <LoyaltyModal customer={loyaltyOf} programs={programs} onChanged={load} onClose={() => setLoyaltyOf(null)} />
      )}
    </div>
  );
}

function CustomerModal({ customer, programs, onClose, onSaved }: {
  customer: CustomerRow | null; programs: LoyaltyProgramRow[]; onClose: () => void; onSaved: () => void;
}) {
  const [form, setForm] = useState<CustomerInput>(() => {
    if (!customer) return { ...FORM_VAZIO };
    const f: any = { ...FORM_VAZIO };
    for (const k of Object.keys(FORM_VAZIO)) f[k] = (customer as any)[k] ?? '';
    return { ...f, document: fmtDoc(customer.document), whatsapp: fmtPhone(customer.whatsapp), phone: fmtPhone(customer.phone), zipCode: fmtCep(customer.zipCode) };
  });
  // Só no cadastro novo; depois a adesão é gerida em "Fidelidade"
  const [programIds, setProgramIds] = useState<string[]>([]);
  const [createdId, setCreatedId]   = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const set = (patch: Partial<CustomerInput>) => setForm(f => ({ ...f, ...patch }));
  const text = (key: keyof CustomerInput, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <input aria-label={String(key)} style={inputStyle} value={String(form[key] ?? '')} onChange={e => set({ [key]: e.target.value } as any)} {...props} />
  );
  const [cepMsg, setCepMsg] = useState('');
  const lastCep = useRef((customer?.zipCode ?? '').replace(/\D/g, ''));

  const autoFilled = useRef<Partial<CepAddress>>({});

  async function changeCep(value: string) {
    const cep = value.replace(/\D/g, '').slice(0, 8);
    set({ zipCode: fmtCep(cep) });
    if (cep === lastCep.current) return;
    lastCep.current = cep;
    setCepMsg('');
    if (cep.length !== 8) return;
    setCepMsg('Buscando endereço...');
    // Tira o que veio do CEP anterior, para não misturar endereços; o que foi digitado à mão fica
    const old = autoFilled.current;
    autoFilled.current = {};
    setForm(f => {
      const next: any = { ...f };
      for (const [k, v] of Object.entries(old)) if (next[k] === v) next[k] = '';
      return next;
    });
    let msg = '';
    try {
      const a = await lookupCep(cep);
      if (lastCep.current !== cep) return; // o CEP mudou enquanto buscava
      if (!a) msg = 'CEP não encontrado. Confira ou preencha o endereço.';
      else {
        // CEP único da cidade vem sem rua/bairro: mantém o que foi digitado
        const found = Object.fromEntries(Object.entries(a).filter(([, v]) => v)) as Partial<CepAddress>;
        set(found);
        autoFilled.current = found;
        if (!a.street) msg = 'CEP sem rua definida. Confira logradouro e bairro.';
      }
    } catch { msg = 'Não foi possível buscar o CEP. Preencha o endereço.'; }
    if (lastCep.current === cep) setCepMsg(msg);
  }

  const pj = form.personType === 'PJ';
  const open = programs.filter(p => p.active);

  async function save() {
    if (!pj && form.birthDate && !isIsoDate(form.birthDate)) return setErr('Data de nascimento inválida. Use dd/mm/aaaa.');
    setSaving(true); setErr('');
    try {
      const id = customer?.id ?? createdId;
      const dto = pj ? { ...form, birthDate: '' } : form; // empresa não tem o campo na tela
      const saved = id ? await customersApi.update(id, dto) : await customersApi.create(dto);
      if (!customer) {
        setCreatedId(saved.id); // se a adesão falhar, tentar de novo não duplica o cadastro
        if (programIds.length) await customersApi.setPrograms(saved.id, programIds);
      }
      onSaved();
    } catch (e: any) { setErr(e.message); setSaving(false); }
  }

  return (
    <ModalShell title={customer ? 'Editar Cliente' : 'Novo Cliente'} width={680} onClose={onClose}>
      <div style={{ display: 'flex', gap: 18, marginBottom: 14, fontSize: 13, fontWeight: 700, color: BRAND.navy }}>
        {([['PF', 'Pessoa física'], ['PJ', 'Empresa']] as const).map(([v, label]) => (
          <label key={v} style={{ display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer' }}>
            <input type="radio" name="personType" checked={form.personType === v} onChange={() => set({ personType: v })} />{label}
          </label>
        ))}
      </div>

      <div style={grid('2fr 1fr')}>
        <Field label={pj ? 'Razão social *' : 'Nome completo *'}>{text('name', { autoFocus: true, maxLength: 150 })}</Field>
        <Field label={pj ? 'CNPJ' : 'CPF'}>
          {text('document', { placeholder: pj ? '00.000.000/0000-00' : '000.000.000-00', onBlur: e => set({ document: fmtDoc(e.target.value) }) })}
        </Field>
      </div>
      {pj
        ? <Field label="Nome fantasia">{text('tradeName', { maxLength: 150 })}</Field>
        : <div style={grid('1fr 2fr')}><Field label="Data de nascimento">
            <DateInput aria-label="Data de nascimento" style={inputStyle} value={form.birthDate ?? ''} onChange={v => set({ birthDate: v })} />
          </Field></div>}

      <h3 style={section}>Contato</h3>
      <div style={grid('1fr 1fr 1.4fr')}>
        <Field label="WhatsApp">{text('whatsapp', { inputMode: 'tel', placeholder: '(11) 90000-0000', onBlur: e => set({ whatsapp: fmtPhone(e.target.value) }) })}</Field>
        <Field label="Outro telefone">{text('phone', { inputMode: 'tel', onBlur: e => set({ phone: fmtPhone(e.target.value) }) })}</Field>
        <Field label="E-mail">{text('email', { type: 'email' })}</Field>
      </div>

      <h3 style={section}>Endereço e dados para NF-e</h3>
      <div style={grid('1fr 2.4fr .8fr')}>
        <Field label="CEP">{text('zipCode', { inputMode: 'numeric', placeholder: '00000-000', onChange: e => changeCep(e.target.value) })}</Field>
        <Field label="Logradouro">{text('street')}</Field>
        <Field label="Número">{text('number')}</Field>
      </div>
      {cepMsg && <p role="status" style={{ fontSize: 12, color: '#a15c00', margin: '-6px 0 12px' }}>{cepMsg}</p>}
      <div style={grid('1fr 1fr')}>
        <Field label="Complemento">{text('complement')}</Field>
        <Field label="Bairro">{text('district')}</Field>
      </div>
      <div style={grid('2fr .8fr 1.2fr')}>
        <Field label="Município">{text('city')}</Field>
        <Field label="UF">
          <select aria-label="UF" style={inputStyle} value={form.state ?? ''} onChange={e => set({ state: e.target.value })}>
            <option value="">—</option>{UFS.map(u => <option key={u}>{u}</option>)}
          </select>
        </Field>
        <Field label="Código IBGE (opcional)">{text('cityCode', { inputMode: 'numeric', maxLength: 7 })}</Field>
      </div>
      <div style={grid('1.4fr 1fr')}>
        <Field label="Situação no ICMS">
          <select aria-label="Situação no ICMS" style={inputStyle} value={form.ieIndicator} onChange={e => set({ ieIndicator: e.target.value })}>
            <option value="9">Não contribuinte (consumidor)</option>
            <option value="1">Contribuinte (com inscrição estadual)</option>
            <option value="2">Contribuinte isento de inscrição</option>
          </select>
        </Field>
        <Field label="Inscrição estadual">{text('stateRegistration', { disabled: form.ieIndicator === '2', maxLength: 20 })}</Field>
      </div>

      <Field label="Observações">{text('notes', { maxLength: 500 })}</Field>

      {!customer && open.length > 0 && (
        <>
          <h3 style={section}>Programas de fidelidade</h3>
          <div style={{ marginBottom: 14 }}><ProgramChecks programs={open} selected={programIds} onChange={setProgramIds} /></div>
        </>
      )}
      {customer && (
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, marginBottom: 14, cursor: 'pointer' }}>
          <input type="checkbox" checked={form.active !== false} onChange={e => set({ active: e.target.checked })} />
          Cadastro ativo (inativo não aparece na busca do Caixa)
        </label>
      )}

      {err && <p role="alert" style={{ color: BRAND.red, fontSize: 13, margin: '0 0 12px' }}>{err}</p>}
      <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
        <Btn variant="ghost" onClick={onClose}>Cancelar</Btn>
        <Btn onClick={save} disabled={saving}>{saving ? 'Salvando...' : 'Salvar'}</Btn>
      </div>
    </ModalShell>
  );
}

function ProgramChecks({ programs, selected, onChange }: { programs: LoyaltyProgramRow[]; selected: string[]; onChange: (ids: string[]) => void }) {
  return (
    <>
      {programs.map(p => (
        <label key={p.id} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 14, padding: '4px 0', cursor: 'pointer', color: BRAND.navy }}>
          <input type="checkbox" checked={selected.includes(p.id)}
            onChange={e => onChange(e.target.checked ? [...selected, p.id] : selected.filter(i => i !== p.id))} />
          {p.name}{!p.active && ' (programa inativo)'}
        </label>
      ))}
    </>
  );
}

function LoyaltyModal({ customer, programs, onChanged, onClose }: {
  customer: CustomerRow; programs: LoyaltyProgramRow[]; onChanged: () => void; onClose: () => void;
}) {
  const [current, setCurrent] = useState(customer);
  const activeIds = current.enrollments.filter(e => e.active).map(e => e.program.id);
  const [selected, setSelected] = useState<string[]>(activeIds);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const dirty = selected.length !== activeIds.length || selected.some(i => !activeIds.includes(i));

  async function save() {
    setBusy(true); setErr('');
    try { setCurrent(await customersApi.setPrograms(current.id, selected)); onChanged(); }
    catch (e: any) { setErr(e.message); }
    finally { setBusy(false); }
  }

  return (
    <ModalShell title={`Fidelidade · ${current.name}`} width={620} onClose={onClose}>
      {programs.length === 0
        ? <p style={{ fontSize: 13, color: '#666' }}>Nenhum programa criado. Configure em Relacionamentos › Fidelidade.</p>
        : <ProgramChecks programs={programs.filter(p => p.active || activeIds.includes(p.id))} selected={selected} onChange={setSelected} />}
      {err && <p role="alert" style={{ color: BRAND.red, fontSize: 13 }}>{err}</p>}
      {dirty && (
        <div style={{ margin: '10px 0' }}>
          <Btn small onClick={save} disabled={busy}>{busy ? 'Salvando...' : 'Salvar participação'}</Btn>
          <span style={{ fontSize: 12, color: '#888', marginLeft: 10 }}>Sair de um programa guarda o saldo para uma volta futura.</span>
        </div>
      )}
      {current.enrollments.filter(e => e.active).map(e => <Statement key={e.id} enrollmentId={e.id} onChanged={onChanged} />)}
    </ModalShell>
  );
}

function Statement({ enrollmentId, onChanged }: { enrollmentId: string; onChanged: () => void }) {
  const [data, setData] = useState<EnrollmentDetail | null>(null);
  const [points, setPoints] = useState('');
  const [reason, setReason] = useState('');
  const [date, setDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { loyaltyApi.enrollment(enrollmentId).then(setData).catch((e: any) => setErr(e.message)); }, [enrollmentId]);

  async function run(fn: () => Promise<EnrollmentDetail>, after: () => void) {
    setBusy(true); setErr('');
    try { setData(await fn()); after(); onChanged(); }
    catch (e: any) { setErr(e.message); }
    finally { setBusy(false); }
  }

  if (!data) return err ? <p style={{ color: BRAND.red, fontSize: 13 }}>{err}</p> : null;
  return (
    <div style={{ borderTop: '1px solid #eee', marginTop: 16, paddingTop: 14, fontSize: 13 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 800, fontSize: 15, color: BRAND.navy, marginBottom: 10 }}>
        <span>{data.program.name}</span>{data.program.pointsEnabled && <span>{data.pointsBalance} pontos</span>}
      </div>
      {err && <p role="alert" style={{ color: BRAND.red }}>{err}</p>}

      {data.program.returnEnabled && (
        <div style={{ marginBottom: 14 }}>
          <div style={{ fontWeight: 700, color: '#666', marginBottom: 6 }}>Presenças</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
            {data.visits.length === 0 && <span style={{ color: '#999' }}>Nenhuma presença registrada</span>}
            {data.visits.map(v => (
              <span key={v.id} style={{ background: Number(v.benefitAmount) > 0 ? '#e5f7ea' : '#f1f3f5', borderRadius: 6, padding: '4px 8px' }}>
                {fmtDay(v.visitDate)}{Number(v.benefitAmount) > 0 && ` · usou ${fmtBRL(v.benefitAmount)}`}
                {!v.comandaId && (
                  <button aria-label={`Excluir presença de ${fmtDay(v.visitDate)}`} disabled={busy}
                    onClick={() => run(() => loyaltyApi.removeVisit(data.id, v.id), () => {})}
                    style={{ border: 'none', background: 'none', color: BRAND.red, cursor: 'pointer', marginLeft: 4 }}>✕</button>
                )}
              </span>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <DateInput aria-label="Data da presença" value={date} onChange={setDate} style={{ ...inputStyle, width: 160 }} />
            <Btn small variant="ghost" disabled={busy || !isIsoDate(date)} onClick={() => run(() => loyaltyApi.addVisit(data.id, date), () => setDate(''))}>Lançar presença</Btn>
          </div>
        </div>
      )}

      {data.program.pointsEnabled && (
        <>
          <div style={{ fontWeight: 700, color: '#666', marginBottom: 6 }}>Extrato de pontos</div>
          <div style={{ maxHeight: 200, overflowY: 'auto', marginBottom: 8 }}>
            {data.transactions.length === 0 && <span style={{ color: '#999' }}>Nenhuma movimentação</span>}
            {data.transactions.map(t => (
              <div key={t.id} style={{ display: 'flex', gap: 10, padding: '5px 0', borderBottom: '1px solid #f5f5f5' }}>
                <span style={{ color: '#999', whiteSpace: 'nowrap' }}>{fmtDate(t.createdAt)}</span>
                <span style={{ flex: 1 }}>{t.type === 'ADJUST' ? `Ajuste: ${t.description}` : t.description}</span>
                <b style={{ color: t.points > 0 ? '#1d8a3a' : BRAND.red }}>{t.points > 0 ? '+' : ''}{t.points}</b>
              </div>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input type="number" step="1" aria-label="Pontos do ajuste" placeholder="+100 ou -50" value={points}
              onChange={e => setPoints(e.target.value)} style={{ ...inputStyle, width: 120 }} />
            <input aria-label="Motivo do ajuste" placeholder="Motivo do ajuste" maxLength={200} value={reason}
              onChange={e => setReason(e.target.value)} style={{ ...inputStyle, flex: 1 }} />
            <Btn small variant="ghost" disabled={busy || !Number(points) || !reason.trim()}
              onClick={() => run(() => loyaltyApi.adjust(data.id, { points: Number(points), description: reason }), () => { setPoints(''); setReason(''); })}>
              Ajustar
            </Btn>
          </div>
        </>
      )}
    </div>
  );
}
