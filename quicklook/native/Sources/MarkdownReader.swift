import Foundation
import Darwin

enum MarkdownReadError: Error {
    case notLocal, openFailed, notRegularFile, tooLarge, invalidUTF8, readFailed
}

enum MarkdownReader {
    static let maximumBytes = 2 * 1024 * 1024

    static func read(_ url: URL) throws -> String {
        guard url.isFileURL else { throw MarkdownReadError.notLocal }
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        let fd = open(url.path, O_RDONLY | O_NONBLOCK | O_NOFOLLOW)
        guard fd >= 0 else { throw MarkdownReadError.openFailed }
        defer { close(fd) }
        var info = stat()
        guard fstat(fd, &info) == 0, (info.st_mode & S_IFMT) == S_IFREG else {
            throw MarkdownReadError.notRegularFile
        }
        guard info.st_size <= maximumBytes else { throw MarkdownReadError.tooLarge }
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 16 * 1024)
        while data.count <= maximumBytes {
            let count = Darwin.read(fd, &buffer, min(buffer.count, maximumBytes + 1 - data.count))
            if count < 0 {
                if errno == EINTR { continue }
                throw MarkdownReadError.readFailed
            }
            if count == 0 { break }
            data.append(contentsOf: buffer.prefix(count))
        }
        guard data.count <= maximumBytes else { throw MarkdownReadError.tooLarge }
        guard let text = String(data: data, encoding: .utf8) else { throw MarkdownReadError.invalidUTF8 }
        return text
    }
}
