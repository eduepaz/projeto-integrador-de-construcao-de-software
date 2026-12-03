export type PaymentMethod = 'PIX' | 'CARTAO_CREDITO';

export interface ChargeRequest {
  paymentId: string;
  orderId: string;
  valor: number;
  metodoPagamento: PaymentMethod;
  cartaoFinal?: string;
}

export interface IPaymentGateway {
  charge(request: ChargeRequest): Promise<{ gatewayTransactionId: string }>;
}
