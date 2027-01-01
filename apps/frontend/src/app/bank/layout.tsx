import { BankDataProvider } from '@/components/providers/BankDataProvider';

export default function BankLayout({ children }: { children: React.ReactNode }) {
  return <BankDataProvider>{children}</BankDataProvider>;
}
