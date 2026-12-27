import { useState, useEffect, useCallback } from 'react';
import CurrencyInput from '@/components/CurrencyInput';
import { loyaltyApi, menuApi, LoyaltyProgramRow, LoyaltyProgramInput } from '@/services/api';
import { BRAND, Card, PageHeader, Btn, ModalShell, Field, inputStyle, fmtBRL, EmptyPlaceholder } from './shared';

const DIAS = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];

type MenuItem = { id: string; name: string; price: string | number };
type Category = { id: string; name: string };
type RewardForm = { key: number; id?: string; name: string; menuItemId: string; pointsCost: string; active: boolean };
type Form = {
  id?: string; name: string; description: string; active: boolean;
  returnEnabled: boolean; returnDayOfWeek: string; returnStartTime: string; returnMenuItemId: string;
  minEnabled: boolean; minConsumption: string; minCategoryIds: string[];
  pointsEnabled: boolean; pointsPerReal: string; cashbackEnabled: boolean;
  /** Quantos reais valem 100 pontos (mais fácil de pensar que o valor de 1 ponto). */
  cashbackPer100: string;
  rewards: RewardForm[];
};

let nextKey = 1;
const FORM_VAZIO: Form = {
  name: '', description: '', active: true,
  returnEnabled: false, returnDayOfWeek: '3', returnStartTime: '17:00', returnMenuItemId: '',
  minEnabled: false, minConsumption: '', minCategoryIds: [],
  pointsEnabled: true, pointsPerReal: '1', cashbackEnabled: false, cashbackPer100: '', rewards: [],
};
const num = (v: string | number) => String(Number(v)).replace('.', ',');

export default function Fidelidade() {
  const [programs, setPrograms] = useState<LoyaltyProgramRow[]>([]);
  const [items, setItems]       = useState<MenuItem[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState('');
  const [form, setForm] = useState<Form | null>(null);

  const load = useCallback(async () => {
    try { setPrograms(await loyaltyApi.programs()); setLoadErr(''); }
    catch (e: any) { setLoadErr(e.message); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => {
    load();
    menuApi.listAll().then((d: any) => setItems([...d].sort((a, b) => a.name.localeCompare(b.name)))).catch((e: any) => setLoadErr(e.message));
    menuApi.categories.list().then((d: any) => setCategories(d)).catch((e: any) => setLoadErr(e.message));
  }, [load]);

  /** Preenche com as regras do Dojo; o operador confere e salva. */
  function novoDojo() {
    const couvert = items.find(i => /couvert.*l[uú]dico/i.test(i.name));
    setForm({
      ...FORM_VAZIO, name: 'Dojo do Tabuleiro',
      description: 'Quem volta na quarta seguinte converte o Couvert Lúdico em consumação e acumula pontos.',
      returnEnabled: true, returnMenuItemId: couvert?.id ?? '',
    });
  }

  function editar(p: LoyaltyProgramRow) {
    setForm({
      id: p.id, name: p.name, description: p.description ?? '', active: p.active,
      returnEnabled: p.returnEnabled, returnDayOfWeek: String(p.returnDayOfWeek ?? 3),
      returnStartTime: p.returnStartTime ?? '17:00', returnMenuItemId: p.returnMenuItemId ?? '',
      minEnabled: p.returnMinConsumption != null,
      minConsumption: p.returnMinConsumption != null ? Number(p.returnMinConsumption).toFixed(2) : '',
      minCategoryIds: p.returnMinCategoryIds,
      pointsEnabled: p.pointsEnabled, pointsPerReal: String(Number(p.pointsPerReal)),
      cashbackEnabled: p.cashbackPointValue != null,
      cashbackPer100: p.cashbackPointValue != null ? (Number(p.cashbackPointValue) * 100).toFixed(2) : '',
      rewards: p.rewards.map(r => ({ key: nextKey++, id: r.id, name: r.name, menuItemId: r.menuItemId ?? '', pointsCost: String(r.pointsCost), active: r.active })),
    });
  }

  const categoryNames = (ids: string[]) => ids.length ? categories.filter(c => ids.includes(c.id)).map(c => c.name).join(', ') : 'consumo';
  const temDojo = programs.some(p => /dojo/i.test(p.name));
  return (
    <div>
      <PageHeader title="Fidelidade" subtitle="Programas de fidelidade da casa: regras, pontos e prêmios"
        action={<div style={{ display: 'flex', gap: 8 }}>
          {!loading && !temDojo && <Btn variant="secondary" onClick={novoDojo}>Criar Dojo do Tabuleiro</Btn>}
          <Btn onClick={() => setForm({ ...FORM_VAZIO })}>+ Novo Programa</Btn>
        </div>} />
      {loadErr && <p style={{ color: BRAND.red, fontSize: 13 }}>{loadErr}</p>}
      {loading ? <p style={{ color: '#aaa', fontSize: 13 }}>Carregando...</p> : programs.length === 0 && !loadErr ? (
        <EmptyPlaceholder icon="🥋" title="Nenhum programa de fidelidade" subtitle="Crie o primeiro e depois inscreva clientes em Cadastro de clientes" />
      ) : (
        <div style={{ display: 'grid', gap: 14 }}>
          {programs.map(p => (
            <Card key={p.id} style={{ opacity: p.active ? 1 : .6 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16 }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: 17, fontWeight: 800, color: BRAND.navy }}>{p.name}{!p.active && ' (inativo)'}</h2>
                  <p style={{ margin: '3px 0 0', fontSize: 13, color: '#777' }}>
                    {p._count.enrollments} {p._count.enrollments === 1 ? 'participante' : 'participantes'}{p.description && ` · ${p.description}`}
                  </p>
                </div>
                <Btn small variant="ghost" onClick={() => editar(p)}>Editar</Btn>
              </div>
              <ul style={{ margin: '12px 0 0', paddingLeft: 18, fontSize: 13, color: '#444', lineHeight: 1.7 }}>
                {p.returnEnabled && (
                  <li><b>Retorno semanal:</b> {DIAS[p.returnDayOfWeek ?? 0]} a partir das {p.returnStartTime}.{' '}
                    {p.returnMenuItem ? <>{p.returnMenuItem.name} ({fmtBRL(p.returnMenuItem.price)}) {p.returnMinConsumption != null
                      ? `isento a partir de ${fmtBRL(p.returnMinConsumption)} em ${categoryNames(p.returnMinCategoryIds)}` : 'vira consumação'} para quem veio na semana anterior.</>
                      : <span style={{ color: BRAND.red }}>Escolha o item convertido.</span>}</li>
                )}
                {p.pointsEnabled && <li><b>Pontos:</b> R$ 1 = {num(p.pointsPerReal)} {Number(p.pointsPerReal) === 1 ? 'ponto' : 'pontos'}</li>}
                {p.pointsEnabled && <li><b>Cashback:</b> {p.cashbackPointValue != null
                  ? `100 pontos = ${fmtBRL(Number(p.cashbackPointValue) * 100)}` : 'desligado'}</li>}
                {p.pointsEnabled && p.rewards.some(r => r.active) && (
                  <li><b>Prêmios:</b> {p.rewards.filter(r => r.active).map(r => `${r.name} (${r.pointsCost} pts)`).join(', ')}</li>
                )}
              </ul>
            </Card>
          ))}
        </div>
      )}
      {form && <ProgramModal initial={form} items={items} categories={categories} onClose={() => setForm(null)} onSaved={async () => { setForm(null); await load(); }} />}
    </div>
  );
}

const box: React.CSSProperties = { border: '1.5px solid #e3e7ec', borderRadius: 12, padding: '14px 16px', marginBottom: 14 };
const toggle: React.CSSProperties = { display: 'flex', gap: 8, alignItems: 'center', fontSize: 14, fontWeight: 800, color: BRAND.navy, cursor: 'pointer' };
const hint: React.CSSProperties = { margin: '4px 0 12px', fontSize: 12, color: '#777', lineHeight: 1.5 };

function ProgramModal({ initial, items, categories, onClose, onSaved }: { initial: Form; items: MenuItem[]; categories: Category[]; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState<Form>(initial);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const set = (patch: Partial<Form>) => setForm(f => ({ ...f, ...patch }));
  const setReward = (key: number, patch: Partial<RewardForm>) =>
    setForm(f => ({ ...f, rewards: f.rewards.map(r => r.key === key ? { ...r, ...patch } : r) }));
  const ptsPerReal = Number(form.pointsPerReal) || 0;
  const per100 = Number(form.cashbackPer100) || 0;
  const itemOptions = items.map(i => <option key={i.id} value={i.id}>{i.name} ({fmtBRL(i.price)})</option>);

  async function save() {
    if (form.pointsEnabled && form.cashbackEnabled && !(per100 > 0)) { setErr('Informe quantos reais valem 100 pontos.'); return; }
    if (form.returnEnabled && form.minEnabled && !(Number(form.minConsumption) > 0)) { setErr('Informe o valor do consumo mínimo.'); return; }
    setSaving(true); setErr('');
    const payload: LoyaltyProgramInput = {
      name: form.name, description: form.description, active: form.active,
      returnEnabled: form.returnEnabled, returnDayOfWeek: Number(form.returnDayOfWeek), returnStartTime: form.returnStartTime,
      returnMenuItemId: form.returnMenuItemId || null,
      returnMinConsumption: form.minEnabled ? Number(form.minConsumption) : null,
      // Categoria apagada depois de escolhida não volta para o servidor
      returnMinCategoryIds: form.minCategoryIds.filter(id => categories.some(c => c.id === id)),
      pointsEnabled: form.pointsEnabled, pointsPerReal: ptsPerReal,
      cashbackPointValue: form.cashbackEnabled ? Number((per100 / 100).toFixed(4)) : null,
      rewards: form.rewards.map(r => ({ id: r.id, name: r.name, menuItemId: r.menuItemId || null, pointsCost: Number(r.pointsCost), active: r.active })),
    };
    try {
      if (form.id) await loyaltyApi.updateProgram(form.id, payload);
      else await loyaltyApi.createProgram(payload);
      onSaved();
    } catch (e: any) { setErr(e.message); setSaving(false); }
  }

  return (
    <ModalShell title={form.id ? 'Editar Programa' : 'Novo Programa'} width={680} onClose={onClose}>
      <Field label="Nome do programa *"><input aria-label="Nome do programa" autoFocus style={inputStyle} maxLength={100} value={form.name} onChange={e => set({ name: e.target.value })} /></Field>
      <Field label="Descrição"><input aria-label="Descrição" style={inputStyle} maxLength={500} value={form.description} onChange={e => set({ description: e.target.value })} /></Field>

      <div style={box}>
        <label style={toggle}><input type="checkbox" checked={form.returnEnabled} onChange={e => set({ returnEnabled: e.target.checked })} />Retorno semanal</label>
        <p style={hint}>Quem veio no mesmo dia da semana anterior ganha o valor de um item: convertido em consumação ou, com consumo mínimo, isento. Se faltar uma semana, precisa vir uma vez para voltar a valer.</p>
        {form.returnEnabled && (<>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr .8fr 1.8fr', gap: 12 }}>
            <Field label="Dia">
              <select aria-label="Dia" style={inputStyle} value={form.returnDayOfWeek} onChange={e => set({ returnDayOfWeek: e.target.value })}>
                {DIAS.map((d, i) => <option key={d} value={i}>{d}</option>)}
              </select>
            </Field>
            <Field label="A partir das"><input aria-label="A partir das" type="time" style={inputStyle} value={form.returnStartTime} onChange={e => set({ returnStartTime: e.target.value })} /></Field>
            <Field label={form.minEnabled ? 'Item isento' : 'Item convertido em consumação'}>
              <select aria-label="Item do benefício" style={inputStyle} value={form.returnMenuItemId} onChange={e => set({ returnMenuItemId: e.target.value })}>
                <option value="">Selecione…</option>{itemOptions}
              </select>
            </Field>
          </div>
          <label style={{ ...toggle, fontSize: 13 }}><input type="checkbox" checked={form.minEnabled} onChange={e => set({ minEnabled: e.target.checked })} />Exigir consumo mínimo</label>
          {form.minEnabled && (
            <div style={{ marginTop: 10, fontSize: 13 }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                A partir de R$
                <CurrencyInput aria-label="Consumo mínimo" value={form.minConsumption} onChange={v => set({ minConsumption: v })} style={{ ...inputStyle, width: 100 }} />
                em consumo
              </div>
              <p style={{ ...hint, marginBottom: 8 }}>
                O item sai isento; se não estiver na comanda, é incluído no fechamento e o valor dele conta na gorjeta.
                Abaixo do mínimo ele é cobrado normalmente. O próprio item nunca conta para o mínimo.
              </p>
              <div style={{ fontWeight: 700, color: '#666', marginBottom: 6 }}>Categorias que contam (nenhuma marcada = todas)</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 16px' }}>
                {categories.map(c => (
                  <label key={c.id} style={{ display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer' }}>
                    <input type="checkbox" checked={form.minCategoryIds.includes(c.id)}
                      onChange={e => set({ minCategoryIds: e.target.checked ? [...form.minCategoryIds, c.id] : form.minCategoryIds.filter(i => i !== c.id) })} />
                    {c.name}
                  </label>
                ))}
              </div>
            </div>
          )}
        </>)}
      </div>

      <div style={box}>
        <label style={toggle}><input type="checkbox" checked={form.pointsEnabled} onChange={e => set({ pointsEnabled: e.target.checked })} />Pontos</label>
        <p style={hint}>Ganhos sobre o consumo pago, sem taxa de serviço e sem descontos. Os pontos entram no saldo quando a conta fecha.</p>
        {form.pointsEnabled && (
          <>
            <Field label="Pontos para cada R$ 1 consumido">
              <input aria-label="Pontos por real" type="number" min="0" step="0.1" style={{ ...inputStyle, width: 120 }} value={form.pointsPerReal} onChange={e => set({ pointsPerReal: e.target.value })} />
            </Field>

            <label style={{ ...toggle, fontSize: 13 }}><input type="checkbox" checked={form.cashbackEnabled} onChange={e => set({ cashbackEnabled: e.target.checked })} />Usar pontos como cashback</label>
            {form.cashbackEnabled && (
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, margin: '10px 0 0' }}>
                100 pontos = R$
                <CurrencyInput aria-label="Valor de 100 pontos" value={form.cashbackPer100} onChange={v => set({ cashbackPer100: v })} style={{ ...inputStyle, width: 100 }} />
                {per100 > 0 && ptsPerReal > 0 && (
                  <span style={{ color: per100 * ptsPerReal > 20 ? BRAND.red : '#777' }}>devolve {num((per100 * ptsPerReal).toFixed(2))}% do consumo</span>
                )}
              </div>
            )}

            <div style={{ fontSize: 13, fontWeight: 800, color: BRAND.navy, margin: '18px 0 8px' }}>Prêmios trocados por pontos</div>
            {form.rewards.map(r => (
              <div key={r.key} style={{ display: 'grid', gridTemplateColumns: '1.5fr 1.4fr .7fr auto auto', gap: 8, alignItems: 'center', marginBottom: 8 }}>
                <select aria-label="Tipo de prêmio" style={inputStyle} value={r.menuItemId}
                  onChange={e => setReward(r.key, { menuItemId: e.target.value, name: items.find(i => i.id === e.target.value)?.name ?? r.name })}>
                  <option value="">Brinde da casa</option>{itemOptions}
                </select>
                <input aria-label="Nome do prêmio" placeholder="Nome do prêmio" maxLength={120} style={inputStyle} value={r.name} onChange={e => setReward(r.key, { name: e.target.value })} />
                <input aria-label="Custo em pontos" type="number" min="1" step="1" placeholder="Pontos" style={inputStyle} value={r.pointsCost} onChange={e => setReward(r.key, { pointsCost: e.target.value })} />
                <label style={{ fontSize: 12, display: 'flex', gap: 4, alignItems: 'center' }}><input type="checkbox" checked={r.active} onChange={e => setReward(r.key, { active: e.target.checked })} />Ativo</label>
                <button aria-label={`Remover prêmio ${r.name}`} onClick={() => set({ rewards: form.rewards.filter(x => x.key !== r.key) })}
                  style={{ border: 'none', background: 'none', color: BRAND.red, cursor: 'pointer', fontSize: 16 }}>✕</button>
              </div>
            ))}
            <Btn small variant="ghost" onClick={() => set({ rewards: [...form.rewards, { key: nextKey++, name: '', menuItemId: '', pointsCost: '', active: true }] })}>+ Adicionar prêmio</Btn>
          </>
        )}
      </div>

      <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, marginBottom: 14, cursor: 'pointer' }}>
        <input type="checkbox" checked={form.active} onChange={e => set({ active: e.target.checked })} />Programa ativo
      </label>
      {err && <p role="alert" style={{ color: BRAND.red, fontSize: 13, margin: '0 0 12px' }}>{err}</p>}
      <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
        <Btn variant="ghost" onClick={onClose}>Cancelar</Btn>
        <Btn onClick={save} disabled={saving}>{saving ? 'Salvando...' : 'Salvar'}</Btn>
      </div>
    </ModalShell>
  );
}
