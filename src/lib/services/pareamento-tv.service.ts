import "server-only"
import { createHash, randomBytes, randomInt } from "node:crypto"
import { db } from "@/lib/db"
import { registrarLog } from "@/lib/services/auditoria.service"

const id = "ecvo"
const hash = (valor: string) => createHash("sha256").update(valor).digest("hex")
const semCodigo = { codigoHash: null, codigoExpiraEm: null, gestorId: null, tentativas: 0 }

function log(autorId: string, operacao: string) {
  return {
    autorId,
    acao: "CONFIGURACAO" as const,
    entidade: "PainelTv",
    entidadeId: id,
    valorNovo: { operacao },
  }
}

export async function gerarCodigoTv(gestorId: string) {
  const codigo = randomInt(100_000_000).toString().padStart(8, "0")
  const dados = {
    gestorId,
    codigoHash: hash(codigo),
    codigoExpiraEm: new Date(Date.now() + 600_000),
    tentativas: 0,
  }
  await db.$transaction(async (tx) => {
    await tx.painelTv.upsert({ where: { id }, create: { id, ...dados }, update: dados })
    await registrarLog(log(gestorId, "GERAR_CODIGO"), tx)
  })
  return { codigo, expiraEm: dados.codigoExpiraEm }
}

export async function conectarTv(codigo: string) {
  if (!/^\d{8}$/.test(codigo)) return null
  return db.$transaction(async (tx) => {
    // O incremento condicional bloqueia a linha até o consumo do código, inclusive em tentativas simultâneas.
    const [painel] = await tx.painelTv.updateManyAndReturn({
      where: { id, codigoExpiraEm: { gt: new Date() }, tentativas: { lt: 5 } },
      data: { tentativas: { increment: 1 } },
      select: { codigoHash: true, gestorId: true },
    })
    if (!painel?.gestorId || painel.codigoHash !== hash(codigo)) return null
    const gestor = await tx.usuario.findFirst({
      where: { id: painel.gestorId, ativo: true, papel: "GESTOR" },
      select: { id: true },
    })
    if (!gestor) return null
    const token = randomBytes(32).toString("hex")
    await tx.painelTv.update({
      where: { id },
      data: { ...semCodigo, dispositivoHash: hash(token), conectadoEm: new Date() },
    })
    await registrarLog(log(gestor.id, "CONECTAR"), tx)
    return token
  })
}

export async function desconectarTv(gestorId: string) {
  await db.$transaction(async (tx) => {
    await tx.painelTv.updateMany({
      where: { id },
      data: { ...semCodigo, dispositivoHash: null, conectadoEm: null },
    })
    await registrarLog(log(gestorId, "DESCONECTAR"), tx)
  })
}

export async function tvAutorizada(token: string | undefined) {
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return false
  return !!(await db.painelTv.findFirst({
    where: { id, dispositivoHash: hash(token) },
    select: { id: true },
  }))
}

export function estadoPareamentoTv() {
  return db.painelTv.findUnique({
    where: { id },
    select: { conectadoEm: true, codigoExpiraEm: true, tentativas: true },
  })
}
