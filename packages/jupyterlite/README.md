# jupyterlite-quiri-kernel

The quiri kernel for JupyterLite: quiri is compiled and run in the browser, with no server. Install it
where `jupyter lite build` runs; it brings quiri's JupyterLab extension (`quiri-jupyterlab`) with it:

```sh
pip install jupyterlite-quiri-kernel    # brings quiri-jupyterlab, the editor features and renderers
jupyter lite build
```

From a checkout of [mmesch/quiri](https://github.com/mmesch/quiri) instead, after `npm install && npm run build`
there: `pip install ./packages/jupyterlab ./packages/jupyterlite`.

See https://github.com/mmesch/quiri for the language.
