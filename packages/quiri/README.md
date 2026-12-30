# jupyterlite-quiri-kernel

The quiri compiler, runtime and JupyterLite kernel, in one package for now. See the repository's
README for what quiri is, and `AGENTS.md` at the root for how the source is laid out.

```sh
bash build.sh          # vendored packages, TypeScript, labextension, app bundle, assets
npm test
node bin/quiri.mjs run file.qi
```

Installing the Python package (`pip install .`) puts the prebuilt labextension where JupyterLab
and JupyterLite find it.
