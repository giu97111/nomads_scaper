/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    './app/**/*.{js,ts,jsx,tsx,mdx}',
    './components/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        brand: {
          dark:    '#0A0A0A',
          card:    '#141414',
          border:  '#1F1F1F',
          accent:  '#9BA696',
          blue:    '#1D5B78',
          beige:   '#F0EEE8',
          red:     '#E85D3A',
        },
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
