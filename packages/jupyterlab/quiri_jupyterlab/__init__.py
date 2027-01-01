"""quiri's JupyterLab extension (quiri-jupyter), for JupyterLab and JupyterLite.

Syntax colouring, errors while typing, values beside lines, literate markdown, sliders bound to names, and the
renderers for quiri's apps and 3D views. The kernels are separate: jupyterlite-quiri-kernel (in the browser) and
quiri-kernel (for Jupyter servers); both require this package.
"""
try:
    from ._version import __version__
except ImportError:  # a source checkout
    __version__ = "dev"

__all__ = ["__version__"]


def _jupyter_labextension_paths():
    return [{"src": "labextension", "dest": "quiri-jupyter"}]
