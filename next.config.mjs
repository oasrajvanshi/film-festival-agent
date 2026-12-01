/** @type {import('next').NextConfig} */
export default {
  reactStrictMode: true,
  // No Next.js dev badge in the corner (it sat on top of the dashboard's controls).
  devIndicators: false,
  // The presentation lives in public/deck; serve it at /deck and /deck/.
  async rewrites() {
    return [{ source: '/deck', destination: '/deck/index.html' }];
  },
};
