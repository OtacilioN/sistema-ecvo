import "server-only"
import { createHmac } from "node:crypto"
import { jwtVerify, SignJWT } from "jose"
import { db } from "@/lib/db"

const PROPOSITO = "ecvo:retomada-matricula"
const INTERVALO = 15 * 60
const DURACAO = 60 * 60

function chave() {
  const segredo = process.env.SESSION_SECRET
  if (!segredo) throw new Error("Retomada de matrícula não configurada")
  return createHmac("sha256", segredo).update(PROPOSITO).digest()
}

export async function solicitarRetomadaMatricula(email: string, agora = new Date()) {
  const pedido = await db.solicitacaoMatricula.findUnique({
    where: { email },
    select: {
      id: true,
      email: true,
      status: true,
      matriculaFamiliaId: true,
      titularDaFamilia: { select: { id: true } },
    },
  })
  if (pedido?.status !== "PENDENTE" || (pedido.matriculaFamiliaId && !pedido.titularDaFamilia))
    return

  const apiKey = process.env.RESEND_API_KEY?.trim()
  const remetente = process.env.EMAIL_REMETENTE?.trim()
  const endereco = process.env.NEXT_PUBLIC_APP_URL?.trim()
  if (!apiKey || !remetente || !endereco) throw new Error("Envio da retomada não configurado")
  const origem = new URL(endereco)
  if (
    origem.username ||
    origem.password ||
    !["http:", "https:"].includes(origem.protocol) ||
    (process.env.NODE_ENV === "production" && origem.protocol !== "https:")
  )
    throw new Error("URL da retomada inválida")

  // O corpo é idêntico para tentativas no mesmo intervalo, permitindo deduplicação no Resend.
  const janela = Math.floor(agora.getTime() / 1000 / INTERVALO)
  const token = await new SignJWT({})
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setAudience(PROPOSITO)
    .setSubject(pedido.id)
    .setExpirationTime((janela + 1) * INTERVALO + DURACAO)
    .sign(chave())
  const link = new URL("/matricula/retomar", origem)
  link.searchParams.set("token", token)

  const resposta = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "Idempotency-Key": `ecvo-retomada-${pedido.id}-${janela}`,
    },
    body: JSON.stringify({
      from: remetente,
      to: [pedido.email],
      subject: "Continue sua matrícula na ECVO",
      text: `Use este link para acessar seu pedido de matrícula na ECVO. O link expira em cerca de uma hora. Se você não pediu, ignore este e-mail.\n\n${link.toString()}`,
    }),
    signal: AbortSignal.timeout(5000),
  })
  if (!resposta.ok) throw new Error(`Provedor de e-mail respondeu ${resposta.status}`)
}

export async function consultarRetomadaMatricula(token: string, agora = new Date()) {
  if (!token || token.length > 1024) return null
  let id: string | undefined
  try {
    const { payload } = await jwtVerify(token, chave(), {
      algorithms: ["HS256"],
      audience: PROPOSITO,
      requiredClaims: ["exp", "sub"],
      currentDate: agora,
    })
    id = payload.sub
  } catch {
    return null
  }
  if (!id) return null

  const pedido = await db.solicitacaoMatricula.findUnique({
    where: { id },
    select: {
      status: true,
      tipoPagamento: true,
      tokenAcompanhamento: true,
      matriculaFamiliaId: true,
      titularDaFamilia: { select: { tokenAcompanhamento: true } },
      aulaAvulsa: { select: { inicio: true, cancelada: true } },
    },
  })
  if (!pedido || (pedido.matriculaFamiliaId && !pedido.titularDaFamilia)) return null
  if (pedido.status !== "PENDENTE") return { status: pedido.status }

  if (pedido.titularDaFamilia)
    return {
      status: "PIX" as const,
      caminho: `/matricula/familia/pagamento/${pedido.titularDaFamilia.tokenAcompanhamento}`,
    }
  if (
    pedido.tipoPagamento === "AULA_AVULSA" &&
    (!pedido.aulaAvulsa || pedido.aulaAvulsa.cancelada || pedido.aulaAvulsa.inicio <= agora)
  )
    return { status: "AULA_INDISPONIVEL" as const }

  if (pedido.tipoPagamento === "AULA_AVULSA" || pedido.tipoPagamento === "MENSALISTA") {
    return { status: "PIX" as const, caminho: `/matricula/pagamento/${pedido.tokenAcompanhamento}` }
  }
  return { status: "EM_ANALISE" as const }
}
