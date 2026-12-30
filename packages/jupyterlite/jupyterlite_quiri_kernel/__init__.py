"""quiri kernel for JupyterLite (a prebuilt JupyterLite/JupyterLab extension).

Installing this package is enough: `jupyter lite build` picks the extension up from
share/jupyter/labextensions.
"""
try:
    from ._version import __version__
except ImportError:  # running from a source checkout
    __version__ = "dev"

__all__ = ["__version__"]


def _jupyter_labextension_paths():
    return [{"src": "labextension", "dest": "jupyterlite-quiri-kernel"}]
