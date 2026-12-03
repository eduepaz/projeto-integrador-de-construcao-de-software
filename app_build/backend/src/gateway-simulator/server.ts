import express from 'express';
import crypto from 'crypto';
import { signWebhook } from '../infrastructure/payment/webhook-signature.js';

/**
 * Simulador do gateway financeiro externo. Aceita a cobrança, responde 202 e, depois de um atraso,
 * avisa o resultado no webhook com o corpo assinado em HMAC-SHA256.
 * Cartão com final 0002 é recusado, para demonstrar o fluxo de falha.
 */
const PORT = parseInt(process.env.PORT || '4000', 10);
const SECRET = process.env.GATEWAY_WEBHOOK_SECRET || 'pulsepass_gateway_webhook_secret';
const DELAY_MS = parseInt(process.env.GATEWAY_DELAY_MS || '1500', 10);
const MAX_ATTEMPTS = 5;

const app = express();
app.use(express.json());

app.get('/health', (_req, res) => {
  res.json({ status: 'healthy', service: 'payment-gateway-simulator' });
});

app.post('/charges', (req, res) => {
  const { paymentId, orderId, valor, metodoPagamento, cartaoFinal, callbackUrl } = req.body;
  if (!paymentId || !orderId || !callbackUrl || !(Number(valor) > 0)) {
    res.status(400).json({ error: 'Cobrança inválida.' });
    return;
  }

  const gatewayTransactionId = `GW-${crypto.randomUUID().slice(0, 12).toUpperCase()}`;
  res.status(202).json({ gatewayTransactionId, status: 'PROCESSANDO' });

  const status = metodoPagamento === 'CARTAO_CREDITO' && cartaoFinal === '0002' ? 'RECUSADO' : 'APROVADO';
  const body = JSON.stringify({ paymentId, orderId, gatewayTransactionId, status, valor: Number(valor), metodoPagamento });

  setTimeout(() => deliver(callbackUrl, body, 1), DELAY_MS);
});

async function deliver(url: string, body: string, attempt: number): Promise<void> {
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Gateway-Signature': signWebhook(body, SECRET) },
      body,
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    console.log(`[Gateway] Webhook entregue (tentativa ${attempt}).`);
  } catch (err) {
    if (attempt >= MAX_ATTEMPTS) {
      console.error('[Gateway] Webhook descartado após tentativas máximas:', err);
      return;
    }
    const wait = 1000 * 2 ** attempt;
    console.warn(`[Gateway] Falha ao entregar webhook (tentativa ${attempt}), nova tentativa em ${wait} ms.`);
    setTimeout(() => deliver(url, body, attempt + 1), wait);
  }
}

app.listen(PORT, () => {
  console.log(`[Gateway] Simulador de gateway financeiro ouvindo na porta ${PORT}`);
});
