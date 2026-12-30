"""Small helpers for writing qurio notebooks from Python scripts."""
import json


class NB:
    def __init__(self):
        self.cells = []

    def md(self, s):
        self.cells.append(("md", s.strip("\n")))

    def code(self, s):
        self.cells.append(("code", s.strip("\n")))

    def write(self, path):
        def src(s):
            lines = s.split("\n")
            return [l + "\n" for l in lines[:-1]] + [lines[-1]]
        nb = {
            "cells": [
                {"cell_type": "markdown", "metadata": {}, "source": src(s)} if t == "md"
                else {"cell_type": "code", "execution_count": None, "metadata": {}, "outputs": [], "source": src(s)}
                for t, s in self.cells
            ],
            "metadata": {
                "kernelspec": {"display_name": "qurio", "language": "qurio", "name": "qurio"},
                "language_info": {"name": "qurio", "file_extension": ".qurio", "mimetype": "text/x-qurio", "codemirror_mode": "qurio"},
            },
            "nbformat": 4, "nbformat_minor": 5,
        }
        json.dump(nb, open(path, "w"), indent=1, ensure_ascii=False)
        return len(self.cells)
