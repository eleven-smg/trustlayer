import type { ReactNode } from 'react';
import { Layout } from './components/Layout';
import { EmptyState, PageHeader } from './components/ui';
import { ToastProvider } from './lib/toast';
import { useHashRoute } from './lib/useHashRoute';
import Overview from './pages/Overview';

function RoutePlaceholder({ title, description }: { title: string; description: string }) {
  return (
    <div>
      <PageHeader eyebrow="TrustLayer workspace" title={title} description={description} />
      <EmptyState
        icon="◇"
        title="This surface is next in the build queue"
        description="The design system, navigation and typed API client are ready. The full page for this route lands in the next roadmap slice."
      />
    </div>
  );
}

function Router() {
  const { path, segments } = useHashRoute();

  let page: ReactNode;
  if (path === '/') {
    page = <Overview />;
  } else if (segments[0] === 'jobs') {
    page =
      segments.length > 1 ? (
        <RoutePlaceholder
          title={`Job #${segments[1]}`}
          description="State timeline, role actions, receipts and on-chain links for a single escrow job."
        />
      ) : (
        <RoutePlaceholder
          title="Jobs"
          description="Create and drive escrow jobs through funding, delivery, approval, disputes and refunds."
        />
      );
  } else if (segments[0] === 'policies') {
    page = (
      <RoutePlaceholder
        title="Policies"
        description="Spend guardrails: per-transaction caps, daily caps, allowlists, pause controls and dry-run simulation."
      />
    );
  } else if (segments[0] === 'receipts') {
    page = (
      <RoutePlaceholder
        title="Receipts"
        description="Seller-signed delivery receipts, x402 payment proofs and CSV exports."
      />
    );
  } else if (segments[0] === 'verify') {
    page = (
      <RoutePlaceholder
        title="Verify delivery"
        description="Paste a payload, delivery hash and receipt to verify hash, signature and on-chain binding."
      />
    );
  } else {
    page = (
      <RoutePlaceholder
        title="Not found"
        description="That route does not exist. Use the navigation to return to the dashboard."
      />
    );
  }

  return <Layout path={path}>{page}</Layout>;
}

export default function App() {
  return (
    <ToastProvider>
      <Router />
    </ToastProvider>
  );
}
