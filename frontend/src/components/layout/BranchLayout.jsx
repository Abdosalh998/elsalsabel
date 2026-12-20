import { useState, useEffect } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import Sidebar from './Sidebar';
import Header from './Header';
import ITAnnouncementModal from '../support/ITAnnouncementModal';

const BranchLayout = () => {
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const location = useLocation();

  const toggleSidebar = () => setIsSidebarOpen(!isSidebarOpen);

  // Define page titles based on routes
  const getPageTitle = () => {
    const path = location.pathname;
    if (path.includes('/factory/unified-parties')) return 'الحسابات الموحدة 360° (متعددو الأدوار)';
    if (path.includes('/factory/smart-import')) return 'مركز الاستيراد الذكي المجمّع';
    if (path.includes('/factory/customer-ledger')) return 'حركة عملاء القطاعات والإدارة';
    if (path.includes('/factory/customer-balances')) return 'أرصدة العملاء ومطابقة الأوزان';
    if (path.includes('/factory/customers')) return 'دليل عملاء المصنع والأصناف';
    if (path.includes('/factory/extrusion-suppliers')) return 'موردين تشغيل القطاعات';
    if (path.includes('/factory/scales')) return 'الموازين والنولون';
    if (path.includes('/factory/suppliers')) return 'موردين الخامات والأرصدة';
    if (path.includes('/factory/furnace-wages-fuel')) return 'أجور الأفران والسولار';
    if (path.includes('/factory/furnace-logs')) return 'صالة الأفران والمرتجعات';
    if (path.includes('/factory/production')) return 'تشغيل القوالب والمدخلات';
    if (path.includes('/customers')) return 'إدارة العملاء';
    if (path.includes('/balances')) return 'أرصدة العملاء';
    if (path.includes('/inventory') || path.includes('/purchases')) return 'المخزن';
    if (path.includes('/sales')) return 'المبيعات';
    if (path.includes('/returns')) return 'المرتجعات';
    if (path.includes('/treasury')) return 'الخزينة';
    if (path.includes('/expenses')) return 'المصروفات';
    if (path.includes('/transfers')) return 'التحويلات';
    if (path.includes('/reports')) return 'التقارير';
    if (path.includes('/support')) return 'الدعم الفني';
    if (path.includes('/pos')) return '⚡ المتحكم الرئيسي';
    return 'الرئيسية';
  };

  // Sidebar is now a drawer on all screens, controlled by the user.

  return (
    <div className="app-layout">
      <Sidebar isOpen={isSidebarOpen} toggleSidebar={toggleSidebar} />

      <main className="main-content">
        <Header toggleSidebar={toggleSidebar} title={getPageTitle()} />
        <div className="page-wrapper">
          <Outlet />
        </div>
      </main>
      <ITAnnouncementModal />
    </div>
  );
};

export default BranchLayout;
