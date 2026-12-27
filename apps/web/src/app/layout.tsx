import type { Metadata } from 'next';
import '@isp/ui/styles.css';
import { Providers } from '@/components/Providers';
import { t } from '@/lib/i18n';

export const metadata: Metadata = {
  title: t.appName,
  description: 'Multi-tenant ISP operations platform — Phase 1 foundation',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
