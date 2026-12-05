import type { EmailDeliveryAdapter, EmailSendResult, OutboundEmailPayload } from './types.js';

export class ResendEmailAdapter implements EmailDeliveryAdapter {
  readonly provider = 'resend' as const;

  constructor(
    private readonly apiKey: string,
    private readonly fromAddress: string,
  ) {}

  isConfigured(): boolean {
    return Boolean(this.apiKey && this.fromAddress);
  }

  async send(payload: OutboundEmailPayload): Promise<EmailSendResult> {
    if (!this.isConfigured()) {
      return {
        success: false,
        provider: 'resend',
        error: 'Resend API key or EMAIL_FROM_ADDRESS is not configured.',
      };
    }

    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: `${payload.fromName} <${payload.fromAddress}>`,
        to: [payload.to],
        subject: payload.subject,
        text: payload.textBody,
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      return {
        success: false,
        provider: 'resend',
        error: `Resend API error (${res.status}): ${errText.slice(0, 180)}`,
      };
    }

    const body = (await res.json()) as { id?: string };
    return {
      success: true,
      provider: 'resend',
      messageId: body.id,
    };
  }
}
