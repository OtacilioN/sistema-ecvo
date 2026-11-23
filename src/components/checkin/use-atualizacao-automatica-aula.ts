"use client"

import { useEffect } from "react"
import type { JanelaAtualizacaoAula } from "@/lib/janela-atualizacao-aula"

const INTERVALO_MS = 30_000
const ATRASO_MAXIMO_TIMER_MS = 2_147_483_647

export function agendarAtualizacaoAula(
  { inicioMs, fimMs }: JanelaAtualizacaoAula,
  atualizar: () => void,
) {
  if (Date.now() >= fimMs) return
  let timer: number | undefined

  function agendar(aoVoltar = false) {
    window.clearTimeout(timer)
    const agora = Date.now()
    if (document.visibilityState !== "visible" || agora >= fimMs) return
    if (aoVoltar && agora >= inicioMs) atualizar()

    // Uma última leitura no encerramento libera as ações pós-aula e atualiza a chamada.
    const proximaRegular = agora < inicioMs ? inicioMs : agora + INTERVALO_MS
    const ultimaLeitura = proximaRegular >= fimMs
    const proxima = ultimaLeitura ? fimMs + 1_000 : proximaRegular
    timer = window.setTimeout(
      () => {
        const instante = Date.now()
        const emAndamento = instante >= inicioMs && instante < fimMs
        const encerrando = ultimaLeitura && instante < fimMs + INTERVALO_MS
        if (document.visibilityState === "visible" && (emAndamento || encerrando)) atualizar()
        agendar()
      },
      Math.min(proxima - agora, ATRASO_MAXIMO_TIMER_MS),
    )
  }

  const aoMudarVisibilidade = () => agendar(true)
  document.addEventListener("visibilitychange", aoMudarVisibilidade)
  agendar()
  return () => {
    window.clearTimeout(timer)
    document.removeEventListener("visibilitychange", aoMudarVisibilidade)
  }
}

export function useAtualizacaoAutomaticaAula(
  janela: JanelaAtualizacaoAula | null,
  atualizar: () => void,
) {
  const inicioMs = janela?.inicioMs
  const fimMs = janela?.fimMs
  useEffect(() => {
    if (inicioMs === undefined || fimMs === undefined) return
    return agendarAtualizacaoAula({ inicioMs, fimMs }, atualizar)
  }, [inicioMs, fimMs, atualizar])
}
