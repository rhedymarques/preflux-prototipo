// Gera preflux_app.html: um único arquivo com CSS, JS e favicon embutidos,
// para abrir com duplo clique (file://) sem servidor nem instalação.
// Uso: pnpm build:single  (roda `vite build` e depois este script)
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const dist = path.join(root, 'dist')
const out = path.join(root, 'preflux_app.html')

if (!existsSync(path.join(dist, 'index.html'))) {
  console.error('dist/index.html não encontrado. Rode `pnpm build` antes.')
  process.exit(1)
}

let html = readFileSync(path.join(dist, 'index.html'), 'utf8')
const resolveAsset = (href) => path.join(dist, href.replace(/^\.?\//, ''))
// Evita que "</script>" dentro do bundle feche a tag inline.
const safeJs = (code) => code.replace(/<\/script/gi, '<\\/script')

// Importante: sempre usar função como replacer — o bundle contém sequências "$&", "$1"
// etc. que seriam interpretadas como padrões especiais se passadas como string.
html = html.replace(
  /<link rel="stylesheet"[^>]*href="([^"]+\.css)"[^>]*>/g,
  (_m, href) => `<style>\n${readFileSync(resolveAsset(href), 'utf8')}\n</style>`,
)

html = html.replace(
  /<script type="module"[^>]*src="([^"]+\.js)"[^>]*><\/script>/g,
  (_m, src) => `<script type="module">\n${safeJs(readFileSync(resolveAsset(src), 'utf8'))}\n</script>`,
)

html = html.replace(/<link rel="icon"[^>]*href="([^"]+\.png)"[^>]*>/g, (m, href) => {
  const file = resolveAsset(href)
  if (!existsSync(file)) return m
  const b64 = readFileSync(file).toString('base64')
  return `<link rel="icon" type="image/png" href="data:image/png;base64,${b64}" />`
})

if (/src="[^"]*assets\//.test(html) || /href="[^"]*assets\//.test(html)) {
  console.error('Ainda há referências a dist/assets no HTML gerado. Verifique o script.')
  process.exit(1)
}

writeFileSync(out, html)
console.log(`preflux_app.html gerado (${(Buffer.byteLength(html) / 1024).toFixed(0)} KB)`)
