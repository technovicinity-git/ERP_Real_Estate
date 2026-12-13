// SSLCommerz adapter (v4; 08-MODULES/reports-bd-payments.md C "Gateway adapter pattern"): starts a
// hosted payment session, asks the Order Validation API about a payment (the IPN body and the
// browser's return are never trusted on their own) and queries a transaction by id (status
// checks, "Test connection"). Endpoints per the SSLCommerz developer docs (v4): sandbox
// sandbox.sslcommerz.com, live securepay.sslcommerz.com. `fetch` is injectable for tests.
import type { GatewayValidation } from './rules.js';

export type FetchLike = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

export interface SessionInput {
  amount: string;
  tranId: string;
  successUrl: string;
  failUrl: string;
  cancelUrl: string;
  ipnUrl: string;
  customer: { name: string; email: string; phone: string; address: string; city: string };
  productName: string;
  /** Returned unchanged in the IPN and validation (value_a..value_d). */
  values?: { a?: string; b?: string };
}

export interface GatewayAnswer extends GatewayValidation {
  valId: string | null;
  bankTranId: string | null;
  cardType: string | null;
  cardBrand: string | null;
  storeAmount: string | null;
  riskTitle: string | null;
  tranDate: string | null;
  raw: Record<string, unknown>;
}

/** The adapter every gateway implements (bKash, Nagad… later). */
export interface PaymentGatewayAdapter {
  readonly key: string;
  createSession(input: SessionInput): Promise<{ redirectUrl: string; sessionKey: string | null }>;
  validate(valId: string): Promise<GatewayAnswer>;
  /** The attempts of a tran_id; `connected` false = the store id / password were refused. */
  query(tranId: string): Promise<{ connected: boolean; message: string; found: GatewayAnswer[] }>;
}

export class GatewayError extends Error {
  constructor(
    message: string,
    readonly code: 'unreachable' | 'refused' | 'bad_answer',
  ) {
    super(message);
  }
}

const HOSTS = {
  sandbox: 'https://sandbox.sslcommerz.com',
  live: 'https://securepay.sslcommerz.com',
} as const;

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const num = (v: unknown) => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};
/** The validation answer's fields we use. */
export function readAnswer(raw: Record<string, unknown>): GatewayAnswer {
  return {
    status: (str(raw['status']) ?? '').toUpperCase(),
    tranId: str(raw['tran_id']),
    valId: str(raw['val_id']),
    amount:
      str(raw['amount']) ?? (typeof raw['amount'] === 'number' ? String(raw['amount']) : null),
    currency: str(raw['currency_type']) ?? str(raw['currency']),
    bankTranId: str(raw['bank_tran_id']),
    cardType: str(raw['card_type']),
    cardBrand: str(raw['card_brand']),
    storeAmount: str(raw['store_amount']),
    riskLevel: num(raw['risk_level']),
    riskTitle: str(raw['risk_title']),
    tranDate: str(raw['tran_date']),
    raw,
  };
}

export class SslCommerzAdapter implements PaymentGatewayAdapter {
  readonly key = 'sslcommerz';
  private readonly host: string;

  constructor(
    private readonly config: { storeId: string; storePassword: string; mode: 'sandbox' | 'live' },
    private readonly fetchFn: FetchLike = (url, init) => fetch(url, init),
    private readonly timeoutMs = 20_000,
  ) {
    this.host = HOSTS[config.mode];
  }

  private async call(url: string, init?: Parameters<FetchLike>[1]) {
    let res: Awaited<ReturnType<FetchLike>>;
    try {
      res = await this.fetchFn(url, { ...init, signal: AbortSignal.timeout(this.timeoutMs) });
    } catch (e) {
      throw new GatewayError(
        `SSLCommerz can't be reached (${e instanceof Error ? e.message : 'network'})`,
        'unreachable',
      );
    }
    const text = await res.text();
    if (!res.ok) throw new GatewayError(`SSLCommerz answered ${res.status}`, 'bad_answer');
    try {
      const parsed: unknown = JSON.parse(text);
      if (parsed && typeof parsed === 'object') return parsed as Record<string, unknown>;
    } catch {
      // fall through
    }
    throw new GatewayError('SSLCommerz sent an answer that is not JSON', 'bad_answer');
  }

  async createSession(input: SessionInput) {
    const body = new URLSearchParams({
      store_id: this.config.storeId,
      store_passwd: this.config.storePassword,
      total_amount: input.amount,
      currency: 'BDT',
      tran_id: input.tranId,
      success_url: input.successUrl,
      fail_url: input.failUrl,
      cancel_url: input.cancelUrl,
      ipn_url: input.ipnUrl,
      cus_name: input.customer.name.slice(0, 50),
      cus_email: input.customer.email.slice(0, 50),
      cus_add1: input.customer.address.slice(0, 50),
      cus_city: input.customer.city.slice(0, 50),
      cus_postcode: '1000',
      cus_country: 'Bangladesh',
      cus_phone: input.customer.phone.slice(0, 20),
      shipping_method: 'NO',
      num_of_item: '1',
      product_name: input.productName.slice(0, 255),
      product_category: 'Real estate',
      product_profile: 'non-physical-goods',
      ...(input.values?.a ? { value_a: input.values.a } : {}),
      ...(input.values?.b ? { value_b: input.values.b } : {}),
    });
    const out = await this.call(`${this.host}/gwprocess/v4/api.php`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    const url = str(out['GatewayPageURL']);
    if (str(out['status'])?.toUpperCase() !== 'SUCCESS' || !url)
      throw new GatewayError(
        `SSLCommerz refused the payment: ${str(out['failedreason']) ?? 'no reason given'}`,
        'refused',
      );
    return { redirectUrl: url, sessionKey: str(out['sessionkey']) };
  }

  async validate(valId: string) {
    const q = new URLSearchParams({
      val_id: valId,
      store_id: this.config.storeId,
      store_passwd: this.config.storePassword,
      format: 'json',
    });
    return readAnswer(
      await this.call(`${this.host}/validator/api/validationserverAPI.php?${q.toString()}`),
    );
  }

  async query(tranId: string) {
    const q = new URLSearchParams({
      tran_id: tranId,
      store_id: this.config.storeId,
      store_passwd: this.config.storePassword,
      format: 'json',
    });
    const out = await this.call(
      `${this.host}/validator/api/merchantTransIDvalidationAPI.php?${q.toString()}`,
    );
    const api = (str(out['APIConnect']) ?? '').toUpperCase();
    const elements = Array.isArray(out['element']) ? (out['element'] as unknown[]) : [];
    return {
      connected: api === 'DONE',
      message: api || 'NO_ANSWER',
      found: elements
        .filter((e): e is Record<string, unknown> => !!e && typeof e === 'object')
        .map(readAnswer),
    };
  }
}
