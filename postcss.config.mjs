// Tailwind v4 runs as a single PostCSS plugin. There is no tailwind.config.js:
// design tokens live in app/globals.css under @theme.
const config = {
  plugins: {
    "@tailwindcss/postcss": {},
  },
};

export default config;
