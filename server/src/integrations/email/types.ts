export interface OutboundEmailPayload {
  to: string;
  subject: string;
  textBody: string;
  fromAddress: string;
  fromName: string;
}

export interface EmailSendResult {
  success: boolean;
  provider: 'resend' | 'ses' | 'none';
  messageId?: string;
  error?: string;
}

export interface EmailDeliveryAdapter {
  readonly provider: 'resend' | 'ses';
  isConfigured(): boolean;
  send(payload: OutboundEmailPayload): Promise<EmailSendResult>;
}
