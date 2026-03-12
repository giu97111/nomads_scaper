const path = require('path');
const fs = require('fs');

// Carica variabili da pipeline/.env (Mapbox, Google, Gemini)
const pipelineEnv = path.join(__dirname, '../pipeline/.env');
const pipelineEnvVars = {};
if (fs.existsSync(pipelineEnv)) {
  fs.readFileSync(pipelineEnv, 'utf8').split('\n').forEach((line) => {
    const m = line.match(/^\s*([^#=]+)=(.*)$/);
    if (m) {
      const key = m[1].trim();
      const val = m[2].trim().replace(/^["']|["']$/g, '');
      const loadKeys = ['NEXT_PUBLIC_MAPBOX_TOKEN', 'GOOGLE_MAPS_API_KEY', 'GEMINI_API_KEY'];
      if (key.startsWith('NEXT_PUBLIC_') || loadKeys.includes(key)) {
        pipelineEnvVars[key] = val;
        process.env[key] = val;
      }
    }
  });
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  env: pipelineEnvVars,
  webpack: (config) => {
    config.resolve.alias['@pipeline'] = path.join(__dirname, '../pipeline');
    return config;
  },
  experimental: {
    serverComponentsExternalPackages: [
      '@googlemaps/google-maps-services-js',
      '@google/generative-ai',
      'ngeohash',
    ],
  },
};

module.exports = nextConfig;
