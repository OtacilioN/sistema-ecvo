import "server-only"
import { verificarSenha } from "@/lib/auth/senha"
import { db } from "@/lib/db"

// Hash bcrypt fictício para que uma consulta sem pedido também verifique uma senha.
const HASH_FICTICIO = "$2b$10$nXyHzKxFfghFII1gOkiufeiJOlLoU1ilhpOsHW5dAWfLwwS28a1O2"

export async function credenciaisDeMatriculaAguardandoProfessor({
  email,
  senha,
  cpf,
}: {
  email: string
  senha: string
  cpf?: string
}): Promise<boolean> {
  const pedido = await db.solicitacaoMatricula.findFirst({
    where: {
      email,
      ...(cpf ? { cpf } : {}),
      status: "PENDENTE",
      tipoPagamento: { in: ["WELLHUB", "TOTALPASS"] },
      alunoId: null,
    },
    select: { senhaHash: true },
  })
  const senhaValida = await verificarSenha(senha, pedido?.senhaHash ?? HASH_FICTICIO)
  return Boolean(pedido?.senhaHash && senhaValida)
}
