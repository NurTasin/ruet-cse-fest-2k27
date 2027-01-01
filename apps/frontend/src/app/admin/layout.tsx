import { AdminDataProvider } from '@/components/providers/AdminDataProvider';

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return <AdminDataProvider>{children}</AdminDataProvider>;
}
