module.exports = {
  presets: [require('../../../Xingular UI/tailwind-preset.cjs')],
  content: [
    './quicklook/renderer/index.html',
    './quicklook/renderer/src/**/*.{ts,tsx}',
    '../Xingular UI/src/**/*.{ts,tsx}'
  ]
}
