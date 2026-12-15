"use client"

import { LoaderCircle, Plus, ScanFace, Search, TriangleAlert } from "lucide-react"
import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from "react"
import {
  acaoBuscarAlunoChamadaFoto,
  acaoConsultarChamadaFoto,
  acaoListarCandidatosReferenciaChamadaFoto,
  acaoRegistrarChamadaFoto,
} from "@/app/actions/chamada-foto"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import {
  type AlunoChamadaFoto,
  ID_PAINEL_CHAMADA_FOTO,
  MAX_PESSOAS_CHAMADA_FOTO,
  type ResultadoChamadaFoto,
  type SugestaoChamadaFoto,
} from "@/lib/chamada-foto"
import { suggestPhotoMatches } from "@/lib/chamada-foto-correspondencias"
import type { PhotoFace } from "@/lib/chamada-foto-navegador"
import {
  ControlesReferenciaChamadaFoto,
  SeletorFotoChamada,
} from "./controles-referencia-chamada-foto"

type PessoaNaFoto = {
  id: number
  caixa?: PhotoFace["box"]
  aluno?: AlunoChamadaFoto
  situacao?: SugestaoChamadaFoto
  identificadoPorFoto?: boolean
  selecionada?: boolean
  resultado?: ResultadoChamadaFoto
  semMatricula?: boolean
}

type Operacao = "referencia" | "analisar" | "consultar" | "registrar"
type Aviso = { texto: string; erro?: boolean }

const MENSAGEM_OPERACAO: Record<Operacao, string> = {
  referencia: "Analisando a foto individual neste navegador…",
  analisar: "Analisando a foto da turma neste navegador…",
  consultar: "Consultando a situação do aluno…",
  registrar: "Verificando e registrando os check-ins…",
}

function concluida(pessoa: PessoaNaFoto) {
  return pessoa.resultado?.status === "REGISTRADO" || pessoa.resultado?.status === "JA_REGISTRADO"
}

function inadimplente(pessoa: PessoaNaFoto) {
  return Boolean(pessoa.resultado ? pessoa.resultado.inadimplente : pessoa.situacao?.inadimplente)
}

function rotuloStatus(pessoa: PessoaNaFoto) {
  switch (pessoa.resultado?.status) {
    case "REGISTRADO":
      return "Check-in feito pela chamada por foto"
    case "JA_REGISTRADO":
      return "Já tinha check-in"
    case "INADIMPLENTE":
      return "Sem check-in"
    case "SEM_MATRICULA":
      return "Sem matrícula ativa nesta modalidade"
    case "BLOQUEADO":
      return "Check-in não realizado"
  }
  if (pessoa.situacao?.jaTinhaCheckin) return "Já tinha check-in"
  if (inadimplente(pessoa)) return "Sem check-in por inadimplência"
  if (pessoa.semMatricula) return "Sem matrícula"
  if (pessoa.aluno)
    return pessoa.identificadoPorFoto ? "Identificação sugerida" : "Identificação manual"
  return "Não identificado"
}

export function ChamadaFoto({ aulaId }: { aulaId: string }) {
  return <ChamadaFotoPainel key={aulaId} aulaId={aulaId} />
}

function ChamadaFotoPainel({ aulaId }: { aulaId: string }) {
  const painelId = useId()
  const [aberta, setAberta] = useState(false)
  const [foto, setFoto] = useState<{ arquivo: File; url: string }>()
  const [pessoas, setPessoas] = useState<PessoaNaFoto[]>([])
  const [identificando, setIdentificando] = useState<number>()
  const [operacao, setOperacao] = useState<Operacao>()
  const emAndamento = useRef<AbortController | null>(null)
  const [analisada, setAnalisada] = useState(false)
  const [aviso, setAviso] = useState<Aviso>()
  const [candidatos, setCandidatos] = useState<AlunoChamadaFoto[]>()
  const [erroCandidatos, setErroCandidatos] = useState<string>()
  const consultaCandidatos = useRef<AbortController | null>(null)
  const [referencias, setReferencias] = useState<ReadonlyMap<string, Float32Array>>(() => new Map())
  const [alunoReferencia, setAlunoReferencia] = useState("")
  const [autorizouReferencia, setAutorizouReferencia] = useState(false)
  const [autorizouTurma, setAutorizouTurma] = useState(false)
  const ocupado = Boolean(operacao)
  const fotoUrl = foto?.url

  async function carregarCandidatos() {
    consultaCandidatos.current?.abort()
    const controle = new AbortController()
    consultaCandidatos.current = controle
    setErroCandidatos(undefined)
    try {
      const resposta = await acaoListarCandidatosReferenciaChamadaFoto(aulaId)
      if (controle.signal.aborted) return
      setCandidatos(resposta.alunos)
      setErroCandidatos(resposta.erro)
    } catch {
      if (!controle.signal.aborted) {
        setErroCandidatos("Não foi possível carregar os alunos da aula.")
      }
    }
  }

  useEffect(
    () => () => {
      if (fotoUrl) URL.revokeObjectURL(fotoUrl)
    },
    [fotoUrl],
  )

  const limparRelatorio = useCallback(() => {
    setPessoas([])
    setAnalisada(false)
    setIdentificando(undefined)
  }, [])

  const fecharPainel = useCallback(() => {
    consultaCandidatos.current?.abort()
    emAndamento.current?.abort()
    emAndamento.current = null
    setOperacao(undefined)
    setAberta(false)
    setFoto(undefined)
    limparRelatorio()
    setAviso(undefined)
    setCandidatos(undefined)
    setErroCandidatos(undefined)
    setReferencias(new Map())
    setAlunoReferencia("")
    setAutorizouReferencia(false)
    setAutorizouTurma(false)
  }, [limparRelatorio])

  useEffect(() => {
    window.addEventListener("pagehide", fecharPainel)
    return () => {
      window.removeEventListener("pagehide", fecharPainel)
      consultaCandidatos.current?.abort()
      emAndamento.current?.abort()
    }
  }, [fecharPainel])

  function iniciar(tipo: Operacao) {
    if (emAndamento.current) return null
    const controle = new AbortController()
    emAndamento.current = controle
    setAviso(undefined)
    setOperacao(tipo)
    return controle
  }

  function finalizar(controle: AbortController) {
    if (emAndamento.current !== controle) return
    emAndamento.current = null
    setOperacao(undefined)
  }

  function carregarFoto(arquivo: File) {
    if (emAndamento.current) return
    setFoto({ arquivo, url: URL.createObjectURL(arquivo) })
    limparRelatorio()
    setAutorizouTurma(false)
    setAviso(undefined)
  }

  function descartarFoto() {
    setFoto(undefined)
    limparRelatorio()
    setAutorizouTurma(false)
    setAviso(undefined)
  }

  function limparSugestoesNaoConfirmadas() {
    setPessoas((atuais) =>
      atuais.map((pessoa) =>
        !pessoa.resultado && pessoa.identificadoPorFoto
          ? { id: pessoa.id, caixa: pessoa.caixa }
          : pessoa,
      ),
    )
    setIdentificando(undefined)
  }

  async function salvarReferencia(arquivo: File) {
    const aluno = candidatos?.find((item) => item.alunoId === alunoReferencia)
    if (!aluno || !autorizouReferencia) return
    const controle = iniciar("referencia")
    if (!controle) return
    setAutorizouReferencia(false)
    try {
      const { extractPhotoFaces } = await import("@/lib/chamada-foto-navegador")
      const rostos = await extractPhotoFaces(arquivo)
      if (controle.signal.aborted) return
      if (rostos.length !== 1) {
        setAviso({ texto: "Escolha uma foto nítida com apenas o rosto deste aluno.", erro: true })
        return
      }
      setReferencias((atuais) => new Map(atuais).set(aluno.alunoId, rostos[0].embedding))
      limparSugestoesNaoConfirmadas()
      setAviso({ texto: `Referência de ${aluno.nome} adicionada neste navegador.` })
    } catch (falha) {
      if (!controle.signal.aborted) {
        setAviso({
          texto: falha instanceof Error ? falha.message : "Não foi possível ler a foto individual.",
          erro: true,
        })
      }
    } finally {
      finalizar(controle)
    }
  }

  function removerReferencia(id?: string) {
    setReferencias((atuais) => {
      const proximas = new Map(atuais)
      if (id) proximas.delete(id)
      else proximas.clear()
      return proximas
    })
    limparSugestoesNaoConfirmadas()
    setAutorizouReferencia(false)
    setAviso({ texto: id ? "Referência removida." : "Referências removidas do navegador." })
  }

  async function analisar() {
    if (!foto || !autorizouTurma || !referencias.size) return
    const controle = iniciar("analisar")
    if (!controle) return
    limparRelatorio()
    setAutorizouTurma(false)
    try {
      const { extractPhotoFaces } = await import("@/lib/chamada-foto-navegador")
      const rostos = await extractPhotoFaces(foto.arquivo)
      if (controle.signal.aborted) return
      const linhas = rostos.map((rosto, indice) => ({ id: indice + 1, caixa: rosto.box }))
      setPessoas(linhas)
      if (rostos.length === 0) {
        setAviso({
          texto: "Nenhum rosto encontrado. Adicione as pessoas pela lista ou tente outra foto.",
          erro: true,
        })
        return
      }
      const correspondencias = suggestPhotoMatches(rostos, referencias)
      if (!correspondencias.length) {
        setAviso({ texto: "Nenhuma correspondência segura. Identifique as pessoas pela lista." })
        return
      }
      const resposta = await acaoConsultarChamadaFoto({
        aulaId,
        alunoIds: correspondencias.map(({ memberId }) => memberId),
      })
      if (controle.signal.aborted) return
      if (!resposta.sugestoes) {
        setAviso({
          texto: resposta.erro ?? "Não foi possível consultar os alunos sugeridos.",
          erro: true,
        })
        return
      }
      const porAluno = new Map(resposta.sugestoes.map((aluno) => [aluno.alunoId, aluno]))
      const porRosto = new Map(
        correspondencias.map(({ faceIndex, memberId }) => [faceIndex, porAluno.get(memberId)]),
      )
      setPessoas(
        linhas.map((linha, indice) => {
          const situacao = porRosto.get(indice)
          return situacao
            ? { ...linha, aluno: situacao, situacao, identificadoPorFoto: true }
            : linha
        }),
      )
    } catch (falha) {
      if (!controle.signal.aborted) {
        setAviso({
          texto: `${falha instanceof Error ? falha.message : "A análise da foto falhou."} Identifique as pessoas pela lista ou tente outra foto.`,
          erro: true,
        })
      }
    } finally {
      if (!controle.signal.aborted) setAnalisada(true)
      finalizar(controle)
    }
  }

  function atualizarPessoa(id: number, campos: Omit<PessoaNaFoto, "id" | "caixa"> = {}) {
    setPessoas((atuais) =>
      atuais.map((pessoa) => (pessoa.id === id ? { id, caixa: pessoa.caixa, ...campos } : pessoa)),
    )
    setIdentificando(undefined)
  }

  async function identificarPelaLista(id: number, aluno: AlunoChamadaFoto) {
    const controle = iniciar("consultar")
    if (!controle) return
    atualizarPessoa(id, { aluno, selecionada: true })
    try {
      const resposta = await acaoConsultarChamadaFoto({ aulaId, alunoIds: [aluno.alunoId] })
      if (controle.signal.aborted) return
      const situacao = resposta.sugestoes?.[0]
      if (situacao) atualizarPessoa(id, { aluno, situacao, selecionada: true })
      else if (resposta.erro) setAviso({ texto: resposta.erro, erro: true })
    } catch {
      if (!controle.signal.aborted) {
        setAviso({ texto: "A situação do aluno será verificada ao confirmar a chamada." })
      }
    } finally {
      finalizar(controle)
    }
  }

  const pendentes = pessoas.flatMap((pessoa) =>
    pessoa.aluno && pessoa.selecionada && !concluida(pessoa)
      ? [{ alunoId: pessoa.aluno.alunoId, identificadoPorFoto: pessoa.identificadoPorFoto }]
      : [],
  )

  async function confirmar() {
    if (!pendentes.length) return
    const controle = iniciar("registrar")
    if (!controle) return
    setIdentificando(undefined)
    try {
      const resposta = await acaoRegistrarChamadaFoto({ aulaId, selecoes: pendentes })
      if (controle.signal.aborted) return
      if (!resposta.resultados) {
        setAviso({ texto: resposta.erro ?? "Não foi possível concluir a chamada.", erro: true })
        return
      }
      const porAluno = new Map(resposta.resultados.map((item) => [item.alunoId, item]))
      setPessoas((atuais) =>
        atuais.map((pessoa) => {
          const resultado = pessoa.aluno && porAluno.get(pessoa.aluno.alunoId)
          return resultado ? { ...pessoa, resultado, selecionada: false } : pessoa
        }),
      )
    } catch {
      if (!controle.signal.aborted) {
        setAviso({
          texto:
            "Não foi possível carregar o resultado. Confirme novamente para consultar os check-ins registrados.",
          erro: true,
        })
      }
    } finally {
      finalizar(controle)
    }
  }

  const registrados = pessoas.filter((pessoa) => pessoa.resultado?.status === "REGISTRADO").length
  const jaRegistrados = pessoas.filter((pessoa) =>
    pessoa.resultado
      ? pessoa.resultado.status === "JA_REGISTRADO"
      : pessoa.situacao?.jaTinhaCheckin,
  ).length
  const inadimplentes = pessoas.filter(inadimplente)
  const semIdentificacao = pessoas.filter((pessoa) => !pessoa.aluno && !pessoa.semMatricula).length
  const semMatricula = pessoas.filter(
    (pessoa) => pessoa.semMatricula || pessoa.resultado?.status === "SEM_MATRICULA",
  ).length

  return (
    <Card id={ID_PAINEL_CHAMADA_FOTO} className="scroll-mt-20">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 space-y-0">
        <div className="flex flex-wrap items-center gap-2">
          <ScanFace className="size-5 text-primary" aria-hidden />
          <CardTitle>Chamada por foto</CardTitle>
          <Badge variant="outline">Piloto opcional</Badge>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-expanded={aberta}
          aria-controls={aberta ? painelId : undefined}
          disabled={operacao === "registrar"}
          onClick={() => {
            if (aberta) fecharPainel()
            else {
              setAberta(true)
              void carregarCandidatos()
            }
          }}
        >
          {aberta ? "Encerrar chamada por foto" : "Abrir chamada por foto"}
        </Button>
      </CardHeader>
      {aberta && (
        <CardContent id={painelId} className="space-y-4">
          <p className="text-sm text-muted-foreground">
            A análise acontece no navegador. Tire uma foto da turma ou escolha um arquivo e confira
            as sugestões antes de confirmar os check-ins.
          </p>
          <div className="grid gap-3 lg:grid-cols-2">
            <ControlesReferenciaChamadaFoto
              candidatos={candidatos}
              referencias={referencias}
              carregando={!candidatos && !erroCandidatos}
              erro={erroCandidatos}
              ocupado={ocupado}
              alunoId={alunoReferencia}
              autorizou={autorizouReferencia}
              selecionarAluno={(id) => {
                setAlunoReferencia(id)
                setAutorizouReferencia(false)
              }}
              autorizar={setAutorizouReferencia}
              salvar={salvarReferencia}
              remover={removerReferencia}
              tentarNovamente={carregarCandidatos}
            />
            <fieldset disabled={ocupado} className="min-w-0 space-y-3 rounded-md border p-3">
              <legend className="px-1 text-sm font-semibold">Foto da turma</legend>
              <SeletorFotoChamada
                contexto="turma"
                desabilitado={ocupado}
                selecionar={carregarFoto}
              />
              {foto && (
                <>
                  {!analisada && (
                    <label className="flex items-start gap-2 text-sm">
                      <input
                        type="checkbox"
                        className="mt-0.5 size-4 shrink-0 accent-primary"
                        checked={autorizouTurma}
                        disabled={referencias.size === 0}
                        onChange={(evento) => setAutorizouTurma(evento.target.checked)}
                      />
                      Todas as pessoas nesta foto são adultas e autorizaram o uso para esta chamada.
                    </label>
                  )}
                  <div className="flex flex-wrap gap-2">
                    {!analisada && (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          disabled={!autorizouTurma || !referencias.size}
                          onClick={analisar}
                        >
                          <ScanFace aria-hidden /> Analisar foto
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setAnalisada(true)
                            setAutorizouTurma(false)
                          }}
                        >
                          <Search aria-hidden /> Identificar pela lista
                        </Button>
                      </>
                    )}
                    <Button type="button" size="sm" variant="ghost" onClick={descartarFoto}>
                      Descartar foto
                    </Button>
                  </div>
                  {!analisada && referencias.size === 0 && (
                    <p className="text-xs text-muted-foreground">
                      Adicione pelo menos uma referência para analisar automaticamente.
                    </p>
                  )}
                </>
              )}
            </fieldset>
          </div>
          {operacao && (
            <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
              <LoaderCircle className="size-4 animate-spin" aria-hidden />
              {MENSAGEM_OPERACAO[operacao]}
            </p>
          )}
          {aviso && (
            <p
              role={aviso.erro ? "alert" : "status"}
              className={aviso.erro ? "text-sm text-destructive" : "text-sm text-muted-foreground"}
            >
              {aviso.texto}
            </p>
          )}

          {foto && (
            <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(18rem,1fr)]">
              <div className="self-start overflow-hidden rounded-md border bg-muted">
                <div className="relative">
                  {/* A imagem selecionada só existe no navegador. */}
                  {/* biome-ignore lint/performance/noImgElement: URL local da câmera ou da galeria. */}
                  <img
                    src={foto.url}
                    alt="Foto da turma para identificação"
                    className="block h-auto w-full"
                  />
                  {pessoas.map(
                    (pessoa) =>
                      pessoa.caixa && (
                        <a
                          key={pessoa.id}
                          href={`#foto-pessoa-${pessoa.id}`}
                          aria-label={`Ver pessoa ${pessoa.id}`}
                          className="absolute rounded border-2 border-white bg-black/10 text-white shadow-sm focus-visible:ring-2 focus-visible:ring-primary"
                          style={{
                            left: `${pessoa.caixa.x * 100}%`,
                            top: `${pessoa.caixa.y * 100}%`,
                            width: `${pessoa.caixa.width * 100}%`,
                            height: `${pessoa.caixa.height * 100}%`,
                          }}
                        >
                          <span className="absolute -top-2 left-0 rounded bg-black px-1 text-xs tabular-nums">
                            {pessoa.id}
                          </span>
                        </a>
                      ),
                  )}
                </div>
              </div>

              {analisada && (
                <div className="min-w-0 space-y-3">
                  <div className="space-y-1">
                    <h3 className="font-semibold">Relatório da foto</h3>
                    <p className="text-sm text-muted-foreground">
                      Marque os nomes que você conferiu na foto. Identifique as demais pessoas pela
                      lista.
                    </p>
                  </div>
                  <div role="status" className="flex flex-wrap gap-2 text-xs">
                    <Badge variant="success">{registrados} pela foto</Badge>
                    <Badge variant="secondary">{jaRegistrados} já registrados</Badge>
                    <Badge variant="outline">{semIdentificacao} sem identificação</Badge>
                    {semMatricula > 0 && (
                      <Badge variant="outline">{semMatricula} sem matrícula</Badge>
                    )}
                  </div>
                  {inadimplentes.length > 0 && (
                    <div
                      role="alert"
                      className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm"
                    >
                      <p className="flex items-center gap-2 font-semibold">
                        <TriangleAlert className="size-4 shrink-0" aria-hidden /> Inadimplência
                        identificada
                      </p>
                      <p className="mt-1 break-words">
                        {inadimplentes.map((pessoa) => pessoa.aluno?.nome).join(", ")}
                      </p>
                    </div>
                  )}
                  <ul className="divide-y rounded-md border">
                    {pessoas.map((pessoa) => (
                      <li
                        id={`foto-pessoa-${pessoa.id}`}
                        key={pessoa.id}
                        className="scroll-mt-20 space-y-2 p-3 target:bg-muted"
                      >
                        <div className="flex items-start gap-2">
                          <span className="flex size-6 shrink-0 items-center justify-center rounded bg-muted text-xs font-semibold tabular-nums">
                            {pessoa.id}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="break-words text-sm font-medium">
                              {pessoa.aluno?.nome ?? `Pessoa ${pessoa.id}`}
                            </div>
                            <p className="text-xs text-muted-foreground">{rotuloStatus(pessoa)}</p>
                          </div>
                          {inadimplente(pessoa) && <Badge variant="warning">Inadimplente</Badge>}
                        </div>
                        {pessoa.aluno && !concluida(pessoa) && (
                          <label className="flex items-start gap-2 text-sm">
                            <input
                              type="checkbox"
                              className="mt-0.5 size-4 shrink-0 accent-primary"
                              aria-label={`Conferir ${pessoa.aluno.nome}`}
                              checked={Boolean(pessoa.selecionada)}
                              disabled={ocupado}
                              onChange={(evento) => {
                                const selecionada = evento.target.checked
                                setPessoas((atuais) =>
                                  atuais.map((item) =>
                                    item.id === pessoa.id ? { ...item, selecionada } : item,
                                  ),
                                )
                              }}
                            />
                            Identificação conferida
                          </label>
                        )}
                        {pessoa.resultado?.motivo && (
                          <p className="text-sm text-muted-foreground">{pessoa.resultado.motivo}</p>
                        )}

                        {!concluida(pessoa) && identificando !== pessoa.id && (
                          <div className="flex flex-wrap gap-2">
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              disabled={ocupado}
                              onClick={() => setIdentificando(pessoa.id)}
                            >
                              <Search aria-hidden />{" "}
                              {pessoa.aluno ? "Corrigir identificação" : "Buscar aluno"}
                            </Button>
                            {!pessoa.semMatricula && (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                disabled={ocupado}
                                onClick={() => atualizarPessoa(pessoa.id, { semMatricula: true })}
                              >
                                Marcar sem matrícula
                              </Button>
                            )}
                            {pessoa.aluno && (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                disabled={ocupado}
                                onClick={() => atualizarPessoa(pessoa.id)}
                              >
                                Limpar
                              </Button>
                            )}
                          </div>
                        )}
                        {identificando === pessoa.id && (
                          <BuscarAlunoFoto
                            aulaId={aulaId}
                            ocupados={
                              new Set(
                                pessoas
                                  .filter((item) => item.id !== pessoa.id)
                                  .map((item) => item.aluno?.alunoId),
                              )
                            }
                            selecionar={(aluno) => void identificarPelaLista(pessoa.id, aluno)}
                            fechar={() => setIdentificando(undefined)}
                          />
                        )}
                      </li>
                    ))}
                  </ul>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={ocupado || pessoas.length >= MAX_PESSOAS_CHAMADA_FOTO}
                      onClick={() => {
                        const id = pessoas.length + 1
                        setPessoas([...pessoas, { id }])
                        setIdentificando(id)
                      }}
                    >
                      <Plus aria-hidden /> Adicionar pessoa
                    </Button>
                    <Button
                      type="button"
                      disabled={ocupado || pendentes.length === 0}
                      onClick={confirmar}
                    >
                      {pendentes.length
                        ? `Confirmar chamada (${pendentes.length})`
                        : "Confirmar chamada"}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </CardContent>
      )}
    </Card>
  )
}

function BuscarAlunoFoto({
  aulaId,
  ocupados,
  selecionar,
  fechar,
}: {
  aulaId: string
  ocupados: Set<string | undefined>
  selecionar: (aluno: AlunoChamadaFoto) => void
  fechar: () => void
}) {
  const [consulta, setConsulta] = useState("")
  const [alunos, setAlunos] = useState<AlunoChamadaFoto[]>()
  const [erro, setErro] = useState<string>()
  const [buscando, setBuscando] = useState(false)

  async function buscar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault()
    setErro(undefined)
    setAlunos(undefined)
    setBuscando(true)
    try {
      const resposta = await acaoBuscarAlunoChamadaFoto({ aulaId, busca: consulta })
      setAlunos(resposta.alunos)
      setErro(resposta.erro)
    } catch {
      setErro("Não foi possível buscar alunos. Tente novamente.")
    } finally {
      setBuscando(false)
    }
  }

  return (
    <div className="space-y-2">
      <form onSubmit={buscar} className="flex flex-wrap items-center gap-2">
        <Input
          aria-label="Nome do aluno"
          placeholder="Nome do aluno"
          value={consulta}
          maxLength={120}
          onChange={(evento) => {
            setConsulta(evento.target.value)
            setAlunos(undefined)
          }}
          className="min-w-32 flex-1"
          disabled={buscando}
        />
        <Button type="submit" size="sm" disabled={buscando || consulta.trim().length < 2}>
          {buscando ? "Buscando…" : "Buscar"}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={fechar}>
          Cancelar
        </Button>
      </form>
      {erro && (
        <p role="alert" className="text-sm text-destructive">
          {erro}
        </p>
      )}
      {alunos?.length === 0 && (
        <p className="text-sm text-muted-foreground">Nenhum aluno encontrado.</p>
      )}
      {Boolean(alunos?.length) && (
        <ul className="max-h-48 divide-y overflow-auto rounded-md border">
          {alunos?.map((aluno) => (
            <li key={aluno.alunoId}>
              <button
                type="button"
                disabled={ocupados.has(aluno.alunoId)}
                onClick={() => selecionar(aluno)}
                className="w-full break-words px-3 py-2 text-left text-sm hover:bg-muted disabled:opacity-50"
              >
                {aluno.nome}
                {ocupados.has(aluno.alunoId) ? " (já identificado na foto)" : ""}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
