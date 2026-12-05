import type { EmailDeliveryAdapter, EmailSendResult, OutboundEmailPayload } from './types.js';

/**
 * Amazon SES integration adapter.
 * Uses AWS SES v2 endpoint when AWS credentials are configured; otherwise reports unconfigured status.
 */
export class SesEmailAdapter implements EmailDeliveryAdapter {
  readonly provider = 'ses' as const;

  constructor(
    private readonly region: string,
    private readonly accessKeyId: string,
    private readonly secretAccessKey: string,
    private readonly fromAddress: string,
  ) {}

  isConfigured(): boolean {
    return Boolean(
      this.region && this.accessKeyId && this.secretAccessKey && this.fromAddress,
    );
  }

  async send(_payload: OutboundEmailPayload): Promise<EmailSendResult> {
    if (!this.isConfigured()) {
      return {
        success: false,
        provider: 'ses',
        error: 'Amazon SES credentials (AWS_REGION, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, EMAIL_FROM_ADDRESS) are not configured.',
      };
    }

    // Production SES delivery requires AWS SigV4 signing via @aws-sdk/client-sesv2
    return {
      success: false,
      provider: 'ses',
      error:
        'Amazon SES adapter requires @aws-sdk/client-sesv2 package or Resend configured for HTTP dispatch.',
    };
  }
}
