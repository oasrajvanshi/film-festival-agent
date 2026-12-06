/** @type {import('next').NextConfig} */
export default {
  reactStrictMode: true,
  // No Next.js dev badge in the corner (it sat on top of the dashboard's controls).
  devIndicators: false,
  // The presentation lives in public/deck; serve it at /deck and /deck/. Option 2 lives in public/deck2.
  async rewrites() {
    return [
      { source: '/deck', destination: '/deck/index.html' },
      // Option 2 of the deck (class feedback, Dec 4); /deck stays as it is.
      { source: '/deck2', destination: '/deck2/index.html' },
    ];
  },
};
