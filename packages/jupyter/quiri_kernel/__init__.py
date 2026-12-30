"""The quiri kernel for Jupyter servers, and the quiri extension for JupyterLab.

`pip install quiri-kernel` installs both: the kernel spec (share/jupyter/kernels/quiri) and the prebuilt
JupyterLab extension (share/jupyter/labextensions/quiri-jupyter). The kernel needs Node.js 18 or later.
"""
try:
    from ._version import __version__
except ImportError:  # a source checkout
    __version__ = "dev"

__all__ = ["__version__"]


def _jupyter_labextension_paths():
    return [{"src": "labextension", "dest": "quiri-jupyter"}]
