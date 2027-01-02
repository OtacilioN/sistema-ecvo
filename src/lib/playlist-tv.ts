export type PlaylistTv = {
  playlistId: string
  sessao: string
  tocando: boolean
  volume: number
  repetir: boolean
  pulos: number
  reproducao: number
  versao: number
}

export type ComandoTv =
  | { tipo: "definir"; url: string }
  | { tipo: "remover" | "tocar" | "pausar" | "proxima" | "anterior" }
  | { tipo: "volume"; volume: number }
  | { tipo: "repetir"; repetir: boolean }
