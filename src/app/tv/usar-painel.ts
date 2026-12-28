import { useEffect, useRef, useState } from "react"
import type { DadosTv } from "@/lib/services/painel-tv.service"
import { tempoAteConsulta } from "./rotacao"

export function usePainelTv() {
  const codigoInicial = useRef<string | null>(null)
  useEffect(() => {
    const codigos = new URLSearchParams(window.location.search).getAll("codigo")
    if (!codigos.length) return
    window.history.replaceState(null, "", "/tv")
    codigoInicial.current = codigos.length === 1 ? codigos[0] : ""
  }, [])
  const [estado, setEstado] = useState<"iniciando" | "conectar" | "online" | "offline">("iniciando")
  const [leitura, setLeitura] = useState<{ dados: DadosTv; recebido: number } | null>(null)
  const [agora, setAgora] = useState(0)
  const [inicio, setInicio] = useState(0)
  const conectar = estado === "conectar"
  useEffect(() => {
    if (conectar) return
    let encerrado = false
    let timer: ReturnType<typeof setTimeout>
    let requisicao: AbortController | null = null
    async function consultar() {
      if (requisicao || encerrado) return
      clearTimeout(timer)
      requisicao = new AbortController()
      const limite = setTimeout(() => requisicao?.abort(), 12_000)
      let espera = 5000
      try {
        const res = await fetch("/api/tv", { cache: "no-store", signal: requisicao.signal })
        if (encerrado) return
        if (res.status === 401) {
          setLeitura(null)
          setEstado("conectar")
          return
        }
        if (!res.ok) throw new Error()
        const dados: DadosTv = await res.json()
        if (encerrado) return
        // Uma TV já autorizada não deve consumir um novo código.
        codigoInicial.current = null
        const recebido = Date.now()
        setLeitura({ dados, recebido })
        setEstado("online")
        setAgora(recebido)
        setInicio((antes) => antes || recebido)
        espera = tempoAteConsulta(dados)
      } catch {
        if (!encerrado) setEstado("offline")
      } finally {
        requisicao = null
        clearTimeout(limite)
        if (!encerrado) timer = setTimeout(consultar, espera)
      }
    }
    function retomar() {
      if (document.visibilityState === "visible") {
        setAgora(Date.now())
        void consultar()
      }
    }
    const relogio = setInterval(() => setAgora(Date.now()), 1000)
    window.addEventListener("online", retomar)
    document.addEventListener("visibilitychange", retomar)
    void consultar()
    return () => {
      encerrado = true
      requisicao?.abort()
      clearTimeout(timer)
      clearInterval(relogio)
      window.removeEventListener("online", retomar)
      document.removeEventListener("visibilitychange", retomar)
    }
  }, [conectar])
  // O relógio da TV pode estar com hora ou fuso incorretos.
  // Não conservar a lista na memória após uma perda prolongada de conexão.
  useEffect(() => {
    if (!leitura) return
    const expirar = setTimeout(() => setLeitura(null), 90_000)
    return () => clearTimeout(expirar)
  }, [leitura])
  const idade = leitura ? agora - leitura.recebido : 0
  return {
    estado,
    codigoInicial,
    conectado: () => setEstado("iniciando"),
    dados: leitura && idade >= 0 && idade < 90_000 ? leitura.dados : null,
    hora: leitura ? leitura.dados.agora + idade : agora,
    segundos: Math.max(0, Math.floor((agora - inicio) / 1000)),
  }
}

export function useManterTelaAtiva() {
  useEffect(() => {
    let bloqueio: WakeLockSentinel | undefined
    let saiu = false
    async function manter() {
      if (!navigator.wakeLock || document.visibilityState !== "visible") return
      try {
        const acesso = await navigator.wakeLock.request("screen")
        if (saiu) await acesso.release()
        else bloqueio = acesso
      } catch {
        /* O navegador pode não permitir manter a tela ativa. */
      }
    }
    void manter()
    document.addEventListener("visibilitychange", manter)
    return () => {
      saiu = true
      document.removeEventListener("visibilitychange", manter)
      void bloqueio?.release()
    }
  }, [])
}
