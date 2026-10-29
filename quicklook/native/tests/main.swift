import Foundation

let dir = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
func file(_ name: String, _ data: Data) throws -> URL {
    let url = dir.appendingPathComponent(name)
    try data.write(to: url)
    return url
}
func expectError(_ label: String, _ body: () throws -> String) {
    do { _ = try body(); fatalError("Expected error: \(label)") } catch { print("PASS \(label): \(error)") }
}
let input = "</script>\n'\"\n💡\u{2028}"
let textURL = try file("valid.md", Data(input.utf8))
let text = try MarkdownReader.read(textURL)
precondition(text == input)
print("PASS UTF-8 round trip")
let exactURL = try file("exact.md", Data(repeating: 65, count: MarkdownReader.maximumBytes))
let exact = try MarkdownReader.read(exactURL)
precondition(exact.utf8.count == MarkdownReader.maximumBytes)
print("PASS size limit boundary")
let largeURL = try file("large.md", Data(repeating: 65, count: MarkdownReader.maximumBytes + 1))
expectError("oversized") { try MarkdownReader.read(largeURL) }
let invalidURL = try file("invalid.md", Data([0xff]))
expectError("invalid UTF-8") { try MarkdownReader.read(invalidURL) }
expectError("directory") { try MarkdownReader.read(dir) }
expectError("network URL") { try MarkdownReader.read(URL(string: "https://example.com/a.md")!) }
let link = dir.appendingPathComponent("link.md")
try? FileManager.default.removeItem(at: link)
try FileManager.default.createSymbolicLink(at: link, withDestinationURL: textURL)
expectError("symlink") { try MarkdownReader.read(link) }
