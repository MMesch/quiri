# quiri-kernel

quiri in Jupyter: a kernel for any Jupyter server (JupyterLab, Jupyter Notebook, VS Code, nbconvert),
and a JupyterLab extension with quiri's editor features (colours, problems as you type, the stepper,
`{{ expr }}` in markdown) and the renderers for its apps and 3D views.

```sh
pip install quiri-kernel      # needs Node.js 18 or later on the machine that runs the kernel
jupyter lab
```

The kernel runs quiri in Node.js. Interactive apps and 3D views run in the browser, so this kernel
shows a note in their place; open the notebook in JupyterLite (with `jupyterlite-quiri-kernel`) or
build the app with `quiri build` to use them. Files are read from and written to the notebook's
folder. Charts are drawn 640 pixels wide; set `QUIRI_CHART_WIDTH` to change it.

See https://github.com/mmesch/quiri for the language.
