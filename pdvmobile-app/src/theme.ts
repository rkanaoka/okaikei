// Mesmos design tokens do cardapio-app — baseados na referência "Restaurant Menu UI" (Figma):
// coral como cor de ação, fundo claro com brilho pêssego no topo, cards brancos
// arredondados, fotos circulares com sombra suave e tipografia Poppins.
import type React from 'react';

export const C = {
  primary: '#FF7247',
  primaryDark: '#F25A2C',
  primarySoft: '#FFEDE6',
  bg: '#F7F7F7',
  surface: '#FFFFFF',
  text: '#1F1F1F',
  textMuted: '#8C8C8C',
  border: '#EFEFEF',
  star: '#FFB800',
  success: '#22A45D',
  danger: '#E5484D',
};

export const FONT = "'Poppins', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";

export const SHADOW = {
  card: '0 6px 20px rgba(31,31,31,0.06)',
  image: '0 10px 24px rgba(255,114,71,0.22)',
  button: '0 8px 20px rgba(255,114,71,0.35)',
  floating: '0 -6px 24px rgba(31,31,31,0.08)',
};

export const RADIUS = { sm: 10, md: 16, lg: 22, pill: 999 };

/** Largura máxima do conteúdo: celular em coluna única, tablet em grade/duas colunas. */
export const APP_MAX_WIDTH = 1080;
/** A partir desta largura usamos o layout de tablet. */
export const WIDE_BREAKPOINT = 760;

/** Brilho pêssego no canto superior direito, presente em todas as telas da referência. */
export const PAGE_BACKGROUND = `radial-gradient(120% 60% at 100% 0%, rgba(255,114,71,0.16) 0%, rgba(255,114,71,0) 60%), ${C.bg}`;

export function formatPrice(value: number): string {
  return Number(value).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export const iconButton: React.CSSProperties = {
  width: 42,
  height: 42,
  borderRadius: 12,
  background: C.surface,
  border: 'none',
  boxShadow: SHADOW.card,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  color: C.text,
  cursor: 'pointer',
  flexShrink: 0,
  position: 'relative',
};

export const money = (v: number) => formatPrice(Math.round((Number(v) || 0) * 100) / 100);
