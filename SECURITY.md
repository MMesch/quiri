# Security

## Reporting a problem

Please report security problems privately, through GitHub's "Report a vulnerability" on the
repository's Security tab, not in a public issue.

## What to know about how qurio runs

- **It compiles to JavaScript and runs it.** A qurio cell or app becomes JavaScript, which runs with
  the rights of the page (or, for the Jupyter kernel, the Node process). Run only notebooks and
  programs you trust, as with any Jupyter kernel. Pages that host the kernel need a Content
  Security Policy that allows `unsafe-eval`.
- **It can load npm packages from the network.** `import "some-package"` for a package that is not
  vendored fetches it from the esm.sh CDN at run time. That code is not reviewed by qurio. The
  vendored packages (listed in `NOTICE`) load without the network. To turn network loading off:
  set `QURIO_OFFLINE=1` for the Jupyter server kernel, or pass `remotePackages: false` to `Session`
  when embedding qurio.
- **Data stays local.** The kernel sends nothing anywhere except those package requests and any
  requests a program makes itself.
