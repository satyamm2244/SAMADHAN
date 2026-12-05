import React from 'react';
import { Button } from './Button';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message || 'Unexpected rendering error' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#fefae0] p-6 text-[#01472e]">
          <div className="max-w-md rounded-[2.5rem] border border-[#01472e]/15 bg-[#e9edc9] p-8 text-center editorial-shadow">
            <h1 className="font-display text-3xl uppercase">Something Went Wrong</h1>
            <p className="mt-3 text-sm text-[#01472e]/80">{this.state.message}</p>
            <Button className="mt-6" onClick={() => window.location.reload()}>
              Reload Platform
            </Button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
