"""Use an official OpenRocket 24.12 JAR with JPype1 and a local synthetic file."""
import argparse
from pathlib import Path
from tempfile import TemporaryDirectory

import jpype


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("jar", type=Path)
    parser.add_argument("source", type=Path)
    parser.add_argument("copy", type=Path)
    args = parser.parse_args()
    if args.copy.exists() or args.copy.suffix.lower() != ".ork":
        parser.error("Supply a new .ork destination")
    with TemporaryDirectory() as home:
        jpype.startJVM("-Djava.awt.headless=true", f"-Duser.home={home}",
                       "--add-opens=java.base/java.lang=ALL-UNNAMED",
                       classpath=[str(args.jar.resolve())])
        try:
            def core(name):
                return jpype.JClass("info.openrocket.core." + name)

            guice = jpype.JClass("com.google.inject.Guice")
            injector = guice.createInjector(core("startup.CoreModule")(), core("plugin.PluginModule")())
            core("startup.Application").setInjector(injector)
            file = jpype.JClass("java.io.File")

            def read(path):
                loader = core("file.GeneralRocketLoader")(file(str(path.resolve())))
                doc = loader.load()
                if not loader.getWarnings().isEmpty():
                    raise ValueError(str(loader.getWarnings()))
                return doc, [(str(c.getClass().getSimpleName()), str(c.getName())) for c in doc.getRocket()]

            original, parts = read(args.source)
            saver = core("file.GeneralRocketSaver")()
            saver.save(file(str(args.copy.resolve())), original, core("document.StorageOptions")(), None)
            if not saver.getWarnings().isEmpty() or not saver.getErrors().isEmpty():
                raise ValueError(str(saver.getWarnings()) + str(saver.getErrors()))
            _, after = read(args.copy)
            if not parts or parts != after:
                raise ValueError("Component names or types changed during the OpenRocket save")
            print("OpenRocket read, save and reopen passed. Reimport the copy into Astraea separately.")
        finally:
            jpype.shutdownJVM()


if __name__ == "__main__":
    main()
