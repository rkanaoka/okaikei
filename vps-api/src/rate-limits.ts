/**
 * Limite de requisições por minuto, por IP e por rota (cada rota tem seu próprio contador).
 *
 * Os celulares no Wi-Fi do restaurante saem todos pelo MESMO IP: os números precisam caber
 * o salão cheio, não uma pessoa só.
 *
 * Declare o limite nas opções da rota: `app.get(url, { config: limits.menu }, handler)`.
 * NÃO use um hook `onRoute` para isso: o do plugin roda antes e não enxerga a config,
 * então o limite é ignorado em silêncio.
 */
const perMinute = (max: number) => ({ rateLimit: { max, timeWindow: '1 minute' } });

export const limits = {
  /** Cardápio: servido do cache da VPS. */
  menu: perMinute(300),
  /** Leitura do QR Code da mesa. */
  mesaAcesso: perMinute(60),
  /** Criar pedido / adicionar itens: grava no restaurante e imprime. */
  pedido: perMinute(30),
  /** Acompanhar a comanda: cada celular consulta 4x por minuto (~150 aparelhos). */
  comanda: perMinute(600),
  /** Status do pagamento: até 20x por minuto por celular (~15 pagando ao mesmo tempo). */
  pagamento: perMinute(300),
  cancelarPagamento: perMinute(60),
};
