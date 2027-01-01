# quiri-jupyterlab

quiri's extension for JupyterLab and JupyterLite: syntax colouring, errors underlined while typing, values beside
lines, literate markdown (`{{ expr }}`), sliders bound to names, and the renderers for quiri's apps and 3D views.

It holds no kernel. The kernels require it and install it with them:

```sh
pip install jupyterlite-quiri-kernel    # quiri in the browser, for a JupyterLite site (then: jupyter lite build)
```

The extension's source is in [packages/jupyter](https://github.com/mmesch/quiri/tree/main/packages/jupyter) of
[mmesch/quiri](https://github.com/mmesch/quiri), where `npm install && npm run build` builds it into this folder.
See the repository for the language.
