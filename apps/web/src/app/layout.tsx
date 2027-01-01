import type { Metadata } from 'next';
import { Plus_Jakarta_Sans } from 'next/font/google';
import '@isp/ui/styles.css';
import { Providers } from '@/components/Providers';
import { t } from '@/lib/i18n';

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  display: 'swap',
  variable: '--font-plus-jakarta-sans',
});

export const metadata: Metadata = {
  title: t.appName,
  description: 'Multi-tenant ISP operations, CRM, and billing platform',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={plusJakartaSans.variable}>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
