import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { TicketDetails } from '../../application/ticket-details.js';

const dateTime = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'long', timeStyle: 'short', timeZone: 'America/Sao_Paulo' });
const timestamp = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'medium', timeZone: 'America/Sao_Paulo' });

/**
 * Gera o ingresso em PDF com QR Code assinado e carimbo de tempo de emissão.
 */
export async function renderTicketPdf(ticket: TicketDetails): Promise<Buffer> {
  const qrPng = await QRCode.toBuffer(ticket.qr_code_signature, { margin: 1, width: 360 });
  const doc = new PDFDocument({ size: 'A4', margin: 56, info: { Title: `Ingresso ${ticket.codigo_resgate}`, Author: 'PulsePass' } });

  const chunks: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => chunks.push(chunk));
  const finished = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  doc.fontSize(12).fillColor('#555555').text('PulsePass · Ingresso digital');
  doc.moveDown(0.5);
  doc.fontSize(24).fillColor('#111111').text(ticket.evento_titulo || 'Evento');
  doc.moveDown(0.3);
  doc.fontSize(12).fillColor('#333333');
  if (ticket.sessao_inicio) doc.text(dateTime.format(new Date(ticket.sessao_inicio)));
  if (ticket.evento_local) doc.text(ticket.evento_local);
  doc.moveDown();

  const rows: [string, string][] = [
    ['Titular', ticket.titular_nome || '-'],
    ['Setor', ticket.setor || '-'],
    ['Fileira / Assento', `${ticket.linha || '-'} / ${ticket.numero ?? '-'}`],
    ['Código de resgate', ticket.codigo_resgate],
    ['Pedido', ticket.pedido_id],
  ];
  for (const [label, value] of rows) {
    doc.fontSize(9).fillColor('#777777').text(label.toUpperCase());
    doc.fontSize(13).fillColor('#111111').text(value);
    doc.moveDown(0.4);
  }

  doc.image(qrPng, doc.page.width - 56 - 200, 150, { width: 200 });

  doc.moveDown();
  doc.fontSize(10).fillColor('#555555')
    .text(`Emitido em ${timestamp.format(new Date(ticket.emitido_em))} (horário de Brasília)`)
    .text(`Documento gerado em ${new Date().toISOString()}`)
    .moveDown(0.5)
    .text('Apresente o QR Code na entrada. O código é assinado digitalmente e só pode ser usado uma vez.');

  doc.end();
  return await finished;
}
