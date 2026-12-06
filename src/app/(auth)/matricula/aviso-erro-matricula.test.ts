import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { expect, it } from "vitest"
import { AvisoErroMatricula } from "./aviso-erro-matricula"

it("mostra o link de retomada e login no próprio aviso de duplicidade", () => {
  const html = renderToStaticMarkup(
    createElement(AvisoErroMatricula, { erro: "Pedido existente", retomar: true }),
  )
  expect(html).toContain('role="alert"')
  expect(html).toContain('href="/matricula/retomar"')
  expect(html).toContain('href="/login"')
})

it("não oferece a retomada para outro erro de validação", () => {
  const html = renderToStaticMarkup(
    createElement(AvisoErroMatricula, { erro: "Verifique os dados" }),
  )
  expect(html).not.toContain("Retomar matrícula")
})
