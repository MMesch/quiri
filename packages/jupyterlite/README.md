# jupyterlite-quiri-kernel

The quiri kernel for JupyterLite: quiri is compiled and run in the browser, with no server. Install it
with `quiri-kernel` (for the editor features and renderers) where `jupyter lite build` runs:

Not on PyPI yet. Until the first release, install both from a checkout of
[mmesch/quiri](https://github.com/mmesch/quiri), after `npm install && npm run build` there:

```sh
pip install ./packages/jupyterlite ./packages/jupyter
jupyter lite build
```

Once released: `pip install jupyterlite-quiri-kernel quiri-kernel`.

See https://github.com/mmesch/quiri for the language.
