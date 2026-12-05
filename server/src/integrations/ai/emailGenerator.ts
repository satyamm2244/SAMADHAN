export interface GenerateEmailInput {
  businessCategory: string;
  city: string;
  offeringSummary: string;
  tone: 'editorial' | 'direct' | 'consultative';
  sampleBusinessName?: string;
}

export interface GenerateEmailResult {
  aiProviderConfigured: boolean;
  provider: 'openai' | 'template_fallback';
  model?: string;
  subject: string;
  bodyTemplate: string;
  notice: string;
}

/**
 * Generates email subject and body drafts via OpenAI API on the backend when OPENAI_API_KEY is present.
 * When unconfigured, returns a structured, editable template clearly marked as non-AI fallback.
 */
export async function generateEmailDraft(
  input: GenerateEmailInput,
  openaiApiKey: string,
  openaiModel: string,
): Promise<GenerateEmailResult> {
  if (openaiApiKey && openaiApiKey.trim().length > 0) {
    const systemPrompt =
      'You are an ethical B2B outreach copywriter for SAMADHAN. Write concise, respectful commercial outreach emails with personalization tokens {{business_name}} and {{city}}, and always include an {{unsubscribe_url}} opt-out line. Return strict JSON with keys "subject" and "bodyTemplate".';
    const userPrompt = `Category: ${input.businessCategory}\nCity: ${input.city || 'target city'}\nTone: ${input.tone}\nOffering: ${input.offeringSummary}\nSample business: ${input.sampleBusinessName || 'Local Business'}`;

    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${openaiApiKey}`,
      },
      body: JSON.stringify({
        model: openaiModel,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        temperature: 0.5,
      }),
    });

    if (res.ok) {
      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const rawContent = json.choices?.[0]?.message?.content;
      if (rawContent) {
        try {
          const parsed = JSON.parse(rawContent) as {
            subject?: string;
            bodyTemplate?: string;
          };
          if (parsed.subject && parsed.bodyTemplate) {
            return {
              aiProviderConfigured: true,
              provider: 'openai',
              model: openaiModel,
              subject: parsed.subject,
              bodyTemplate: parsed.bodyTemplate,
              notice: `Draft generated via OpenAI (${openaiModel}). Review and explicitly approve before sending.`,
            };
          }
        } catch {
          // Fall through cleanly if JSON parsing fails
        }
      }
    }
  }

  const cityLabel = input.city ? ` in ${input.city}` : '';
  const toneGreeting =
    input.tone === 'direct'
      ? 'Hello {{business_name}} team,'
      : input.tone === 'editorial'
        ? 'Warm regards to the team at {{business_name}},'
        : 'Dear {{business_name}} leadership,';

  return {
    aiProviderConfigured: false,
    provider: 'template_fallback',
    subject: `Supporting ${input.businessCategory}${cityLabel} — Quick introduction for {{business_name}}`,
    bodyTemplate: `${toneGreeting}

We noticed {{business_name}} operating in the ${input.businessCategory} space${cityLabel ? ` across {{city}}` : ''} and wanted to introduce how our team can support your operations.

${input.offeringSummary.trim()}

If this is relevant for {{business_name}}, our local representative would be glad to share a brief walkthrough at a time convenient for you.

Best regards,
SAMADHAN Field & Commercial Team

---
If you prefer not to receive further outreach emails, you can opt out at any time: {{unsubscribe_url}}`,
    notice:
      'OpenAI API key is not configured on the server; generated a structured editable draft instead. Configure OPENAI_API_KEY for live AI copy generation.',
  };
}
