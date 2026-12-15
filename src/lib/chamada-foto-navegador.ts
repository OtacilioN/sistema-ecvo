import { MAX_PESSOAS_CHAMADA_FOTO, MODELO_CHAMADA_FOTO } from "@/lib/chamada-foto"

export type RostoChamadaFoto = {
  caixa: { x: number; y: number; largura: number; altura: number }
  vetor: number[] | null
}

let modelos: Promise<typeof import("@vladmandic/face-api")> | undefined

function carregarModelos() {
  modelos ??= import("@vladmandic/face-api")
    .then(async (faceapi) => {
      const caminho = `/modelos/chamada-foto/${MODELO_CHAMADA_FOTO}`
      await Promise.all([
        faceapi.nets.tinyFaceDetector.loadFromUri(caminho),
        faceapi.nets.faceLandmark68TinyNet.loadFromUri(caminho),
        faceapi.nets.faceRecognitionNet.loadFromUri(caminho),
      ])
      return faceapi
    })
    .catch((erro: unknown) => {
      modelos = undefined
      throw erro
    })
  return modelos
}

export function criarUrlFoto(arquivo: File) {
  if (arquivo.type && !arquivo.type.startsWith("image/")) {
    throw new Error("Selecione um arquivo de imagem.")
  }
  if (arquivo.size === 0 || arquivo.size > 20 * 1024 * 1024) {
    throw new Error("Selecione uma foto de até 20 MB.")
  }
  return URL.createObjectURL(arquivo)
}

export async function analisarRostos(url: string): Promise<RostoChamadaFoto[]> {
  const imagem = new Image()
  imagem.src = url
  try {
    await imagem.decode()
  } catch {
    throw new Error("Não foi possível abrir a imagem. Tente uma foto em JPG ou PNG.")
  }
  const escala = Math.min(1, 1600 / Math.max(imagem.naturalWidth, imagem.naturalHeight))
  const canvas = document.createElement("canvas")
  canvas.width = Math.max(1, Math.round(imagem.naturalWidth * escala))
  canvas.height = Math.max(1, Math.round(imagem.naturalHeight * escala))
  const contexto = canvas.getContext("2d")
  if (!contexto) throw new Error("O navegador não conseguiu preparar a foto.")
  contexto.drawImage(imagem, 0, 0, canvas.width, canvas.height)

  const faceapi = await carregarModelos()
  const opcoes = new faceapi.TinyFaceDetectorOptions({ inputSize: 608, scoreThreshold: 0.55 })
  const rostos = await faceapi
    .detectAllFaces(canvas, opcoes)
    .withFaceLandmarks(true)
    .withFaceDescriptors()
  if (rostos.length > MAX_PESSOAS_CHAMADA_FOTO) {
    throw new Error("A foto contém muitas pessoas. Divida a turma em fotos menores.")
  }

  return rostos
    .sort((a, b) => a.detection.box.x - b.detection.box.x)
    .map(({ detection, descriptor }) => {
      const { x, y, width, height } = detection.box.clipAtImageBorders(canvas.width, canvas.height)
      return {
        caixa: {
          x: x / canvas.width,
          y: y / canvas.height,
          largura: width / canvas.width,
          altura: height / canvas.height,
        },
        vetor:
          Math.min(width, height) >= 36 && detection.score >= 0.65 ? Array.from(descriptor) : null,
      }
    })
}
