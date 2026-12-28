"use client"

import { CalendarClock, Check, Clock3, Maximize, Megaphone, WifiOff } from "lucide-react"
import { type RefObject, useCallback, useEffect, useState } from "react"
import { formatarDataExtenso, formatarHora } from "@/lib/utils/datas"
import { quadroAtual } from "./rotacao"
import css from "./tv.module.css"
import { useManterTelaAtiva, usePainelTv } from "./usar-painel"

function Conectar({
  conectado,
  codigoInicial,
}: {
  conectado: () => void
  codigoInicial: RefObject<string | null>
}) {
  const [erro, setErro] = useState("")
  const [enviando, setEnviando] = useState(false)
  const enviar = useCallback(
    async (codigo: string) => {
      if (!/^\d{8}$/.test(codigo)) {
        setErro("Confira o código. Digite os oito números sem espaços.")
        return
      }
      setEnviando(true)
      setErro("")
      const controle = new AbortController()
      const limite = setTimeout(() => controle.abort(), 15000)
      try {
        const res = await fetch("/api/tv", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ codigo }),
          signal: controle.signal,
        })
        if (res.status === 403)
          setErro("Código inválido ou expirado. Confira os números ou gere outro código.")
        else if (!res.ok) throw new Error()
        else conectado()
      } catch {
        setErro("Não foi possível conectar. Verifique a internet e tente novamente.")
      } finally {
        clearTimeout(limite)
        setEnviando(false)
      }
    },
    [conectado],
  )
  useEffect(() => {
    const codigo = codigoInicial.current
    if (codigo === null) return
    codigoInicial.current = null
    void enviar(codigo)
  }, [codigoInicial, enviar])
  return (
    <form
      className={css.conectar}
      onSubmit={(e) => {
        e.preventDefault()
        if (!enviando) void enviar(String(new FormData(e.currentTarget).get("codigo") ?? ""))
      }}
    >
      <div className={css.logo} />
      <h1>Conectar TV</h1>
      <p>
        No app do gestor, abra <strong>TV da escola</strong> e selecione{" "}
        <strong>Gerar código</strong>.
      </p>
      <div>
        <input
          type="text"
          name="codigo"
          inputMode="numeric"
          autoComplete="off"
          aria-label="Código de oito dígitos"
          pattern="[0-9]{8}"
          maxLength={8}
          disabled={enviando}
          required
          placeholder="00000000"
        />
        <button type="submit" disabled={enviando}>
          {enviando ? "Conectando…" : "Conectar"}
        </button>
      </div>
      {erro && <p role="alert">{erro}</p>}
    </form>
  )
}

function Chamada({ quadro }: { quadro: ReturnType<typeof quadroAtual> }) {
  const { aula, pagina, paginas, nomes, proxima } = quadro
  if (!aula)
    return (
      <section className={css.intervalo}>
        <div className={css.simbolo} />
        <div>
          <span className={css.rotulo}>
            <CalendarClock /> {proxima ? "Próxima aula" : "ECVO"}
          </span>
          <h2>{proxima?.modalidade ?? "Sem aulas no momento"}</h2>
          {proxima && (
            <>
              {proxima.turma && <p>{proxima.turma}</p>}
              <p>
                {formatarDataExtenso(new Date(proxima.inicio))} ·{" "}
                {formatarHora(new Date(proxima.inicio))} – {formatarHora(new Date(proxima.fim))}
              </p>
            </>
          )}
        </div>
      </section>
    )
  const total = aula.nomes.length
  return (
    <section className={css.chamada}>
      <div className={css.placar}>
        <strong className={total > 99 ? css.centena : undefined}>{total}</strong>
        <span>{total === 1 ? "Aluno presente" : "Alunos presentes"}</span>
      </div>
      <div className={css.lista}>
        <div className={css.rotulo}>
          Check-ins confirmados{" "}
          {paginas > 1 && (
            <span>
              Página {pagina} de {paginas}
            </span>
          )}
        </div>
        {total === 0 ? (
          <p className={css.aguardando}>Aguardando o primeiro check-in</p>
        ) : (
          <ol className={nomes.length <= 6 ? css.unica : undefined}>
            {nomes.map((nome, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: posições fixas do placar, sem estado ou IDs de alunos.
              <li key={i}>
                <Check strokeWidth={3} />
                <span>{nome}</span>
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  )
}

export function TelaTv() {
  useManterTelaAtiva()
  const { estado, conectado, codigoInicial, dados, hora, segundos } = usePainelTv()
  const quadro = dados && quadroAtual(dados, hora, segundos)
  const aula = quadro?.aula
  const data = new Date(hora)
  return (
    <main className={css.tela}>
      {estado === "conectar" ? (
        <Conectar conectado={conectado} codigoInicial={codigoInicial} />
      ) : !quadro ? (
        <div className={css.espera}>
          <div className={css.logo} />
          {estado === "offline" ? "Reconectando…" : "Carregando a grade…"}
        </div>
      ) : (
        <>
          <header className={css.topo}>
            <div className={css.logo} role="img" aria-label="ECVO" />
            <div className={css.titulo}>
              <div className={css.rotulo}>
                {estado === "offline" ? (
                  <>
                    <WifiOff />
                    Reconectando
                  </>
                ) : aula ? (
                  <>
                    <i />
                    Em aula {quadro.total > 1 && `· Turma ${quadro.numero} de ${quadro.total}`}
                  </>
                ) : (
                  "Escola de Combate"
                )}
                {aula && (
                  <span>
                    <Clock3 />
                    {formatarHora(new Date(aula.inicio))} – {formatarHora(new Date(aula.fim))}
                  </span>
                )}
              </div>
              <h1>
                {aula?.modalidade ?? "ECVO"}
                {aula?.turma && aula.turma !== aula.modalidade && <small> / {aula.turma}</small>}
              </h1>
            </div>
            <div className={css.relogio}>
              <time>{formatarHora(data)}</time>
              <span>{formatarDataExtenso(data)}</span>
            </div>
          </header>
          <Chamada quadro={quadro} />
          <footer className={css.rodape}>
            <div className={css.rotulo}>
              <Megaphone /> Avisos
            </div>
            <p className={(quadro.aviso?.length ?? 0) > 85 ? css.longo : undefined}>
              {quadro.aviso ?? (aula ? "Bom treino!" : "Boas-vindas à ECVO!")}
            </p>
          </footer>
        </>
      )}
      <button
        className={css.ampliar}
        aria-label="Tela cheia"
        type="button"
        onClick={() => {
          if (document.fullscreenElement) void document.exitFullscreen()
          else void document.documentElement.requestFullscreen?.().catch(() => {})
        }}
      >
        <Maximize />
      </button>
    </main>
  )
}
