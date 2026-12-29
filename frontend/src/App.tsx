import type { ReactNode } from 'react';
import { Layout } from './components/Layout';
import { EmptyState, PageHeader } from './components/ui';
import { ToastProvider } from './lib/toast';
import { useHashRoute } from './lib/useHashRoute';
import Dashboard from './pages/Dashboard';
import JobDetail from './pages/JobDetail';
import Overview from './pages/Overview';
import Policies from './pages/Policies';
import Receipts from './pages/Receipts';
import Verify from './pages/Verify';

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
    if (segments.length > 1) {
      const id = Number(segments[1]);
      page = Number.isInteger(id) && id > 0 ? (
        <JobDetail jobId={id} />
      ) : (
        <RoutePlaceholder
          title={`Job #${segments[1]}`}
          description="State timeline, role actions, receipts and on-chain links for a single escrow job."
        />
      );
    } else {
      page = <Dashboard />;
    }
  } else if (segments[0] === 'policies') {
    page = <Policies />;
  } else if (segments[0] === 'receipts') {
    page = <Receipts />;
  } else if (segments[0] === 'verify') {
    const routeJobId = segments[1] === 'job' && segments[2] ? Number(segments[2]) : Number.NaN;
    page = <Verify initialJobId={Number.isInteger(routeJobId) && routeJobId > 0 ? routeJobId : undefined} />;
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
