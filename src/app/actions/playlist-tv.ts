"use server"

import { ZodError } from "zod"
import { exigirPapel } from "@/lib/auth/dal"
import type { ComandoTv, PlaylistTv } from "@/lib/playlist-tv"
import {
  ControleDesatualizado,
  controlarPlaylistTv,
  obterPlaylistTv,
} from "@/lib/services/playlist-tv.service"

export async function acaoConsultarPlaylistTv(): Promise<PlaylistTv | null> {
  await exigirPapel("PROFESSOR", "GESTOR")
  return obterPlaylistTv()
}

export async function acaoControlarPlaylistTv(
  comando: ComandoTv,
  versao: number | null,
): Promise<{ playlist: PlaylistTv | null; erro?: string }> {
  const usuario = await exigirPapel("PROFESSOR", "GESTOR")
  try {
    return { playlist: await controlarPlaylistTv(usuario, comando, versao) }
  } catch (erro) {
    const mensagem =
      erro instanceof ControleDesatualizado
        ? "O controle mudou em outro aparelho. Confira a playlist e tente de novo."
        : erro instanceof ZodError && comando?.tipo === "definir"
          ? "Cole o link de uma playlist do YouTube ou YouTube Music com o parâmetro list."
          : "Não foi possível enviar o comando. Tente de novo."
    return { playlist: await obterPlaylistTv(), erro: mensagem }
  }
}
