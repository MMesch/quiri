"""Start the quiri kernel (python -m quiri_kernel -f CONNECTION_FILE), or install its kernel spec.

    python -m quiri_kernel install [--user | --sys-prefix | --prefix PREFIX]
"""
import json
import sys
import tempfile
from pathlib import Path


def install(argv: list[str]) -> None:
    from jupyter_client.kernelspec import KernelSpecManager

    user = "--user" in argv
    prefix = sys.prefix if "--sys-prefix" in argv else None
    if "--prefix" in argv:
        prefix = argv[argv.index("--prefix") + 1]
    with tempfile.TemporaryDirectory() as d:
        spec = json.loads((Path(__file__).parent / "kernelspec" / "kernel.json").read_text())
        spec["argv"][0] = sys.executable
        (Path(d) / "kernel.json").write_text(json.dumps(spec, indent=1))
        for logo in (Path(__file__).parent / "kernelspec").glob("logo-*"):
            (Path(d) / logo.name).write_bytes(logo.read_bytes())
        where = KernelSpecManager().install_kernel_spec(d, "quiri", user=user, prefix=prefix)
    print(f"installed the quiri kernel spec in {where}")


def main() -> None:
    argv = sys.argv[1:]
    if argv[:1] == ["install"]:
        install(argv[1:])
        return
    from ipykernel.kernelapp import IPKernelApp

    from .kernel import QuiriKernel

    IPKernelApp.launch_instance(kernel_class=QuiriKernel)


if __name__ == "__main__":
    main()
