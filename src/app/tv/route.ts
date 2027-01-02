import { readFileSync } from "node:fs"
import { join } from "node:path"

// Documento público gerado no build. O TV Box não precisa executar o bundle
// do Next/React. Nenhum parâmetro, cookie ou dado da aula entra neste HTML.
export const dynamic = "force-static"

export function GET() {
  const pasta = join(process.cwd(), "src/app/tv")
  const modelo = readFileSync(join(pasta, "tv.html"), "utf8")
  const estilos = readFileSync(join(pasta, "tv.css"), "utf8")
  const rotacao = readFileSync(join(pasta, "rotacao.js"), "utf8")
  // YouTube pausado por falta de áudio HDMI. Os arquivos youtube.{html,css,js}
  // ficam fora do painel. A integração completa com cliente.js está em 5a04140.
  // const player = readFileSync(join(pasta, "youtube.js"), "utf8")
  const cliente = readFileSync(join(pasta, "cliente.js"), "utf8")
  const fontes = join(process.cwd(), "node_modules/@fontsource")
  const normal = readFileSync(join(fontes, "barlow/files/barlow-latin-600-normal.woff2"), "base64")
  const titulo = readFileSync(
    join(fontes, "barlow-condensed/files/barlow-condensed-latin-700-normal.woff2"),
    "base64",
  )
  const html = modelo
    .replace("/* estilos */", () =>
      estilos.replace("BARLOW_NORMAL", normal).replace("BARLOW_TITULO", titulo),
    )
    .replace("/* painel */", () => `${rotacao}\n${cliente}`)
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex, nofollow",
    },
  })
}
