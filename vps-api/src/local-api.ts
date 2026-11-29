import axios from 'axios';
import { config } from './config';
import { MenuData } from './cache';

const localApi = axios.create({
  baseURL: config.localBackendUrl,
  headers: {
    'x-api-key': config.localApiKey,
    'Content-Type': 'application/json',
  },
  timeout: 10_000,
});

export async function fetchMenu(): Promise<MenuData> {
  const response = await localApi.get<MenuData>('/cardapio/menu');
  return response.data;
}

/** Foto de um item (binário). null = item sem foto/removido (404 no restaurante). */
export async function fetchImage(id: string, size: 'sm' | 'lg'): Promise<{ contentType: string; body: Buffer } | null> {
  const response = await localApi.get<ArrayBuffer>(`/cardapio/images/${encodeURIComponent(id)}`, {
    params: { size },
    responseType: 'arraybuffer',
    timeout: 15_000,
    validateStatus: (s) => (s >= 200 && s < 300) || s === 404,
  });
  if (response.status === 404) return null;
  return {
    contentType: String(response.headers['content-type'] ?? 'image/webp'),
    body: Buffer.from(response.data),
  };
}

export interface PedidoItem {
  menuItemId: number | string;
  qty: number;
  notes?: string;
  selectedOptionIds?: string[];
}

export interface CreatePedidoBody {
  customerName: string;
  /** Código de acesso temporário da mesa (gerado na leitura do QR). */
  tableToken?: string;
  tableId?: string;
  tableNumber?: number | string;
  items: PedidoItem[];
}

export interface PedidoResponse {
  token: string;
  customerName: string;
  tableNumber: number | string;
  status: string;
  items: PedidoItem[];
  total: number;
  [key: string]: unknown;
}

export interface AddItemsBody {
  items: PedidoItem[];
}

export interface AddItemsResponse {
  token: string;
  items: PedidoItem[];
  [key: string]: unknown;
}

/** Troca o código do QR permanente da mesa por um código de acesso temporário. */
export async function createMesaAccess(qrToken: string): Promise<{ code: string; label: string; expiresAt: string }> {
  const response = await localApi.post<{ code: string; label: string; expiresAt: string }>('/cardapio/mesa/acesso', { qrToken });
  return response.data;
}

export async function createPedido(body: CreatePedidoBody): Promise<PedidoResponse> {
  const response = await localApi.post<PedidoResponse>('/cardapio/pedido', body);
  return response.data;
}

export async function getComanda(token: string): Promise<PedidoResponse> {
  const response = await localApi.get<PedidoResponse>(`/cardapio/comanda/${token}`);
  return response.data;
}

export async function addPedidoItems(token: string, body: AddItemsBody): Promise<AddItemsResponse> {
  const response = await localApi.post<AddItemsResponse>(`/cardapio/comanda/${token}/items`, body);
  return response.data;
}
