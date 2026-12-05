import React, { useCallback, useEffect, useState } from 'react';
import { Mail, Send, ShieldCheck, Sparkles, UserMinus } from 'lucide-react';
import {
  GEOGRAPHY_PRESETS,
  STANDARD_BUSINESS_CATEGORIES,
  type EmailCampaign,
  type UnsubscribeRecord,
} from '@samadhan/shared';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { DataStateBanner } from '../components/ui/DataStateBanner';
import { Skeleton } from '../components/ui/Skeleton';
import { StatusPill } from '../components/ui/StatusPill';
import { useToast } from '../components/ui/Toast';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';

export function CampaignsPage() {
  const { integrationStatus } = useAuth();
  const { notify } = useToast();

  const [campaigns, setCampaigns] = useState<EmailCampaign[]>([]);
  const [unsubscribes, setUnsubscribes] = useState<UnsubscribeRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'campaigns' | 'compose' | 'unsubscribes'>('campaigns');

  // Compose State
  const [name, setName] = useState('');
  const [targetCategory, setTargetCategory] = useState('Restaurants & Cafes');
  const [targetCity, setTargetCity] = useState('Bengaluru');
  const [offeringSummary, setOfferingSummary] = useState(
    'Instant merchant QR payments with zero setup fee and next-morning settlement.',
  );
  const [tone, setTone] = useState<'consultative' | 'editorial' | 'direct'>('consultative');
  const [subject, setSubject] = useState('');
  const [bodyTemplate, setBodyTemplate] = useState('');
  const [aiNotice, setAiNotice] = useState<string | null>(null);
  const [aiAssisted, setAiAssisted] = useState(false);
  const [consentConfirmed, setConsentConfirmed] = useState(false);
  const [lawfulSourceNote, setLawfulSourceNote] = useState(
    'Publicly listed official merchant business email with clear opt-out link.',
  );
  const [scheduledFor, setScheduledFor] = useState('');
  const [generatingAi, setGeneratingAi] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Approval dialog
  const [approveTarget, setApproveTarget] = useState<EmailCampaign | null>(null);
  const [dispatchingId, setDispatchingId] = useState<string | null>(null);

  // Unsubscribe form
  const [unsubEmail, setUnsubEmail] = useState('');
  const [unsubReason, setUnsubReason] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [cRes, uRes] = await Promise.all([api.getCampaigns(), api.getUnsubscribes()]);
      setCampaigns(cRes.campaigns);
      setUnsubscribes(uRes.unsubscribes);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load campaigns', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleGenerateAi() {
    setGeneratingAi(true);
    setAiNotice(null);
    try {
      const res = await api.generateAiEmail({
        businessCategory: targetCategory,
        city: targetCity,
        offeringSummary,
        tone,
      });
      setSubject(res.subject);
      setBodyTemplate(res.bodyTemplate);
      setAiNotice(res.notice);
      setAiAssisted(res.aiProviderConfigured);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Draft generation failed', 'error');
    } finally {
      setGeneratingAi(false);
    }
  }

  async function handleCreateCampaign(e: React.FormEvent) {
    e.preventDefault();
    if (!consentConfirmed) {
      notify('Please confirm lawful sourcing and recipient consent compliance.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.createCampaign({
        name,
        subject,
        bodyTemplate,
        targetCategories: targetCategory ? [targetCategory] : [],
        targetCities: targetCity ? [targetCity] : [],
        consentConfirmed,
        lawfulSourceNote,
        scheduledFor: scheduledFor || null,
        aiAssisted,
      });
      notify(
        `Campaign "${res.campaign.name}" created with ${res.campaign.recipientCount} recipient(s) — awaiting approval.`,
        'success',
      );
      setTab('campaigns');
      setName('');
      setSubject('');
      setBodyTemplate('');
      setConsentConfirmed(false);
      void loadData();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Failed to create campaign', 'error');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleApproveCampaign() {
    if (!approveTarget) return;
    try {
      await api.approveCampaign(approveTarget.id);
      notify(`Campaign "${approveTarget.name}" explicitly approved.`, 'success');
      setApproveTarget(null);
      void loadData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Approval failed', 'error');
    }
  }

  async function handleSendCampaign(campaign: EmailCampaign) {
    setDispatchingId(campaign.id);
    try {
      await api.sendCampaign(campaign.id);
      notify(`Dispatched "${campaign.name}"`, 'success');
      void loadData();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Dispatch failed', 'error');
    } finally {
      setDispatchingId(null);
    }
  }

  async function handleAddUnsubscribe(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api.addUnsubscribe(unsubEmail, unsubReason);
      notify(`Added ${unsubEmail} to suppression list`, 'success');
      setUnsubEmail('');
      setUnsubReason('');
      void loadData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to add unsubscribe', 'error');
    }
  }

  const previewBody = (bodyTemplate || '')
    .replace(/\{\{business_name\}\}/g, 'Deccan Spice Roasters & Cafe')
    .replace(/\{\{city\}\}/g, targetCity || 'Bengaluru')
    .replace(/\{\{unsubscribe_url\}\}/g, 'https://samadhan.app/unsubscribe?token=preview');

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#01472e]/70">
            Approval-Gated Ethical Outreach
          </p>
          <h1 className="font-display text-4xl uppercase sm:text-5xl">Email Campaigns</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          {(['campaigns', 'compose', 'unsubscribes'] as const).map((t) => (
            <Button
              key={t}
              size="sm"
              variant={tab === t ? 'primary' : 'outline'}
              onClick={() => setTab(t)}
            >
              {t === 'campaigns'
                ? `Campaigns (${campaigns.length})`
                : t === 'compose'
                  ? 'Compose Campaign'
                  : `Suppression (${unsubscribes.length})`}
            </Button>
          ))}
        </div>
      </div>

      {integrationStatus && !integrationStatus.email.configured && (
        <DataStateBanner
          tone="warning"
          title="Email Delivery Provider Not Connected"
          description="Resend or Amazon SES is not configured on the server. You can compose, AI-draft, preview, and explicitly approve campaigns, and SAMADHAN will prevent simulated sends until a real delivery provider is connected."
        />
      )}

      {tab === 'campaigns' && (
        <div className="space-y-4">
          {loading ? (
            <Skeleton className="h-48 w-full" />
          ) : (
            campaigns.map((camp) => (
              <Card key={camp.id} tone="cream" className="p-6">
                <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="font-display text-2xl uppercase">{camp.name}</h2>
                      <StatusPill status={camp.status} />
                      {camp.aiAssisted && (
                        <span className="rounded-full bg-[#ccd5ae] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.1em]">
                          AI Assisted
                        </span>
                      )}
                    </div>
                    <p className="text-sm font-semibold">{camp.subject}</p>
                    <p className="text-xs text-[#01472e]/75">
                      Targets: {camp.targetCategories.join(', ') || 'All'} ·{' '}
                      {camp.targetCities.join(', ') || 'All Cities'} · {camp.recipientCount}{' '}
                      recipient(s)
                    </p>
                    <p className="text-xs text-[#01472e]/70">
                      Compliance note: {camp.lawfulSourceNote}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {camp.status === 'pending_approval' && (
                      <Button
                        size="sm"
                        icon={<ShieldCheck className="h-4 w-4" />}
                        onClick={() => setApproveTarget(camp)}
                      >
                        Review & Approve
                      </Button>
                    )}
                    {camp.status === 'approved' && (
                      <Button
                        size="sm"
                        variant="secondary"
                        icon={<Send className="h-4 w-4" />}
                        loading={dispatchingId === camp.id}
                        onClick={() => handleSendCampaign(camp)}
                      >
                        Dispatch Campaign
                      </Button>
                    )}
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-3 border-t border-[#01472e]/10 pt-4 text-xs sm:grid-cols-4">
                  <div>
                    <span className="opacity-70">Delivered: </span>
                    <strong>{camp.deliveredCount}</strong>
                  </div>
                  <div>
                    <span className="opacity-70">Bounced/Failed: </span>
                    <strong>{camp.bouncedCount}</strong>
                  </div>
                  <div>
                    <span className="opacity-70">Replied: </span>
                    <strong>{camp.replyCount}</strong>
                  </div>
                  <div>
                    <span className="opacity-70">Unsubscribed: </span>
                    <strong>{camp.unsubscribedCount}</strong>
                  </div>
                </div>
              </Card>
            ))
          )}
        </div>
      )}

      {tab === 'compose' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <Card tone="olive" className="p-6 lg:col-span-7">
            <h2 className="mb-4 font-display text-2xl uppercase">Compose & AI Copy Assistant</h2>
            <form onSubmit={handleCreateCampaign} className="space-y-4">
              <input
                required
                placeholder="Campaign Name (e.g. Bengaluru Cafe QR Launch)"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-2xl border border-[#01472e]/20 bg-[#fefae0] px-4 py-2.5 text-sm"
              />

              <div className="grid gap-3 sm:grid-cols-3">
                <select
                  value={targetCategory}
                  onChange={(e) => setTargetCategory(e.target.value)}
                  className="rounded-2xl border border-[#01472e]/20 bg-[#fefae0] px-4 py-2.5 text-sm"
                >
                  {STANDARD_BUSINESS_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <select
                  value={targetCity}
                  onChange={(e) => setTargetCity(e.target.value)}
                  className="rounded-2xl border border-[#01472e]/20 bg-[#fefae0] px-4 py-2.5 text-sm"
                >
                  {GEOGRAPHY_PRESETS.map((g) => (
                    <option key={g.city} value={g.city}>
                      {g.city}
                    </option>
                  ))}
                </select>
                <select
                  value={tone}
                  onChange={(e) =>
                    setTone(e.target.value as 'consultative' | 'editorial' | 'direct')
                  }
                  className="rounded-2xl border border-[#01472e]/20 bg-[#fefae0] px-4 py-2.5 text-sm"
                >
                  <option value="consultative">Tone: Consultative</option>
                  <option value="editorial">Tone: Editorial</option>
                  <option value="direct">Tone: Direct</option>
                </select>
              </div>

              <div className="rounded-2xl border border-[#01472e]/15 bg-[#fefae0] p-4 space-y-3">
                <label className="block text-[10px] font-bold uppercase tracking-[0.14em]">
                  Value Proposition for AI Subject & Body Draft
                </label>
                <textarea
                  rows={2}
                  value={offeringSummary}
                  onChange={(e) => setOfferingSummary(e.target.value)}
                  className="w-full rounded-xl border border-[#01472e]/15 bg-[#e9edc9]/40 px-3 py-2 text-xs"
                />
                <Button
                  size="sm"
                  variant="secondary"
                  icon={<Sparkles className="h-3.5 w-3.5" />}
                  loading={generatingAi}
                  onClick={handleGenerateAi}
                >
                  Generate Subject & Email Draft
                </Button>
                {aiNotice && <p className="text-[11px] text-[#01472e]/80">{aiNotice}</p>}
              </div>

              <input
                required
                placeholder="Email Subject (supports {{business_name}} and {{city}})"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                className="w-full rounded-2xl border border-[#01472e]/20 bg-[#fefae0] px-4 py-2.5 text-sm"
              />

              <textarea
                required
                rows={8}
                placeholder="Email body template (include {{unsubscribe_url}})"
                value={bodyTemplate}
                onChange={(e) => setBodyTemplate(e.target.value)}
                className="w-full rounded-2xl border border-[#01472e]/20 bg-[#fefae0] px-4 py-3 text-sm"
              />

              <div className="grid gap-3 sm:grid-cols-2">
                <input
                  required
                  placeholder="Lawful contact sourcing note"
                  value={lawfulSourceNote}
                  onChange={(e) => setLawfulSourceNote(e.target.value)}
                  className="rounded-2xl border border-[#01472e]/20 bg-[#fefae0] px-4 py-2.5 text-xs"
                />
                <input
                  type="datetime-local"
                  value={scheduledFor}
                  onChange={(e) => setScheduledFor(e.target.value)}
                  className="rounded-2xl border border-[#01472e]/20 bg-[#fefae0] px-4 py-2.5 text-xs"
                />
              </div>

              <label className="flex items-start gap-2.5 rounded-2xl border border-[#01472e]/20 bg-[#fefae0] p-3 text-xs">
                <input
                  type="checkbox"
                  checked={consentConfirmed}
                  onChange={(e) => setConsentConfirmed(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  I confirm all recipients are lawfully sourced business contacts, suppression rules
                  apply, and AI will never send this campaign without explicit user approval.
                </span>
              </label>

              <Button type="submit" loading={submitting} icon={<Mail className="h-4 w-4" />}>
                Submit for Approval
              </Button>
            </form>
          </Card>

          <Card tone="cream" className="p-6 lg:col-span-5">
            <h2 className="mb-4 font-display text-2xl uppercase">Personalized Preview</h2>
            <div className="rounded-[1.5rem] border border-[#01472e]/15 bg-[#fefae0] p-5 space-y-3">
              <div className="border-b border-[#01472e]/10 pb-3">
                <div className="text-[10px] font-bold uppercase tracking-[0.14em] opacity-65">
                  Subject Preview
                </div>
                <div className="mt-1 font-semibold">
                  {(subject || 'Your email subject appears here')
                    .replace(/\{\{business_name\}\}/g, 'Deccan Spice Roasters & Cafe')
                    .replace(/\{\{city\}\}/g, targetCity || 'Bengaluru')}
                </div>
              </div>
              <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed text-[#01472e]/90">
                {previewBody || 'Generate or compose an email draft to inspect personalization.'}
              </pre>
            </div>
          </Card>
        </div>
      )}

      {tab === 'unsubscribes' && (
        <Card tone="cream" className="p-6 space-y-5">
          <h2 className="font-display text-2xl uppercase">Unsubscribe & Suppression Registry</h2>
          <form onSubmit={handleAddUnsubscribe} className="flex flex-col gap-3 sm:flex-row">
            <input
              type="email"
              required
              placeholder="optout@business.com"
              value={unsubEmail}
              onChange={(e) => setUnsubEmail(e.target.value)}
              className="flex-1 rounded-full border border-[#01472e]/20 bg-[#fefae0] px-4 py-2.5 text-sm"
            />
            <input
              placeholder="Reason (optional)"
              value={unsubReason}
              onChange={(e) => setUnsubReason(e.target.value)}
              className="flex-1 rounded-full border border-[#01472e]/20 bg-[#fefae0] px-4 py-2.5 text-sm"
            />
            <Button type="submit" icon={<UserMinus className="h-4 w-4" />}>
              Suppress Email
            </Button>
          </form>

          {unsubscribes.length === 0 ? (
            <p className="text-sm text-[#01472e]/70">No suppressed emails recorded yet.</p>
          ) : (
            <div className="space-y-2">
              {unsubscribes.map((u) => (
                <div
                  key={u.id}
                  className="flex flex-wrap items-center justify-between rounded-2xl bg-[#e9edc9]/50 px-4 py-3 text-xs"
                >
                  <div>
                    <strong>{u.email}</strong> — {u.reason}
                  </div>
                  <span>{new Date(u.unsubscribedAt).toLocaleString()}</span>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      <ConfirmDialog
        open={Boolean(approveTarget)}
        title="Approve Email Campaign"
        message={
          approveTarget
            ? `Explicitly approve "${approveTarget.name}" for ${approveTarget.recipientCount} recipient(s)? Approving authorizes dispatch once an email delivery provider is connected.`
            : ''
        }
        confirmLabel="Approve Campaign"
        onConfirm={handleApproveCampaign}
        onCancel={() => setApproveTarget(null)}
      />
    </div>
  );
}
