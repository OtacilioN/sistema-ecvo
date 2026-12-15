# Modelos da chamada por foto

Os pesos originais vêm do [OpenCV Zoo na revisão 48b10fa](https://github.com/opencv/opencv_zoo/tree/48b10fa505aeb51fbd127fc60a5c660040e823b7/models).

| Arquivo | Licença | SHA-256 |
| --- | --- | --- |
| [YuNet 2026may](https://github.com/opencv/opencv_zoo/blob/48b10fa505aeb51fbd127fc60a5c660040e823b7/models/face_detection_yunet/face_detection_yunet_2026may.onnx) | [MIT](YUNET-LICENSE.txt) | `ebafce4e3c118d6554634be5c27ab333b4c047a9a8c3faf1d7cf93101c22f0f0` |
| [SFace 2021dec INT8](https://github.com/opencv/opencv_zoo/blob/48b10fa505aeb51fbd127fc60a5c660040e823b7/models/face_recognition_sface/face_recognition_sface_2021dec_int8.onnx) | [Apache 2.0](SFACE-LICENSE.txt) | `2b0e941e6f16cc048c20aee0c8e31f569118f65d702914540f7bfdc14048d78a` |

YuNet 2026may aceita dimensões dinâmicas e usa os pesos da versão 2023mar. A versão quantizada do SFace gera vetores de 128 dimensões.

O Next.js empacota o Web Worker e o WebAssembly do [ONNX Runtime Web 1.31.1](https://github.com/microsoft/onnxruntime/tree/v1.31.1). O navegador carrega esses arquivos e os dois modelos sob demanda, na origem do Sistema ECVO. A distribuição do runtime acompanha a [licença MIT](ONNX-RUNTIME-LICENSE.txt) e os [avisos de terceiros](ONNX-RUNTIME-THIRD-PARTY-NOTICES.txt).
