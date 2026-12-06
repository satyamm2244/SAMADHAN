import type { NextFunction, Request, Response } from 'express';

const DOMAIN_STATUS_MAP: Record<string, { status: number; message: string }> = {
  EMAIL_ALREADY_EXISTS: { status: 409, message: 'An account with this email already exists.' },
  ORGANIZATION_ALREADY_EXISTS: {
    status: 409,
    message:
      'An organization with this name already exists. Ask your Organization Admin to invite you rather than registering a new workspace.',
  },
  BUSINESS_NOT_FOUND: { status: 404, message: 'Business record not found in your organization.' },
  LEAD_NOT_FOUND: { status: 404, message: 'Lead record not found in your organization.' },
  AGENT_NOT_FOUND: { status: 404, message: 'Active field agent not found in your organization.' },
  FORBIDDEN_CROSS_ORG: { status: 403, message: 'Cross-organization access is forbidden.' },
  FORBIDDEN_SELF_DEACTIVATION: {
    status: 400,
    message: 'You cannot deactivate your own active administrator account.',
  },
  CAMPAIGN_NOT_FOUND: { status: 404, message: 'Campaign not found in your organization.' },
  CAMPAIGN_APPROVAL_REQUIRED: {
    status: 400,
    message: 'Campaign must be explicitly approved before sending.',
  },
  CAMPAIGN_ALREADY_DISPATCHING_OR_SENT: {
    status: 409,
    message: 'Campaign is already dispatching or has already been sent.',
  },
  FORBIDDEN_SUPER_ADMIN_ESCALATION: {
    status: 403,
    message: 'Only a Super Admin can grant Super Admin privileges.',
  },
  FORBIDDEN_LEAD_ACCESS: {
    status: 403,
    message: 'Field agents may only access leads assigned to them.',
  },
  FORBIDDEN_REASSIGNMENT: {
    status: 403,
    message: 'Field agents cannot reassign leads to other agents.',
  },
  FORBIDDEN_VISIT_ACCESS: {
    status: 403,
    message: 'Field agents may only update their own visit records.',
  },
  FORBIDDEN_ROUTE_ACCESS: {
    status: 403,
    message: 'Field agents may only manage their own route plans.',
  },
  CONSENT_CONFIRMATION_REQUIRED: {
    status: 400,
    message: 'Explicit lawful sourcing and consent confirmation is required.',
  },
  NO_VALID_STOPS: {
    status: 400,
    message: 'At least one valid business stop in your organization is required.',
  },
  GOOGLE_PLACES_STORAGE_PROHIBITED: {
    status: 403,
    message:
      'Restricted Google Places content cannot be permanently copied into the CRM database. Enter independently verified business details instead.',
  },
  GOOGLE_PLACES_LEAD_PROHIBITED: {
    status: 400,
    message:
      'Google Places discovery results cannot be directly converted into permanent CRM leads. Create an independently verified business record first.',
  },
};

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
) {
  if (err instanceof Error) {
    const mapped = DOMAIN_STATUS_MAP[err.message];
    if (mapped) {
      res.status(mapped.status).json({ error: mapped.message, code: err.message });
      return;
    }
    console.error('[SAMADHAN API Error]', err.message);
  } else {
    console.error('[SAMADHAN API Unknown Error]');
  }

  res.status(500).json({ error: 'An unexpected internal server error occurred.' });
}
