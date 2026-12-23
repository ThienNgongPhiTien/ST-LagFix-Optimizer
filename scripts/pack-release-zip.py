import argparse
import hashlib
import os
import stat
import sys
import zipfile

KEEP_DIRS = {
    'bug-hunter',
    'extensions',
    'modules',
    'public',
    'scripts',
    'templates',
    'tests',
}

KEEP_FILES = {
    'CHANGELOG.md',
    'CONTRIBUTING.md',
    'LICENSE',
    'NOTICE',
    'SECURITY.md',
    'package.json',
    'Chay-ST-Optimizer.bat',
    'Chay-ST-Optimizer.command',
    'Chay-ST-Optimizer.sh',
    'Chay-San-Bug.bat',
    'Chay-San-Bug.command',
    'Chay-San-Bug.sh',
    'GLOSSARY.md',
    'README.md',
    'SAVE-SAFETY-INVARIANTS.md',
    'app.mjs',
}

SKIP_DIR_NAMES = {
    '.git',
    '.github',
    'node_modules',
    'logs',
    'data',
    'graphify-out',
    '__pycache__',
    'dist',
}

SKIP_EXTS = {'.zip', '.log', '.tmp'}
EXEC_EXTS = {'.sh', '.command'}


def add_file_to_zip(zf: zipfile.ZipFile, abs_path: str, arcname: str) -> None:
    ext = os.path.splitext(arcname)[1].lower()
    st = os.stat(abs_path)
    info = zipfile.ZipInfo.from_file(abs_path, arcname)
    info.compress_type = zipfile.ZIP_DEFLATED
    mode = 0o100755 if ext in EXEC_EXTS else (stat.S_IFREG | 0o644)
    if ext not in EXEC_EXTS and st.st_mode & 0o111 and os.name != 'nt':
        mode = stat.S_IFREG | 0o755
    info.external_attr = (mode & 0xFFFF) << 16
    with open(abs_path, 'rb') as fh:
        zf.writestr(info, fh.read(), compress_type=zipfile.ZIP_DEFLATED, compresslevel=6)


def build_zip(src_root: str, out_zip: str) -> tuple[int, int, str]:
    src_root = os.path.abspath(src_root)
    out_zip = os.path.abspath(out_zip)
    os.makedirs(os.path.dirname(out_zip), exist_ok=True)

    added: list[str] = []
    with zipfile.ZipFile(out_zip, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
        for fname in sorted(KEEP_FILES):
            fpath = os.path.join(src_root, fname)
            if not os.path.isfile(fpath):
                raise FileNotFoundError(f'Missing required file: {fpath}')
            add_file_to_zip(zf, fpath, fname)
            added.append(fname)

        for dname in sorted(KEEP_DIRS):
            dpath = os.path.join(src_root, dname)
            if not os.path.isdir(dpath):
                raise FileNotFoundError(f'Missing required directory: {dpath}')
            for root, dirs, files in os.walk(dpath):
                dirs[:] = sorted(dn for dn in dirs if dn not in SKIP_DIR_NAMES)
                for fn in sorted(files):
                    ext = os.path.splitext(fn)[1].lower()
                    if ext in SKIP_EXTS:
                        continue
                    fp = os.path.join(root, fn)
                    arc = os.path.relpath(fp, src_root).replace(os.sep, '/')
                    add_file_to_zip(zf, fp, arc)
                    added.append(arc)

    with zipfile.ZipFile(out_zip, 'r') as zf:
        bad = zf.testzip()
        if bad is not None:
            raise RuntimeError(f'Corrupt zip entry detected: {bad}')

    h = hashlib.sha256()
    with open(out_zip, 'rb') as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b''):
            h.update(chunk)
    digest = h.hexdigest().lower()
    size = os.path.getsize(out_zip)

    sha_path = f'{out_zip}.sha256'
    with open(sha_path, 'w', encoding='utf-8', newline='\n') as fh:
        fh.write(f'{digest}  {os.path.basename(out_zip)}\n')

    return len(added), size, digest


def main() -> int:
    parser = argparse.ArgumentParser(description='Pack clean standalone ST-LagFix Optimizer release zip.')
    parser.add_argument('--src', default='.', help='Source repository root directory')
    parser.add_argument('--out', required=True, help='Output zip file path')
    args = parser.parse_args()

    count, size, digest = build_zip(args.src, args.out)
    print(f'ZIP_OK: {os.path.abspath(args.out)}')
    print(f'FILES: {count}')
    print(f'SIZE: {size}')
    print(f'SHA256: {digest}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
