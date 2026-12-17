// peekpaw-vision <photo> <outdir>
// Checks the photo has an animal, cuts out the largest subject, writes <outdir>/cutout.png.
// Prints one JSON line: {"ok":true,"facing":"left"|"right"|null,...} or {"ok":false,"reason":"...",...}.
import CoreImage
import Foundation
import Vision

let animalThreshold: Float = 0.1  // step 3 test set: non-pets scored 0, real pets 0.11+
let maxSide: CGFloat = 512
var animalScore: Float = 0
var facing: String? = nil

func round2(_ x: Float) -> Double { (Double(x) * 100).rounded() / 100 }

func emit(_ ok: Bool, _ reason: String? = nil, labels: [(String, Float)] = []) -> Never {
    var out: [String: Any] = ["ok": ok, "animal": round2(animalScore), "labels": labels.map { [$0.0, round2($0.1)] }]
    if let reason { out["reason"] = reason }
    out["facing"] = facing ?? NSNull()
    let data = try! JSONSerialization.data(withJSONObject: out, options: [.sortedKeys])
    print(String(data: data, encoding: .utf8)!)
    exit(0)
}

let args = CommandLine.arguments
guard args.count == 3 else {
    FileHandle.standardError.write("usage: peekpaw-vision <photo> <outdir>\n".data(using: .utf8)!)
    exit(2)
}
let outDir = URL(fileURLWithPath: args[2])

guard let image = CIImage(contentsOf: URL(fileURLWithPath: args[1]), options: [.applyOrientationProperty: true]) else {
    emit(false, "unreadable")
}
let handler = VNImageRequestHandler(ciImage: image)

// 1. Is there an animal? The taxonomy has an umbrella "animal" label above dog, cat, bird, ...
let classify = VNClassifyImageRequest()
do { try handler.perform([classify]) } catch { emit(false, "error") }
let observations = classify.results ?? []
let labels = observations.filter { $0.confidence > 0.1 }.prefix(5).map { ($0.identifier, $0.confidence) }
animalScore = observations.first { $0.identifier == "animal" }?.confidence ?? 0
guard animalScore >= animalThreshold else { emit(false, "no_animal", labels: labels) }

// 2. Cut out the largest foreground instance.
let segment = VNGenerateForegroundInstanceMaskRequest()
do { try handler.perform([segment]) } catch { emit(false, "error", labels: labels) }
guard let mask = segment.results?.first, !mask.allInstances.isEmpty else {
    emit(false, "no_subject", labels: labels)
}
let largest = largestInstance(mask.instanceMask, among: mask.allInstances)
guard let buffer = try? mask.generateMaskedImage(ofInstances: [largest], from: handler, croppedToInstancesExtent: true) else {
    emit(false, "no_subject", labels: labels)
}

var cutout = CIImage(cvPixelBuffer: buffer)
let scale = min(1, maxSide / max(cutout.extent.width, cutout.extent.height))
cutout = cutout.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
do {
    try FileManager.default.createDirectory(at: outDir, withIntermediateDirectories: true)
    try CIContext().writePNGRepresentation(
        of: cutout, to: outDir.appendingPathComponent("cutout.png"),
        format: .RGBA8, colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!)
} catch { emit(false, "error", labels: labels) }
// 3. Which way does it face? Animal body pose only knows cats and dogs; others stay null.
let bodyPose = VNDetectAnimalBodyPoseRequest()
if (try? handler.perform([bodyPose])) != nil, let points = try? bodyPose.results?.first?.recognizedPoints(.all) {
    let seen = points.values.filter { $0.confidence > 0.3 }
    if let nose = points[.nose], nose.confidence > 0.3, seen.count >= 3 {
        let centre = seen.map(\.location.x).reduce(0, +) / CGFloat(seen.count)
        facing = nose.location.x > centre ? "right" : "left"
    }
}
emit(true, labels: labels)

/// The instance covering the most pixels, so a person holding the pet loses to a bigger pet (and vice versa).
func largestInstance(_ instanceMask: CVPixelBuffer, among instances: IndexSet) -> Int {
    CVPixelBufferLockBaseAddress(instanceMask, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(instanceMask, .readOnly) }
    let base = CVPixelBufferGetBaseAddress(instanceMask)!.assumingMemoryBound(to: UInt8.self)
    let rowBytes = CVPixelBufferGetBytesPerRow(instanceMask)
    var counts = [Int](repeating: 0, count: 256)
    for y in 0..<CVPixelBufferGetHeight(instanceMask) {
        for x in 0..<CVPixelBufferGetWidth(instanceMask) { counts[Int(base[y * rowBytes + x])] += 1 }
    }
    return instances.max { counts[$0] < counts[$1] }!
}
