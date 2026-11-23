"use client"

import { useRouter } from "next/navigation"
import { useEffect } from "react"
import type { ConsultaStatusPix } from "@/lib/financeiro/status-pix"

const UM_MINUTO_MS = 60_000
const LIMITE_AUTOMATICO_MS = 5 * UM_MINUTO_MS

export function acompanharStatusPix(corpo: string, atualizar: () => void) {
  const inicio = Date.now()
  let timer: number | undefined
  let consultaAtual: AbortController | undefined
  let atualizando = false

  function pausar() {
    window.clearTimeout(timer)
    consultaAtual?.abort()
    consultaAtual = undefined
  }

  function agendar() {
    if (atualizando || document.visibilityState !== "visible") return
    const decorrido = Date.now() - inicio
    const restante = LIMITE_AUTOMATICO_MS - decorrido
    if (restante <= 0) return
    const intervalo =
      decorrido < UM_MINUTO_MS ? 10_000 : decorrido < 2 * UM_MINUTO_MS ? 30_000 : UM_MINUTO_MS
    timer = window.setTimeout(verificar, Math.min(intervalo, restante))
  }

  async function verificar() {
    if (atualizando || consultaAtual || document.visibilityState !== "visible") return
    const controlador = new AbortController()
    consultaAtual = controlador
    try {
      const resposta = await fetch("/api/pagamentos/status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: corpo,
        signal: controlador.signal,
      })
      const mudou =
        resposta.status === 401 || (resposta.ok && (await resposta.json()).atualizar === true)
      if (mudou && !controlador.signal.aborted) {
        atualizando = true
        atualizar()
      }
    } catch {
      // A próxima consulta ou a verificação manual retoma após uma falha de rede.
    } finally {
      if (consultaAtual === controlador) {
        consultaAtual = undefined
        agendar()
      }
    }
  }

  function aoMudarVisibilidade() {
    pausar()
    if (document.visibilityState === "visible") void verificar()
  }

  agendar()
  document.addEventListener("visibilitychange", aoMudarVisibilidade)
  return () => {
    pausar()
    document.removeEventListener("visibilitychange", aoMudarVisibilidade)
  }
}

export function useAtualizacaoPagamento(ativo: boolean, consulta: ConsultaStatusPix) {
  const router = useRouter()
  const corpo = JSON.stringify(consulta)
  useEffect(() => {
    if (ativo) return acompanharStatusPix(corpo, () => router.refresh())
  }, [ativo, corpo, router])
}
