/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        jeopardy: {
          blue: '#0000aa',
          gold: '#55ffff',
          dark: '#aaaaaa',
        },
      },
      fontFamily: {
        swiss: ['"Tiny5"', '"Courier New"', 'monospace'],
      },
    },
  },
  plugins: [],
};
