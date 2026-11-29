import { Toaster } from "@/components/ui/toaster"
import { QueryClientProvider } from '@tanstack/react-query'
import { queryClientInstance } from '@/lib/query-client'
import { BrowserRouter as Router, Route, Routes, Navigate } from 'react-router-dom';
import ProtectedRoute from '@/components/ProtectedRoute';
import Layout from '@/components/Layout';
import Login from './pages/Login';
import Home from './pages/Home';
import FormEditor from './pages/FormEditor';
import Share from './pages/Share';
import Submissions from './pages/Submissions';
import Sign from './pages/Sign';
import PageNotFound from './lib/PageNotFound';
import { AuthProvider } from '@/lib/AuthContext';
import ScrollToTop from './components/ScrollToTop';
import { DiscoveryDetail, DiscoveryList, DiscoveryNew } from './pages/sales/Discovery';
import { DealDetail, DealForm, DealsList } from './pages/sales/Deals';
import { BillingDetail, BillingList, BillingNew } from './pages/sales/Billing';
import SalesSettings from './pages/sales/Settings';
import CollectionsBoard from './pages/collections/Board';
import CollectionsHistory from './pages/collections/History';
import ConferenceRegistrations from "@/pages/conferences/Registrations";
import AgreementText from './pages/sales/AgreementText';
import { inCrm } from '@/sales/embed';
import { t } from '@/i18n';

// the ticket from the CRM ran out (or was not accepted): there is no sign-in page to send them to
const CrmExpired = () => (
  <div className="flex min-h-screen flex-col items-center justify-center gap-2 px-4 text-center">
    <h1 className="text-xl font-semibold">{t("החיבור מה-CRM פג")}</h1>
    <p className="text-sm text-muted-foreground">{t("סגרו את החלון ופתחו אותו שוב מכרטיס הלקוח.")}</p>
  </div>
);

// Served at /contracts/ (vite base). /sign is the public page the customer opens; everything
// under Layout needs the site admin sign-in (api/auth/*).
const AppRoutes = () => (
  <Routes>
    <Route path="/login" element={<Login />} />
    <Route path="/sign" element={<Sign />} />
    <Route element={<ProtectedRoute unauthenticatedElement={inCrm ? <CrmExpired /> : <Navigate to="/login" replace />} />}>
      <Route element={<Layout />}>
        <Route path="/" element={<Home />} />
        <Route path="/editor" element={<FormEditor />} />
        <Route path="/share" element={<Share />} />
        <Route path="/submissions" element={<Submissions />} />
        <Route path="/sales/discovery" element={<DiscoveryList />} />
        <Route path="/sales/discovery/new" element={<DiscoveryNew />} />
        <Route path="/sales/discovery/:id" element={<DiscoveryDetail />} />
        <Route path="/sales/deals" element={<DealsList />} />
        <Route path="/sales/deals/new" element={<DealForm />} />
        <Route path="/sales/deals/:id" element={<DealDetail />} />
        <Route path="/sales/deals/:id/edit" element={<DealForm />} />
        <Route path="/sales/billing" element={<BillingList />} />
        <Route path="/sales/billing/new" element={<BillingNew />} />
        <Route path="/sales/billing/:id" element={<BillingDetail />} />
        <Route path="/sales/settings" element={<SalesSettings />} />
        <Route path="/sales/agreement" element={<AgreementText />} />
        <Route path="/collections" element={<CollectionsBoard />} />
        <Route path="/collections/history" element={<CollectionsHistory />} />
        <Route path="/conferences" element={<ConferenceRegistrations />} />
      </Route>
    </Route>
    <Route path="*" element={<PageNotFound />} />
  </Routes>
);

function App() {
  return (
    <AuthProvider>
      <QueryClientProvider client={queryClientInstance}>
        <Router basename={import.meta.env.BASE_URL.replace(/\/$/, "")}>
          <ScrollToTop />
          <AppRoutes />
        </Router>
        <Toaster />
      </QueryClientProvider>
    </AuthProvider>
  )
}

export default App
