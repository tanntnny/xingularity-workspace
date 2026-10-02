/* eslint-disable @typescript-eslint/no-require-imports */
/** @type {import('tailwindcss').Config} */
module.exports = {
  presets: [require('../Xingular UI/tailwind-preset.cjs')],
  content: [
    './src/renderer/index.html',
    './src/renderer/src/**/*.{js,ts,jsx,tsx}',
    '../Xingular UI/src/**/*.{ts,tsx}'
  ]
}
