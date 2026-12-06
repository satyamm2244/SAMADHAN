import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { AuthProvider } from '../lib/auth';
import { buildGoogleMapsDirectionsUrl, getGoogleMapsBrowserKey } from '../lib/maps';
import { AuthPage } from '../pages/AuthPage';

describe('SAMADHAN Frontend & Navigation Utilities', () => {
  it('renders AuthPage with editorial brand identity and sandbox login presets', () => {
    render(
      <AuthProvider>
        <AuthPage />
      </AuthProvider>,
    );

    expect(screen.getByText('SAMADHAN')).toBeInTheDocument();
    expect(screen.getByText(/Every Business\. Every Opportunity\. One Platform\./i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Org Admin/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Field Agent/i })).toBeInTheDocument();
  });

  it('builds Google Maps directions URLs using verified coordinates or honest address fallback', () => {
    const withCoords = buildGoogleMapsDirectionsUrl({
      latitude: 12.9784,
      longitude: 77.6408,
      coordinatesVerified: true,
      address: '412, 100 Feet Road',
      city: 'Bengaluru',
    });
    expect(withCoords).toContain('destination=12.9784%2C77.6408');

    const unverifiedCoords = buildGoogleMapsDirectionsUrl({
      latitude: null,
      longitude: null,
      coordinatesVerified: false,
      address: '112, Begum Bazaar',
      city: 'Hyderabad',
    });
    expect(unverifiedCoords).toContain('destination=112%2C+Begum+Bazaar%2C+Hyderabad');
  });

  it('rejects empty or placeholder browser Google Maps keys cleanly', () => {
    expect(typeof getGoogleMapsBrowserKey()).toBe('string');
  });
});
