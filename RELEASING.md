# Releasing qurio

A release publishes three packages from one version number: `qurio` (npm), `qurio-kernel` (PyPI,
with the JupyterLab extension `qurio-jupyter` inside) and `jupyterlite-qurio-kernel` (PyPI).

1. **Check.** On a clean checkout of `main`: `npm ci && npm run build && npm test && npm run lint &&
   npm run check:notebooks && npm run check:examples`. CI runs the same.
2. **Licences.** `pip install scancode-toolkit && bash scripts/scan-licences.sh`. Anything new beyond
   the expected list in the script's header gets a line in NOTICE or DATA-LICENSES.md first.
3. **Version.** Set the same version in `packages/*/package.json` (the Python packages take theirs
   from there) and in `VERSION` in `packages/jupyter/src/replies.ts`. Move the Unreleased section of
   CHANGELOG.md under the new version with today's date.
4. **Build the packages.** `npm pack -w qurio`, `pip wheel --no-deps ./packages/jupyter -w dist`,
   `pip wheel --no-deps ./packages/jupyterlite -w dist`. Install the wheels in a fresh virtual
   environment and run a cell through the kernel (see `packages/jupyter/test/test_kernel.py`).
5. **Tag and publish.** Commit, tag `vX.Y.Z`, push the tag, then `npm publish` and `twine upload`.
   Publishing from CI with npm provenance and PyPI trusted publishing is preferred once set up.
6. **The site.** `npm run site` and deploy `site/_build/app`.
