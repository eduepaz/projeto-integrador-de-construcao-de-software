import { Request, Response } from 'express';
import QRCode from 'qrcode';
import { db } from '../../../infrastructure/database/db-client.js';
import { CheckinValidationUseCase } from '../../../application/use-cases/checkin-validation-use-case.js';
import { sendError } from '../http-error.js';

const TICKET_DETAILS_SQL = `
  SELECT i.id, i.pedido_id, i.assento_id, i.usuario_id, i.codigo_resgate, i.qr_code_signature, i.pdf_url,
         i.status, i.emitido_em, a.setor, a.linha, a.numero,
         e.id AS evento_id, e.titulo AS evento_titulo, e.local AS evento_local, e.banner_url,
         s.data_inicio AS sessao_inicio, u.nome AS titular_nome, u.email AS titular_email
  FROM ingressos i
  LEFT JOIN assentos a ON a.id = i.assento_id
  LEFT JOIN sessoes s ON s.id = a.sessao_id
  LEFT JOIN eventos e ON e.id = s.evento_id
  LEFT JOIN usuarios u ON u.id = i.usuario_id`;

export class TicketController {
  private checkinUseCase = new CheckinValidationUseCase(db);

  public async getMyTickets(req: Request, res: Response): Promise<void> {
    const { rows } = await db.query(`${TICKET_DETAILS_SQL} WHERE i.usuario_id = $1 ORDER BY s.data_inicio`, [req.user!.id]);
    res.json({ data: rows.map(({ qr_code_signature: _qr, ...ticket }: any) => ticket) });
  }

  public async getTicketById(req: Request, res: Response): Promise<void> {
    const { rows } = await db.query(`${TICKET_DETAILS_SQL} WHERE i.id = $1`, [req.params.id]);
    const ticket = rows[0];

    if (!ticket) {
      res.status(404).json({ error: 'Ingresso não encontrado.' });
      return;
    }
    if (ticket.usuario_id !== req.user!.id && req.user!.role !== 'ADMIN') {
      res.status(403).json({ error: 'Este ingresso pertence a outro usuário.' });
      return;
    }

    const qrCodeDataUrl = await QRCode.toDataURL(ticket.qr_code_signature, { margin: 1, width: 320 });
    res.json({ data: { ...ticket, qrCodeDataUrl } });
  }

  public async checkin(req: Request, res: Response): Promise<void> {
    const { qrCode, dispositivoId } = req.body;

    if (!qrCode) {
      res.status(400).json({ error: 'QR Code ou código de resgate obrigatório para leitura de portaria.' });
      return;
    }

    try {
      const result = await this.checkinUseCase.execute({
        qrCode: String(qrCode),
        operadorId: req.user!.id,
        dispositivoId: dispositivoId || 'CATRACA_PORTAO_A_01',
      });
      res.status(result.sucesso ? 200 : 409).json(result);
    } catch (err) {
      sendError(res, err);
    }
  }
}
