import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { uuidv7 } from 'uuidv7';
import { CUSTOMER_REPOSITORY_PORT, CustomerRepositoryPort } from '@/modules/relacionamentos/domain/repositories/customer-repository.port';
import { cleanTaxId, isValidCnpj, isValidCpf } from '@/modules/relacionamentos/domain/value-objects/tax-id';

const UFS = ['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'];

/** Campos de texto livre e o tamanho máximo de cada um. */
const TEXT_FIELDS: Record<string, [label: string, max: number]> = {
  tradeName: ['Nome fantasia', 150], stateRegistration: ['Inscrição estadual', 20],
  street: ['Logradouro', 150], number: ['Número', 20], complement: ['Complemento', 100],
  district: ['Bairro', 100], city: ['Município', 100], notes: ['Observações', 500],
};

const digits = (v: unknown) => String(v ?? '').replace(/\D/g, '');

/** DDD + número, sem o 55. Vazio → null. */
function normalizePhone(v: unknown, label: string): string | null {
  let d = digits(v);
  if (!d) return null;
  if (d.length > 11 && d.startsWith('55')) d = d.slice(2);
  if (!/^[1-9]\d{9,10}$/.test(d)) throw new BadRequestException(`${label} inválido: informe DDD e número`);
  return d;
}

@Injectable()
export class CustomersService {
  constructor(@Inject(CUSTOMER_REPOSITORY_PORT) private readonly repo: CustomerRepositoryPort) {}

  async list() {
    return (await this.repo.findAll()).map((c) => this.present(c));
  }

  async get(id: string) {
    const c = await this.repo.findById(id);
    if (!c) throw new NotFoundException('Cliente não encontrado');
    return this.present(c);
  }

  async create(dto: Record<string, any>) {
    const data = this.normalize(dto ?? {}, null);
    await this.assertDocumentFree(data.document, null);
    return this.present(await this.repo.create({ id: uuidv7(), ...data }));
  }

  async update(id: string, dto: Record<string, any>) {
    const current = await this.get(id);
    const data = this.normalize(dto ?? {}, current);
    await this.assertDocumentFree(data.document, id);
    return this.present(await this.repo.update(id, data));
  }

  /**
   * Busca do Caixa. A tela não tem login, então a resposta só traz o necessário para reconhecer a pessoa:
   * telefone e documento saem mascarados e nome exige ao menos 3 letras.
   */
  async identify(query: unknown) {
    const raw = String(query ?? '').trim();
    const letters = raw.replace(/[^\p{L}]/gu, '');
    const doc = cleanTaxId(raw);
    const isDocument = isValidCpf(doc) || isValidCnpj(doc);
    if (!isDocument && !letters && digits(raw).length < 10) {
      throw new BadRequestException('Digite o CPF ou o WhatsApp completo (com DDD), ou parte do nome');
    }
    if (!isDocument && letters && letters.length < 3) throw new BadRequestException('Digite ao menos 3 letras do nome');

    let phone = digits(raw);
    if (phone.length > 11 && phone.startsWith('55')) phone = phone.slice(2);
    const found = await this.repo.search(
      letters && !isDocument ? { name: raw } : { document: isDocument ? doc : undefined, phone: phone || undefined }, 8);
    return found.map((c) => ({
      id: c.id, name: c.name,
      whatsapp: c.whatsapp ? `(${c.whatsapp.slice(0, 2)}) •••••-${c.whatsapp.slice(-4)}` : null,
      document: c.document ? `•••${c.document.slice(-4)}` : null,
      programs: (c.enrollments ?? []).filter((e: any) => e.active && e.program.active).map((e: any) => e.program.name),
    }));
  }

  private async assertDocumentFree(document: string | null, exceptId: string | null) {
    if (!document) return;
    const other = await this.repo.findByDocument(document);
    if (other && other.id !== exceptId) throw new ConflictException(`CPF/CNPJ já cadastrado para ${other.name}`);
  }

  /** Valida e normaliza. Campo ausente na edição mantém o valor atual. */
  private normalize(dto: Record<string, any>, current: Record<string, any> | null) {
    const v = (k: string) => (dto[k] !== undefined ? dto[k] : current?.[k]);
    const data: Record<string, any> = {};

    data.personType = v('personType') === 'PJ' ? 'PJ' : 'PF';
    data.name = String(v('name') ?? '').trim();
    if (!data.name) throw new BadRequestException(data.personType === 'PJ' ? 'Informe a razão social' : 'Informe o nome do cliente');
    if (data.name.length > 150) throw new BadRequestException('Nome: máximo de 150 caracteres');

    data.document = cleanTaxId(v('document')) || null;
    if (data.document && data.personType === 'PF' && !isValidCpf(data.document)) throw new BadRequestException('CPF inválido');
    if (data.document && data.personType === 'PJ' && !isValidCnpj(data.document)) throw new BadRequestException('CNPJ inválido');

    for (const [key, [label, max]] of Object.entries(TEXT_FIELDS)) {
      const text = String(v(key) ?? '').trim();
      if (text.length > max) throw new BadRequestException(`${label}: máximo de ${max} caracteres`);
      data[key] = text || null;
    }

    data.ieIndicator = ['1', '2', '9'].includes(String(v('ieIndicator'))) ? String(v('ieIndicator')) : '9';
    if (data.ieIndicator === '1' && !data.stateRegistration) throw new BadRequestException('Contribuinte de ICMS precisa da inscrição estadual');
    if (data.ieIndicator === '2') data.stateRegistration = null;

    data.whatsapp = normalizePhone(v('whatsapp'), 'WhatsApp');
    data.phone = normalizePhone(v('phone'), 'Telefone');
    data.email = String(v('email') ?? '').trim().toLowerCase() || null;
    if (data.email && (data.email.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email))) throw new BadRequestException('E-mail inválido');

    data.zipCode = digits(v('zipCode')) || null;
    if (data.zipCode && data.zipCode.length !== 8) throw new BadRequestException('CEP inválido');
    data.cityCode = digits(v('cityCode')) || null;
    if (data.cityCode && data.cityCode.length !== 7) throw new BadRequestException('Código IBGE do município tem 7 dígitos');
    data.state = String(v('state') ?? '').trim().toUpperCase() || null;
    if (data.state && !UFS.includes(data.state)) throw new BadRequestException('UF inválida');

    const birth = v('birthDate');
    data.birthDate = birth ? new Date(`${String(birth instanceof Date ? birth.toISOString() : birth).slice(0, 10)}T00:00:00Z`) : null;
    if (data.birthDate && (Number.isNaN(data.birthDate.getTime()) || data.birthDate > new Date())) throw new BadRequestException('Data de nascimento inválida');

    data.active = v('active') !== false;
    return data;
  }

  private present(c: any) {
    return {
      ...c,
      birthDate: c.birthDate ? new Date(c.birthDate).toISOString().slice(0, 10) : null,
      nfeMissing: this.nfeMissing(c),
    };
  }

  /** O que ainda falta para o cliente ser destinatário de uma NF-e. */
  private nfeMissing(c: any): string[] {
    const required: Array<[string, string]> = [
      ['document', c.personType === 'PJ' ? 'CNPJ' : 'CPF'], ['zipCode', 'CEP'], ['street', 'logradouro'], ['number', 'número'],
      ['district', 'bairro'], ['city', 'município'], ['state', 'UF'],
    ];
    return required.filter(([k]) => !c[k]).map(([, label]) => label);
  }
}
