// Teste de carga (bônus do enunciado): simula a abertura de vendas de um megaevento.
// Execução (ambiente do docker-compose no ar):
//   docker run --rm -i --network host -e BASE_URL=http://localhost:5173 grafana/k6:0.54.0 run - < load-tests/flash-crowd.js
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:5173';
const API = `${BASE_URL}/api/v1`;
const SESSION_ID = __ENV.SESSION_ID || 'cccccccc-cccc-cccc-cccc-cccccccccccc';
const BUYERS = Number(__ENV.BUYERS || 20);

const reserved = new Counter('assentos_reservados');
const conflicts = new Counter('conflitos_de_reserva');

export const options = {
  scenarios: {
    catalogo_em_rajada: {
      executor: 'ramping-arrival-rate',
      exec: 'browseCatalog',
      startRate: 20,
      timeUnit: '1s',
      preAllocatedVUs: 50,
      maxVUs: 300,
      stages: [
        { target: 300, duration: '20s' },
        { target: 300, duration: '40s' },
        { target: 0, duration: '10s' },
      ],
    },
    corrida_por_assentos: {
      executor: 'constant-vus',
      exec: 'seatRush',
      vus: 50,
      duration: '30s',
      startTime: '10s',
    },
  },
  thresholds: {
    'http_req_duration{endpoint:catalog}': ['p(95)<100'],
    'http_req_duration{endpoint:reserve}': ['p(95)<500'],
    'http_req_failed{endpoint:catalog}': ['rate<0.01'],
    checks: ['rate>0.99'],
  },
};

const json = { headers: { 'Content-Type': 'application/json' } };

export function setup() {
  // Compradores descartáveis criados no Keycloak pelo próprio fluxo de cadastro.
  const stamp = Date.now();
  const tokens = [];
  for (let i = 0; i < BUYERS; i++) {
    const res = http.post(`${API}/auth/register`, JSON.stringify({
      nome: `Carga ${i}`,
      email: `carga-${stamp}-${i}@pulsepass.test`,
      senha: 'carga-pulsepass-123',
    }), json);
    if (res.status === 201) tokens.push(res.json('accessToken'));
  }
  if (!tokens.length) throw new Error('Nenhum comprador de teste pôde ser criado.');
  return { tokens };
}

export function browseCatalog() {
  const events = http.get(`${API}/catalog/events`, { tags: { endpoint: 'catalog' } });
  check(events, { 'catálogo respondeu 200': (r) => r.status === 200 });
}

export function seatRush(data) {
  const token = data.tokens[__VU % data.tokens.length];
  const seats = http.get(`${API}/catalog/sessions/${SESSION_ID}/seats`, { tags: { endpoint: 'seats' } });
  const available = (seats.json('data') || []).filter((s) => s.status === 'AVAILABLE');
  if (!available.length) {
    sleep(1);
    return;
  }

  // Vários usuários escolhem do mesmo pequeno conjunto de assentos para forçar disputa.
  const seat = available[Math.floor(Math.random() * Math.min(5, available.length))];
  const res = http.post(`${API}/seats/reserve`, JSON.stringify({ seatId: seat.id }), {
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    tags: { endpoint: 'reserve' },
  });

  check(res, { 'reserva responde 200 ou 409, nunca 5xx': (r) => r.status === 200 || r.status === 409 });
  if (res.status === 200) reserved.add(1);
  if (res.status === 409) conflicts.add(1);
  sleep(0.5);
}

export function teardown() {
  // Cada assento só pode estar com uma reserva: o mapa final não pode ter mais HELD/SOLD do que assentos reservados com sucesso.
  const seats = http.get(`${API}/catalog/sessions/${SESSION_ID}/seats`).json('data') || [];
  const taken = seats.filter((s) => s.status === 'HELD' || s.status === 'SOLD').length;
  console.log(`Assentos ocupados ao final: ${taken} de ${seats.length}`);
}
