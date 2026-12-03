import { Inter, Orbitron } from 'next/font/google';
import './globals.css';
import { AuthProvider } from './context/AuthContext';

const inter = Inter({ subsets: ['latin'], variable: '--font-inter' });
const orbitron = Orbitron({ subsets: ['latin'], weight: '700', variable: '--font-orbitron' });

export const metadata = {
  title: 'CineVerse AI',
  description: 'Your conversational movie recommender',
  referrer: 'no-referrer',
};

// Content Security Policy. The site is a static export, so it ships as a
// <meta> tag: the browser only runs this site's own scripts and only talks to
// the CineVerse API, which stops injected code from loading external scripts
// or sending the login token anywhere else.
function contentSecurityPolicy() {
  let apiOrigin = '';
  try {
    apiOrigin = new URL(process.env.NEXT_PUBLIC_API_URL).origin;
  } catch {}
  const dev = process.env.NODE_ENV !== 'production';
  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self'",
    `connect-src 'self' ${apiOrigin}${dev ? ' ws: http://localhost:* http://127.0.0.1:*' : ''}`.trim(),
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    ...(dev ? [] : ['upgrade-insecure-requests']),
  ].join('; ');
}

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <head>
        <meta httpEquiv="Content-Security-Policy" content={contentSecurityPolicy()} />
      </head>
      <body className={`${inter.variable} ${orbitron.variable}`}>
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}
