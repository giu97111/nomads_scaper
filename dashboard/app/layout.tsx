import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Nomads Scraper',
  description: 'Dashboard per scraping ristoranti ed eventi',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="it">
      <body>{children}</body>
    </html>
  );
}
