import type { NextConfig } from 'next';

const config: NextConfig = {
  poweredByHeader: false,
  transpilePackages: ['@schoolops/ui'],
  experimental: { useTypeScriptCli: false },
  async headers() {
    return [{source:'/:path*',headers:[{key:'Referrer-Policy',value:'no-referrer'}]}];
  },
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${process.env.API_ORIGIN || 'http://127.0.0.1:4000'}/api/:path*` }];
  },
};
export default config;
