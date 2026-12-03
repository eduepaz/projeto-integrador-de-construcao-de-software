import { Request, Response } from 'express';
import QRCode from 'qrcode';
import { db } from '../../../infrastructure/database/db-client.js';
import { CheckinValidationUseCase } from '../../../application/use-cases/checkin-validation-use-case.js';
import { sendError } from '../http-error.js';
import { TICKET_DETAILS_SQL, loadTicketDetails } from '../../../application/ticket-details.js';
import { renderTicketPdf } from '../../../infrastructure/pdf/ticket-pdf.js';

export class TicketController {
  private checkinUseCase = new CheckinValidationUseCase(db);

  public async getMyTickets(req: Request, res: Response): Promise<void> {
    const { rows } = await db.query(`${TICKET_DETAILS_SQL} WHERE i.usuario_id = $1 ORDER BY s.data_inicio`, [req.user!.id]);
    res.json({ data: rows.map(({ qr_code_signature: _qr, ...ticket }: any) => ticket) });
  }

  public async getTicketById(req: Request, res: Response): Promise<void> {
    const ticket = await loadTicketDetails(db, req.params.id);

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

  public async downloadPdf(req: Request, res: Response): Promise<void> {
    const ticket = await loadTicketDetails(db, req.params.id);
    if (!ticket) {
      res.status(404).json({ error: 'Ingresso não encontrado.' });
      return;
    }
    if (ticket.usuario_id !== req.user!.id && req.user!.role !== 'ADMIN') {
      res.status(403).json({ error: 'Este ingresso pertence a outro usuário.' });
      return;
    }

    const pdf = await renderTicketPdf(ticket);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="ingresso-${ticket.codigo_resgate}.pdf"`);
    res.send(pdf);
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
