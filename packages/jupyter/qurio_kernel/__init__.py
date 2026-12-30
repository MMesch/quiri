"""The qurio kernel for Jupyter servers, and the qurio extension for JupyterLab.

`pip install qurio-kernel` installs both: the kernel spec (share/jupyter/kernels/qurio) and the prebuilt
JupyterLab extension (share/jupyter/labextensions/qurio-jupyter). The kernel needs Node.js 18 or later.
"""
try:
    from ._version import __version__
except ImportError:  # a source checkout
    __version__ = "dev"

__all__ = ["__version__"]


def _jupyter_labextension_paths():
    return [{"src": "labextension", "dest": "qurio-jupyter"}]
