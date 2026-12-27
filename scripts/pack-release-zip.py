import argparse
import hashlib
import os
import stat
import sys
import time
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
SKIP_REL_PATHS = {
    'scripts/ship-release.mjs',
}
EXEC_EXTS = {'.sh', '.command'}


def resolve_zip_timestamp() -> tuple[int, int, int, int, int, int] | None:
    raw = os.environ.get('SOURCE_DATE_EPOCH', '').strip()
    if not raw:
        return None
    try:
        ts = max(int(raw), 315532800)  # 1980-01-01 00:00:00 UTC (ZIP epoch floor)
    except ValueError as exc:
        raise ValueError(f'Invalid SOURCE_DATE_EPOCH value: {raw}') from exc
    tm = time.gmtime(ts)
    return (tm.tm_year, tm.tm_mon, tm.tm_mday, tm.tm_hour, tm.tm_min, tm.tm_sec)


def add_file_to_zip(
    zf: zipfile.ZipFile,
    abs_path: str,
    arcname: str,
    date_time: tuple[int, int, int, int, int, int] | None = None,
) -> str:
    ext = os.path.splitext(arcname)[1].lower()
    st = os.stat(abs_path)
    info = zipfile.ZipInfo.from_file(abs_path, arcname)
    if date_time is not None:
        info.date_time = date_time
    info.compress_type = zipfile.ZIP_DEFLATED
    mode = 0o100755 if ext in EXEC_EXTS else (stat.S_IFREG | 0o644)
    if ext not in EXEC_EXTS and st.st_mode & 0o111 and os.name != 'nt':
        mode = stat.S_IFREG | 0o755
    info.external_attr = (mode & 0xFFFF) << 16
    with open(abs_path, 'rb') as fh:
        data = fh.read()
    zf.writestr(info, data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=6)
    return hashlib.sha256(data).hexdigest().lower()


def write_manifest(
    manifest_path: str,
    entries: list[tuple[str, str]],
    tag: str = '',
    commit: str = '',
) -> None:
    manifest_path = os.path.abspath(manifest_path)
    os.makedirs(os.path.dirname(manifest_path), exist_ok=True)
    lines = ['# ST-LagFix-Optimizer File Manifest (SHA-256)']
    if tag:
        lines.append(f'# tag: {tag}')
    if commit:
        lines.append(f'# commit: {commit}')
    for arcname, digest in sorted(entries, key=lambda pair: pair[0]):
        lines.append(f'{digest}  {arcname}')
    with open(manifest_path, 'w', encoding='utf-8', newline='\n') as fh:
        fh.write('\n'.join(lines) + '\n')


def build_zip(
    src_root: str,
    out_zip: str,
    manifest_out: str = '',
    tag: str = '',
    commit: str = '',
) -> tuple[int, int, str]:
    src_root = os.path.abspath(src_root)
    out_zip = os.path.abspath(out_zip)
    os.makedirs(os.path.dirname(out_zip), exist_ok=True)
    fixed_dt = resolve_zip_timestamp()

    added: list[tuple[str, str]] = []
    with zipfile.ZipFile(out_zip, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
        for fname in sorted(KEEP_FILES):
            fpath = os.path.join(src_root, fname)
            if not os.path.isfile(fpath):
                raise FileNotFoundError(f'Missing required file: {fpath}')
            file_hash = add_file_to_zip(zf, fpath, fname, fixed_dt)
            added.append((fname, file_hash))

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
                    if arc in SKIP_REL_PATHS:
                        continue
                    file_hash = add_file_to_zip(zf, fp, arc, fixed_dt)
                    added.append((arc, file_hash))

    with zipfile.ZipFile(out_zip, 'r') as zf:
        bad = zf.testzip()
        if bad is not None:
            raise RuntimeError(f'Corrupt zip entry detected: {bad}')

    if manifest_out:
        write_manifest(manifest_out, added, tag=tag, commit=commit)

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
    parser.add_argument('--manifest-out', default='', help='Optional path to write per-file SHA-256 manifest')
    parser.add_argument('--tag', default='', help='Optional release tag header for manifest')
    parser.add_argument('--commit', default='', help='Optional git commit SHA header for manifest')
    args = parser.parse_args()

    count, size, digest = build_zip(
        args.src,
        args.out,
        manifest_out=args.manifest_out,
        tag=args.tag,
        commit=args.commit,
    )
    print(f'ZIP_OK: {os.path.abspath(args.out)}')
    print(f'FILES: {count}')
    print(f'SIZE: {size}')
    print(f'SHA256: {digest}')
    if args.manifest_out:
        print(f'MANIFEST_OK: {os.path.abspath(args.manifest_out)}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
