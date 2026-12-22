import { useState, useEffect, useCallback } from 'react';
import { menuApi } from '@/services/api';
import { BRAND, Card, Btn } from './shared';

// Modelos de cardápio (aba de Admin › Cardápio › Categorias): conjuntos salvos de categorias visíveis
// no cardápio digital. Aplicar grava a visibilidade de todas as categorias; o Caixa não é afetado.
// O modelo 'default' (todas as categorias) é fixo: só pode ser aplicado.

type Template = { id:string; name:string; isDefault:boolean; visibleCategoryIds:string[] };
type Category = { id:string; name:string; showInDigitalMenu?:boolean };
type Form = { id?:string; name:string; visible:Set<string> };

const sameSet = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every(x => b.has(x));

export default function ModelosCardapio() {
  const [templates, setTemplates]   = useState<Template[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading]       = useState(true);
  const [form, setForm]             = useState<Form | null>(null);
  const [saving, setSaving]         = useState(false);
  const [busyId, setBusyId]         = useState<string | null>(null);
  const [err, setErr]               = useState('');
  const [msg, setMsg]               = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [t, c] = await Promise.all([menuApi.templates.list(), menuApi.categories.list()]);
      setTemplates(t as unknown as Template[]);
      setCategories(c as unknown as Category[]);
    } catch (e:any) { setErr(e.message); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load]);

  const currentVisible = new Set(categories.filter(c => c.showInDigitalMenu !== false).map(c => c.id));

  async function apply(t: Template) {
    const hidden = categories.filter(c => !t.visibleCategoryIds.includes(c.id)).map(c => c.name);
    const detail = hidden.length ? `\n\nFicarão ocultas no cardápio digital: ${hidden.join(', ')}.` : '\n\nTodas as categorias ficarão visíveis.';
    if (!confirm(`Aplicar o modelo "${t.name}"?${detail}\n\nO Caixa continua mostrando todas as categorias.`)) return;
    setBusyId(t.id); setErr(''); setMsg('');
    try {
      await menuApi.templates.apply(t.id);
      await load();
      setMsg(`✓ Modelo "${t.name}" aplicado. O cardápio digital atualiza em alguns minutos.`);
    } catch (e:any) { setErr(e.message); }
    finally { setBusyId(null); }
  }

  async function remove(t: Template) {
    if (!confirm(`Excluir o modelo "${t.name}"? As categorias não mudam.`)) return;
    setBusyId(t.id); setErr(''); setMsg('');
    try { await menuApi.templates.remove(t.id); await load(); }
    catch (e:any) { setErr(e.message); }
    finally { setBusyId(null); }
  }

  async function save() {
    if (!form) return;
    if (!form.name.trim()) { setErr('Informe o nome do modelo.'); return; }
    setSaving(true); setErr('');
    try {
      const dto = { name: form.name.trim(), visibleCategoryIds: [...form.visible] };
      if (form.id) await menuApi.templates.update(form.id, dto);
      else         await menuApi.templates.create(dto);
      setForm(null); await load();
    } catch (e:any) { setErr(e.message); }
    finally { setSaving(false); }
  }

  function toggle(id: string) {
    if (!form) return;
    const next = new Set(form.visible);
    next.has(id) ? next.delete(id) : next.add(id);
    setForm({ ...form, visible: next });
  }

  if (loading) return <p style={{ color:'#aaa', fontSize:13 }}>Carregando...</p>;

  return (
    <div>
      <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', gap:12, marginBottom:16, flexWrap:'wrap' }}>
        <p style={{ margin:0, fontSize:13, color:'#888', maxWidth:560 }}>
          Cada modelo guarda quais categorias aparecem no cardápio digital (ex: Almoço, Jantar, Evento).
          Ao aplicar, as categorias do modelo ficam visíveis e as demais, ocultas. O Caixa não muda.
        </p>
        {/* Novo modelo já vem com a situação atual marcada — basta ajustar */}
        <Btn onClick={() => { setErr(''); setForm({ name:'', visible: new Set(currentVisible) }); }}>+ Novo Modelo</Btn>
      </div>

      {err && !form && <p style={{ color:BRAND.red, fontSize:13, margin:'0 0 12px' }}>{err}</p>}
      {msg && <p style={{ color:BRAND.green, fontSize:13, fontWeight:700, margin:'0 0 12px' }}>{msg}</p>}

      <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fill, minmax(280px, 1fr))', gap:14 }}>
        {templates.map(t => {
          const inUse  = sameSet(new Set(t.visibleCategoryIds), currentVisible);
          const hidden = categories.filter(c => !t.visibleCategoryIds.includes(c.id));
          return (
            <Card key={t.id} style={{ border: inUse ? `2px solid ${BRAND.green}` : undefined }}>
              <div style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-start', gap:8, marginBottom:6 }}>
                <div style={{ fontWeight:800, fontSize:15, color:BRAND.navy }}>{t.name}</div>
                {inUse && (
                  <span style={{ fontSize:11, fontWeight:800, color:'#fff', background:BRAND.green,
                    borderRadius:999, padding:'3px 9px', whiteSpace:'nowrap' }}>Em uso</span>
                )}
              </div>
              <div style={{ fontSize:12, color:'#888', marginBottom:4 }}>
                {t.visibleCategoryIds.length} de {categories.length} categorias visíveis
              </div>
              <div style={{ fontSize:12, color:'#aaa', minHeight:18, marginBottom:14 }}>
                {hidden.length ? <>Ocultas: {hidden.map(c => c.name).join(', ')}</> : 'Nenhuma categoria oculta'}
              </div>
              <div style={{ display:'flex', gap:8, flexWrap:'wrap' }}>
                <Btn small onClick={() => apply(t)} disabled={busyId === t.id}>
                  {busyId === t.id ? 'Aplicando...' : 'Aplicar'}
                </Btn>
                {!t.isDefault && (
                  <>
                    <Btn small variant="ghost" disabled={busyId === t.id}
                      onClick={() => { setErr(''); setForm({ id:t.id, name:t.name, visible:new Set(t.visibleCategoryIds) }); }}>
                      Editar
                    </Btn>
                    <Btn small variant="danger" disabled={busyId === t.id} onClick={() => remove(t)}>Excluir</Btn>
                  </>
                )}
              </div>
            </Card>
          );
        })}
      </div>

      {form && (
        <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,.55)', zIndex:200,
          display:'flex', alignItems:'flex-start', justifyContent:'center', overflowY:'auto', padding:'24px 0' }}>
          <div style={{ background:'#fff', borderRadius:16, padding:32, width:460, maxWidth:'90vw',
            boxShadow:'0 20px 60px rgba(0,0,0,.25)', margin:'auto 0' }}>
            <h2 style={{ margin:'0 0 20px', fontSize:18, fontWeight:900, color:BRAND.navy }}>
              {form.id ? 'Editar Modelo' : 'Novo Modelo de Cardápio'}
            </h2>
            <div style={{ marginBottom:16 }}>
              <label style={{ display:'block', fontSize:12, fontWeight:700, color:'#666', marginBottom:5 }}>Nome</label>
              <input value={form.name} maxLength={60} placeholder="Ex: Almoço" autoFocus
                onChange={e => setForm({ ...form, name:e.target.value })}
                style={{ width:'100%', boxSizing:'border-box', border:'1.5px solid #dde', borderRadius:8,
                  padding:'10px 12px', fontSize:14, outline:'none', fontFamily:'inherit' }} />
            </div>
            <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:6 }}>
              <span style={{ fontSize:12, fontWeight:700, color:'#666' }}>
                Categorias visíveis no cardápio digital ({form.visible.size}/{categories.length})
              </span>
              <span style={{ display:'flex', gap:10, fontSize:12 }}>
                <a style={{ cursor:'pointer', color:BRAND.orange, fontWeight:700 }}
                  onClick={() => setForm({ ...form, visible:new Set(categories.map(c => c.id)) })}>Marcar todas</a>
                <a style={{ cursor:'pointer', color:'#999', fontWeight:700 }}
                  onClick={() => setForm({ ...form, visible:new Set() })}>Desmarcar todas</a>
              </span>
            </div>
            <div style={{ border:'1.5px solid #eef', borderRadius:8, maxHeight:320, overflowY:'auto', marginBottom:14 }}>
              {categories.length === 0 && <p style={{ margin:0, padding:16, fontSize:13, color:'#ccc' }}>Nenhuma categoria cadastrada</p>}
              {categories.map(c => (
                <label key={c.id} style={{ display:'flex', alignItems:'center', gap:10, padding:'9px 12px',
                  borderBottom:'1px solid #f5f5f5', fontSize:13, color:'#444', cursor:'pointer' }}>
                  <input type="checkbox" checked={form.visible.has(c.id)} onChange={() => toggle(c.id)} />
                  {c.name}
                </label>
              ))}
            </div>
            {err && <p style={{ color:BRAND.red, fontSize:13, margin:'0 0 12px' }}>{err}</p>}
            <div style={{ display:'flex', gap:10, justifyContent:'flex-end' }}>
              <Btn variant="ghost" onClick={() => { setForm(null); setErr(''); }}>Cancelar</Btn>
              <Btn onClick={save} disabled={saving}>{saving ? 'Salvando...' : 'Salvar'}</Btn>
            </div>
            <p style={{ margin:'12px 0 0', fontSize:12, color:'#aaa' }}>
              Salvar não muda o cardápio — use “Aplicar” no modelo. Categorias criadas depois ficam fora dos modelos
              até você editá-los (exceto no modelo padrão, que sempre inclui todas).
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
