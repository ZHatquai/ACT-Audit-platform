/** @type {import('tailwindcss').Config} */
// The Corporate brand tokens — see .claude/skills/the-corporate-brand/SKILL.md
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        ink: '#000000',
        stone: '#B6B09F',
        linen: '#EAE4D5',
        chalk: '#F2F2F2',
        lime: '#C8F135',
        error: '#C0392B',
        success: '#2E7D32',
      },
      fontFamily: {
        display: ['"Playfair Display"', 'Georgia', 'serif'],
        body: ['"DM Sans"', 'system-ui', 'sans-serif'],
      },
      borderWidth: {
        hairline: '0.5px',
      },
      maxWidth: {
        page: '1120px',
      },
    },
  },
  plugins: [],
};
