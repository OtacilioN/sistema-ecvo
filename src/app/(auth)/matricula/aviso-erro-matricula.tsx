import Link from "next/link"

export function AvisoErroMatricula({ erro, retomar }: { erro: string; retomar?: boolean }) {
  return (
    <div
      className="space-y-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"
      role="alert"
    >
      <p>{erro}</p>
      {retomar && (
        <p className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <Link href="/matricula/retomar" className="font-semibold underline underline-offset-2">
            Retomar matrícula
          </Link>
          <Link href="/login" className="underline underline-offset-2">
            Entrar na minha conta
          </Link>
        </p>
      )}
    </div>
  )
}
