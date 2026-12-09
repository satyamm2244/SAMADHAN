import crypto from 'node:crypto';
import { Router } from 'express';
import {
  createCampaignSchema,
  generateAiEmailSchema,
  unsubscribeSchema,
} from '@samadhan/shared';
import type { AppConfig } from '../config.js';
import type { SamadhanRepository } from '../db/repository.js';
import { generateEmailDraft } from '../integrations/ai/emailGenerator.js';
import { ResendEmailAdapter } from '../integrations/email/resendAdapter.js';
import { SesEmailAdapter } from '../integrations/email/sesAdapter.js';
import type { AuthenticatedRequest } from '../middleware/auth.js';
import { requireRole } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';

export function signUnsubscribeToken(
  organizationId: string,
  email: string,
  secret: string,
): string {
  const payload = Buffer.from(
    JSON.stringify({ orgId: organizationId, email: email.trim().toLowerCase() }),
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyUnsubscribeToken(
  token: string,
  secret: string,
): { orgId: string; email: string } | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      orgId?: string;
      email?: string;
    };
    if (!parsed.orgId || !parsed.email) return null;
    return { orgId: parsed.orgId, email: parsed.email };
  } catch {
    return null;
  }
}

export function createCampaignsRouter(repo: SamadhanRepository, config: AppConfig) {
  const router = Router();

  const resendAdapter = new ResendEmailAdapter(config.resendApiKey, config.emailFromAddress);
  const sesAdapter = new SesEmailAdapter(
    config.awsRegion,
    config.awsAccessKeyId,
    config.awsSecretAccessKey,
    config.emailFromAddress,
  );

  router.get(
    '/',
    requireRole('super_admin', 'organization_admin', 'sales_manager'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        res.json({
          campaigns: await repo.listCampaigns(req.user!.organizationId),
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    '/unsubscribes/list',
    requireRole('super_admin', 'organization_admin', 'sales_manager'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        res.json({
          unsubscribes: await repo.listUnsubscribes(req.user!.organizationId),
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/unsubscribes',
    requireRole('super_admin', 'organization_admin', 'sales_manager'),
    validateBody(unsubscribeSchema),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const record = await repo.addUnsubscribe(
          req.user!.organizationId,
          req.body.email,
          req.body.reason,
        );
        res.status(201).json({ unsubscribe: record });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    '/:id',
    requireRole('super_admin', 'organization_admin', 'sales_manager'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const detail = await repo.getCampaignDetail(req.user!.organizationId, String(req.params.id));
        if (!detail) {
          res.status(404).json({ error: 'Campaign not found.' });
          return;
        }
        res.json(detail);
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/ai-generate',
    requireRole('super_admin', 'organization_admin', 'sales_manager'),
    validateBody(generateAiEmailSchema),
    async (req, res, next) => {
      try {
        const draft = await generateEmailDraft(
          req.body,
          config.openaiApiKey,
          config.openaiModel,
        );
        res.json(draft);
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/',
    requireRole('super_admin', 'organization_admin', 'sales_manager'),
    validateBody(createCampaignSchema),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const result = await repo.createCampaign(req.user!.organizationId, req.body, req.user!);
        res.status(201).json(result);
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/:id/approve',
    requireRole('super_admin', 'organization_admin', 'sales_manager'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const approved = await repo.approveCampaign(
          req.user!.organizationId,
          String(req.params.id),
          req.user!,
        );
        if (!approved) {
          res.status(404).json({ error: 'Campaign not found.' });
          return;
        }
        res.json({ campaign: approved });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/:id/send',
    requireRole('super_admin', 'organization_admin', 'sales_manager'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const activeAdapter =
          config.emailProvider === 'resend'
            ? resendAdapter
            : config.emailProvider === 'ses'
              ? sesAdapter
              : null;

        if (!activeAdapter || !activeAdapter.isConfigured()) {
          const detail = await repo.getCampaignDetail(req.user!.organizationId, String(req.params.id));
          if (!detail) {
            res.status(404).json({ error: 'Campaign not found.' });
            return;
          }
          if (detail.campaign.status !== 'approved') {
            res.status(400).json({
              error: 'Campaign must be explicitly reviewed and approved before sending.',
              code: 'CAMPAIGN_APPROVAL_REQUIRED',
            });
            return;
          }
          res.status(422).json({
            error:
              'Email delivery provider is not connected. Configure EMAIL_PROVIDER (resend or ses) and provider credentials on the server before dispatching campaigns.',
            code: 'EMAIL_PROVIDER_NOT_CONFIGURED',
          });
          return;
        }

        const { campaign, pendingRecipients } = await repo.beginCampaignDispatch(
          req.user!.organizationId,
          String(req.params.id),
        );

        let finalized = false;
        let dispatchedAnySuccess = false;
        const results: Array<{
          recipientId: string;
          success: boolean;
          suppressed?: boolean;
          messageId?: string;
          error?: string;
        }> = [];

        try {
          if (pendingRecipients.length === 0) {
            await repo.revertCampaignDispatchLock(req.user!.organizationId, campaign.id);
            finalized = true;
            res.status(400).json({
              error: 'No eligible non-suppressed pending recipients in this campaign.',
            });
            return;
          }

          for (const rec of pendingRecipients) {
            try {
              if (await repo.isEmailUnsubscribed(req.user!.organizationId, rec.email)) {
                results.push({
                  recipientId: rec.id,
                  success: false,
                  suppressed: true,
                  error: 'Suppressed by live unsubscribe record prior to dispatch',
                });
                continue;
              }

              const unsubToken = signUnsubscribeToken(
                req.user!.organizationId,
                rec.email,
                config.jwtSecret,
              );
              const unsubscribeUrl = `${config.corsOrigins[0] || ''}/api/public/unsubscribe?token=${encodeURIComponent(unsubToken)}`;

              const personalizedSubject = campaign.subject
                .replace(/\{\{business_name\}\}/g, rec.businessName)
                .replace(/\{\{city\}\}/g, campaign.targetCities[0] || '');
              const personalizedBody = campaign.bodyTemplate
                .replace(/\{\{business_name\}\}/g, rec.businessName)
                .replace(/\{\{city\}\}/g, campaign.targetCities[0] || '')
                .replace(/\{\{unsubscribe_url\}\}/g, unsubscribeUrl);

              const sendResult = await activeAdapter.send({
                to: rec.email,
                subject: personalizedSubject,
                textBody: personalizedBody,
                fromAddress: config.emailFromAddress,
                fromName: config.emailFromName,
              });
              if (sendResult.success) {
                dispatchedAnySuccess = true;
              }
              results.push({
                recipientId: rec.id,
                success: sendResult.success,
                messageId: sendResult.messageId,
                error: sendResult.error,
              });
            } catch (recErr) {
              const sanitized =
                recErr instanceof Error
                  ? recErr.message
                      .replace(/\b(Bearer|Basic)\s+[^\s]+/gi, '$1 [redacted]')
                      .replace(/\bre_[A-Za-z0-9_]+\b/g, 're_[redacted]')
                      .slice(0, 180)
                  : '';
              results.push({
                recipientId: rec.id,
                success: false,
                error: sanitized || 'Unexpected email provider dispatch failure',
              });
            }
          }

          const updatedCampaign = await repo.finalizeCampaignDispatch(
            req.user!.organizationId,
            campaign.id,
            activeAdapter.provider,
            results,
            req.user!,
          );
          finalized = true;

          res.json({ campaign: updatedCampaign, dispatchResults: results });
        } finally {
          if (!finalized && !dispatchedAnySuccess) {
            try {
              await repo.revertCampaignDispatchLock(req.user!.organizationId, campaign.id);
            } catch {
              // Best-effort lock recovery only when no external email was sent
            }
          }
        }
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
