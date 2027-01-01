"""The quiri kernel for Jupyter servers.

`pip install quiri-kernel` installs the kernel spec (share/jupyter/kernels/quiri) and, as a dependency, quiri's
JupyterLab extension (the package quiri-jupyterlab). The kernel needs Node.js 18 or later.
"""
try:
    from ._version import __version__
except ImportError:  # a source checkout
    __version__ = "dev"

__all__ = ["__version__"]

