/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    './public/**/*.{html,js}',
    './src/**/*.{css,js}'
  ],
  safelist: [
    'line-clamp-1',
    'line-clamp-2'
  ],
  theme: {
    extend: {},
  },
  plugins: [],
}
