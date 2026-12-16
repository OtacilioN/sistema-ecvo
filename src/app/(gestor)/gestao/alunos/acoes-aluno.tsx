"use client"

import {
  ClockPlus,
  FileText,
  ImagePlus,
  KeyRound,
  Link2,
  LockKeyhole,
  Pencil,
  Plus,
  QrCode,
  Trash2,
  UnlockKeyhole,
  WalletCards,
} from "lucide-react"
import { useRouter } from "next/navigation"
import { useActionState, useEffect, useState } from "react"
import { acaoAtualizarStatusTipoAluno, acaoExcluirAluno } from "@/app/actions/cadastros"
import { acaoGerarLinkComplementoGestao } from "@/app/actions/financeiro"
import { FormRedefinirSenhaUsuario } from "@/components/auth/form-redefinir-senha-usuario"
import { Button } from "@/components/ui/button"
import { Dialog } from "@/components/ui/dialog"
import { DialogoConfirmacao } from "@/components/ui/dialogo-confirmacao"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { ItemMenu, MenuAcoes, SeparadorMenu } from "@/components/ui/menu-acoes"
import { FormFotoUsuarioGestor } from "@/components/usuarios/form-foto-usuario"
import type { StatusAlunoDominio } from "@/lib/alunos/status"
import { FormBaixaMensalidadeAluno } from "../financeiro/forms-financeiro"
import { FormAjusteHoras } from "./form-ajuste-horas"
import { FormAluno } from "./form-aluno"
import { FormDadosAluno } from "./form-dados-aluno"
import { FormDestrancamento } from "./form-destrancamento"
import { FormDocumentoAluno } from "./form-documento-aluno"
import { FormPixReativacao } from "./form-pix-reativacao"

type Modalidade = { id: string; nome: string }
type Plano = {
  id: string
  nome: string
  valor: number
  periodicidade: string
  ativo: boolean
  familia?: boolean
}

type TipoAluno = "MENSALISTA" | "WELLHUB" | "TOTALPASS" | "AVULSO"
type StatusAluno = StatusAlunoDominio
type StatusMensalidade = "EM_ABERTO" | "PAGA" | "VENCIDA" | "CANCELADA" | "ISENTA"

type ResponsavelAluno = {
  nome: string
  cpf: string | null
  telefone: string | null
  email: string | null
  grauParentesco: string | null
  responsavelFinanceiro: boolean
} | null

export type AlunoLinha = {
  id: string
  usuarioId: string
  nome: string
  email: string
  tipo: TipoAluno
  status: StatusAluno
  cpf: string | null
  telefone: string | null
  fotoUrl: string | null
  dataNascimento: Date | null
  dataInicio: Date | null
  endereco: string | null
  contatoEmergencia: string | null
  restricoesMedicas: string | null
  observacoesTecnicas: string | null
  observacoesAdmin: string | null
  idExterno: string | null
  idAtleta: string | null
  planoId: string | null
  planoNome: string | null
  planoValor: number | null
  mensalidadeAtual: {
    id: string
    competencia: string
    valor: number
    status: StatusMensalidade
    pagoEm: Date | null
    formaPagamento: string | null
    pixRecorrenteEmAndamento: boolean
  } | null
  diaVencimento: number
  vencimentoMesSeguinte?: boolean
  modalidades: string[]
  cobrancasModalidades: Array<{
    modalidadeId: string
    plataformaExterna: "WELLHUB" | "TOTALPASS" | null
  }>
  termoResponsabilidadeAceito: boolean
  termoResponsabilidadeAceitoEm: Date | null
  termoResponsabilidadeVersao: string | null
  responsavel: ResponsavelAluno
}

/** Botão primário de cabeçalho que abre o painel de cadastro de aluno. */
export function BotaoNovoAluno({
  modalidades,
  planos,
  competenciaAtual,
  dataHoje,
  diaVencimentoPadrao,
  podeRegistrarPagamento,
}: {
  modalidades: Modalidade[]
  planos: Plano[]
  competenciaAtual: string
  dataHoje: string
  diaVencimentoPadrao: number
  podeRegistrarPagamento: boolean
}) {
  const [aberto, setAberto] = useState(false)
  return (
    <>
      <Button type="button" onClick={() => setAberto(true)}>
        <Plus className="size-4" /> Novo aluno
      </Button>
      <Dialog
        aberto={aberto}
        aoFechar={() => setAberto(false)}
        variante="lateral"
        titulo="Novo aluno"
        descricao="Cadastro de aluno."
      >
        <FormAluno
          modalidades={modalidades}
          planos={planos}
          competenciaAtual={competenciaAtual}
          dataHoje={dataHoje}
          diaVencimentoPadrao={diaVencimentoPadrao}
          podeRegistrarPagamento={podeRegistrarPagamento}
          aoConcluir={() => setAberto(false)}
        />
      </Dialog>
    </>
  )
}

type Painel =
  | "editar"
  | "foto"
  | "senha"
  | "horas"
  | "pagamento"
  | "documento"
  | "trancar"
  | "destrancar"
  | "pixReativacao"
  | "pixComplemento"
  | "excluir"
  | null

function FormLinkComplemento({ alunoId }: { alunoId: string }) {
  const [estado, acao, pendente] = useActionState(acaoGerarLinkComplementoGestao, undefined)
  const link = estado && "link" in estado ? estado.link : null
  const erro = estado && "erro" in estado ? estado.erro : null

  return (
    <form action={acao} className="space-y-4">
      <input type="hidden" name="alunoId" value={alunoId} />
      {link ? (
        <div className="space-y-2">
          <Label htmlFor="link-complemento">Link individual do Pix</Label>
          <Input
            id="link-complemento"
            value={link}
            readOnly
            onFocus={(evento) => evento.currentTarget.select()}
          />
        </div>
      ) : (
        <>
          {erro && (
            <p role="alert" className="text-sm text-destructive">
              {erro}
            </p>
          )}
          <Button type="submit" disabled={pendente}>
            {pendente ? "Preparando o link…" : "Gerar link individual"}
          </Button>
        </>
      )}
    </form>
  )
}

/** Menu de ações por linha da tabela de alunos. */
export function AcoesAluno({
  aluno,
  modalidades,
  planos,
  competenciaAtual,
  podeAdministrar,
}: {
  aluno: AlunoLinha
  modalidades: Modalidade[]
  planos: Plano[]
  competenciaAtual: string
  podeAdministrar: boolean
}) {
  const [painel, setPainel] = useState<Painel>(null)
  const fechar = () => setPainel(null)

  return (
    <>
      <MenuAcoes rotulo={`Ações de ${aluno.nome}`}>
        {(fecharMenu) => (
          <>
            <ItemMenu
              icone={Pencil}
              onClick={() => {
                fecharMenu()
                setPainel("editar")
              }}
            >
              Editar dados
            </ItemMenu>
            {podeAdministrar && (
              <>
                <ItemMenu
                  icone={ImagePlus}
                  onClick={() => {
                    fecharMenu()
                    setPainel("foto")
                  }}
                >
                  Alterar foto
                </ItemMenu>
                <ItemMenu
                  icone={KeyRound}
                  onClick={() => {
                    fecharMenu()
                    setPainel("senha")
                  }}
                >
                  Redefinir senha
                </ItemMenu>
                <SeparadorMenu />
                <ItemMenu
                  icone={ClockPlus}
                  onClick={() => {
                    fecharMenu()
                    setPainel("horas")
                  }}
                >
                  Ajustar horas
                </ItemMenu>
                <ItemMenu
                  icone={WalletCards}
                  disabled={!aluno.planoId}
                  title={!aluno.planoId ? "Aluno sem plano de pagamento" : undefined}
                  onClick={() => {
                    fecharMenu()
                    setPainel("pagamento")
                  }}
                >
                  Dar baixa
                </ItemMenu>
                <ItemMenu
                  icone={FileText}
                  onClick={() => {
                    fecharMenu()
                    setPainel("documento")
                  }}
                >
                  Anexar documento
                </ItemMenu>
                <SeparadorMenu />
                {aluno.tipo === "AVULSO" && aluno.status === "ATIVO" && !aluno.planoId && (
                  <ItemMenu
                    icone={Link2}
                    onClick={() => {
                      fecharMenu()
                      setPainel("pixComplemento")
                    }}
                  >
                    Link do complemento de R$ 80,00
                  </ItemMenu>
                )}
                {aluno.status === "TRANCADO" && (
                  <ItemMenu
                    icone={QrCode}
                    onClick={() => {
                      fecharMenu()
                      setPainel("pixReativacao")
                    }}
                  >
                    Gerar PIX de reativação
                  </ItemMenu>
                )}
                {aluno.status === "TRANCADO" && aluno.tipo === "MENSALISTA" && (
                  <ItemMenu
                    icone={UnlockKeyhole}
                    onClick={() => {
                      fecharMenu()
                      setPainel("destrancar")
                    }}
                  >
                    Destrancar com pagamento
                  </ItemMenu>
                )}
                {aluno.status !== "TRANCADO" && (
                  <ItemMenu
                    icone={LockKeyhole}
                    onClick={() => {
                      fecharMenu()
                      setPainel("trancar")
                    }}
                  >
                    Trancar aluno
                  </ItemMenu>
                )}
                <ItemMenu
                  icone={Trash2}
                  variante="destructive"
                  onClick={() => {
                    fecharMenu()
                    setPainel("excluir")
                  }}
                >
                  Excluir aluno
                </ItemMenu>
              </>
            )}
          </>
        )}
      </MenuAcoes>

      <Dialog
        aberto={painel === "editar"}
        aoFechar={fechar}
        variante="lateral"
        titulo="Editar aluno"
        descricao={aluno.nome}
      >
        <FormDadosAluno
          aluno={aluno}
          modalidades={modalidades}
          planos={planos}
          aoConcluir={fechar}
        />
      </Dialog>

      <Dialog
        aberto={painel === "foto"}
        aoFechar={fechar}
        variante="centro"
        titulo="Alterar foto"
        descricao={aluno.nome}
      >
        <FormFotoUsuarioGestor
          usuario={{ id: aluno.usuarioId, nome: aluno.nome, fotoUrl: aluno.fotoUrl }}
          aoConcluir={fechar}
        />
      </Dialog>

      <Dialog
        aberto={painel === "senha"}
        aoFechar={fechar}
        variante="centro"
        titulo="Redefinir senha"
        descricao={aluno.nome}
      >
        <FormRedefinirSenhaUsuario
          usuario={{ id: aluno.usuarioId, nome: aluno.nome, email: aluno.email }}
          aoConcluir={fechar}
        />
      </Dialog>

      <Dialog
        aberto={painel === "horas"}
        aoFechar={fechar}
        variante="centro"
        titulo="Ajustar horas"
        descricao={`Lançamento manual auditado para ${aluno.nome}.`}
      >
        <FormAjusteHoras
          aluno={{ id: aluno.id, nome: aluno.nome }}
          modalidades={modalidades}
          aoConcluir={fechar}
        />
      </Dialog>

      <Dialog
        aberto={painel === "pagamento"}
        aoFechar={fechar}
        variante="lateral"
        titulo="Dar baixa"
        descricao={aluno.nome}
      >
        <FormBaixaMensalidadeAluno
          aluno={{
            id: aluno.id,
            nome: aluno.nome,
            planoNome: aluno.planoNome,
            planoValor: aluno.planoValor,
            mensalidadeAtual: aluno.mensalidadeAtual,
            diaVencimento: aluno.diaVencimento,
          }}
          competenciaAtual={competenciaAtual}
          aoConcluir={fechar}
        />
      </Dialog>

      <Dialog
        aberto={painel === "documento"}
        aoFechar={fechar}
        variante="centro"
        titulo="Anexar documento"
        descricao={aluno.nome}
      >
        <FormDocumentoAluno aluno={{ id: aluno.id, nome: aluno.nome }} aoConcluir={fechar} />
      </Dialog>

      {painel === "trancar" && <DialogTrancarAluno aluno={aluno} aoFechar={fechar} />}

      {painel === "pixReativacao" && podeAdministrar && aluno.status === "TRANCADO" && (
        <Dialog aberto aoFechar={fechar} titulo="Gerar PIX de reativação" descricao={aluno.nome}>
          <FormPixReativacao alunoId={aluno.id} aoFechar={fechar} />
        </Dialog>
      )}

      {painel === "pixComplemento" && podeAdministrar && (
        <Dialog
          aberto
          aoFechar={fechar}
          titulo="Link do complemento de R$ 80,00"
          descricao={aluno.nome}
        >
          <FormLinkComplemento alunoId={aluno.id} />
        </Dialog>
      )}

      {painel === "destrancar" && podeAdministrar && (
        <Dialog aberto aoFechar={fechar} titulo="Destrancar com pagamento" descricao={aluno.nome}>
          <FormDestrancamento
            alunoId={aluno.id}
            competenciaAtual={competenciaAtual}
            valorSugerido={aluno.mensalidadeAtual?.valor ?? aluno.planoValor}
            planoDisponivel={planos.some(
              (plano) =>
                plano.id === aluno.planoId &&
                plano.ativo &&
                plano.periodicidade === "MENSAL" &&
                !plano.familia,
            )}
            aoConcluir={fechar}
          />
        </Dialog>
      )}

      <DialogoConfirmacao
        aberto={painel === "excluir"}
        aoFechar={fechar}
        titulo="Excluir aluno"
        acao={acaoExcluirAluno}
        campos={{ alunoId: aluno.id }}
        descricao={
          <>
            <p>
              Tem certeza que deseja excluir{" "}
              <strong className="text-foreground">{aluno.nome}</strong>?
            </p>
            <p>Esta ação é irreversível.</p>
          </>
        }
      />
    </>
  )
}

function DialogTrancarAluno({ aluno, aoFechar }: { aluno: AlunoLinha; aoFechar: () => void }) {
  const router = useRouter()
  const [estado, acao, pendente] = useActionState(acaoAtualizarStatusTipoAluno, undefined)
  const [ciente, setCiente] = useState(false)
  const [frase, setFrase] = useState("")

  useEffect(() => {
    if (estado?.ok) {
      aoFechar()
      router.refresh()
    }
  }, [estado?.ok, aoFechar, router])

  return (
    <Dialog
      aberto
      aoFechar={() => {
        aoFechar()
        if (estado?.alteracaoConcluida) router.refresh()
      }}
      titulo="Trancar aluno"
      descricao={aluno.nome}
    >
      <form action={acao} className="space-y-5">
        <input type="hidden" name="alunoId" value={aluno.id} />
        <input type="hidden" name="tipo" value={aluno.tipo} />
        <input type="hidden" name="status" value="TRANCADO" />
        <input type="hidden" name="somenteStatus" value="on" />
        <p className="text-sm text-muted-foreground">O trancamento bloqueará o acesso do aluno.</p>
        {estado?.exigeConfirmacaoTrancamento && (
          <>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                name="cienteTrancamentoAdimplente"
                checked={ciente}
                onChange={(event) => setCiente(event.currentTarget.checked)}
                className="mt-1 accent-primary"
              />
              <span>
                Estou ciente e desejo trancar a matrícula mesmo se o aluno estiver adimplente.
              </span>
            </label>
            <div className="space-y-2">
              <Label htmlFor={`frase-trancamento-${aluno.id}`}>
                Digite “trancar aluno adimplente” para confirmar
              </Label>
              <Input
                id={`frase-trancamento-${aluno.id}`}
                name="fraseTrancamentoAdimplente"
                value={frase}
                onChange={(event) => setFrase(event.currentTarget.value)}
                autoComplete="off"
              />
            </div>
          </>
        )}
        {estado?.erro && !estado.exigeConfirmacaoTrancamento && (
          <p role="alert" className="text-sm text-destructive">
            {estado.erro}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              aoFechar()
              if (estado?.alteracaoConcluida) router.refresh()
            }}
          >
            {estado?.alteracaoConcluida ? "Fechar" : "Cancelar"}
          </Button>
          <Button
            type="submit"
            variant="destructive"
            disabled={
              pendente ||
              Boolean(estado?.alteracaoConcluida) ||
              (Boolean(estado?.exigeConfirmacaoTrancamento) &&
                (!ciente || frase !== "trancar aluno adimplente"))
            }
          >
            {pendente ? "Trancando..." : "Trancar matrícula"}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
