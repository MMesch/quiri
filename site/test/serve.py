# Serve the built site the way a strict static host would: under a sub-path, with a strict CSP, inside a
# sandboxed iframe of a wrapper page.  python3 serve.py PORT [eval|noeval] [sameorigin|opaque]
import http.server, sys, os, functools
port, ev, so = int(sys.argv[1]), sys.argv[2], sys.argv[3]
# the folder to serve: site/_build/app, or another built site given as the fourth argument
ROOT = os.path.abspath(sys.argv[4]) if len(sys.argv) > 4 else os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '_build', 'app')
CSP = ("default-src 'self'; script-src 'self' 'unsafe-inline' " + ("'unsafe-eval' " if ev == 'eval' else '') +
       "'wasm-unsafe-eval' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net/npm/ https://unpkg.com; "
       "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data: blob:; font-src 'self' data:; "
       "connect-src 'self'; worker-src 'self' blob:; frame-src 'self'; object-src 'none'")
SANDBOX = 'allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads' + (' allow-same-origin' if so == 'sameorigin' else '')
WRAP = f'<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><style>html,body{{margin:0;height:100%}}iframe{{border:0;width:100%;height:100%}}</style><iframe sandbox="{SANDBOX}" src="/a/x7/index.html"></iframe>'
class H(http.server.SimpleHTTPRequestHandler):
    def translate_path(self, path):
        path = path.split('?')[0]
        if path.startswith('/a/x7/'): return os.path.join(ROOT, path[len('/a/x7/'):])
        return '/nonexistent'
    def do_GET(self):
        if self.path in ('/', '/wrap.html'):
            b = WRAP.encode(); self.send_response(200); self.send_header('Content-Type', 'text/html'); self.send_header('Content-Length', str(len(b))); self.end_headers(); self.wfile.write(b); return
        super().do_GET()
    def end_headers(self):
        if self.path.startswith('/a/'): self.send_header('Content-Security-Policy', CSP)
        super().end_headers()
    def log_message(self, *a): pass
http.server.ThreadingHTTPServer(('127.0.0.1', port), H).serve_forever()
