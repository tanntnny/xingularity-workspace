module.exports = {
  presets: [require('../../../ui/tailwind-preset.cjs')],
  content: [
    './quicklook/renderer/index.html',
    './quicklook/renderer/src/**/*.{ts,tsx}',
    '../ui/src/**/*.{ts,tsx}'
  ]
}
