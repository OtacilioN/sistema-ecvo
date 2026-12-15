import { env, InferenceSession, Tensor } from "onnxruntime-web/wasm"
import { MAX_PESSOAS_CHAMADA_FOTO } from "@/lib/chamada-foto"

type FaceBox = { x: number; y: number; width: number; height: number }
type Point = { x: number; y: number }
type Detection = { box: FaceBox; landmarks: Point[]; score: number }
export type PhotoFace = { box: FaceBox; embedding: Float32Array }
type Outputs = Awaited<ReturnType<InferenceSession["run"]>>

const modelRoot = "/attendance-models"
const maxFileBytes = 20 * 1024 * 1024
const strides = [8, 16, 32]
const faceSize = 112
const detectorScore = 0.68
const maxOverlap = 0.3
const alignmentTargets = [
  { x: 38.2946, y: 51.6963 },
  { x: 73.5318, y: 51.5014 },
  { x: 56.0252, y: 71.7366 },
  { x: 41.5493, y: 92.3655 },
  { x: 70.7299, y: 92.2041 },
]

let detector: Promise<InferenceSession> | undefined
let recognizer: Promise<InferenceSession> | undefined

function modelSession(fileName: string) {
  // A single inference thread also works on pages without cross-origin isolation.
  env.wasm.numThreads = 1
  env.wasm.proxy = true
  return InferenceSession.create(`${modelRoot}/${fileName}`, {
    executionProviders: ["wasm"],
    logSeverityLevel: 3,
  }).catch((cause: unknown) => {
    throw new Error("Não foi possível carregar o reconhecimento facial neste navegador.", { cause })
  })
}

function getDetector() {
  detector ??= modelSession("face_detection_yunet_2026may.onnx").catch((error: unknown) => {
    detector = undefined
    throw error
  })
  return detector
}

function getRecognizer() {
  recognizer ??= modelSession("face_recognition_sface_2021dec_int8.onnx").catch(
    (error: unknown) => {
      recognizer = undefined
      throw error
    },
  )
  return recognizer
}

function canvas(width: number, height: number) {
  const element = document.createElement("canvas")
  element.width = width
  element.height = height
  const context = element.getContext("2d", { willReadFrequently: true, alpha: false })
  if (!context) throw new Error("Este navegador não conseguiu preparar a foto.")
  return context
}

export function criarUrlFoto(file: File) {
  if (!file.size || file.size > maxFileBytes) throw new Error("Escolha uma foto de até 20 MB.")
  if (file.type && !["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    throw new Error("Escolha uma foto JPEG, PNG ou WebP.")
  }
  return URL.createObjectURL(file)
}

async function decodePhoto(url: string) {
  const image = new Image()
  image.src = url
  try {
    await image.decode()
  } catch {
    throw new Error("Não foi possível abrir a foto. Tente um JPEG, PNG ou WebP.")
  }
  if (Math.min(image.naturalWidth, image.naturalHeight) < 32) {
    throw new Error("A foto é pequena demais para detectar rostos.")
  }
  return image
}

function imageTensor(context: CanvasRenderingContext2D, channelOrder: "RGB" | "BGR") {
  const { width, height } = context.canvas
  const rgba = context.getImageData(0, 0, width, height).data
  const area = width * height
  const data = new Float32Array(area * 3)
  const firstChannel = channelOrder === "RGB" ? 0 : 2
  const lastChannel = 2 - firstChannel
  for (let index = 0; index < area; index++) {
    const pixel = index * 4
    data[index] = rgba[pixel + firstChannel]
    data[area + index] = rgba[pixel + 1]
    data[area * 2 + index] = rgba[pixel + lastChannel]
  }
  return new Tensor("float32", data, [1, 3, height, width])
}

function overlap(first: FaceBox, second: FaceBox) {
  const horizontal =
    Math.min(first.x + first.width, second.x + second.width) - Math.max(first.x, second.x)
  const vertical =
    Math.min(first.y + first.height, second.y + second.height) - Math.max(first.y, second.y)
  const intersection = Math.max(0, horizontal) * Math.max(0, vertical)
  return intersection / (first.width * first.height + second.width * second.height - intersection)
}

function floatOutput(outputs: Outputs, name: string) {
  const data = outputs[name]?.data
  if (!(data instanceof Float32Array)) throw new Error("O modelo retornou um formato inesperado.")
  return data
}

function decodeDetections(outputs: Outputs, width: number, height: number): Detection[] {
  const candidates: Detection[] = []
  for (const stride of strides) {
    const columns = width / stride
    const classes = floatOutput(outputs, `cls_${stride}`)
    const objects = floatOutput(outputs, `obj_${stride}`)
    const bounds = floatOutput(outputs, `bbox_${stride}`)
    const points = floatOutput(outputs, `kps_${stride}`)
    const expected = columns * (height / stride)
    if (
      classes.length !== expected ||
      objects.length !== expected ||
      bounds.length !== expected * 4 ||
      points.length !== expected * 10
    ) {
      throw new Error("O detector retornou dimensões inesperadas.")
    }
    for (let index = 0; index < expected; index++) {
      const cls = Math.max(0, Math.min(1, classes[index]))
      const object = Math.max(0, Math.min(1, objects[index]))
      const score = Math.sqrt(cls * object)
      if (!(score >= detectorScore)) continue

      const column = index % columns
      const row = Math.floor(index / columns)
      const offset = index * 4
      const centerX = (column + bounds[offset]) * stride
      const centerY = (row + bounds[offset + 1]) * stride
      const faceWidth = Math.exp(bounds[offset + 2]) * stride
      const faceHeight = Math.exp(bounds[offset + 3]) * stride
      const landmarks = alignmentTargets.map((_, point) => ({
        x: (column + points[index * 10 + point * 2]) * stride,
        y: (row + points[index * 10 + point * 2 + 1]) * stride,
      }))
      candidates.push({
        box: {
          x: centerX - faceWidth / 2,
          y: centerY - faceHeight / 2,
          width: faceWidth,
          height: faceHeight,
        },
        landmarks,
        score,
      })
    }
  }
  const retained: Detection[] = []
  candidates.sort((first, second) => second.score - first.score)
  for (const candidate of candidates) {
    if (retained.some(({ box }) => overlap(box, candidate.box) > maxOverlap)) continue
    retained.push(candidate)
    if (retained.length > MAX_PESSOAS_CHAMADA_FOTO) {
      throw new Error(`Escolha uma foto com até ${MAX_PESSOAS_CHAMADA_FOTO} rostos.`)
    }
  }
  return retained
}

async function detectFaces(
  session: InferenceSession,
  image: HTMLImageElement,
  maximumSide: number,
) {
  const scale = Math.min(1, maximumSide / Math.max(image.naturalWidth, image.naturalHeight))
  const width = Math.max(1, Math.round(image.naturalWidth * scale))
  const height = Math.max(1, Math.round(image.naturalHeight * scale))
  const paddedWidth = Math.ceil(width / 32) * 32
  const paddedHeight = Math.ceil(height / 32) * 32
  const context = canvas(paddedWidth, paddedHeight)
  context.imageSmoothingQuality = "high"
  context.drawImage(image, 0, 0, width, height)

  const input = imageTensor(context, "BGR")
  let outputs: Outputs = {}
  try {
    outputs = await session.run({ [session.inputNames[0]]: input })
    return {
      width,
      height,
      faces: decodeDetections(outputs, paddedWidth, paddedHeight).filter(({ box }) => {
        const centerX = box.x + box.width / 2
        const centerY = box.y + box.height / 2
        return centerX >= 0 && centerX < width && centerY >= 0 && centerY < height
      }),
    }
  } finally {
    input.dispose()
    for (const output of Object.values(outputs)) output.dispose()
    context.canvas.width = 0
  }
}

function alignedFace(image: HTMLImageElement, landmarks: Point[]) {
  const sourceMean = landmarks.reduce(
    (mean, point) => ({
      x: mean.x + point.x / landmarks.length,
      y: mean.y + point.y / landmarks.length,
    }),
    { x: 0, y: 0 },
  )
  const targetMean = { x: 56.0262, y: 71.90078 }
  let dot = 0
  let cross = 0
  let variance = 0
  for (const [index, source] of landmarks.entries()) {
    const x = source.x - sourceMean.x
    const y = source.y - sourceMean.y
    const target = alignmentTargets[index]
    const targetX = target.x - targetMean.x
    const targetY = target.y - targetMean.y
    dot += x * targetX + y * targetY
    cross += x * targetY - y * targetX
    variance += x * x + y * y
  }
  if (!Number.isFinite(variance) || variance < 1) {
    throw new Error("Não foi possível alinhar um rosto. Tente outra foto.")
  }
  // Least-squares similarity transform from the five YuNet points to SFace's template.
  const a = dot / variance
  const b = cross / variance
  const offsetX = targetMean.x - a * sourceMean.x + b * sourceMean.y
  const offsetY = targetMean.y - b * sourceMean.x - a * sourceMean.y
  const context = canvas(faceSize, faceSize)
  context.setTransform(a, b, -b, a, offsetX, offsetY)
  context.drawImage(image, 0, 0)
  return context
}

function unitBox(box: FaceBox, width: number, height: number): FaceBox {
  const x = Math.max(0, box.x / width)
  const y = Math.max(0, box.y / height)
  return {
    x,
    y,
    width: Math.min(1, (box.x + box.width) / width) - x,
    height: Math.min(1, (box.y + box.height) / height) - y,
  }
}

async function embedFace(session: InferenceSession, image: HTMLImageElement, landmarks: Point[]) {
  const context = alignedFace(image, landmarks)
  const input = imageTensor(context, "RGB")
  let outputs: Outputs = {}
  try {
    outputs = await session.run({ [session.inputNames[0]]: input })
    const feature = floatOutput(outputs, session.outputNames[0])
    const norm = Math.sqrt(feature.reduce((squareSum, value) => squareSum + value * value, 0))
    if (feature.length !== 128 || !Number.isFinite(norm) || norm < 1e-8) {
      throw new Error("Não foi possível reconhecer a imagem de um rosto. Tente outra foto.")
    }
    return feature.map((value) => value / norm)
  } finally {
    input.dispose()
    for (const output of Object.values(outputs)) output.dispose()
    context.canvas.width = 0
  }
}

/** Analyzes a local, browser-oriented photo. No image or embedding is sent to a server. */
export async function extractPhotoFaces(file: File): Promise<PhotoFace[]> {
  const url = criarUrlFoto(file)
  try {
    const image = await decodePhoto(url)
    const detectionSession = await getDetector()
    let detection = await detectFaces(detectionSession, image, 1024)
    if (!detection.faces.length && Math.max(image.naturalWidth, image.naturalHeight) > 480) {
      // At a smaller scale, close-up faces fit YuNet's detection range.
      detection = await detectFaces(detectionSession, image, 480)
    }
    if (!detection.faces.length) return []

    const recognitionSession = await getRecognizer()
    const scaleX = image.naturalWidth / detection.width
    const scaleY = image.naturalHeight / detection.height
    const faces: PhotoFace[] = []
    for (const face of detection.faces) {
      const landmarks = face.landmarks.map(({ x, y }) => ({ x: x * scaleX, y: y * scaleY }))
      const embedding = await embedFace(recognitionSession, image, landmarks)
      faces.push({ box: unitBox(face.box, detection.width, detection.height), embedding })
    }
    return faces
  } finally {
    URL.revokeObjectURL(url)
  }
}
