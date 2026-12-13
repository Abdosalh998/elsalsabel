import { useState, useEffect } from 'react';
import { NavLink } from 'react-router-dom';
import { supportService } from '../../services/support.service';
import { 
  Building2, 
  Users, 
  LayoutDashboard,
  LogOut,
  FileBarChart2,
  LifeBuoy,
  Lock
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import '../../components/layout/Layout.css';
import logo from '../../assets/logo.jpg';

const AdminSidebar = ({ isOpen, toggleSidebar }) => {
  const { logout, user } = useAuth();
  const [supportAccess, setSupportAccess] = useState('active');

  useEffect(() => {
    let mounted = true;
    const checkAccess = async () => {
      try {
        const res = await supportService.getAccessStatus();
        if (mounted && res.success && res.data?.mode) {
          setSupportAccess(res.data.mode);
        }
      } catch {
        // default active
      }
    };
    checkAccess();
    const timer = setInterval(checkAccess, 60000);
    return () => { mounted = false; clearInterval(timer); };
  }, []);

  const menuItems = [
    { name: 'لوحة تحكم المدير', path: '/admin', icon: LayoutDashboard, exact: true },
    { name: 'الفروع', path: '/admin/branches', icon: Building2 },
    { name: 'تقارير ومراقبة الفروع', path: '/admin/reports', icon: FileBarChart2 },
    { name: 'المستخدمون', path: '/admin/users', icon: Users },
    ...(supportAccess !== 'hidden' ? [{ name: 'الدعم الفني', path: '/admin/support', icon: LifeBuoy, locked: supportAccess === 'locked' }] : []),
  ];

  return (
    <>
      <div className={`sidebar-overlay ${isOpen ? 'active' : ''}`} onClick={toggleSidebar}></div>
      <aside className={`sidebar ${isOpen ? 'open' : ''}`}>
        <div className="sidebar-header">
          <img src={logo} alt="السلسبيل" className="sidebar-logo" />
          <h2 className="sidebar-title">السلسبيل</h2>
          <p className="sidebar-subtitle">إدارة النظام</p>
        </div>

        <nav className="sidebar-nav">
          {menuItems.map((item) => (
            <NavLink
              key={item.path}
              to={item.path}
              end={item.exact}
              className={({ isActive }) => `sidebar-link ${isActive ? 'active' : ''}`}
              onClick={() => {
                if (window.innerWidth <= 768) toggleSidebar();
              }}
            >
              <item.icon className="sidebar-icon" size={20} />
              <span style={{ flex: 1 }}>{item.name}</span>
              {item.locked && <Lock size={14} style={{ opacity: 0.75 }} />}
            </NavLink>
          ))}
        </nav>

        <div className="sidebar-footer">
          <button className="sidebar-link logout-btn" onClick={logout}>
            <LogOut className="sidebar-icon" size={20} />
            <span>تسجيل الخروج</span>
          </button>
        </div>
      </aside>
    </>
  );
};

export default AdminSidebar;
