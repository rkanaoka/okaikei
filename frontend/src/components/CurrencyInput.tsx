import React from 'react';

const MAX_DIGITS = 11; // até 999.999.999,99

/**
 * Máscara de centavos (padrão de PDV): os dígitos entram pela direita e as 2 casas
 * decimais são automáticas — digitar 1234 resulta em 12,34. Devolve o valor no formato
 * usado pelo resto do app ("12.34", com ponto), ou '' se não houver dígitos.
 * Qualquer caractere que não seja dígito é ignorado (inclusive '-': nunca há negativo).
 */
export function sanitizeCurrencyInput(raw: string): string {
  const digits = raw.replace(/\D/g, '').replace(/^0+/, '').slice(0, MAX_DIGITS);
  if (!digits) return '';
  return (Number(digits) / 100).toFixed(2);
}

/** "1234.5" → "1.234,50" (exibição). Vazio/ inválido → ''. */
export function formatCurrencyDisplay(value: string): string {
  if (value === '' || value === null || value === undefined) return '';
  const n = Number(String(value).replace(',', '.'));
  if (!Number.isFinite(n)) return '';
  return n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

interface CurrencyInputProps {
  value: string;
  onChange: (value: string) => void;
  style?: React.CSSProperties;
  placeholder?: string;
  autoFocus?: boolean;
  disabled?: boolean;
  id?: string;
  'aria-label'?: string;
}

// Campo de valor em R$: máscara de centavos (1234 → 12,34), seleciona tudo ao focar
// (para sobrescrever digitando) e mantém o cursor no fim. O valor no estado
// (`value`/`onChange`) é sempre string com '.' e 2 casas ("12.34"), pronto para Number().
export default function CurrencyInput({ value, onChange, style, placeholder, autoFocus, disabled, id, ...rest }: CurrencyInputProps) {
  return (
    <input
      id={id}
      type="text"
      inputMode="numeric"
      autoComplete="off"
      value={formatCurrencyDisplay(value)}
      disabled={disabled}
      autoFocus={autoFocus}
      placeholder={placeholder ?? '0,00'}
      aria-label={rest['aria-label']}
      onFocus={(e) => e.target.select()}
      onChange={(e) => {
        onChange(sanitizeCurrencyInput(e.target.value));
        // Na máscara de centavos o cursor sempre fica no fim (os dígitos entram pela direita)
        const el = e.target;
        requestAnimationFrame(() => { const end = el.value.length; el.setSelectionRange(end, end); });
      }}
      style={style}
    />
  );
}
