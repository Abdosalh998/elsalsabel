import { useState, useEffect } from 'react';
import { NavLink } from 'react-router-dom';
import { supportService } from '../../services/support.service';
import {
  Users,
  Wallet,
  Package,
  ShoppingCart,
  Landmark,
  Receipt,
  Truck,
  LayoutDashboard,
  LogOut,
  Zap,
  FileText,
  ArrowLeftRight,
  RotateCcw,
  Palette,
  HandCoins,
  ClipboardCheck,
  Layers,
  BookOpen,
  Scale,
  Flame,
  Warehouse,
  Fuel,
  LifeBuoy,
  Lock,
  UserCheck,
  UploadCloud
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import './Layout.css';
import logo from '../../assets/logo.jpg';

const Sidebar = ({ isOpen, toggleSidebar }) => {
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
        // default active on transient error
      }
    };
    checkAccess();
    const timer = setInterval(checkAccess, 60000);
    return () => { mounted = false; clearInterval(timer); };
  }, []);

  const tradingMenuItems = [
    { name: 'الرئيسية', path: '/branch', icon: LayoutDashboard, exact: true },
    { name: 'المتحكم', path: '/branch/pos', icon: Zap, highlight: true },
    { name: 'العملاء', path: '/branch/customers', icon: Users },
    { name: 'أرصدة العملاء', path: '/branch/balances', icon: Wallet },
    { name: 'المخزن', path: '/branch/inventory', icon: Package },
    { name: 'الجرد', path: '/branch/jard', icon: Layers },
    { name: 'المشتريات', path: '/branch/purchases', icon: Truck },
    { name: 'التلوين', path: '/branch/coloring', icon: Palette },
    { name: 'المبيعات', path: '/branch/sales', icon: ShoppingCart },
    { name: 'المرتجعات', path: '/branch/returns', icon: RotateCcw },
    { name: 'الخزينة', path: '/branch/treasury', icon: Landmark },
    { name: 'المصروفات', path: '/branch/expenses', icon: Receipt },
    { name: 'العهد', path: '/branch/custody', icon: HandCoins },
    { name: 'التحويلات', path: '/branch/transfers', icon: ArrowLeftRight },
    { name: 'التقارير', path: '/branch/reports', icon: FileText },
    ...(supportAccess !== 'hidden' ? [{ name: 'الدعم الفني', path: '/branch/support', icon: LifeBuoy, locked: supportAccess === 'locked' }] : []),
  ];

  // المرحلة 1-4 لفرع المصنع: الرئيسية + العملاء + الموردين والموازين + التشغيل + المخزن والخزينة والمصروفات والعهد والتحويلات والتقارير
  const factoryMenuItems = [
    { name: 'الرئيسية', path: '/branch', icon: LayoutDashboard, exact: true },
    { name: 'الحسابات الموحدة 360°', path: '/branch/factory/unified-parties', icon: UserCheck },
    { name: 'الاستيراد الذكي المجمّع', path: '/branch/factory/smart-import', icon: UploadCloud },
    { name: 'دليل عملاء المصنع والأصناف', path: '/branch/factory/customers', icon: Users },
    { name: 'حركة عملاء القطاعات والإدارة', path: '/branch/factory/customer-ledger', icon: BookOpen },
    { name: 'أرصدة العملاء ومطابقة الأوزان', path: '/branch/factory/customer-balances', icon: Wallet },
    { name: 'موردين الخامات والأرصدة', path: '/branch/factory/suppliers', icon: Truck },
    { name: 'الموازين والنولون', path: '/branch/factory/scales', icon: Scale },
    { name: 'موردين تشغيل القطاعات', path: '/branch/factory/extrusion-suppliers', icon: ArrowLeftRight },
    { name: 'تشغيل القوالب والمدخلات', path: '/branch/factory/production', icon: Flame },
    { name: 'صالة الأفران والمرتجعات', path: '/branch/factory/furnace-logs', icon: Warehouse },
    { name: 'أجور الأفران والسولار', path: '/branch/factory/furnace-wages-fuel', icon: Fuel },
    { name: 'المبيعات', path: '/branch/sales', icon: ShoppingCart },
    { name: 'المشتريات', path: '/branch/purchases', icon: Truck },
    { name: 'المخزن', path: '/branch/inventory', icon: Package },
    { name: 'الخزينة', path: '/branch/treasury', icon: Landmark },
    { name: 'المصروفات', path: '/branch/expenses', icon: Receipt },
    { name: 'العهد', path: '/branch/custody', icon: HandCoins },
    { name: 'التحويلات', path: '/branch/transfers', icon: ArrowLeftRight },
    { name: 'التقارير', path: '/branch/reports', icon: FileText },
    ...(supportAccess !== 'hidden' ? [{ name: 'الدعم الفني', path: '/branch/support', icon: LifeBuoy, locked: supportAccess === 'locked' }] : []),
  ];

  const menuItems = user?.branch_type === 'factory' ? factoryMenuItems : tradingMenuItems;

  return (
    <>
      <div className={`sidebar-overlay ${isOpen ? 'active' : ''}`} onClick={toggleSidebar}></div>
      <aside className={`sidebar ${isOpen ? 'open' : ''}`}>
        <div className="sidebar-header">
          <img src={logo} alt="السلسبيل" className="sidebar-logo" />
          <h2 className="sidebar-title">السلسبيل</h2>
          <p className="sidebar-subtitle">{user?.branch_name || 'لوحة الفرع'}</p>
        </div>

        <nav className="sidebar-nav">
          {menuItems.map((item) => (
            <NavLink
              key={item.path}
              to={item.path}
              end={item.exact}
              className={({ isActive }) => `sidebar-link ${isActive ? 'active' : ''} ${item.highlight ? 'pos-highlight' : ''}`}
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

export default Sidebar;
