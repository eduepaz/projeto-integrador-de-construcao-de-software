import nodemailer from 'nodemailer';
import { ENV } from '../../config/env.js';
import { EmailMessage, IEmailSender } from '../../application/use-cases/notification-dispatcher.js';

export class SmtpEmailSender implements IEmailSender {
  private readonly transporter = nodemailer.createTransport({
    host: ENV.SMTP_HOST,
    port: ENV.SMTP_PORT,
    secure: false,
  });

  async send(message: EmailMessage): Promise<void> {
    await this.transporter.sendMail({
      from: ENV.MAIL_FROM,
      to: message.to,
      subject: message.subject,
      text: message.text,
      attachments: message.attachments,
    });
  }
}
