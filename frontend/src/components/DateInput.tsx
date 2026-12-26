/**
 * Data digitada como dd/mm/aaaa (o <input type="date"> segue o idioma do navegador, não o da casa).
 * `value`/`onChange` usam ISO (aaaa-mm-dd) quando a data é válida; enquanto está incompleta ou inválida,
 * passam o texto digitado — quem usa confere com `isIsoDate` antes de salvar.
 */
const ISO = /^\d{4}-\d{2}-\d{2}$/;

export const isIsoDate = (v: string) => ISO.test(v);

function parse(text: string): string {
  const d = text.replace(/\D/g, '').slice(0, 8);
  const masked = [d.slice(0, 2), d.slice(2, 4), d.slice(4)].filter(Boolean).join('/');
  if (d.length < 8) return masked;
  const iso = `${d.slice(4)}-${d.slice(2, 4)}-${d.slice(0, 2)}`;
  const date = new Date(`${iso}T00:00:00Z`);
  // 31/02 vira 03/03 no Date: só vale se voltar igual
  const real = !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === iso;
  return real && Number(d.slice(4)) >= 1900 ? iso : masked;
}

type Props = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'> & {
  value: string; onChange: (v: string) => void;
};

export default function DateInput({ value, onChange, ...props }: Props) {
  return (
    <input inputMode="numeric" autoComplete="off" placeholder="dd/mm/aaaa" maxLength={10} {...props} type="text"
      value={isIsoDate(value) ? value.split('-').reverse().join('/') : value}
      onChange={e => onChange(parse(e.target.value))} />
  );
}
