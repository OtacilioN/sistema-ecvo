import { type NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { carregarPainelTv } from "@/lib/services/painel-tv.service"
import { conectarTv, tvAutorizada } from "@/lib/services/pareamento-tv.service"
import { obterPlaylistTv } from "@/lib/services/playlist-tv.service"

const cookie = "ecvo_tv"
const headers = { "Cache-Control": "private, no-store" }

function resposta(token: string, dados: unknown) {
  const res = NextResponse.json(dados, { headers })
  // Credencial opaca restrita ao painel, renovada enquanto a TV estiver ligada.
  res.cookies.set(cookie, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/api/tv",
    maxAge: 365 * 86400,
  })
  return res
}

export async function GET(req: NextRequest) {
  const token = req.cookies.get(cookie)?.value
  if (!token || !(await tvAutorizada(token))) return new Response(null, { status: 401, headers })
  // O controle remoto não precisa consultar a grade nem receber nomes.
  if (req.nextUrl.searchParams.has("controle"))
    return NextResponse.json({ playlist: await obterPlaylistTv() }, { headers })
  const [painel, playlist] = await Promise.all([carregarPainelTv(), obterPlaylistTv()])
  return resposta(token, { ...painel, playlist })
}

export async function POST(req: NextRequest) {
  if (req.headers.get("content-type") !== "application/json")
    return new Response(null, { status: 415, headers })
  const body = z
    .object({ codigo: z.string().regex(/^\d{8}$/) })
    .safeParse(await req.json().catch(() => null))
  const token = body.success && (await conectarTv(body.data.codigo))
  if (!token) return new Response(null, { status: 403, headers })
  return resposta(token, { ok: true })
}
