import React, { useState } from 'react';
import { Compass, Mail, MapPin, Radar, ShieldCheck } from 'lucide-react';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { Reveal } from '../components/ui/Reveal';
import { useAuth } from '../lib/auth';
import { ApiError } from '../lib/api';

const DEMO_ACCOUNTS = [
  { label: 'Org Admin', email: 'orgadmin@apexpay.in', role: 'Organization Admin' },
  { label: 'Sales Manager', email: 'manager@apexpay.in', role: 'Sales Manager' },
  { label: 'Field Agent', email: 'agent@apexpay.in', role: 'Field Agent' },
  { label: 'Super Admin', email: 'admin@samadhan.app', role: 'Super Admin' },
];

export function AuthPage() {
  const { login, register } = useAuth();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('orgadmin@apexpay.in');
  const [password, setPassword] = useState('Samadhan@2026');
  const [fullName, setFullName] = useState('');
  const [organizationName, setOrganizationName] = useState('');
  const [phone, setPhone] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (mode === 'login') {
        await login(email, password);
      } else {
        await register({ email, password, fullName, organizationName, phone });
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Authentication failed. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="relative min-h-screen overflow-hidden bg-[#fefae0] px-4 py-6 text-[#01472e] sm:px-6 lg:px-10 lg:py-10">
      {/* Organic floating visual accents */}
      <div
        aria-hidden="true"
        className="animate-organic-float pointer-events-none absolute -right-24 -top-24 h-96 w-96 rounded-full bg-[#ccd5ae]/45 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="animate-organic-float pointer-events-none absolute -bottom-24 -left-24 h-80 w-80 rounded-full bg-[#a3b18a]/35 blur-3xl"
      />

      <div className="relative mx-auto grid max-w-7xl gap-8 lg:grid-cols-12 lg:items-center">
        <Reveal className="lg:col-span-7">
          <div className="rounded-[2.5rem] bg-[#01472e] p-8 text-[#fefae0] editorial-shadow sm:p-12 lg:rounded-[5rem] lg:p-14">
            <div className="inline-flex items-center gap-2 rounded-full bg-[#ccd5ae]/20 px-4 py-1.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-[#e9edc9]">
              <Radar className="h-3.5 w-3.5" />
              Commercial Business Intelligence & Field Ops
            </div>

            <h1 className="mt-6 font-display text-5xl leading-[0.95] uppercase sm:text-7xl lg:text-8xl">
              SAMADHAN
            </h1>
            <p className="mt-4 max-w-xl text-lg font-medium text-[#e9edc9] sm:text-xl">
              Every Business. Every Opportunity. One Platform.
            </p>
            <p className="mt-4 max-w-xl text-sm leading-relaxed text-[#ccd5ae]">
              Discover businesses across any category and geography, monitor newly listed openings
              with transparent verification stages, manage compliant email outreach, and guide
              field representatives with live route navigation.
            </p>

            <div className="mt-8 grid gap-3 sm:grid-cols-2">
              {[
                { icon: Compass, label: 'Universal Category Discovery' },
                { icon: Radar, label: 'AI Opening & Change Radar' },
                { icon: Mail, label: 'Approval-Gated Email Outreach' },
                { icon: MapPin, label: 'GPS Field Ops & Route Navigation' },
              ].map((item) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.label}
                    className="flex items-center gap-3 rounded-2xl border border-[#fefae0]/15 bg-[#fefae0]/5 px-4 py-3 text-xs font-semibold uppercase tracking-[0.1em] text-[#fefae0]"
                  >
                    <Icon className="h-4 w-4 shrink-0 text-[#ccd5ae]" />
                    <span>{item.label}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </Reveal>

        <Reveal delay={0.12} className="lg:col-span-5">
          <Card className="p-6 sm:p-8" tone="olive">
            <div className="mb-6 flex rounded-full bg-[#fefae0] p-1 border border-[#01472e]/12">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                }}
                className={`flex-1 rounded-full py-2.5 text-xs font-bold uppercase tracking-[0.12em] editorial-transition cursor-pointer ${
                  mode === 'login' ? 'bg-[#01472e] text-[#fefae0]' : 'text-[#01472e]/75'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setEmail('');
                  setPassword('');
                  setError(null);
                }}
                className={`flex-1 rounded-full py-2.5 text-xs font-bold uppercase tracking-[0.12em] editorial-transition cursor-pointer ${
                  mode === 'register' ? 'bg-[#01472e] text-[#fefae0]' : 'text-[#01472e]/75'
                }`}
              >
                Create Organization
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              {mode === 'register' && (
                <>
                  <div>
                    <label className="mb-1.5 block text-[11px] font-bold uppercase tracking-[0.12em]">
                      Full Name
                    </label>
                    <input
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Ananya Verma"
                      className="w-full rounded-2xl border border-[#01472e]/20 bg-[#fefae0] px-4 py-3 text-sm focus:border-[#01472e] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-[11px] font-bold uppercase tracking-[0.12em]">
                      Organization Name
                    </label>
                    <input
                      type="text"
                      required
                      value={organizationName}
                      onChange={(e) => setOrganizationName(e.target.value)}
                      placeholder="BharatPay Merchant Network"
                      className="w-full rounded-2xl border border-[#01472e]/20 bg-[#fefae0] px-4 py-3 text-sm focus:border-[#01472e] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-[11px] font-bold uppercase tracking-[0.12em]">
                      Phone (Optional)
                    </label>
                    <input
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+91 98450 00000"
                      className="w-full rounded-2xl border border-[#01472e]/20 bg-[#fefae0] px-4 py-3 text-sm focus:border-[#01472e] focus:outline-none"
                    />
                  </div>
                </>
              )}

              <div>
                <label className="mb-1.5 block text-[11px] font-bold uppercase tracking-[0.12em]">
                  Work Email
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@company.com"
                  className="w-full rounded-2xl border border-[#01472e]/20 bg-[#fefae0] px-4 py-3 text-sm focus:border-[#01472e] focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-[11px] font-bold uppercase tracking-[0.12em]">
                  Password
                </label>
                <input
                  type="password"
                  required
                  minLength={mode === 'register' ? 8 : 1}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 8 characters"
                  className="w-full rounded-2xl border border-[#01472e]/20 bg-[#fefae0] px-4 py-3 text-sm focus:border-[#01472e] focus:outline-none"
                />
              </div>

              {error && (
                <div
                  role="alert"
                  className="rounded-2xl border border-[#7c2d12]/30 bg-[#fefae0] px-4 py-3 text-xs font-medium text-[#7c2d12]"
                >
                  {error}
                </div>
              )}

              <Button type="submit" className="w-full" size="lg" loading={submitting}>
                {mode === 'login' ? 'Enter Workspace' : 'Create Account & Organization'}
              </Button>
            </form>

            {mode === 'login' && (
              <div className="mt-6 rounded-[1.5rem] border border-[#01472e]/12 bg-[#fefae0] p-4">
                <div className="mb-2.5 flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.14em] text-[#01472e]/75">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Sandbox Demonstration Roles (Password: Samadhan@2026)
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {DEMO_ACCOUNTS.map((acct) => (
                    <button
                      key={acct.email}
                      type="button"
                      onClick={() => {
                        setEmail(acct.email);
                        setPassword('Samadhan@2026');
                        setError(null);
                      }}
                      className="rounded-xl border border-[#01472e]/15 bg-[#e9edc9]/60 px-3 py-2 text-left text-[11px] hover:bg-[#ccd5ae] cursor-pointer editorial-transition"
                    >
                      <div className="font-bold text-[#01472e]">{acct.label}</div>
                      <div className="truncate text-[10px] text-[#01472e]/70">{acct.email}</div>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </Card>
        </Reveal>
      </div>
    </div>
  );
}
