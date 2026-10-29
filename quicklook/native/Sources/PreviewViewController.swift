import AppKit
import QuickLookUI
import WebKit

@objc(PreviewViewController)
final class PreviewViewController: NSViewController, QLPreviewingController, WKNavigationDelegate {
    private var webView: WKWebView!
    private var completion: ((Error?) -> Void)?
    private var markdown: String?
    private var initialNavigation: WKNavigation?
    private var allowInitialNavigation = false

    override func loadView() {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
        webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = self
        view = webView
        preferredContentSize = NSSize(width: 800, height: 700)
    }

    func preparePreviewOfFile(at url: URL, completionHandler handler: @escaping (Error?) -> Void) {
        completion = handler
        _ = view
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            let result = Result { try MarkdownReader.read(url) }
            DispatchQueue.main.async {
                guard let self = self else { handler(PreviewError.cancelled); return }
                switch result {
                case .failure(let error): self.finish(error)
                case .success(let text):
                    self.markdown = text
                    guard let page = Bundle.main.url(forResource: "index", withExtension: "html", subdirectory: "preview") else {
                        self.finish(PreviewError.missingRenderer)
                        return
                    }
                    self.allowInitialNavigation = true
                    self.initialNavigation = self.webView.loadFileURL(page, allowingReadAccessTo: page.deletingLastPathComponent())
                    if self.initialNavigation == nil { self.finish(PreviewError.loadFailed) }
                }
            }
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        // Only the initial, main-frame local page is ever navigable.
        let page = Bundle.main.url(forResource: "index", withExtension: "html", subdirectory: "preview")
        if allowInitialNavigation && action.targetFrame?.isMainFrame == true && action.request.url == page {
            allowInitialNavigation = false
            decisionHandler(.allow)
        } else {
            decisionHandler(.cancel)
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard navigation === initialNavigation, let text = markdown else { return }
        markdown = nil
        Task { @MainActor [weak self] in
            do {
                _ = try await webView.callAsyncJavaScript("if (!window.quickLook || typeof window.quickLook.setDocument !== 'function') throw new Error('Missing renderer'); window.quickLook.setDocument({ markdown });", arguments: ["markdown": text], in: nil, contentWorld: .page)
                self?.finish(nil)
            } catch {
                self?.finish(error)
            }
        }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { finish(error) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { finish(error) }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { finish(PreviewError.loadFailed) }

    private func finish(_ error: Error?) {
        let handler = completion
        completion = nil
        handler?(error)
    }
}

private enum PreviewError: Error { case missingRenderer, loadFailed, cancelled }
