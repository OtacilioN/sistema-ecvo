import type { Metadata } from "next"
import "@fontsource/barlow-condensed/latin-700.css"
import "@fontsource/barlow/latin-600.css"
import { TelaTv } from "./tela-tv"

export const metadata: Metadata = {
  title: "TV da escola",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
}

// Shell público sem nomes ou avisos. A autorização é verificada em cada consulta a /api/tv.
export default function TvPage() {
  return <TelaTv />
}
