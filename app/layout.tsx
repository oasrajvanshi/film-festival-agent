import './globals.css';
import type { ReactNode } from 'react';

export const metadata = {
  title: 'Usher',
  description: 'Usher your festival with ease. The festival agent for organizers, staff, guests, attendees and vendors (Group Blue prototype, made-up data).',
  appleWebApp: { capable: true, title: 'Usher', statusBarStyle: 'black-translucent' as const },
};

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover' as const,
  themeColor: '#120b09',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Must run before the app: gives each presentation frame its own storage space. */}
        {/* eslint-disable-next-line @next/next/no-sync-scripts */}
        <script src="/space.js" />
        {/* In the deck's live-demo frames (?demoframe=1) the pointer is the deck's cartoon hand from the first frame. */}
        <script dangerouslySetInnerHTML={{ __html: "if(/[?&]demoframe=1/.test(location.search))document.documentElement.classList.add('deck-hand')" }} />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo:wght@400;500;600;700&family=Montserrat:wght@600;700;800&family=DM+Mono:wght@400;500&family=Limelight&display=swap" />
      </head>
      <body>{children}</body>
    </html>
  );
}
