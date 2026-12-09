import type { EmailDeliveryAdapter, EmailSendResult, OutboundEmailPayload } from './types.js';

const DEFAULT_RESEND_TIMEOUT_MS = 15_000;

export function isValidSenderEmail(email: string): boolean {
  const trimmed = email.trim();
  if (!trimmed || trimmed.length > 254) return false;
  if (trimmed.includes('<') || trimmed.includes('>') || trimmed.includes('"')) return false;
  return /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(trimmed);
}

function sanitizeResendErrorText(raw: string): string {
  return raw
    .replace(/\b(Bearer|Basic)\s+[^\s]+/gi, '$1 [redacted]')
    .replace(/\bre_[A-Za-z0-9_]+\b/g, 're_[redacted]')
    .replace(/https?:\/\/[^\s'")\]]+/gi, '[redacted-url]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
}

function classifyResendFetchError(err: unknown, timeoutMs: number): string {
  const cause =
    err && typeof err === 'object' && 'cause' in err
      ? (err as { cause?: unknown }).cause
      : undefined;
  const errCode =
    (cause && typeof cause === 'object' && 'code' in cause && typeof (cause as { code?: unknown }).code === 'string'
      ? (cause as { code: string }).code
      : err && typeof err === 'object' && 'code' in err && typeof (err as { code?: unknown }).code === 'string'
        ? (err as { code: string }).code
        : undefined
    )?.toUpperCase();

  const isTimeout =
    (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) ||
    errCode === 'ABORT_ERR' ||
    errCode === 'UND_ERR_CONNECT_TIMEOUT' ||
    errCode === 'UND_ERR_HEADERS_TIMEOUT' ||
    errCode === 'UND_ERR_BODY_TIMEOUT' ||
    errCode === 'ETIMEDOUT';

  if (isTimeout) {
    return `Resend API request timed out after ${Math.round(timeoutMs / 1000)}s.`;
  }

  if (errCode === 'ENOTFOUND' || errCode === 'EAI_AGAIN') {
    return 'Resend API DNS resolution failed.';
  }

  if (
    errCode === 'ECONNRESET' ||
    errCode === 'ECONNREFUSED' ||
    errCode === 'EPIPE' ||
    errCode === 'ENETUNREACH' ||
    errCode === 'EHOSTUNREACH' ||
    errCode === 'UND_ERR_SOCKET'
  ) {
    return `Resend API network connection failed (${errCode}).`;
  }

  if (
    errCode &&
    (errCode.startsWith('ERR_TLS_') ||
      errCode.startsWith('ERR_SSL_') ||
      errCode.startsWith('ERR_CERT_') ||
      errCode === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' ||
      errCode === 'CERT_HAS_EXPIRED' ||
      errCode === 'DEPTH_ZERO_SELF_SIGNED_CERT')
  ) {
    return `Resend API TLS verification failed (${errCode}).`;
  }

  const rawMsg = err instanceof Error ? sanitizeResendErrorText(err.message) : '';
  return rawMsg ? `Resend API request failed: ${rawMsg}` : 'Resend API request failed.';
}

export class ResendEmailAdapter implements EmailDeliveryAdapter {
  readonly provider = 'resend' as const;
  private readonly apiKey: string;
  private readonly fromAddress: string;
  private readonly timeoutMs: number;

  constructor(
    apiKey: string,
    fromAddress: string,
    timeoutMs = DEFAULT_RESEND_TIMEOUT_MS,
  ) {
    this.apiKey = apiKey.trim();
    this.fromAddress = fromAddress.trim();
    this.timeoutMs = timeoutMs;
  }

  isConfigured(): boolean {
    return Boolean(this.apiKey && isValidSenderEmail(this.fromAddress));
  }

  async send(payload: OutboundEmailPayload): Promise<EmailSendResult> {
    if (!this.isConfigured()) {
      return {
        success: false,
        provider: 'resend',
        error: 'Resend API key or valid EMAIL_FROM_ADDRESS is not configured.',
      };
    }

    const fromAddr = payload.fromAddress.trim() || this.fromAddress;
    if (!isValidSenderEmail(fromAddr)) {
      return {
        success: false,
        provider: 'resend',
        error: 'Invalid EMAIL_FROM_ADDRESS format for Resend delivery.',
      };
    }

    const safeFromName = (payload.fromName || '').replace(/[\r\n<>"]/g, ' ').replace(/\s+/g, ' ').trim();
    const formattedFrom = safeFromName ? `${safeFromName} <${fromAddr}>` : fromAddr;

    let res: Response;
    try {
      res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        signal: AbortSignal.timeout(this.timeoutMs),
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: formattedFrom,
          to: [payload.to],
          subject: payload.subject,
          text: payload.textBody,
        }),
      });
    } catch (err) {
      return {
        success: false,
        provider: 'resend',
        error: classifyResendFetchError(err, this.timeoutMs),
      };
    }

    let rawBody = '';
    try {
      rawBody = await res.text();
    } catch (err) {
      if (!res.ok) {
        return {
          success: false,
          provider: 'resend',
          error: `Resend API error (${res.status}).`,
        };
      }
      return {
        success: false,
        provider: 'resend',
        error: classifyResendFetchError(err, this.timeoutMs),
      };
    }

    if (!res.ok) {
      let detail = '';
      if (rawBody) {
        try {
          const parsedErr = JSON.parse(rawBody) as { message?: unknown; error?: unknown };
          const msg =
            typeof parsedErr?.message === 'string'
              ? parsedErr.message
              : typeof parsedErr?.error === 'string'
                ? parsedErr.error
                : '';
          detail = sanitizeResendErrorText(msg || rawBody);
        } catch {
          detail = sanitizeResendErrorText(rawBody);
        }
      }
      return {
        success: false,
        provider: 'resend',
        error: detail ? `Resend API error (${res.status}): ${detail}` : `Resend API error (${res.status}).`,
      };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBody);
    } catch {
      return {
        success: false,
        provider: 'resend',
        error: 'Resend API returned a malformed JSON response.',
      };
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        success: false,
        provider: 'resend',
        error: 'Resend API returned an invalid JSON payload.',
      };
    }

    const rawId = (parsed as { id?: unknown }).id;
    const messageId = typeof rawId === 'string' && rawId.trim() ? rawId.trim() : undefined;

    return {
      success: true,
      provider: 'resend',
      ...(messageId ? { messageId } : {}),
    };
  }
}
