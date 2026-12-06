import "server-only"
import { createHmac } from "node:crypto"
import { jwtVerify, SignJWT } from "jose"
import { cookies } from "next/headers"

const COOKIE = "ecvo_retomada"
const AUDIENCIA = "ecvo:retomada-apos-conflito"
const VALIDADE_SEGUNDOS = 15 * 60

function chave() {
  const segredo = process.env.SESSION_SECRET
  if (!segredo) throw new Error("Retomada de matrícula não configurada")
  return createHmac("sha256", segredo).update(AUDIENCIA).digest()
}

export async function liberarRetomadaAposConflito() {
  const token = await new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setAudience(AUDIENCIA)
    .setExpirationTime(Math.floor(Date.now() / 1000) + VALIDADE_SEGUNDOS)
    .sign(chave())
  const store = await cookies()
  store.set(COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/matricula/retomar",
    maxAge: VALIDADE_SEGUNDOS,
  })
}

export async function retomadaLiberadaAposConflito() {
  const token = (await cookies()).get(COOKIE)?.value
  if (!token || token.length > 512) return false

  try {
    await jwtVerify(token, chave(), {
      algorithms: ["HS256"],
      audience: AUDIENCIA,
      requiredClaims: ["exp"],
    })
    return true
  } catch {
    return false
  }
}
