import { useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import ITSidebar from './ITSidebar';
import Header from '../../components/layout/Header';

const ITLayout = () => {
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const location = useLocation();

  const toggleSidebar = () => setIsSidebarOpen(!isSidebarOpen);

  const getPageTitle = () => {
    if (location.pathname.includes('/announcements')) return 'رسائل وتنبيهات الفروع';
    if (location.pathname.includes('/access')) return 'إعدادات تفعيل خدمة الدعم الفني';
    return 'لوحة تحكم الدعم الفني (IT)';
  };

  return (
    <div className="app-layout">
      <ITSidebar isOpen={isSidebarOpen} toggleSidebar={toggleSidebar} />

      <main className="main-content">
        <Header toggleSidebar={toggleSidebar} title={getPageTitle()} />
        <div className="page-wrapper">
          <Outlet />
        </div>
      </main>
    </div>
  );
};

export default ITLayout;
