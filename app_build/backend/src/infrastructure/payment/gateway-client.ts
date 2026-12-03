import { ChargeRequest, IPaymentGateway } from '../../application/payment-gateway.js';
import { ENV } from '../../config/env.js';

/**
 * Cliente HTTP do gateway financeiro (simulado em desenvolvimento pelo contêiner payment-gateway).
 */
export class HttpPaymentGateway implements IPaymentGateway {
  constructor(
    private readonly baseUrl: string = ENV.PAYMENT_GATEWAY_URL,
    private readonly callbackUrl: string = ENV.PAYMENT_WEBHOOK_URL
  ) {}

  async charge(request: ChargeRequest): Promise<{ gatewayTransactionId: string }> {
    const response = await fetch(`${this.baseUrl}/charges`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...request, callbackUrl: this.callbackUrl }),
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) {
      throw new Error(`Gateway respondeu HTTP ${response.status}`);
    }
    const body = (await response.json()) as { gatewayTransactionId: string };
    return { gatewayTransactionId: body.gatewayTransactionId };
  }
}
