import { IDatabaseClient } from '../infrastructure/database/db-client.js';

export interface TicketDetails {
  id: string;
  pedido_id: string;
  assento_id: string;
  usuario_id: string;
  codigo_resgate: string;
  qr_code_signature: string;
  pdf_url: string;
  status: string;
  emitido_em: Date;
  setor: string;
  linha: string;
  numero: number;
  evento_id: string;
  evento_titulo: string;
  evento_local: string;
  banner_url: string;
  sessao_inicio: Date;
  titular_nome: string;
  titular_email: string;
}

export const TICKET_DETAILS_SQL = `
  SELECT i.id, i.pedido_id, i.assento_id, i.usuario_id, i.codigo_resgate, i.qr_code_signature, i.pdf_url,
         i.status, i.emitido_em, a.setor, a.linha, a.numero,
         e.id AS evento_id, e.titulo AS evento_titulo, e.local AS evento_local, e.banner_url,
         s.data_inicio AS sessao_inicio, u.nome AS titular_nome, u.email AS titular_email
  FROM ingressos i
  LEFT JOIN assentos a ON a.id = i.assento_id
  LEFT JOIN sessoes s ON s.id = a.sessao_id
  LEFT JOIN eventos e ON e.id = s.evento_id
  LEFT JOIN usuarios u ON u.id = i.usuario_id`;

export async function loadTicketDetails(db: IDatabaseClient, ticketId: string): Promise<TicketDetails | null> {
  const { rows } = await db.query<TicketDetails>(`${TICKET_DETAILS_SQL} WHERE i.id = $1`, [ticketId]);
  return rows[0] || null;
}
