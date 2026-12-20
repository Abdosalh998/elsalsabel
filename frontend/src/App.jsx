import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import { AuthProvider } from './context/AuthContext';
import ProtectedRoute from './routes/ProtectedRoute';
import LoginPage from './pages/Login/LoginPage';
import AdminLayout from './pages/admin/AdminLayout';
import AdminDashboard from './pages/admin/AdminDashboard';
import AdminBranches from './pages/admin/AdminBranches';
import AdminUsers from './pages/admin/AdminUsers';
import AdminBranchView from './pages/admin/AdminBranchView';
import AdminReportsPage from './pages/admin/AdminReportsPage';
import BranchLayout from './components/layout/BranchLayout';
import BranchDashboard from './pages/branch/BranchDashboard';
import CustomersPage from './pages/branch/CustomersPage';
import BalancesPage from './pages/branch/BalancesPage';
import InventoryPage from './pages/branch/InventoryPage';
import SalesPage from './pages/branch/SalesPage';
import TreasuryPage from './pages/branch/TreasuryPage';
import ExpensesPage from './pages/branch/ExpensesPage';
import PurchasesPage from './pages/branch/PurchasesPage';
import POSPage from './pages/branch/POSPage';
import ReportsPage from './pages/branch/ReportsPage';
import TransfersPage from './pages/branch/TransfersPage';
import ReturnsPage from './pages/branch/ReturnsPage';
import ColoringPage from './pages/branch/ColoringPage';
import CustodyPage from './pages/branch/CustodyPage';
import StocktakingPage from './pages/branch/StocktakingPage';
import JardPage from './pages/branch/JardPage';
import FactoryCustomersPage from './pages/factory/FactoryCustomersPage';
import FactoryCustomerLedgerPage from './pages/factory/FactoryCustomerLedgerPage';
import FactoryCustomerBalancesPage from './pages/factory/FactoryCustomerBalancesPage';
import FactorySuppliersPage from './pages/factory/FactorySuppliersPage';
import FactoryScalesPage from './pages/factory/FactoryScalesPage';
import FactoryExtrusionPage from './pages/factory/FactoryExtrusionPage';
import FactoryProductionPage from './pages/factory/FactoryProductionPage';
import FactoryFurnaceLogsPage from './pages/factory/FactoryFurnaceLogsPage';
import FactoryFurnaceWagesFuelPage from './pages/factory/FactoryFurnaceWagesFuelPage';
import FactoryDashboard from './pages/factory/FactoryDashboard';
import FactoryInventoryPage from './pages/factory/FactoryInventoryPage';
import FactoryReportsPage from './pages/factory/FactoryReportsPage';
import FactorySalesPage from './pages/factory/FactorySalesPage';
import FactoryPurchasesPage from './pages/factory/FactoryPurchasesPage';
import FactoryUnifiedPartiesPage from './pages/factory/FactoryUnifiedPartiesPage';
import FactorySmartImportPage from './pages/factory/FactorySmartImportPage';
import SupportPage from './pages/support/SupportPage';
import ITLayout from './pages/it/ITLayout';
import ITDashboardPage from './pages/it/ITDashboardPage';
import { useAuth } from './context/AuthContext';
import './index.css';

const BranchIndexRoute = () => {
  const { user } = useAuth();
  if (user?.branch_type === 'factory') {
    return <FactoryDashboard />;
  }
  return <BranchDashboard />;
};

const BranchInventoryRoute = () => {
  const { user } = useAuth();
  if (user?.branch_type === 'factory') {
    return <FactoryInventoryPage />;
  }
  return <InventoryPage />;
};

const BranchReportsRoute = () => {
  const { user } = useAuth();
  if (user?.branch_type === 'factory') {
    return <FactoryReportsPage />;
  }
  return <ReportsPage />;
};

const BranchSalesRoute = () => {
  const { user } = useAuth();
  if (user?.branch_type === 'factory') {
    return <FactorySalesPage />;
  }
  return <SalesPage />;
};

const BranchPurchasesRoute = () => {
  const { user } = useAuth();
  if (user?.branch_type === 'factory') {
    return <FactoryPurchasesPage />;
  }
  return <PurchasesPage />;
};

function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Toaster
          position="top-center"
          toastOptions={{
            duration: 3500,
            style: {
              fontFamily: 'Cairo, sans-serif',
              fontSize: '0.9rem',
              direction: 'rtl',
              borderRadius: '10px',
              boxShadow: '0 8px 24px rgba(15,35,64,0.15)',
            },
            success: {
              style: { background: '#DCFCE7', color: '#16A34A', border: '1px solid #BBF7D0' },
            },
            error: {
              style: { background: '#FEE2E2', color: '#DC2626', border: '1px solid #FECACA' },
            },
          }}
        />

        <Routes>
          {/* Public */}
          <Route path="/login" element={<LoginPage />} />

          {/* Admin */}
          <Route
            path="/admin"
            element={
              <ProtectedRoute roles={['admin']}>
                <AdminLayout />
              </ProtectedRoute>
            }
          >
            <Route index element={<AdminDashboard />} />
            <Route path="branches" element={<AdminBranches />} />
            <Route path="branches/:branchId" element={<AdminBranchView />} />
            <Route path="reports" element={<AdminReportsPage />} />
            <Route path="users" element={<AdminUsers />} />
            <Route path="support" element={<SupportPage />} />
          </Route>

          {/* Branch — Phase 2 */}
          <Route
            path="/branch"
            element={
              <ProtectedRoute roles={['branch_user']}>
                <BranchLayout />
              </ProtectedRoute>
            }
          >
            <Route index element={<BranchIndexRoute />} />
            <Route path="customers" element={<CustomersPage />} />
            <Route path="factory/customers" element={<FactoryCustomersPage />} />
            <Route path="factory/unified-parties" element={<FactoryUnifiedPartiesPage />} />
            <Route path="factory/smart-import" element={<FactorySmartImportPage />} />
            <Route path="factory/customer-ledger" element={<FactoryCustomerLedgerPage />} />
            <Route path="factory/customer-balances" element={<FactoryCustomerBalancesPage />} />
            <Route path="factory/suppliers" element={<FactorySuppliersPage />} />
            <Route path="factory/scales" element={<FactoryScalesPage />} />
            <Route path="factory/extrusion-suppliers" element={<FactoryExtrusionPage />} />
            <Route path="factory/production" element={<FactoryProductionPage />} />
            <Route path="factory/furnace-logs" element={<FactoryFurnaceLogsPage />} />
            <Route path="factory/furnace-wages-fuel" element={<FactoryFurnaceWagesFuelPage />} />
            <Route path="balances" element={<BalancesPage />} />
            <Route path="inventory" element={<BranchInventoryRoute />} />
            <Route path="sales" element={<BranchSalesRoute />} />
            <Route path="returns" element={<ReturnsPage />} />
            <Route path="treasury" element={<TreasuryPage />} />
            <Route path="expenses" element={<ExpensesPage />} />
            <Route path="custody" element={<CustodyPage />} />
            <Route path="purchases" element={<BranchPurchasesRoute />} />
            <Route path="coloring" element={<ColoringPage />} />
            <Route path="pos" element={<POSPage />} />
            <Route path="reports" element={<BranchReportsRoute />} />
            <Route path="transfers" element={<TransfersPage />} />
            <Route path="jard" element={<JardPage />} />
            <Route path="stocktaking" element={<StocktakingPage />} />
            <Route path="support" element={<SupportPage />} />
          </Route>

          {/* IT Support Portal */}
          <Route
            path="/it"
            element={
              <ProtectedRoute roles={['it_support']}>
                <ITLayout />
              </ProtectedRoute>
            }
          >
            <Route index element={<ITDashboardPage mode="tickets" />} />
            <Route path="announcements" element={<ITDashboardPage mode="announcements" />} />
            <Route path="access" element={<ITDashboardPage mode="access" />} />
          </Route>


          {/* Default redirect */}
          <Route path="/" element={<Navigate to="/login" replace />} />
          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
